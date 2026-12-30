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
          (SELECT relation.relowner
           FROM pg_catalog.pg_class relation
           WHERE relation.oid = 'public.schedule_members'::regclass)
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (SELECT relation.relowner
           FROM pg_catalog.pg_class relation
           WHERE relation.oid = 'public.customer_membership_requests'::regclass)
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Multi-membership migration requires owner-owned tables and separated roles';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.schedule_members
      ADD COLUMN membership_id uuid
        REFERENCES public.customer_memberships(id) ON DELETE RESTRICT;
    ALTER TABLE public.customer_membership_requests
      ADD COLUMN request_mode varchar(20) NOT NULL DEFAULT 'replace',
      ADD COLUMN target_membership_id uuid
        REFERENCES public.customer_memberships(id) ON DELETE RESTRICT,
      ADD CONSTRAINT customer_membership_requests_mode_check
        CHECK (request_mode IN ('add', 'replace'));

    CREATE INDEX schedule_members_active_membership_idx
      ON public.schedule_members (membership_id, schedule_id)
      WHERE removed_at IS NULL AND membership_id IS NOT NULL;

    REVOKE INSERT (membership_id)
      ON TABLE public.schedule_members
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT INSERT (membership_id)
      ON TABLE public.schedule_members TO gymnasium_app;

    REVOKE SELECT (request_mode, target_membership_id),
      INSERT (request_mode, target_membership_id)
      ON TABLE public.customer_membership_requests
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT SELECT (request_mode, target_membership_id),
      INSERT (request_mode, target_membership_id)
      ON TABLE public.customer_membership_requests TO gymnasium_app;

    DO $audit_configuration$
    DECLARE
      function_definition text;
      trigger_definition text;
      old_entry text :=
        $old_entry$('schedule_members', 'schedule_member_audit_events', 'id', 'schedule_member_id', 'schedule_id,customer_id,removed_at')$old_entry$;
      new_entry text :=
        $new_entry$('schedule_members', 'schedule_member_audit_events', 'id', 'schedule_member_id', 'schedule_id,customer_id,membership_id,removed_at')$new_entry$;
      old_fields text := 'schedule_id,customer_id,removed_at';
      new_fields text := 'schedule_id,customer_id,membership_id,removed_at';
    BEGIN
      SELECT pg_catalog.pg_get_functiondef(
        'public.capture_entity_provenance_event()'::pg_catalog.regprocedure
      )
      INTO function_definition;
      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO trigger_definition
      FROM pg_catalog.pg_trigger trigger_row
      WHERE trigger_row.tgrelid = 'public.schedule_members'::regclass
        AND trigger_row.tgname = 'schedule_members_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';

      IF function_definition IS NULL
        OR pg_catalog.strpos(function_definition, old_entry) = 0
        OR pg_catalog.strpos(function_definition, new_entry) <> 0
        OR trigger_definition IS NULL
        OR pg_catalog.strpos(trigger_definition, old_fields) = 0 THEN
        RAISE EXCEPTION 'Schedule member audit allowlist precondition failed';
      END IF;

      function_definition := pg_catalog.replace(
        function_definition, old_entry, new_entry
      );
      EXECUTE function_definition;

      EXECUTE 'DROP TRIGGER schedule_members_audit_after '
        || 'ON public.schedule_members';
      EXECUTE $audit_trigger$
        CREATE TRIGGER schedule_members_audit_after
        AFTER INSERT OR UPDATE ON public.schedule_members
        FOR EACH ROW
        EXECUTE FUNCTION public.capture_entity_provenance_event(
          'schedule_member_audit_events',
          'id',
          'schedule_member_id',
          'schedule_id,customer_id,membership_id,removed_at'
        )
      $audit_trigger$;
    END;
    $audit_configuration$;

    SELECT pg_catalog.set_config(
      'app.provenance_context',
      '{"source_type":"legacy_unknown","actor_type":"system","provenance_contract_version":0}',
      TRUE
    );

    WITH ranked_memberships AS (
      SELECT schedule_member.id AS schedule_member_id,
        membership.id AS membership_id,
        ROW_NUMBER() OVER (
          PARTITION BY schedule_member.id
          ORDER BY
            (membership.membership_package_id = schedule.package_id) DESC,
            (membership.membership_class_id = schedule.class_id) DESC,
            membership.membership_start DESC NULLS LAST,
            membership.created_at DESC,
            membership.id DESC
        ) AS membership_rank
      FROM public.schedule_members schedule_member
      JOIN public.schedules schedule
        ON schedule.id = schedule_member.schedule_id
      JOIN public.customer_memberships membership
        ON membership.customer_id = schedule_member.customer_id
        AND membership.gym_location_id = schedule.gym_location_id
        AND (
          membership.membership_start IS NULL
          OR membership.membership_start
            <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
        )
        AND membership.membership_end
          >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
        AND (
          membership.session_usage_started_at IS NULL
          OR schedule.starts_at >= membership.session_usage_started_at
        )
      JOIN public.schedule_packages membership_package
        ON membership_package.id = membership.membership_package_id
        AND membership_package.usage_type = schedule.type
      LEFT JOIN public.schedule_packages scheduled_package
        ON scheduled_package.id = schedule.package_id
      WHERE schedule_member.membership_id IS NULL
        AND (
          (
            schedule.status = 'scheduled'
            AND schedule.deleted_at IS NULL
          )
          OR EXISTS (
            SELECT 1
            FROM public.attendances attendance
            WHERE attendance.schedule_id = schedule.id
              AND attendance.customer_id = schedule_member.customer_id
              AND attendance.status IN ('present', 'late')
          )
        )
        AND (
          schedule.package_id IS NULL
          OR scheduled_package.usage_type = membership_package.usage_type
        )
        AND (
          schedule.type <> 'group_class'
          OR membership.membership_class_id IS NULL
          OR membership.membership_class_id = schedule.class_id
        )
    )
    UPDATE public.schedule_members schedule_member
    SET membership_id = ranked_memberships.membership_id
    FROM ranked_memberships
    WHERE ranked_memberships.schedule_member_id = schedule_member.id
      AND ranked_memberships.membership_rank = 1;

    WITH ranked_direct_memberships AS (
      SELECT schedule.id AS schedule_id,
        schedule.customer_id,
        membership.id AS membership_id,
        ROW_NUMBER() OVER (
          PARTITION BY schedule.id
          ORDER BY membership.membership_start DESC NULLS LAST,
            membership.created_at DESC,
            membership.id DESC
        ) AS membership_rank
      FROM public.schedules schedule
      JOIN public.customer_memberships membership
        ON membership.customer_id = schedule.customer_id
        AND membership.gym_location_id = schedule.gym_location_id
        AND (
          membership.membership_start IS NULL
          OR membership.membership_start
            <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
        )
        AND membership.membership_end
          >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
        AND (
          membership.session_usage_started_at IS NULL
          OR schedule.starts_at >= membership.session_usage_started_at
        )
      JOIN public.schedule_packages membership_package
        ON membership_package.id = membership.membership_package_id
        AND membership_package.usage_type = schedule.type
      WHERE schedule.customer_id IS NOT NULL
        AND schedule.type = 'personal_training'
        AND (
          (
            schedule.status = 'scheduled'
            AND schedule.deleted_at IS NULL
          )
          OR EXISTS (
            SELECT 1
            FROM public.attendances attendance
            WHERE attendance.schedule_id = schedule.id
              AND attendance.customer_id = schedule.customer_id
              AND attendance.status IN ('present', 'late')
          )
        )
    )
    INSERT INTO public.schedule_members (
      schedule_id, customer_id, membership_id
    )
    SELECT ranked.schedule_id, ranked.customer_id, ranked.membership_id
    FROM ranked_direct_memberships ranked
    WHERE ranked.membership_rank = 1
      AND NOT EXISTS (
        SELECT 1
        FROM public.schedule_members existing
        WHERE existing.schedule_id = ranked.schedule_id
          AND existing.customer_id = ranked.customer_id
          AND existing.removed_at IS NULL
      )
    ON CONFLICT (schedule_id, customer_id)
      WHERE removed_at IS NULL
    DO NOTHING;

    UPDATE public.customer_membership_requests request
    SET target_membership_id = (
      SELECT active_membership.id
      FROM public.customer_memberships active_membership
      WHERE active_membership.customer_id = request.customer_id
        AND active_membership.gym_location_id = request.gym_location_id
        AND active_membership.status = 'active'
      ORDER BY active_membership.membership_end DESC,
        active_membership.created_at DESC,
        active_membership.id DESC
      LIMIT 1
    )
    WHERE request.status = 'pending'
      AND request.request_mode = 'replace'
      AND request.target_membership_id IS NULL;

    UPDATE public.customer_membership_requests
    SET request_mode = 'add'
    WHERE status = 'pending'
      AND request_mode = 'replace'
      AND target_membership_id IS NULL;

    DO $postflight$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
           (SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            WHERE relation.oid = 'public.schedule_members'::regclass)
         ) <> 'gymnasium_owner'
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members', 'membership_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'request_mode', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'target_membership_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'request_mode', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'target_membership_id', 'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler',
          'public.customer_membership_requests',
          'target_membership_id', 'SELECT'
        ) THEN
        RAISE EXCEPTION 'Multi-membership ACL postflight failed';
      END IF;
    END;
    $postflight$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Membership booking links are forward-only.');
};
