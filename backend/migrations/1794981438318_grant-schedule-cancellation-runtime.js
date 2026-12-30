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
            WHERE relation.oid = 'public.schedules'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Schedule cancellation requires owner-owned tables and separated runtime roles';
      END IF;
    END;
    $preflight$;

    GRANT UPDATE (status)
      ON TABLE public.schedules TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
           (
             SELECT relation.relowner
             FROM pg_catalog.pg_class relation
             WHERE relation.oid = 'public.schedules'::regclass
           )
         ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.schedules', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedules', 'status', 'UPDATE'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION 'Schedule cancellation runtime ACL verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error('Schedule cancellation runtime ACL is forward-only.');
};
