/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      database_owner text;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(database_row.datdba)
      INTO database_owner
      FROM pg_catalog.pg_database database_row
      WHERE database_row.datname = current_database();

      IF current_user <> 'gymnasium_owner'
        OR database_owner <> 'gymnasium_owner'
        OR NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles owner_role
          WHERE owner_role.rolname = 'gymnasium_owner'
            AND NOT owner_role.rolcanlogin
            AND NOT owner_role.rolsuper
            AND NOT owner_role.rolcreatedb
            AND NOT owner_role.rolcreaterole
            AND NOT owner_role.rolreplication
            AND NOT owner_role.rolbypassrls
        )
        OR NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles app_role
          WHERE app_role.rolname = 'gymnasium_app'
            AND app_role.rolcanlogin
            AND NOT app_role.rolinherit
            AND NOT app_role.rolsuper
            AND NOT app_role.rolcreatedb
            AND NOT app_role.rolcreaterole
            AND NOT app_role.rolreplication
            AND NOT app_role.rolbypassrls
        )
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
          'Customer membership request ACL requires separated, non-elevated roles';
      END IF;
    END;
    $preflight$;

    CREATE TABLE public.customer_membership_requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_id uuid NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT,
      gym_location_id uuid NOT NULL
        REFERENCES public.gym_locations(id) ON DELETE RESTRICT,
      package_id uuid NOT NULL
        REFERENCES public.schedule_packages(id) ON DELETE RESTRICT,
      status varchar(20) NOT NULL DEFAULT 'pending',
      created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT customer_membership_requests_status_check
        CHECK (status IN ('pending', 'completed'))
    );

    CREATE UNIQUE INDEX customer_membership_requests_pending_customer_unique
      ON public.customer_membership_requests (customer_id)
      WHERE status = 'pending';
    CREATE INDEX customer_membership_requests_location_status_created_idx
      ON public.customer_membership_requests
        (gym_location_id, status, created_at DESC);
    CREATE INDEX customer_membership_requests_customer_created_idx
      ON public.customer_membership_requests (customer_id, created_at DESC);

    REVOKE ALL ON TABLE public.customer_membership_requests
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT SELECT (
      id, customer_id, gym_location_id, package_id, status, created_at, updated_at
    ) ON TABLE public.customer_membership_requests TO gymnasium_app;
    GRANT INSERT (customer_id, gym_location_id, package_id)
      ON TABLE public.customer_membership_requests TO gymnasium_app;
    GRANT UPDATE (status, updated_at)
      ON TABLE public.customer_membership_requests TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      relation_owner text;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(relation.relowner)
      INTO relation_owner
      FROM pg_catalog.pg_class relation
      JOIN pg_catalog.pg_namespace namespace
        ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname = 'public'
        AND relation.relname = 'customer_membership_requests';

      IF relation_owner <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'TRUNCATE'
        )
        OR EXISTS (
          SELECT 1
          FROM unnest(ARRAY[
            'gymnasium_scheduler', 'gymnasium_user_admin'
          ]::name[]) AS runtime_role(role_name)
          WHERE pg_catalog.has_any_column_privilege(
            runtime_role.role_name,
            'public.customer_membership_requests',
            'SELECT'
          )
            OR pg_catalog.has_table_privilege(
              runtime_role.role_name,
              'public.customer_membership_requests',
              'INSERT'
            )
            OR pg_catalog.has_table_privilege(
              runtime_role.role_name,
              'public.customer_membership_requests',
              'UPDATE'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_class relation
          JOIN pg_catalog.pg_namespace namespace
            ON namespace.oid = relation.relnamespace
          CROSS JOIN LATERAL pg_catalog.aclexplode(
            COALESCE(
              relation.relacl,
              pg_catalog.acldefault('r', relation.relowner)
            )
          ) AS table_acl
          WHERE namespace.nspname = 'public'
            AND relation.relname = 'customer_membership_requests'
            AND table_acl.grantee = 0
        ) THEN
        RAISE EXCEPTION
          'Customer membership request ACL or ownership is broader than expected';
      END IF;

      IF NOT pg_catalog.has_column_privilege(
           'gymnasium_app',
           'public.customer_membership_requests',
           'customer_id',
           'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app',
           'public.customer_membership_requests',
           'package_id',
           'INSERT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app',
           'public.customer_membership_requests',
           'status',
           'UPDATE'
         ) THEN
        RAISE EXCEPTION
          'Customer membership request ACL is missing required column privileges';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;
    DROP TABLE public.customer_membership_requests;
  `);
};
