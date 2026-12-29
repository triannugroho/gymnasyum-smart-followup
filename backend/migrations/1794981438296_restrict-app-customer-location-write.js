/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer location ACL migration must run as gymnasium_owner';
      END IF;
    END;
    $preflight$;

    REVOKE UPDATE (gym_location_id)
      ON TABLE public.users
      FROM gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_column_privilege(
        'gymnasium_app',
        'public.users',
        'gym_location_id',
        'UPDATE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app',
        'public.users',
        'UPDATE'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_user_admin',
        'public.users',
        'gym_location_id',
        'UPDATE'
      ) THEN
        RAISE EXCEPTION
          'Customer location write privilege is not isolated to gymnasium_user_admin';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Customer location ACL hardening is forward-only');
};
