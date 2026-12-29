/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    DO $preflight$
    DECLARE
      table_owner text;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Gym location write grants require gymnasium_owner';
      END IF;

      IF pg_catalog.to_regclass('public.gym_locations') IS NULL THEN
        RAISE EXCEPTION
          'public.gym_locations must exist before granting write privileges';
      END IF;

      SELECT pg_catalog.pg_get_userbyid(relowner)
      INTO table_owner
      FROM pg_catalog.pg_class
      WHERE oid = 'public.gym_locations'::regclass;

      IF table_owner <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'public.gym_locations must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    GRANT INSERT (name), UPDATE (name, status)
      ON TABLE public.gym_locations TO gymnasium_app;

    DO $verify$
    BEGIN
      IF NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.gym_locations', 'name', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.gym_locations', 'name', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.gym_locations', 'status', 'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.gym_locations', 'id', 'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.gym_locations', 'status', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.gym_locations', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.gym_locations', 'TRUNCATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.gym_locations', 'REFERENCES'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.gym_locations', 'TRIGGER'
        ) THEN
        RAISE EXCEPTION
          'Gym location write privilege verification failed';
      END IF;
    END;
    $verify$;
  `);
};

export const down = () => {
  throw new Error('Gym location write grants are forward-only.');
};
