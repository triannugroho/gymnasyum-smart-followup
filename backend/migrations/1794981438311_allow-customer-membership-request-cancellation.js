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
          WHERE relation.oid =
            'public.customer_membership_requests'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Membership request cancellation requires owner-owned data and separated runtime roles';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customer_membership_requests
      DROP CONSTRAINT customer_membership_requests_status_check,
      ADD CONSTRAINT customer_membership_requests_status_check
        CHECK (status IN ('pending', 'completed', 'cancelled'));

    DO $verify_acl$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
          (SELECT relation.relowner
           FROM pg_catalog.pg_class relation
           WHERE relation.oid =
             'public.customer_membership_requests'::regclass)
        ) <> 'gymnasium_owner'
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'status',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'DELETE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler',
          'public.customer_membership_requests',
          'status',
          'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin',
          'public.customer_membership_requests',
          'status',
          'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Customer cancellation must use only the existing status-column UPDATE privilege';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error(
    'This migration is forward-only because requests may have been cancelled.',
  );
};
