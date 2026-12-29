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
          WHERE relation.oid = 'public.customer_memberships'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Customer membership API writes require owner-owned tables and column-scoped app privileges';
      END IF;
    END;
    $preflight$;

    GRANT INSERT (
      customer_id, gym_location_id, membership_package_id,
      membership_class_id, package_name_snapshot, membership_start,
      membership_end, contact_permission, pic_id, notes, status,
      purchased_at, created_by
    ) ON TABLE public.customer_memberships TO gymnasium_app;
    GRANT UPDATE (
      status, updated_at, contact_permission, pic_id, notes
    ) ON TABLE public.customer_memberships TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      unexpected_columns text;
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customer_memberships', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM unnest(ARRAY[
            'customer_id', 'gym_location_id', 'membership_package_id',
            'membership_class_id', 'package_name_snapshot',
            'membership_start', 'membership_end', 'contact_permission',
            'pic_id', 'notes', 'status', 'purchased_at', 'created_by'
          ]::text[]) AS expected(column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app', 'public.customer_memberships',
            expected.column_name, 'INSERT'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM unnest(ARRAY[
            'status', 'updated_at', 'contact_permission', 'pic_id', 'notes'
          ]::text[]) AS expected(column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app', 'public.customer_memberships',
            expected.column_name, 'UPDATE'
          )
        ) THEN
        RAISE EXCEPTION
          'Customer membership API column grants are incomplete or too broad';
      END IF;

      SELECT pg_catalog.string_agg(
        pg_catalog.format('%I:%s', privilege.column_name, privilege.privilege_type),
        ', ' ORDER BY privilege.column_name, privilege.privilege_type
      )
      INTO unexpected_columns
      FROM information_schema.column_privileges privilege
      WHERE privilege.table_schema = 'public'
        AND privilege.table_name = 'customer_memberships'
        AND privilege.grantee = 'gymnasium_app'
        AND privilege.privilege_type IN ('INSERT', 'UPDATE')
        AND NOT (
          (privilege.privilege_type = 'INSERT'
            AND privilege.column_name = ANY(ARRAY[
              'customer_id', 'gym_location_id', 'membership_package_id',
              'membership_class_id', 'package_name_snapshot',
              'membership_start', 'membership_end', 'contact_permission',
              'pic_id', 'notes', 'status', 'purchased_at', 'created_by'
            ]::text[]))
          OR
          (privilege.privilege_type = 'UPDATE'
            AND privilege.column_name = ANY(ARRAY[
              'status', 'updated_at', 'contact_permission', 'pic_id', 'notes'
            ]::text[]))
        );

      IF unexpected_columns IS NOT NULL THEN
        RAISE EXCEPTION
          'Customer membership API write grants exceed the allowlist: %',
          unexpected_columns;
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
  throw new Error('Customer membership API write ACL is forward-only');
};
