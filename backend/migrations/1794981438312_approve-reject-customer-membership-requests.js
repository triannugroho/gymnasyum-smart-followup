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
          WHERE relation.oid =
            'public.customer_membership_requests'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.customer_memberships'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Membership approval requires owner-owned tables and separated runtime roles';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customer_membership_requests
      DROP CONSTRAINT customer_membership_requests_status_check,
      ADD CONSTRAINT customer_membership_requests_status_check
        CHECK (status IN (
          'pending', 'completed', 'cancelled', 'approved', 'rejected'
        ));

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_memberships',
          'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_memberships',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_memberships',
          'DELETE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'status',
          'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'updated_at',
          'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_memberships',
          'status',
          'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_memberships',
          'updated_at',
          'UPDATE'
        )
        OR EXISTS (
          SELECT 1
          FROM unnest(ARRAY[
            'customer_id', 'gym_location_id', 'membership_package_id',
            'membership_class_id', 'package_name_snapshot',
            'membership_start', 'membership_end', 'contact_permission',
            'pic_id', 'notes', 'status', 'purchased_at', 'created_by',
            'session_quota', 'trainer_id'
          ]::text[]) AS required(column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app',
            'public.customer_memberships',
            required.column_name,
            'INSERT'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM unnest(ARRAY[
            'gymnasium_scheduler', 'gymnasium_user_admin'
          ]::name[]) AS runtime_role(role_name)
          WHERE pg_catalog.has_any_column_privilege(
              runtime_role.role_name,
              'public.customer_membership_requests',
              'UPDATE'
            )
            OR pg_catalog.has_any_column_privilege(
              runtime_role.role_name,
              'public.customer_memberships',
              'INSERT'
            )
            OR pg_catalog.has_any_column_privilege(
              runtime_role.role_name,
              'public.customer_memberships',
              'UPDATE'
            )
        ) THEN
        RAISE EXCEPTION
          'Membership approval requires the existing column-scoped app ACL and must not elevate other runtime roles';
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
  throw new Error(
    'This migration is forward-only because requests may have been approved or rejected.',
  );
};
