/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      owner_name text;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer Portal runtime ACL migration must run as gymnasium_owner';
      END IF;

      SELECT pg_catalog.pg_get_userbyid(database_row.datdba)
      INTO owner_name
      FROM pg_catalog.pg_database database_row
      WHERE database_row.datname = current_database();

      IF owner_name <> 'gymnasium_owner'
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
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles app_role
          WHERE app_role.rolname = 'gymnasium_app'
            AND (
              NOT app_role.rolcanlogin
              OR app_role.rolinherit
              OR app_role.rolsuper
              OR app_role.rolcreatedb
              OR app_role.rolcreaterole
              OR app_role.rolreplication
              OR app_role.rolbypassrls
            )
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
          'Customer Portal runtime ACL requires separated, non-elevated roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'users',
            'sessions',
            'gym_locations',
            'customer_memberships',
            'schedule_packages',
            'schedule_classes',
            'schedule_members',
            'schedule_trainers',
            'schedule_locations',
            'schedules',
            'reminders'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Customer Portal runtime ACL tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    REVOKE SELECT ON TABLE
      public.users,
      public.sessions,
      public.gym_locations,
      public.customer_memberships,
      public.schedule_packages,
      public.schedule_classes,
      public.schedule_members,
      public.schedule_trainers,
      public.schedule_locations,
      public.schedules,
      public.reminders
      FROM PUBLIC, gymnasium_app;

    DO $revoke_column_select$
    DECLARE
      table_name text;
      column_names text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'users',
        'sessions',
        'gym_locations',
        'customer_memberships',
        'schedule_packages',
        'schedule_classes',
        'schedule_members',
        'schedule_trainers',
        'schedule_locations',
        'schedules',
        'reminders'
      ] LOOP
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
          RAISE EXCEPTION
            'Could not enumerate columns for public.%', table_name;
        END IF;

        EXECUTE pg_catalog.format(
          'REVOKE SELECT (%1$s) ON TABLE public.%2$I FROM PUBLIC, gymnasium_app',
          column_names,
          table_name
        );
      END LOOP;
    END;
    $revoke_column_select$;

    GRANT SELECT (
      id, name, email, password_hash, role, is_active, gym_location_id
    ) ON TABLE public.users TO gymnasium_app;

    GRANT SELECT (id, user_id, refresh_token_hash, expires_at, revoked_at),
      INSERT (user_id, refresh_token_hash, expires_at),
      UPDATE (revoked_at)
      ON TABLE public.sessions TO gymnasium_app;

    GRANT SELECT (id, name, status)
      ON TABLE public.gym_locations TO gymnasium_app;

    GRANT SELECT (
      id, customer_id, membership_package_id, membership_class_id,
      package_name_snapshot, membership_start, membership_end, status, created_at
    ) ON TABLE public.customer_memberships TO gymnasium_app;

    GRANT SELECT (id, name, usage_type)
      ON TABLE public.schedule_packages TO gymnasium_app;
    GRANT SELECT (id, name)
      ON TABLE public.schedule_classes TO gymnasium_app;
    GRANT SELECT (schedule_id, customer_id, removed_at)
      ON TABLE public.schedule_members TO gymnasium_app;
    GRANT SELECT (id, name)
      ON TABLE public.schedule_trainers TO gymnasium_app;
    GRANT SELECT (id, name)
      ON TABLE public.schedule_locations TO gymnasium_app;
    GRANT SELECT (
      id, type, status, deleted_at, ends_at, starts_at, customer_id, class_id,
      package_id, trainer_id, location_id, trainer_name, location
    ) ON TABLE public.schedules TO gymnasium_app;
    GRANT SELECT (
      id, customer_id, schedule_id, type, channel, message, status, sent_at,
      responded_at, created_at
    ) ON TABLE public.reminders TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      acl_violation text;
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
          'users',
          'sessions',
          'gym_locations',
          'customer_memberships',
          'schedule_packages',
          'schedule_classes',
          'schedule_members',
          'schedule_trainers',
          'schedule_locations',
          'schedules',
          'reminders'
        ]::text[]) AS target(table_name)
        WHERE pg_catalog.has_table_privilege(
          'gymnasium_app',
          pg_catalog.format('public.%I', target.table_name),
          'SELECT'
        )
      ) THEN
        RAISE EXCEPTION
          'Customer Portal runtime role has unexpected table-level SELECT';
      END IF;

      WITH expected(table_name, column_name) AS (
        VALUES
          ('users', 'id'), ('users', 'name'), ('users', 'email'),
          ('users', 'password_hash'), ('users', 'role'),
          ('users', 'is_active'), ('users', 'gym_location_id'),
          ('sessions', 'id'), ('sessions', 'user_id'),
          ('sessions', 'refresh_token_hash'), ('sessions', 'expires_at'),
          ('sessions', 'revoked_at'),
          ('gym_locations', 'id'), ('gym_locations', 'name'),
          ('gym_locations', 'status'),
          ('customer_memberships', 'id'),
          ('customer_memberships', 'customer_id'),
          ('customer_memberships', 'membership_package_id'),
          ('customer_memberships', 'membership_class_id'),
          ('customer_memberships', 'package_name_snapshot'),
          ('customer_memberships', 'membership_start'),
          ('customer_memberships', 'membership_end'),
          ('customer_memberships', 'status'),
          ('customer_memberships', 'created_at'),
          ('schedule_packages', 'id'), ('schedule_packages', 'name'),
          ('schedule_packages', 'usage_type'),
          ('schedule_classes', 'id'), ('schedule_classes', 'name'),
          ('schedule_members', 'schedule_id'),
          ('schedule_members', 'customer_id'),
          ('schedule_members', 'removed_at'),
          ('schedule_trainers', 'id'), ('schedule_trainers', 'name'),
          ('schedule_locations', 'id'), ('schedule_locations', 'name'),
          ('schedules', 'id'), ('schedules', 'type'), ('schedules', 'status'),
          ('schedules', 'deleted_at'), ('schedules', 'ends_at'),
          ('schedules', 'starts_at'), ('schedules', 'customer_id'),
          ('schedules', 'class_id'), ('schedules', 'package_id'),
          ('schedules', 'trainer_id'), ('schedules', 'location_id'),
          ('schedules', 'trainer_name'), ('schedules', 'location'),
          ('reminders', 'id'), ('reminders', 'customer_id'),
          ('reminders', 'schedule_id'), ('reminders', 'type'),
          ('reminders', 'channel'), ('reminders', 'message'),
          ('reminders', 'status'), ('reminders', 'sent_at'),
          ('reminders', 'responded_at'), ('reminders', 'created_at')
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
            'users',
            'sessions',
            'gym_locations',
            'customer_memberships',
            'schedule_packages',
            'schedule_classes',
            'schedule_members',
            'schedule_trainers',
            'schedule_locations',
            'schedules',
            'reminders'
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
          'Customer Portal runtime SELECT column ACL differs from the allowlist: %',
          acl_violation;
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
          AND relation.relname = ANY(ARRAY[
            'users',
            'sessions',
            'gym_locations',
            'customer_memberships',
            'schedule_packages',
            'schedule_classes',
            'schedule_members',
            'schedule_trainers',
            'schedule_locations',
            'schedules',
            'reminders'
          ]::name[])
          AND table_acl.grantee = 0
          AND table_acl.privilege_type = 'SELECT'
      ) OR EXISTS (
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
          AND relation.relname = ANY(ARRAY[
            'users',
            'sessions',
            'gym_locations',
            'customer_memberships',
            'schedule_packages',
            'schedule_classes',
            'schedule_members',
            'schedule_trainers',
            'schedule_locations',
            'schedules',
            'reminders'
          ]::name[])
          AND column_acl.grantee = 0
          AND column_acl.privilege_type = 'SELECT'
      ) THEN
        RAISE EXCEPTION
          'PUBLIC must not have SELECT on Customer Portal runtime tables';
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Customer Portal runtime ACL migration is forward-only.');
};
