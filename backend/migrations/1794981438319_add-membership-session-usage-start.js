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
            WHERE relation.oid = 'public.customer_memberships'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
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
          'Membership usage boundary requires owner-owned tables and column-scoped runtime privileges';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customer_memberships
      ADD COLUMN session_usage_started_at TIMESTAMPTZ;

    GRANT SELECT (session_usage_started_at),
      INSERT (session_usage_started_at)
      ON TABLE public.customer_memberships TO gymnasium_app;

    DROP TRIGGER customer_memberships_audit_after
      ON public.customer_memberships;
    CREATE TRIGGER customer_memberships_audit_after
      AFTER INSERT OR UPDATE ON public.customer_memberships
      FOR EACH ROW EXECUTE FUNCTION public.capture_entity_provenance_event(
        'customer_membership_audit_events',
        'id',
        'membership_id',
        'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id,trainer_id,session_usage_started_at'
      );

    DO $postflight$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
           (
             SELECT relation.relowner
             FROM pg_catalog.pg_class relation
             WHERE relation.oid = 'public.customer_memberships'::regclass
           )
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
          'gymnasium_app', 'public.customer_memberships',
          'session_usage_started_at', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships',
          'session_usage_started_at', 'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships',
          'session_usage_started_at', 'UPDATE'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Membership usage boundary runtime ACL verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error('Membership session usage boundary is forward-only.');
};
