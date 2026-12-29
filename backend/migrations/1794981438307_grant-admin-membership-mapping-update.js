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
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Membership mapping requires owner-owned table and column-scoped app update';
      END IF;
    END;
    $preflight$;

    GRANT UPDATE (gym_location_id, membership_package_id)
      ON TABLE public.customer_memberships TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      table_owner text;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(relation.relowner)
      INTO table_owner
      FROM pg_catalog.pg_class relation
      WHERE relation.oid = 'public.customer_memberships'::regclass;

      IF table_owner <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships',
          'gym_location_id', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships',
          'membership_package_id', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'id', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'customer_id', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships', 'membership_end', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Membership mapping ACL verification failed or includes excess privileges';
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
  throw new Error('Admin membership mapping ACL is forward-only');
};
