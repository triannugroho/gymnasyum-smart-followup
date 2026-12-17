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
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.customer_memberships'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.schedule_trainers'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Trainer assignment requires owner-owned tables and column-scoped application access';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customer_memberships
      ADD COLUMN IF NOT EXISTS trainer_id uuid;

    DO $constraint$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.customer_memberships'::regclass
          AND conname = 'customer_memberships_trainer_id_fkey'
      ) THEN
        ALTER TABLE public.customer_memberships
          ADD CONSTRAINT customer_memberships_trainer_id_fkey
          FOREIGN KEY (trainer_id)
          REFERENCES public.schedule_trainers(id)
          ON DELETE RESTRICT;
      END IF;
    END;
    $constraint$;

    REVOKE SELECT (trainer_id), INSERT (trainer_id), UPDATE (trainer_id)
      ON TABLE public.customer_memberships
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT SELECT (trainer_id), INSERT (trainer_id)
      ON TABLE public.customer_memberships TO gymnasium_app;

    DO $audit_allowlist$
    DECLARE
      function_definition text;
      old_entry text :=
        $old_entry$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id')$old_entry$;
      new_entry text :=
        $new_entry$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id')$new_entry$;
      trigger_definition text;
    BEGIN
      SELECT pg_catalog.pg_get_functiondef(
        'public.capture_entity_provenance_event()'::pg_catalog.regprocedure
      )
      INTO function_definition;

      IF function_definition IS NULL
        OR pg_catalog.strpos(function_definition, old_entry) = 0
        OR pg_catalog.strpos(function_definition, new_entry) <> 0 THEN
        RAISE EXCEPTION
          'Customer membership audit allowlist precondition failed';
      END IF;

      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO trigger_definition
      FROM pg_catalog.pg_trigger trigger_row
      WHERE trigger_row.tgrelid = 'public.customer_memberships'::regclass
        AND trigger_row.tgname = 'customer_memberships_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';

      IF NOT FOUND
        OR pg_catalog.strpos(trigger_definition, 'pic_id') = 0
        OR pg_catalog.strpos(trigger_definition, 'trainer_id') <> 0 THEN
        RAISE EXCEPTION
          'Customer membership audit trigger precondition failed';
      END IF;

      EXECUTE pg_catalog.replace(
        function_definition, old_entry, new_entry
      );
      EXECUTE 'DROP TRIGGER customer_memberships_audit_after '
        || 'ON public.customer_memberships';
      EXECUTE $trigger$
        CREATE TRIGGER customer_memberships_audit_after
        AFTER INSERT OR UPDATE ON public.customer_memberships
        FOR EACH ROW
        EXECUTE FUNCTION public.capture_entity_provenance_event(
          'customer_membership_audit_events',
          'id',
          'membership_id',
          'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id'
        )
      $trigger$;
    END;
    $audit_allowlist$;

    DO $verify$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
          (SELECT relation.relowner
           FROM pg_catalog.pg_class relation
           WHERE relation.oid = 'public.customer_memberships'::regclass)
        ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'trainer_id', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'trainer_id', 'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'trainer_id', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler', 'public.customer_memberships', 'trainer_id', 'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler', 'public.customer_memberships', 'trainer_id', 'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler', 'public.customer_memberships', 'trainer_id', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin', 'public.customer_memberships', 'trainer_id', 'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin', 'public.customer_memberships', 'trainer_id', 'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin', 'public.customer_memberships', 'trainer_id', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Trainer assignment ACL verification failed';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc function_row
        JOIN pg_catalog.pg_namespace schema_row
          ON schema_row.oid = function_row.pronamespace
        WHERE schema_row.nspname = 'public'
          AND function_row.proname = 'capture_entity_provenance_event'
          AND function_row.prosecdef
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND pg_catalog.strpos(
            pg_catalog.pg_get_functiondef(function_row.oid),
            $expected$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id')$expected$
          ) > 0
      )
        OR NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_trigger trigger_row
          WHERE trigger_row.tgrelid = 'public.customer_memberships'::regclass
            AND trigger_row.tgname = 'customer_memberships_audit_after'
            AND NOT trigger_row.tgisinternal
            AND trigger_row.tgenabled = 'O'
            AND pg_catalog.strpos(
              pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE),
              'pic_id,trainer_id'
            ) > 0
        ) THEN
        RAISE EXCEPTION
          'Customer membership trainer audit verification failed';
      END IF;
    END;
    $verify$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Customer membership trainer assignment is forward-only');
};
