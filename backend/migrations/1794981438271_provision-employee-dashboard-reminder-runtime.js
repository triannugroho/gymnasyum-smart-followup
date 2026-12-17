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
          'Employee API ACL requires separated, non-elevated runtime roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'customers',
            'customer_memberships',
            'schedules',
            'followups',
            'followup_recommendations',
            'followup_events',
            'reminders',
            'reminder_events'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Employee API ACL tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    REVOKE SELECT ON TABLE
      public.followups,
      public.followup_recommendations,
      public.followup_events
      FROM PUBLIC, gymnasium_app;
    REVOKE UPDATE ON TABLE public.reminders FROM PUBLIC, gymnasium_app;
    REVOKE INSERT ON TABLE public.reminder_events FROM PUBLIC, gymnasium_app;

    DO $clear_unscoped_columns$
    DECLARE
      table_name text;
      column_names text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'followups',
        'followup_recommendations',
        'followup_events'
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
          RAISE EXCEPTION 'Could not enumerate public.% columns', table_name;
        END IF;

        EXECUTE pg_catalog.format(
          'REVOKE SELECT (%1$s) ON TABLE public.%2$I FROM PUBLIC, gymnasium_app',
          column_names,
          table_name
        );
      END LOOP;

      SELECT pg_catalog.string_agg(
        pg_catalog.quote_ident(attribute.attname),
        ', ' ORDER BY attribute.attnum
      )
      INTO column_names
      FROM pg_catalog.pg_attribute attribute
      WHERE attribute.attrelid = 'public.reminders'::pg_catalog.regclass
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped;

      EXECUTE pg_catalog.format(
        'REVOKE UPDATE (%1$s) ON TABLE public.reminders FROM PUBLIC, gymnasium_app',
        column_names
      );

      SELECT pg_catalog.string_agg(
        pg_catalog.quote_ident(attribute.attname),
        ', ' ORDER BY attribute.attnum
      )
      INTO column_names
      FROM pg_catalog.pg_attribute attribute
      WHERE attribute.attrelid = 'public.reminder_events'::pg_catalog.regclass
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped;

      EXECUTE pg_catalog.format(
        'REVOKE INSERT (%1$s) ON TABLE public.reminder_events FROM PUBLIC, gymnasium_app',
        column_names
      );
    END;
    $clear_unscoped_columns$;

    GRANT SELECT (
      gym_location_id, membership_class_id, membership_end,
      membership_package_id, package_name_snapshot, pic_id,
      contact_permission
    ) ON TABLE public.customer_memberships TO gymnasium_app;
    GRANT SELECT (gym_location_id, title)
      ON TABLE public.schedules TO gymnasium_app;
    GRANT SELECT (
      id, customer_id, gym_location_id, status, priority, assigned_to,
      draft_message, due_at, updated_at, created_at
    ) ON TABLE public.followups TO gymnasium_app;
    GRANT SELECT (
      id, customer_id, gym_location_id, priority, reason, recommended_action,
      status, followup_id, assigned_to, created_at
    ) ON TABLE public.followup_recommendations TO gymnasium_app;
    GRANT SELECT (
      id, followup_id, gym_location_id, event_type, channel, result, note,
      new_status, created_at, customer_id, performed_by
    ) ON TABLE public.followup_events TO gymnasium_app;
    GRANT SELECT (
      gym_location_id, scheduled_at, updated_at, approval_status, assigned_to
    )
      ON TABLE public.reminders TO gymnasium_app;

    GRANT UPDATE (
      message, approval_status, assigned_to, approved_by, approved_at,
      updated_at, status, sent_at, sent_by, responded_at
    ) ON TABLE public.reminders TO gymnasium_app;
    GRANT INSERT (
      reminder_id, customer_id, pic_id, event_type, previous_status,
      new_status, approval_status, message_snapshot, note, performed_by,
      gym_location_id, genai_provider, genai_model, genai_prompt_version,
      created_at
    ) ON TABLE public.reminder_events TO gymnasium_app;
    DO $verify_acl$
    DECLARE
      acl_violation text;
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
          'followups',
          'followup_recommendations',
          'followup_events',
          'customer_memberships',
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
          'Employee API role has unexpected table-level SELECT';
      END IF;

      WITH expected(table_name, column_name) AS (
        VALUES
          ('followups', 'id'),
          ('followups', 'customer_id'),
          ('followups', 'gym_location_id'),
          ('followups', 'status'),
          ('followups', 'priority'),
          ('followups', 'assigned_to'),
          ('followups', 'draft_message'),
          ('followups', 'due_at'),
          ('followups', 'updated_at'),
          ('followups', 'created_at'),
          ('followup_recommendations', 'id'),
          ('followup_recommendations', 'customer_id'),
          ('followup_recommendations', 'gym_location_id'),
          ('followup_recommendations', 'priority'),
          ('followup_recommendations', 'reason'),
          ('followup_recommendations', 'recommended_action'),
          ('followup_recommendations', 'status'),
          ('followup_recommendations', 'followup_id'),
          ('followup_recommendations', 'assigned_to'),
          ('followup_recommendations', 'created_at'),
          ('followup_events', 'id'),
          ('followup_events', 'followup_id'),
          ('followup_events', 'gym_location_id'),
          ('followup_events', 'event_type'),
          ('followup_events', 'channel'),
          ('followup_events', 'result'),
          ('followup_events', 'note'),
          ('followup_events', 'new_status'),
          ('followup_events', 'created_at'),
          ('followup_events', 'customer_id'),
          ('followup_events', 'performed_by')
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
            'followups',
            'followup_recommendations',
            'followup_events'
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
          'Employee API SELECT column ACL differs from the allowlist: %',
          acl_violation;
      END IF;

      IF NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.customer_memberships',
          'gym_location_id', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedules', 'gym_location_id', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.reminders', 'scheduled_at', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.reminders', 'approved_by', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminders', 'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.reminder_events', 'event_type', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminder_events', 'INSERT'
        )
        THEN
        RAISE EXCEPTION 'Employee API operation ACL is incomplete or too broad';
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
            'customer_memberships',
            'schedules',
            'followups',
            'followup_recommendations',
            'followup_events',
            'reminders',
            'reminder_events'
          ]::name[])
          AND table_acl.grantee = 0
          AND table_acl.privilege_type = 'SELECT'
      ) THEN
        RAISE EXCEPTION 'PUBLIC must not have SELECT on employee runtime tables';
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Employee dashboard and reminder ACL is forward-only.');
};
