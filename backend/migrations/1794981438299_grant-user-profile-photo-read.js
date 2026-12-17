/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    GRANT SELECT (profile_photo, profile_photo_mime_type)
      ON TABLE public.users TO gymnasium_app;

    DO $verify_profile_photo_read$
    BEGIN
      IF NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'profile_photo', 'SELECT'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'profile_photo_mime_type', 'SELECT'
      ) THEN
        RAISE EXCEPTION 'Profile photo read privileges were not granted to gymnasium_app';
      END IF;
    END;
    $verify_profile_photo_read$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('This migration is forward-only');
};
