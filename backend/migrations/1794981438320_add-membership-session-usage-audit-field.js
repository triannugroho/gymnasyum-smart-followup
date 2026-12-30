/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      function_definition text;
      trigger_definition text;
      old_entry text :=
        $old_entry$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id')$old_entry$;
      new_entry text :=
        $new_entry$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id,session_usage_started_at')$new_entry$;
    BEGIN
      IF current_user <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (
            SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            WHERE relation.oid = 'public.customer_memberships'::regclass
          )
        ) <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Membership audit update requires the owner-owned membership table';
      END IF;

      SELECT pg_catalog.pg_get_functiondef(
        'public.capture_entity_provenance_event()'::pg_catalog.regprocedure
      )
      INTO function_definition;
      IF function_definition IS NULL
        OR pg_catalog.strpos(function_definition, old_entry) = 0
        OR pg_catalog.strpos(function_definition, new_entry) <> 0 THEN
        RAISE EXCEPTION
          'Membership audit allowlist precondition failed';
      END IF;

      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO trigger_definition
      FROM pg_catalog.pg_trigger trigger_row
      WHERE trigger_row.tgrelid = 'public.customer_memberships'::regclass
        AND trigger_row.tgname = 'customer_memberships_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';
      IF NOT FOUND
        OR (
          pg_catalog.strpos(trigger_definition, 'pic_id,session_usage_started_at') = 0
          AND pg_catalog.strpos(
            trigger_definition,
            'pic_id,trainer_id,session_usage_started_at'
          ) = 0
        ) THEN
        RAISE EXCEPTION
          'Membership audit trigger precondition failed';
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
          'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id,session_usage_started_at'
        )
      $trigger$;
    END;
    $preflight$;

    DO $verify$
    BEGIN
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
            $expected$('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id,session_usage_started_at')$expected$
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
              'pic_id,trainer_id,session_usage_started_at'
            ) > 0
        ) THEN
        RAISE EXCEPTION
          'Membership audit field verification failed';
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
  throw new Error('Membership audit allowlist update is forward-only');
};
