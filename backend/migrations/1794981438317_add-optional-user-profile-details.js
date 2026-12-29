/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $profile_details_preflight$
    DECLARE
      users_oid oid;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'User profile details migration must run as gymnasium_owner';
      END IF;

      users_oid := pg_catalog.to_regclass('public.users');
      IF users_oid IS NULL THEN
        RAISE EXCEPTION 'Expected public.users table is missing';
      END IF;

      IF pg_catalog.pg_get_userbyid(
        (SELECT relowner FROM pg_catalog.pg_class WHERE oid = users_oid)
      ) <> 'gymnasium_owner' THEN
        RAISE EXCEPTION 'public.users must remain owned by gymnasium_owner';
      END IF;

      IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'gymnasium_app'
      ) THEN
        RAISE EXCEPTION 'Expected gymnasium_app role is missing';
      END IF;
    END;
    $profile_details_preflight$;

    ALTER TABLE public.users
      ADD COLUMN IF NOT EXISTS gender varchar(20),
      ADD COLUMN IF NOT EXISTS address text,
      ADD COLUMN IF NOT EXISTS emergency_contact_name varchar(100),
      ADD COLUMN IF NOT EXISTS emergency_contact_phone varchar(24);

    GRANT SELECT (
      gender, address, emergency_contact_name, emergency_contact_phone
    ) ON TABLE public.users TO gymnasium_app;
    GRANT UPDATE (
      gender, address, emergency_contact_name, emergency_contact_phone
    ) ON TABLE public.users TO gymnasium_app;

    DO $profile_details_postflight$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM (
          VALUES
            ('gender', 'varchar'::regtype),
            ('address', 'text'::regtype),
            ('emergency_contact_name', 'varchar'::regtype),
            ('emergency_contact_phone', 'varchar'::regtype)
        ) AS expected(column_name, type_oid)
        LEFT JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = 'public.users'::regclass
          AND attribute.attname = expected.column_name
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
        WHERE attribute.attname IS NULL
          OR attribute.atttypid <> expected.type_oid
          OR attribute.attnotnull
      ) THEN
        RAISE EXCEPTION
          'User profile detail columns must have the expected nullable types';
      END IF;

      IF NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'gender', 'SELECT'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'address', 'SELECT'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'emergency_contact_name', 'SELECT'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'emergency_contact_phone', 'SELECT'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'gender', 'UPDATE'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'address', 'UPDATE'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'emergency_contact_name', 'UPDATE'
      ) OR NOT pg_catalog.has_column_privilege(
        'gymnasium_app', 'public.users', 'emergency_contact_phone', 'UPDATE'
      ) THEN
        RAISE EXCEPTION
          'gymnasium_app profile detail column privileges were not granted';
      END IF;
    END;
    $profile_details_postflight$;
  `);
};

/**
 * This migration is forward-only to avoid deleting profile data on rollback.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('This migration is forward-only');
};
