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
          WHERE relation.oid = 'public.users'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'SELECT'
        ) THEN
        RAISE EXCEPTION
          'Customer account date read requires isolated app role and owner-owned users table';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (created_at) ON TABLE public.users TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.users', 'created_at', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'SELECT'
        ) THEN
        RAISE EXCEPTION
          'Customer account creation date access must remain column-scoped';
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
  throw new Error('Customer account creation date access is forward-only');
};
