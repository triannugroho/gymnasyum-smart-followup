/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (
            SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            WHERE relation.oid = 'public.attendances'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Attendance monitoring requires owner-owned tables and separated runtime roles';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (id, name, role, is_active, gym_location_id)
      ON TABLE public.users TO gymnasium_app;
    GRANT SELECT (id, name, status)
      ON TABLE public.customers TO gymnasium_app;
    GRANT SELECT (
      id, title, type, gym_location_id, customer_id, class_id, package_id,
      status, starts_at, ends_at, deleted_at
    ) ON TABLE public.schedules TO gymnasium_app;
    GRANT SELECT (
      id, schedule_id, customer_id, recorded_by, checked_in_at,
      created_at, status, notes
    ) ON TABLE public.attendances TO gymnasium_app;

    CREATE OR REPLACE FUNCTION public.get_attendance_event_head(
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
        ON location.id = p_gym_location_id
        AND location.status = 'active'
      WHERE actor.id = p_actor_id
        AND actor.role IN ('admin', 'spv')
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

    CREATE OR REPLACE FUNCTION public.record_attendance_checkin(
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
      v_schedule_package_id uuid;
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
        ON location.id = p_gym_location_id
        AND location.status = 'active'
      WHERE actor.id = p_actor_id
        AND actor.role IN ('admin', 'spv')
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
        schedule.package_id,
        schedule.status
      INTO v_schedule_type,
        v_schedule_customer_id,
        v_schedule_class_id,
        v_schedule_package_id,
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
        AND (
          membership.membership_start IS NULL
          OR membership.membership_start
            <= (pg_catalog.clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
        )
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
        IF v_schedule_class_id IS NOT NULL
          AND v_membership_class_id IS DISTINCT FROM v_schedule_class_id THEN
          RAISE EXCEPTION USING ERRCODE = 'P0001',
              MESSAGE = 'attendance_invalid_customer';
        END IF;
        IF v_schedule_class_id IS NULL AND NOT EXISTS (
          SELECT 1
          FROM public.schedule_packages AS package
          WHERE package.id = v_schedule_package_id
            AND package.id = v_membership_package_id
            AND package.usage_type = 'group_class'
        ) THEN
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
            AND (
              v_schedule_package_id IS NULL
              OR v_schedule_package_id = v_membership_package_id
            )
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

    ALTER FUNCTION public.get_attendance_event_head(uuid, uuid, uuid)
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.record_attendance_checkin(
      uuid, text, uuid, uuid, uuid, uuid
    ) OWNER TO gymnasium_owner;

    REVOKE ALL ON FUNCTION
      public.get_attendance_event_head(uuid, uuid, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.get_attendance_event_head(uuid, uuid, uuid)
      TO gymnasium_app;

    REVOKE ALL ON FUNCTION
      public.record_attendance_checkin(uuid, text, uuid, uuid, uuid, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.record_attendance_checkin(uuid, text, uuid, uuid, uuid, uuid)
      TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
           (
             SELECT relation.relowner
             FROM pg_catalog.pg_class relation
             WHERE relation.oid = 'public.attendances'::regclass
           )
         ) <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
           (
             SELECT function_row.proowner
             FROM pg_catalog.pg_proc function_row
             WHERE function_row.oid =
               'public.get_attendance_event_head(uuid,uuid,uuid)'::regprocedure
           )
         ) <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
           (
             SELECT function_row.proowner
             FROM pg_catalog.pg_proc function_row
             WHERE function_row.oid =
               'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)'::regprocedure
           )
         ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.attendances', 'INSERT'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.get_attendance_event_head(uuid,uuid,uuid)',
          'EXECUTE'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.record_attendance_checkin(uuid,text,uuid,uuid,uuid,uuid)',
          'EXECUTE'
        )
        OR EXISTS (
          SELECT 1
          FROM (VALUES
            ('users', 'id'),
            ('users', 'name'),
            ('users', 'role'),
            ('users', 'is_active'),
            ('users', 'gym_location_id'),
            ('customers', 'id'),
            ('customers', 'name'),
            ('customers', 'status'),
            ('schedules', 'id'),
            ('schedules', 'title'),
            ('schedules', 'type'),
            ('schedules', 'gym_location_id'),
            ('schedules', 'customer_id'),
            ('schedules', 'class_id'),
            ('schedules', 'package_id'),
            ('schedules', 'status'),
            ('schedules', 'starts_at'),
            ('schedules', 'ends_at'),
            ('schedules', 'deleted_at'),
            ('attendances', 'id'),
            ('attendances', 'schedule_id'),
            ('attendances', 'customer_id'),
            ('attendances', 'recorded_by'),
            ('attendances', 'checked_in_at'),
            ('attendances', 'created_at'),
            ('attendances', 'status'),
            ('attendances', 'notes')
          ) AS required(table_name, column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app',
            pg_catalog.format('public.%I', required.table_name),
            required.column_name,
            'SELECT'
          )
        ) THEN
        RAISE EXCEPTION
          'Attendance monitoring ACL or owner verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error('Attendance monitoring ACL is forward-only.');
};
