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
          'Schedule member access requires separated, owner-owned table';
      END IF;
    END;
    $preflight$;

    GRANT SELECT ON TABLE public.schedule_members TO gymnasium_app;
    GRANT INSERT (schedule_id, customer_id)
      ON TABLE public.schedule_members TO gymnasium_app;
    GRANT UPDATE (removed_at)
      ON TABLE public.schedule_members TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF NOT pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.schedule_members', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members',
          'schedule_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members',
          'customer_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_members',
          'removed_at', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.schedule_members', 'DELETE'
        ) THEN
        RAISE EXCEPTION
          'Schedule member runtime access postflight failed';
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
  throw new Error('Schedule member runtime access is forward-only.');
};
