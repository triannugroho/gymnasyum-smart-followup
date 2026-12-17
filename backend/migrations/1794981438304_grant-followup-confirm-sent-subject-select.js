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
          WHERE relation.oid = 'public.followups'::regclass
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
          'gymnasium_app', 'public.followups', 'SELECT'
        )
        OR (
          SELECT role.rolsuper
          FROM pg_catalog.pg_roles role
          WHERE role.rolname = 'gymnasium_app'
        ) THEN
        RAISE EXCEPTION
          'Follow-up confirmation subject ACL requires owner-owned table and an isolated non-superuser API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (subject)
      ON TABLE public.followups TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.followups'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.followups', 'subject', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'TRUNCATE'
        )
        OR (
          SELECT role.rolsuper
          FROM pg_catalog.pg_roles role
          WHERE role.rolname = 'gymnasium_app'
        ) THEN
        RAISE EXCEPTION
          'Follow-up confirmation subject ACL verification failed';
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
  throw new Error('Follow-up confirmation subject ACL is forward-only');
};
