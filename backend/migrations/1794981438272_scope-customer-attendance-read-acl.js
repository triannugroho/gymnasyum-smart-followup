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
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles runtime_role
          WHERE runtime_role.rolname = ANY(
            ARRAY['gymnasium_scheduler', 'gymnasium_user_admin']::name[]
          )
            AND (
              runtime_role.rolsuper
              OR runtime_role.rolcreatedb
              OR runtime_role.rolcreaterole
              OR runtime_role.rolreplication
              OR runtime_role.rolbypassrls
            )
        ) THEN
        RAISE EXCEPTION
          'Customer and attendance ACL requires separated, non-elevated roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY['customers', 'attendances']::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Customers and attendances must remain owned by gymnasium_owner';
      END IF;

      IF EXISTS (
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
          AND relation.relname = ANY(ARRAY['customers', 'attendances']::name[])
          AND table_acl.grantee = 0
          AND table_acl.privilege_type = 'SELECT'
      ) THEN
        RAISE EXCEPTION
          'PUBLIC has unexpected table-level SELECT on customers or attendances';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = relation.oid
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
        CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl) column_acl
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY['customers', 'attendances']::name[])
          AND column_acl.grantee = 0
          AND column_acl.privilege_type = 'SELECT'
      ) THEN
        RAISE EXCEPTION
          'PUBLIC has unexpected column-level SELECT on customers or attendances';
      END IF;
    END;
    $preflight$;

    REVOKE SELECT ON TABLE
      public.customers,
      public.attendances
      FROM gymnasium_app;

    DO $clear_column_select$
    DECLARE
      table_name text;
      column_names text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY['customers', 'attendances'] LOOP
        SELECT pg_catalog.string_agg(
          pg_catalog.quote_ident(attribute.attname),
          ', ' ORDER BY attribute.attnum
        )
        INTO column_names
        FROM pg_catalog.pg_attribute attribute
        WHERE attribute.attrelid =
          pg_catalog.format('public.%I', table_name)::pg_catalog.regclass
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped;

        IF column_names IS NULL THEN
          RAISE EXCEPTION 'Could not enumerate public.% columns', table_name;
        END IF;

        EXECUTE pg_catalog.format(
          'REVOKE SELECT (%1$s) ON TABLE public.%2$I FROM gymnasium_app',
          column_names,
          table_name
        );
      END LOOP;
    END;
    $clear_column_select$;

    GRANT SELECT (
      id, name, email, phone, gender, address, status, user_id,
      created_at, updated_at
    ) ON TABLE public.customers TO gymnasium_app;
    GRANT SELECT (
      id, schedule_id, customer_id, recorded_by, checked_in_at,
      created_at, status, notes
    ) ON TABLE public.attendances TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      acl_violation text;
    BEGIN
      IF pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.customers', 'SELECT'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.attendances', 'SELECT'
         ) THEN
        RAISE EXCEPTION
          'gymnasium_app must not have table-level SELECT on customers or attendances';
      END IF;

      WITH expected(table_name, column_name) AS (
        VALUES
          ('customers', 'id'),
          ('customers', 'name'),
          ('customers', 'email'),
          ('customers', 'phone'),
          ('customers', 'gender'),
          ('customers', 'address'),
          ('customers', 'status'),
          ('customers', 'user_id'),
          ('customers', 'created_at'),
          ('customers', 'updated_at'),
          ('attendances', 'id'),
          ('attendances', 'schedule_id'),
          ('attendances', 'customer_id'),
          ('attendances', 'recorded_by'),
          ('attendances', 'checked_in_at'),
          ('attendances', 'created_at'),
          ('attendances', 'status'),
          ('attendances', 'notes')
      ),
      actual(table_name, column_name) AS (
        SELECT relation.relname, attribute.attname
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = relation.oid
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY['customers', 'attendances']::name[])
          AND pg_catalog.has_column_privilege(
            'gymnasium_app', relation.oid, attribute.attnum, 'SELECT'
          )
      ),
      violations(table_name, column_name) AS (
        SELECT expected.table_name, expected.column_name
        FROM expected
        WHERE NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          pg_catalog.format('public.%I', expected.table_name),
          expected.column_name,
          'SELECT'
        )
        UNION ALL
        SELECT actual.table_name, actual.column_name
        FROM actual
        WHERE NOT EXISTS (
          SELECT 1
          FROM expected
          WHERE expected.table_name = actual.table_name
            AND expected.column_name = actual.column_name
        )
      )
      SELECT pg_catalog.string_agg(
        violations.table_name || '.' || violations.column_name,
        ', ' ORDER BY violations.table_name, violations.column_name
      )
      INTO acl_violation
      FROM violations;

      IF acl_violation IS NOT NULL THEN
        RAISE EXCEPTION
          'Customer and attendance SELECT column ACL differs from the allowlist: %',
          acl_violation;
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Customer and attendance ACL hardening is forward-only.');
};
