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
        RAISE EXCEPTION 'Attendance event migration must run as gymnasium_owner';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'gymnasium_app'
      ) OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'gymnasium_scheduler'
      ) THEN
        RAISE EXCEPTION 'Attendance event migration requires runtime roles';
      END IF;

      IF pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) OR pg_catalog.pg_has_role(
        'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
      ) THEN
        RAISE EXCEPTION 'Runtime roles must not be members of gymnasium_owner';
      END IF;

      IF pg_catalog.has_schema_privilege('gymnasium_app', 'public', 'CREATE')
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_namespace AS schema_row
          CROSS JOIN LATERAL pg_catalog.aclexplode(
            COALESCE(
              schema_row.nspacl,
              pg_catalog.acldefault('n', schema_row.nspowner)
            )
          ) AS schema_acl
          WHERE schema_row.nspname = 'public'
            AND schema_acl.grantee = 0
            AND schema_acl.privilege_type = 'CREATE'
        ) THEN
        RAISE EXCEPTION 'Runtime roles and PUBLIC must not have CREATE on public';
      END IF;

      IF pg_catalog.to_regclass('public.attendances') IS NULL
        OR pg_catalog.to_regclass('public.schedules') IS NULL
        OR pg_catalog.to_regclass('public.customer_memberships') IS NULL
        OR pg_catalog.to_regclass('public.gym_locations') IS NULL THEN
        RAISE EXCEPTION 'Attendance migration prerequisites are missing';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.attendances'::regclass
          AND conname = 'attendances_schedule_customer_unique'
          AND contype = 'u'
      ) THEN
        RAISE EXCEPTION 'Expected attendance schedule/customer uniqueness is missing';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_attribute
        WHERE attrelid IN (
          'public.schedules'::regclass,
          'public.customer_memberships'::regclass,
          'public.users'::regclass
        )
          AND attnum > 0
          AND NOT attisdropped
        GROUP BY attrelid
        HAVING bool_or(attname = 'gym_location_id') = FALSE
      ) THEN
        RAISE EXCEPTION 'Expected location-scoped attendance schema is missing';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.schedules
      ADD CONSTRAINT schedules_id_location_uq UNIQUE (id, gym_location_id);

    ALTER TABLE public.attendances
      ADD CONSTRAINT attendances_event_identity_uq
      UNIQUE (id, schedule_id, customer_id, recorded_by, checked_in_at);

    CREATE TABLE public.attendance_operations (
      operation_pk uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
      operation_id uuid NOT NULL,
      actor_id uuid NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
      gym_location_id uuid NOT NULL
        REFERENCES public.gym_locations(id) ON DELETE RESTRICT,
      request_hash char(64) NOT NULL
        CHECK (request_hash ~ '^[0-9a-f]{64}$'),
      status text NOT NULL DEFAULT 'reserved'
        CHECK (status IN ('reserved', 'completed')),
      attendance_id uuid
        REFERENCES public.attendances(id) ON DELETE RESTRICT,
      created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
      completed_at timestamptz,
      CONSTRAINT attendance_operations_actor_location_key_uq
        UNIQUE (gym_location_id, actor_id, operation_id),
      CONSTRAINT attendance_operations_result_reference_uq
        UNIQUE (operation_pk, attendance_id, actor_id, gym_location_id),
      CONSTRAINT attendance_operations_completion_ck
        CHECK (
          (status = 'reserved'
            AND attendance_id IS NULL
            AND completed_at IS NULL)
          OR
          (status = 'completed'
            AND attendance_id IS NOT NULL
            AND completed_at IS NOT NULL)
        )
    );

    CREATE TABLE public.attendance_events (
      event_id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
      operation_pk uuid NOT NULL UNIQUE,
      attendance_id uuid NOT NULL,
      schedule_id uuid NOT NULL,
      customer_id uuid NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT,
      gym_location_id uuid NOT NULL
        REFERENCES public.gym_locations(id) ON DELETE RESTRICT,
      actor_id uuid NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
      actor_type text NOT NULL CHECK (actor_type = 'user'),
      event_type text NOT NULL CHECK (event_type = 'attendance.checked_in'),
      event_at timestamptz NOT NULL,
      recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
      metadata jsonb NOT NULL DEFAULT '{"status":"present"}'::jsonb,
      CONSTRAINT attendance_events_metadata_ck
        CHECK (metadata = '{"status":"present"}'::jsonb),
      CONSTRAINT attendance_events_attendance_once_uq UNIQUE (attendance_id),
      CONSTRAINT attendance_events_operation_result_fk
        FOREIGN KEY (
          operation_pk, attendance_id, actor_id, gym_location_id
        )
        REFERENCES public.attendance_operations (
          operation_pk, attendance_id, actor_id, gym_location_id
        )
        ON DELETE RESTRICT,
      CONSTRAINT attendance_events_attendance_identity_fk
        FOREIGN KEY (
          attendance_id, schedule_id, customer_id, actor_id, event_at
        )
        REFERENCES public.attendances (
          id, schedule_id, customer_id, recorded_by, checked_in_at
        )
        ON DELETE RESTRICT,
      CONSTRAINT attendance_events_schedule_location_fk
        FOREIGN KEY (schedule_id, gym_location_id)
        REFERENCES public.schedules (id, gym_location_id)
        ON DELETE RESTRICT
    );

    CREATE INDEX attendance_events_customer_location_time_idx
      ON public.attendance_events (
        customer_id, gym_location_id, event_at DESC
      );
    CREATE INDEX attendance_events_recorded_at_idx
      ON public.attendance_events (recorded_at);

    CREATE FUNCTION public.guard_attendance_operation_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      IF TG_OP = 'TRUNCATE' OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Attendance operations cannot be deleted'
          USING ERRCODE = '55000';
      END IF;

      IF OLD.status <> 'reserved'
        OR NEW.status <> 'completed'
        OR OLD.operation_pk IS DISTINCT FROM NEW.operation_pk
        OR OLD.operation_id IS DISTINCT FROM NEW.operation_id
        OR OLD.actor_id IS DISTINCT FROM NEW.actor_id
        OR OLD.gym_location_id IS DISTINCT FROM NEW.gym_location_id
        OR OLD.request_hash IS DISTINCT FROM NEW.request_hash
        OR OLD.attendance_id IS NOT NULL
        OR NEW.attendance_id IS NULL
        OR OLD.created_at IS DISTINCT FROM NEW.created_at
        OR OLD.completed_at IS NOT NULL
        OR NEW.completed_at IS NULL THEN
        RAISE EXCEPTION 'Only a reserved attendance operation may be completed'
          USING ERRCODE = '55000';
      END IF;

      RETURN NEW;
    END;
    $function$;

    CREATE TRIGGER attendance_operations_mutation_guard
      BEFORE UPDATE OR DELETE ON public.attendance_operations
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_attendance_operation_mutation();

    CREATE TRIGGER attendance_operations_truncate_guard
      BEFORE TRUNCATE ON public.attendance_operations
      FOR EACH STATEMENT
      EXECUTE FUNCTION public.guard_attendance_operation_mutation();

    CREATE FUNCTION public.guard_attendance_event_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      RAISE EXCEPTION 'Attendance events are append-only'
        USING ERRCODE = '55000';
    END;
    $function$;

    CREATE TRIGGER attendance_events_append_only
      BEFORE UPDATE OR DELETE ON public.attendance_events
      FOR EACH ROW
      EXECUTE FUNCTION public.guard_attendance_event_mutation();

    CREATE TRIGGER attendance_events_no_truncate
      BEFORE TRUNCATE ON public.attendance_events
      FOR EACH STATEMENT
      EXECUTE FUNCTION public.guard_attendance_event_mutation();

    CREATE FUNCTION public.check_attendance_operation_completed()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      operation_row public.attendance_operations%ROWTYPE;
      event_count bigint;
    BEGIN
      SELECT *
      INTO operation_row
      FROM public.attendance_operations
      WHERE operation_pk = NEW.operation_pk;

      IF NOT FOUND
        OR operation_row.status <> 'completed'
        OR operation_row.attendance_id IS NULL
        OR operation_row.completed_at IS NULL THEN
        RAISE EXCEPTION 'Attendance operation must be completed before commit'
          USING ERRCODE = '23514';
      END IF;

      SELECT count(*)
      INTO event_count
      FROM public.attendance_events
      WHERE operation_pk = operation_row.operation_pk
        AND attendance_id = operation_row.attendance_id;

      IF event_count <> 1 THEN
        RAISE EXCEPTION 'Completed attendance operation requires exactly one event'
          USING ERRCODE = '23514';
      END IF;

      RETURN NULL;
    END;
    $function$;

    CREATE CONSTRAINT TRIGGER attendance_operations_completed_at_commit
      AFTER INSERT OR UPDATE ON public.attendance_operations
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW
      EXECUTE FUNCTION public.check_attendance_operation_completed();

    CREATE FUNCTION public.record_attendance_checkin(
      p_operation_id uuid,
      p_request_hash text,
      p_schedule_id uuid,
      p_customer_id uuid,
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
      v_schedule_type text;
      v_schedule_customer_id uuid;
      v_schedule_class_id uuid;
      v_schedule_status text;
      v_membership_package_id uuid;
      v_membership_class_id uuid;
      v_is_member boolean;
      v_event_at timestamptz;
      v_attendance_id uuid;
    BEGIN
      IF p_operation_id IS NULL
        OR p_request_hash IS NULL
        OR p_request_hash !~ '^[0-9a-f]{64}$'
        OR p_schedule_id IS NULL
        OR p_customer_id IS NULL
        OR p_actor_id IS NULL
        OR p_gym_location_id IS NULL THEN
        RAISE EXCEPTION 'Invalid attendance operation input'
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
        AND actor.role IN ('spv', 'staff')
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

      SELECT schedule.type,
        schedule.customer_id,
        schedule.class_id,
        schedule.status
      INTO v_schedule_type,
        v_schedule_customer_id,
        v_schedule_class_id,
        v_schedule_status
      FROM public.schedules AS schedule
      WHERE schedule.id = p_schedule_id
        AND schedule.gym_location_id = p_gym_location_id
        AND schedule.deleted_at IS NULL
      FOR UPDATE;

      IF NOT FOUND OR v_schedule_status = 'cancelled' THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'attendance_invalid_schedule';
      END IF;

      SELECT membership.membership_package_id,
        membership.membership_class_id
      INTO v_membership_package_id,
        v_membership_class_id
      FROM public.customers AS customer
      JOIN public.customer_memberships AS membership
        ON membership.customer_id = customer.id
        AND membership.gym_location_id = p_gym_location_id
        AND membership.status = 'active'
        AND membership.membership_end
          >= (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
      WHERE customer.id = p_customer_id
        AND customer.status = 'active'
      FOR SHARE OF customer, membership;

      IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'attendance_invalid_customer';
      END IF;

      IF v_schedule_type = 'group_class' THEN
        IF v_schedule_class_id IS NULL
          OR v_membership_class_id IS DISTINCT FROM v_schedule_class_id THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_invalid_customer';
        END IF;

        SELECT TRUE
        INTO v_is_member
        FROM public.schedule_members AS schedule_member
        WHERE schedule_member.schedule_id = p_schedule_id
          AND schedule_member.customer_id = p_customer_id
          AND schedule_member.removed_at IS NULL
        FOR SHARE;

        IF NOT FOUND THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_invalid_customer';
        END IF;
      ELSIF v_schedule_type = 'personal_training' THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.schedule_packages AS package
          WHERE package.id = v_membership_package_id
            AND package.usage_type = 'personal_training'
        ) THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_invalid_customer';
        END IF;

        IF v_schedule_customer_id IS DISTINCT FROM p_customer_id THEN
          SELECT TRUE
          INTO v_is_member
          FROM public.schedule_members AS schedule_member
          WHERE schedule_member.schedule_id = p_schedule_id
            AND schedule_member.customer_id = p_customer_id
            AND schedule_member.removed_at IS NULL
          FOR SHARE;

          IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001',
                MESSAGE = 'attendance_invalid_customer';
          END IF;
        END IF;
      ELSE
        RAISE EXCEPTION USING ERRCODE = 'P0001',
            MESSAGE = 'attendance_invalid_schedule';
      END IF;

      v_event_at := pg_catalog.clock_timestamp();

      INSERT INTO public.attendances (
        schedule_id, customer_id, status, checked_in_at, recorded_by
      )
      VALUES (
        p_schedule_id, p_customer_id, 'present', v_event_at, p_actor_id
      )
      RETURNING id INTO v_attendance_id;

      UPDATE public.attendance_operations
      SET status = 'completed',
          attendance_id = v_attendance_id,
          completed_at = pg_catalog.clock_timestamp()
      WHERE operation_pk = v_operation_pk;

      INSERT INTO public.attendance_events (
        operation_pk, attendance_id, schedule_id, customer_id,
        gym_location_id, actor_id, actor_type, event_type, event_at, metadata
      )
      VALUES (
        v_operation_pk, v_attendance_id, p_schedule_id, p_customer_id,
        p_gym_location_id, p_actor_id, 'user', 'attendance.checked_in',
        v_event_at, '{"status":"present"}'::jsonb
      );

      RETURN QUERY SELECT v_attendance_id, FALSE;
    END;
    $function$;

    ALTER TABLE public.attendance_operations
      OWNER TO gymnasium_owner;
    ALTER TABLE public.attendance_events
      OWNER TO gymnasium_owner;

    ALTER FUNCTION public.guard_attendance_operation_mutation()
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.guard_attendance_event_mutation()
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.check_attendance_operation_completed()
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.record_attendance_checkin(
      uuid, text, uuid, uuid, uuid, uuid
    ) OWNER TO gymnasium_owner;

    REVOKE ALL ON TABLE public.attendance_operations,
      public.attendance_events
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_ml, gymnasium_user_admin, gymnasium_migrator;

    REVOKE INSERT, UPDATE, DELETE, TRUNCATE
      ON TABLE public.attendances
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler;

    DO $revoke_attendance_column_writes$
    DECLARE
      column_names text;
    BEGIN
      SELECT pg_catalog.string_agg(
        pg_catalog.quote_ident(attribute.attname), ', '
        ORDER BY attribute.attnum
      )
      INTO column_names
      FROM pg_catalog.pg_attribute AS attribute
      WHERE attribute.attrelid = 'public.attendances'::regclass
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped;

      EXECUTE pg_catalog.format(
        'REVOKE INSERT (%1$s), UPDATE (%1$s) ON TABLE public.attendances '
          || 'FROM PUBLIC, gymnasium_app, gymnasium_scheduler',
        column_names
      );
    END;
    $revoke_attendance_column_writes$;

    GRANT SELECT ON TABLE public.attendances TO gymnasium_app;
    GRANT UPDATE (notes, updated_at)
      ON TABLE public.attendances TO gymnasium_app;

    ALTER FUNCTION public.guard_attendance_operation_mutation()
      SET search_path = pg_catalog, public, pg_temp;
    ALTER FUNCTION public.guard_attendance_event_mutation()
      SET search_path = pg_catalog, public, pg_temp;
    ALTER FUNCTION public.check_attendance_operation_completed()
      SET search_path = pg_catalog, public, pg_temp;

    REVOKE ALL ON FUNCTION public.guard_attendance_operation_mutation()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION public.guard_attendance_event_mutation()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION public.check_attendance_operation_completed()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION public.record_attendance_checkin(
      uuid, text, uuid, uuid, uuid, uuid
    )
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.record_attendance_checkin(
      uuid, text, uuid, uuid, uuid, uuid
    ) TO gymnasium_app;

    DO $ownership_postflight$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS relation
        JOIN pg_catalog.pg_namespace AS namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname IN (
            'attendance_operations', 'attendance_events'
          )
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION 'Attendance tables must be owned by gymnasium_owner';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM (VALUES
          ('public.attendance_operations'::regclass),
          ('public.attendance_events'::regclass)
        ) AS protected(table_oid)
        WHERE pg_catalog.has_table_privilege(
            'gymnasium_app', protected.table_oid, 'SELECT'
          )
          OR pg_catalog.has_table_privilege(
            'gymnasium_app', protected.table_oid, 'INSERT'
          )
          OR pg_catalog.has_table_privilege(
            'gymnasium_app', protected.table_oid, 'UPDATE'
          )
          OR pg_catalog.has_table_privilege(
            'gymnasium_app', protected.table_oid, 'DELETE'
          )
          OR pg_catalog.has_table_privilege(
            'gymnasium_app', protected.table_oid, 'TRUNCATE'
          )
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendances', 'INSERT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendances', 'DELETE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', 'public.attendances', 'TRUNCATE'
      ) OR pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.attendances', 'status', 'UPDATE'
      ) OR pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.attendances', 'checked_in_at', 'UPDATE'
      ) OR NOT pg_catalog.has_function_privilege(
        'gymnasium_app',
        'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_scheduler',
        'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)',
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
          'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)'::regprocedure
          AND function_acl.grantee = 0
          AND function_acl.privilege_type = 'EXECUTE'
      ) OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        WHERE function_row.oid =
          'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)'::regprocedure
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND function_row.prosecdef
          AND function_row.proconfig
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
      ) THEN
        RAISE EXCEPTION 'Attendance runtime ACL postflight failed';
      END IF;
    END;
    $ownership_postflight$;
  `);
};

export const down = () => {
  throw new Error('This migration is forward-only');
};
