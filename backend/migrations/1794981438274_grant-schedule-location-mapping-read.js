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
          'Schedule location mapping ACL requires separated, non-elevated roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Schedule location mapping tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (gym_location_id, class_id, is_available)
      ON TABLE public.gym_location_classes TO gymnasium_app;
    GRANT SELECT (gym_location_id, package_id, is_available)
      ON TABLE public.gym_location_packages TO gymnasium_app;
    GRANT SELECT (gym_location_id, trainer_id, is_available)
      ON TABLE public.gym_location_trainers TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      acl_violation text;
    BEGIN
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
          AND relation.relname = ANY(ARRAY[
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers'
          ]::name[])
          AND table_acl.grantee = 0
          AND table_acl.privilege_type = 'SELECT'
      )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_class relation
          JOIN pg_catalog.pg_namespace namespace
            ON namespace.oid = relation.relnamespace
          JOIN pg_catalog.pg_attribute attribute
            ON attribute.attrelid = relation.oid
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
          CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl)
            AS column_acl
          WHERE namespace.nspname = 'public'
            AND relation.relname = ANY(ARRAY[
              'gym_location_classes',
              'gym_location_packages',
              'gym_location_trainers'
            ]::name[])
            AND column_acl.grantee = 0
            AND column_acl.privilege_type = 'SELECT'
        ) THEN
        RAISE EXCEPTION
          'PUBLIC must not have SELECT on schedule location mapping tables';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
          'gym_location_classes',
          'gym_location_packages',
          'gym_location_trainers'
        ]::text[]) AS target(table_name)
        WHERE pg_catalog.has_table_privilege(
                'gymnasium_app',
                pg_catalog.format('public.%I', target.table_name),
                'SELECT'
              )
          OR pg_catalog.has_table_privilege(
                'gymnasium_app',
                pg_catalog.format('public.%I', target.table_name),
                'INSERT'
              )
          OR pg_catalog.has_table_privilege(
                'gymnasium_app',
                pg_catalog.format('public.%I', target.table_name),
                'UPDATE'
              )
          OR pg_catalog.has_table_privilege(
                'gymnasium_app',
                pg_catalog.format('public.%I', target.table_name),
                'DELETE'
              )
          OR pg_catalog.has_table_privilege(
                'gymnasium_app',
                pg_catalog.format('public.%I', target.table_name),
                'TRUNCATE'
              )
      ) THEN
        RAISE EXCEPTION
          'Schedule location mapping tables must not grant table-level SELECT or DML to gymnasium_app';
      END IF;

      WITH expected(table_name, column_name) AS (
        VALUES
          ('gym_location_classes', 'gym_location_id'),
          ('gym_location_classes', 'class_id'),
          ('gym_location_classes', 'is_available'),
          ('gym_location_packages', 'gym_location_id'),
          ('gym_location_packages', 'package_id'),
          ('gym_location_packages', 'is_available'),
          ('gym_location_trainers', 'gym_location_id'),
          ('gym_location_trainers', 'trainer_id'),
          ('gym_location_trainers', 'is_available')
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
          AND relation.relname = ANY(ARRAY[
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers'
          ]::name[])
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
          'Schedule location mapping SELECT column ACL differs from the allowlist: %',
          acl_violation;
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
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers'
          ]::name[])
          AND (
            pg_catalog.has_column_privilege(
              'gymnasium_app', relation.oid, attribute.attnum, 'INSERT'
            )
            OR pg_catalog.has_column_privilege(
              'gymnasium_app', relation.oid, attribute.attnum, 'UPDATE'
            )
            OR pg_catalog.has_column_privilege(
              'gymnasium_app', relation.oid, attribute.attnum, 'REFERENCES'
            )
          )
      ) THEN
        RAISE EXCEPTION
          'gymnasium_app must not have column-level DML on schedule location mapping tables';
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Schedule location mapping read ACL is forward-only.');
};
