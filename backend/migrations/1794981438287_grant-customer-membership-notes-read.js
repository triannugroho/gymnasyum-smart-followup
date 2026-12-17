/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      table_owner text;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(relation.relowner)
      INTO table_owner
      FROM pg_catalog.pg_class relation
      WHERE relation.oid = 'public.customer_memberships'::regclass;

      IF current_user <> 'gymnasium_owner'
        OR table_owner <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'SELECT'
        ) THEN
        RAISE EXCEPTION
          'Customer membership notes read ACL requires owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (notes)
      ON TABLE public.customer_memberships TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
        'gymnasium_app',
        'public.customer_memberships',
        'SELECT'
      ) THEN
        RAISE EXCEPTION
          'gymnasium_app must not have table-level SELECT on customer_memberships';
      END IF;

      IF NOT pg_catalog.has_column_privilege(
        'gymnasium_app',
        'public.customer_memberships',
        'notes',
        'SELECT'
      ) THEN
        RAISE EXCEPTION
          'gymnasium_app requires column-level SELECT on customer_memberships.notes';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    REVOKE SELECT (notes)
      ON TABLE public.customer_memberships FROM gymnasium_app;
  `);
};
