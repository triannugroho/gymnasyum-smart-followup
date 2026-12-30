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
            WHERE relation.oid = 'public.schedule_members'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Membership schedule runtime ACL requires separated, owner-owned tables';
      END IF;
    END;
    $preflight$;

    REVOKE UPDATE (membership_id)
      ON TABLE public.schedule_members
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT UPDATE (membership_id)
      ON TABLE public.schedule_members TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_members', 'membership_id', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members', 'membership_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members', 'membership_id', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.schedule_members', 'DELETE'
        ) THEN
        RAISE EXCEPTION
          'Membership schedule runtime ACL postflight failed';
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
  throw new Error('Membership schedule runtime ACL is forward-only.');
};
