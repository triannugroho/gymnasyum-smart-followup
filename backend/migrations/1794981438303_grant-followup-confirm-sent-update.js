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
          'Manual follow-up confirmation ACL requires owner-owned table and an isolated non-superuser API role';
      END IF;
    END;
    $preflight$;

    REVOKE UPDATE (status, completed_at)
      ON TABLE public.followups
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT UPDATE (status, completed_at)
      ON TABLE public.followups TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.followups'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'TRUNCATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.followups', 'status', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.followups', 'completed_at', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler', 'public.followups', 'status', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler', 'public.followups', 'completed_at', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin', 'public.followups', 'status', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin', 'public.followups', 'completed_at', 'UPDATE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.followups'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app',
              attribute.attrelid,
              attribute.attnum,
              'UPDATE'
            )
            AND attribute.attname NOT IN (
              'gym_location_id', 'assigned_to', 'approved_by', 'approved_at',
              'draft_message', 'updated_at', 'status', 'completed_at'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles role
          WHERE role.rolname = 'gymnasium_app'
            AND role.rolsuper
        ) THEN
        RAISE EXCEPTION
          'Manual follow-up confirmation ACL verification failed';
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
  throw new Error('Manual follow-up confirmation ACL is forward-only');
};
