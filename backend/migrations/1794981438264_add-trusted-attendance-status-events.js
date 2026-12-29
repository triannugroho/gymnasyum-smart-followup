/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION 'Attendance status migration must run as gymnasium_owner';
      END IF;

      IF pg_catalog.to_regclass('public.attendance_operations') IS NULL
        OR pg_catalog.to_regclass('public.attendance_events') IS NULL
        OR pg_catalog.to_regclass('public.attendances') IS NULL THEN
        RAISE EXCEPTION 'Trusted attendance check-in migration is required';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.attendance_events'::regclass
          AND conname = 'attendance_events_attendance_once_uq'
          AND contype = 'u'
      ) OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.attendance_events'::regclass
          AND conname = 'attendance_events_attendance_identity_fk'
          AND contype = 'f'
      ) THEN
        RAISE EXCEPTION 'Unexpected trusted attendance event constraints';
      END IF;

      IF pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) OR pg_catalog.pg_has_role(
        'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
      ) THEN
        RAISE EXCEPTION 'Runtime roles must not be members of gymnasium_owner';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.attendances
      ADD CONSTRAINT attendances_event_scope_identity_uq
      UNIQUE (id, schedule_id, customer_id);

    ALTER TABLE public.attendance_events
      DROP CONSTRAINT attendance_events_attendance_once_uq,
      DROP CONSTRAINT attendance_events_attendance_identity_fk,
      DROP CONSTRAINT attendance_events_event_type_check,
      DROP CONSTRAINT attendance_events_metadata_ck,
      ADD COLUMN supersedes_event_id uuid,
      ADD COLUMN correction_reason_code text,
      ADD CONSTRAINT attendance_events_event_attendance_uq
        UNIQUE (event_id, attendance_id),
      ADD CONSTRAINT attendance_events_attendance_identity_fk
        FOREIGN KEY (attendance_id, schedule_id, customer_id)
        REFERENCES public.attendances (id, schedule_id, customer_id)
        ON DELETE RESTRICT,
      ADD CONSTRAINT attendance_events_supersedes_same_attendance_fk
        FOREIGN KEY (supersedes_event_id, attendance_id)
        REFERENCES public.attendance_events (event_id, attendance_id)
        ON DELETE RESTRICT,
      ADD CONSTRAINT attendance_events_event_type_check
        CHECK (event_type IN (
          'attendance.checked_in',
          'attendance.status_changed',
          'attendance.corrected'
        )),
      ADD CONSTRAINT attendance_events_metadata_ck
        CHECK (
          (
            event_type = 'attendance.checked_in'
            AND metadata = '{"status":"present"}'::jsonb
            AND supersedes_event_id IS NULL
            AND correction_reason_code IS NULL
          )
          OR (
            event_type = 'attendance.status_changed'
            AND metadata = pg_catalog.jsonb_build_object(
              'from_status', metadata ->> 'from_status',
              'to_status', metadata ->> 'to_status'
            )
            AND metadata ->> 'from_status'
              IN ('present', 'absent', 'late', 'excused')
            AND metadata ->> 'to_status'
              IN ('present', 'absent', 'late', 'excused')
            AND metadata ->> 'from_status' <> metadata ->> 'to_status'
            AND supersedes_event_id IS NULL
            AND correction_reason_code IS NULL
          )
          OR (
            event_type = 'attendance.corrected'
            AND metadata = pg_catalog.jsonb_build_object(
              'from_status', metadata ->> 'from_status',
              'to_status', metadata ->> 'to_status'
            )
            AND metadata ->> 'from_status'
              IN ('present', 'absent', 'late', 'excused')
            AND metadata ->> 'to_status'
              IN ('present', 'absent', 'late', 'excused')
            AND metadata ->> 'from_status' <> metadata ->> 'to_status'
            AND supersedes_event_id IS NOT NULL
            AND correction_reason_code IN (
              'incorrect_status', 'verified_record', 'system_correction'
            )
          )
        );

    CREATE UNIQUE INDEX attendance_events_single_correction_successor_uq
      ON public.attendance_events (supersedes_event_id)
      WHERE supersedes_event_id IS NOT NULL;

    CREATE TABLE public.attendance_event_heads (
      attendance_id uuid PRIMARY KEY
        REFERENCES public.attendances(id) ON DELETE RESTRICT,
      event_id uuid NOT NULL,
      CONSTRAINT attendance_event_heads_event_fk
        FOREIGN KEY (event_id, attendance_id)
        REFERENCES public.attendance_events (event_id, attendance_id)
        ON DELETE RESTRICT
    );

    INSERT INTO public.attendance_event_heads (attendance_id, event_id)
    SELECT event.attendance_id, event.event_id
    FROM public.attendance_events AS event;

    CREATE FUNCTION public.advance_attendance_event_head()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      INSERT INTO public.attendance_event_heads (attendance_id, event_id)
      VALUES (NEW.attendance_id, NEW.event_id)
      ON CONFLICT (attendance_id)
      DO UPDATE SET event_id = EXCLUDED.event_id;
      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER attendance_events_advance_head
      AFTER INSERT ON public.attendance_events
      FOR EACH ROW
      EXECUTE FUNCTION public.advance_attendance_event_head();

    CREATE FUNCTION public.get_attendance_event_head(
      p_attendance_id uuid,
      p_actor_id uuid,
      p_gym_location_id uuid
    )
    RETURNS uuid
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_authorized_actor uuid;
      v_event_id uuid;
    BEGIN
      SELECT actor.id
      INTO v_authorized_actor
      FROM public.users AS actor
      JOIN public.gym_locations AS location
        ON location.id = actor.gym_location_id
        AND location.id = p_gym_location_id
        AND location.status = 'active'
      WHERE actor.id = p_actor_id
        AND actor.gym_location_id = p_gym_location_id
        AND actor.role IN ('spv', 'staff')
        AND actor.is_active;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Attendance actor is not authorized for this location'
          USING ERRCODE = '42501';
      END IF;

      SELECT head.event_id
      INTO v_event_id
      FROM public.attendances AS attendance
      JOIN public.schedules AS schedule
        ON schedule.id = attendance.schedule_id
        AND schedule.gym_location_id = p_gym_location_id
      LEFT JOIN public.attendance_event_heads AS head
        ON head.attendance_id = attendance.id
      WHERE attendance.id = p_attendance_id;

      RETURN v_event_id;
    END;
    $function$;

    CREATE FUNCTION public.record_attendance_status_operation(
      p_operation_id uuid,
      p_request_hash text,
      p_attendance_id uuid,
      p_event_type text,
      p_new_status text,
      p_supersedes_event_id uuid,
      p_correction_reason_code text,
      p_actor_id uuid,
      p_gym_location_id uuid
    )
    RETURNS TABLE (attendance_id uuid, replayed boolean)
    LANGUAGE plpgsql
    VOLATILE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_operation_pk uuid;
      v_operation_status text;
      v_existing_hash char(64);
      v_existing_attendance_id uuid;
      v_actor_id uuid;
      v_schedule_id uuid;
      v_customer_id uuid;
      v_current_status text;
      v_head_event_id uuid;
      v_head_metadata jsonb;
      v_head_status text;
      v_event_at timestamptz;
    BEGIN
      IF p_operation_id IS NULL
        OR p_request_hash IS NULL
        OR p_request_hash !~ '^[0-9a-f]{64}$'
        OR p_attendance_id IS NULL
        OR p_event_type IS NULL
        OR p_event_type NOT IN (
          'attendance.status_changed', 'attendance.corrected'
        )
        OR p_new_status IS NULL
        OR p_new_status NOT IN ('present', 'absent', 'late', 'excused')
        OR p_actor_id IS NULL
        OR p_gym_location_id IS NULL THEN
        RAISE EXCEPTION 'Invalid attendance status operation input'
          USING ERRCODE = '22023';
      END IF;

      IF (
        p_event_type = 'attendance.status_changed'
        AND (
          p_supersedes_event_id IS NOT NULL
          OR p_correction_reason_code IS NOT NULL
        )
      ) OR (
        p_event_type = 'attendance.corrected'
        AND (
          p_supersedes_event_id IS NULL
          OR p_correction_reason_code IS NULL
          OR p_correction_reason_code NOT IN (
            'incorrect_status', 'verified_record', 'system_correction'
          )
        )
      ) THEN
        RAISE EXCEPTION 'Invalid attendance correction input'
          USING ERRCODE = '22023';
      END IF;

      SELECT actor.id
      INTO v_actor_id
      FROM public.users AS actor
      JOIN public.gym_locations AS location
        ON location.id = actor.gym_location_id
        AND location.id = p_gym_location_id
        AND location.status = 'active'
      WHERE actor.id = p_actor_id
        AND actor.gym_location_id = p_gym_location_id
        AND actor.role = 'spv'
        AND actor.is_active
      FOR SHARE OF actor, location;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Attendance actor is not authorized for this location'
          USING ERRCODE = '42501';
      END IF;

      INSERT INTO public.attendance_operations (
        operation_id, actor_id, gym_location_id, request_hash
      )
      VALUES (
        p_operation_id, p_actor_id, p_gym_location_id, p_request_hash
      )
      ON CONFLICT (gym_location_id, actor_id, operation_id) DO NOTHING
      RETURNING operation_pk INTO v_operation_pk;

      IF v_operation_pk IS NULL THEN
        SELECT operation_row.operation_pk,
          operation_row.status,
          operation_row.request_hash,
          operation_row.attendance_id
        INTO v_operation_pk,
          v_operation_status,
          v_existing_hash,
          v_existing_attendance_id
        FROM public.attendance_operations AS operation_row
        WHERE operation_row.gym_location_id = p_gym_location_id
          AND operation_row.actor_id = p_actor_id
          AND operation_row.operation_id = p_operation_id
        FOR SHARE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Attendance operation reservation could not be resolved'
            USING ERRCODE = '40001';
        END IF;

        IF v_existing_hash <> p_request_hash THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_idempotency_conflict';
        END IF;

        IF v_operation_status <> 'completed'
          OR v_existing_attendance_id IS NULL THEN
          RAISE EXCEPTION 'Committed attendance operation is incomplete'
            USING ERRCODE = '55000';
        END IF;

        RETURN QUERY SELECT v_existing_attendance_id, TRUE;
        RETURN;
      END IF;

      SELECT attendance.schedule_id,
        attendance.customer_id,
        attendance.status
      INTO v_schedule_id, v_customer_id, v_current_status
      FROM public.attendances AS attendance
      JOIN public.schedules AS schedule
        ON schedule.id = attendance.schedule_id
        AND schedule.gym_location_id = p_gym_location_id
      WHERE attendance.id = p_attendance_id
      FOR UPDATE OF attendance
      FOR SHARE OF schedule;

      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'attendance_invalid_record';
      END IF;

      IF v_current_status = p_new_status THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'attendance_status_unchanged';
      END IF;

      IF p_event_type = 'attendance.corrected' THEN
        SELECT head.event_id, event.metadata
        INTO v_head_event_id, v_head_metadata
        FROM public.attendance_event_heads AS head
        JOIN public.attendance_events AS event
          ON event.event_id = head.event_id
          AND event.attendance_id = head.attendance_id
        WHERE head.attendance_id = p_attendance_id
        FOR UPDATE OF head;

        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_correction_head_missing';
        END IF;

        IF v_head_event_id IS DISTINCT FROM p_supersedes_event_id THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_stale_correction';
        END IF;

        v_head_status := COALESCE(
          v_head_metadata ->> 'to_status',
          v_head_metadata ->> 'status'
        );
        IF v_head_status IS DISTINCT FROM v_current_status THEN
          RAISE EXCEPTION 'Attendance status does not match trusted event head'
            USING ERRCODE = '55000';
        END IF;
      END IF;

      v_event_at := pg_catalog.clock_timestamp();

      UPDATE public.attendances
      SET status = p_new_status,
          updated_at = v_event_at
      WHERE id = p_attendance_id;

      UPDATE public.attendance_operations
      SET status = 'completed',
          attendance_id = p_attendance_id,
          completed_at = pg_catalog.clock_timestamp()
      WHERE operation_pk = v_operation_pk;

      INSERT INTO public.attendance_events (
        operation_pk, attendance_id, schedule_id, customer_id,
        gym_location_id, actor_id, actor_type, event_type, event_at,
        metadata, supersedes_event_id, correction_reason_code
      )
      VALUES (
        v_operation_pk, p_attendance_id, v_schedule_id, v_customer_id,
        p_gym_location_id, p_actor_id, 'user', p_event_type, v_event_at,
        pg_catalog.jsonb_build_object(
          'from_status', v_current_status,
          'to_status', p_new_status
        ),
        p_supersedes_event_id, p_correction_reason_code
      );

      RETURN QUERY SELECT p_attendance_id, FALSE;
    END;
    $function$;

    ALTER TABLE public.attendance_events
      OWNER TO gymnasium_owner;
    ALTER TABLE public.attendance_event_heads
      OWNER TO gymnasium_owner;

    ALTER FUNCTION public.advance_attendance_event_head()
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.get_attendance_event_head(uuid, uuid, uuid)
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.record_attendance_status_operation(
      uuid, text, uuid, text, text, uuid, text, uuid, uuid
    ) OWNER TO gymnasium_owner;

    REVOKE ALL ON TABLE public.attendance_event_heads
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_ml, gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION public.advance_attendance_event_head()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION public.get_attendance_event_head(uuid, uuid, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.get_attendance_event_head(uuid, uuid, uuid)
      TO gymnasium_app;
    REVOKE ALL ON FUNCTION public.record_attendance_status_operation(
      uuid, text, uuid, text, text, uuid, text, uuid, uuid
    )
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.record_attendance_status_operation(
      uuid, text, uuid, text, text, uuid, text, uuid, uuid
    ) TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendance_event_heads', 'SELECT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendance_event_heads', 'INSERT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendance_event_heads', 'UPDATE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendance_event_heads', 'DELETE'
      ) OR pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.attendances', 'status', 'UPDATE'
      ) OR NOT pg_catalog.has_function_privilege(
        'gymnasium_app',
        'public.record_attendance_status_operation(uuid,text,uuid,text,text,uuid,text,uuid,uuid)',
        'EXECUTE'
      ) OR NOT pg_catalog.has_function_privilege(
        'gymnasium_app',
        'public.get_attendance_event_head(uuid,uuid,uuid)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_scheduler',
        'public.record_attendance_status_operation(uuid,text,uuid,text,text,uuid,text,uuid,uuid)',
        'EXECUTE'
      ) OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(
            function_row.proacl,
            pg_catalog.acldefault('f', function_row.proowner)
          )
        ) AS function_acl
        WHERE function_row.oid =
          'public.record_attendance_status_operation(uuid,text,uuid,text,text,uuid,text,uuid,uuid)'::regprocedure
          AND function_acl.grantee = 0
          AND function_acl.privilege_type = 'EXECUTE'
      ) OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        WHERE function_row.oid =
          'public.record_attendance_status_operation(uuid,text,uuid,text,text,uuid,text,uuid,uuid)'::regprocedure
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND function_row.prosecdef
          AND function_row.proconfig
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
      ) THEN
        RAISE EXCEPTION 'Attendance status runtime ACL postflight failed';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(
            function_row.proacl,
            pg_catalog.acldefault('f', function_row.proowner)
          )
        ) AS function_acl
        WHERE function_row.oid =
          'public.get_attendance_event_head(uuid,uuid,uuid)'::regprocedure
          AND function_acl.grantee = 0
          AND function_acl.privilege_type = 'EXECUTE'
      ) OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        WHERE function_row.oid =
          'public.get_attendance_event_head(uuid,uuid,uuid)'::regprocedure
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND function_row.prosecdef
          AND function_row.proconfig
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
      ) THEN
        RAISE EXCEPTION 'Attendance event-head read ACL postflight failed';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.attendance_events AS event
        LEFT JOIN public.attendance_event_heads AS head
          ON head.attendance_id = event.attendance_id
        WHERE head.attendance_id IS NULL
      ) THEN
        RAISE EXCEPTION 'Attendance trusted event head backfill failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error('This migration is forward-only');
};
