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
          'Schedule write ACL requires separated, non-elevated runtime roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'schedules',
            'schedule_members',
            'gym_locations',
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers',
            'reminders',
            'followups'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Schedule write ACL tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (
      description, reminder_2h_enabled, created_by, created_at, updated_at
    ) ON TABLE public.schedules TO gymnasium_app;
    GRANT SELECT (lead_minutes)
      ON TABLE public.reminders TO gymnasium_app;
    GRANT SELECT (reminder_id)
      ON TABLE public.followups TO gymnasium_app;

    GRANT INSERT (
      title, description, type, customer_id, trainer_name, location,
      starts_at, ends_at, reminder_2h_enabled, created_by, class_id,
      package_id, trainer_id, location_id, gym_location_id
    ) ON TABLE public.schedules TO gymnasium_app;
    GRANT UPDATE (
      title, description, type, customer_id, trainer_name, location,
      starts_at, ends_at, reminder_2h_enabled, class_id, package_id,
      trainer_id, location_id, gym_location_id, deleted_at, updated_at
    ) ON TABLE public.schedules TO gymnasium_app;

    GRANT INSERT (schedule_id, customer_id)
      ON TABLE public.schedule_members TO gymnasium_app;
    GRANT UPDATE (removed_at)
      ON TABLE public.schedule_members TO gymnasium_app;

    GRANT UPDATE (updated_at)
      ON TABLE public.gym_locations TO gymnasium_app;
    GRANT INSERT (gym_location_id, class_id, is_available)
      ON TABLE public.gym_location_classes TO gymnasium_app;
    GRANT UPDATE (is_available, updated_at)
      ON TABLE public.gym_location_classes TO gymnasium_app;
    GRANT INSERT (gym_location_id, package_id, is_available)
      ON TABLE public.gym_location_packages TO gymnasium_app;
    GRANT UPDATE (is_available, updated_at)
      ON TABLE public.gym_location_packages TO gymnasium_app;
    GRANT INSERT (gym_location_id, trainer_id, is_available)
      ON TABLE public.gym_location_trainers TO gymnasium_app;
    GRANT UPDATE (is_available, updated_at)
      ON TABLE public.gym_location_trainers TO gymnasium_app;

    GRANT UPDATE (gym_location_id, scheduled_at)
      ON TABLE public.reminders TO gymnasium_app;
    GRANT UPDATE (gym_location_id, updated_at)
      ON TABLE public.followups TO gymnasium_app;

    DO $verify_acl$
    DECLARE
      acl_violation text;
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM unnest(ARRAY[
          'schedules',
          'schedule_members',
          'gym_locations',
          'gym_location_classes',
          'gym_location_packages',
          'gym_location_trainers',
          'reminders',
          'followups'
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
          'Schedule write ACL must remain column-scoped without table-level access';
      END IF;

      WITH expected(table_name, column_name) AS (
        VALUES
          ('schedules', 'id'),
          ('schedules', 'title'),
          ('schedules', 'description'),
          ('schedules', 'type'),
          ('schedules', 'gym_location_id'),
          ('schedules', 'customer_id'),
          ('schedules', 'class_id'),
          ('schedules', 'package_id'),
          ('schedules', 'trainer_id'),
          ('schedules', 'location_id'),
          ('schedules', 'trainer_name'),
          ('schedules', 'location'),
          ('schedules', 'starts_at'),
          ('schedules', 'ends_at'),
          ('schedules', 'status'),
          ('schedules', 'deleted_at'),
          ('schedules', 'reminder_2h_enabled'),
          ('schedules', 'created_by'),
          ('schedules', 'created_at'),
          ('schedules', 'updated_at'),
          ('schedule_members', 'schedule_id'),
          ('schedule_members', 'customer_id'),
          ('schedule_members', 'removed_at'),
          ('gym_locations', 'id'),
          ('gym_locations', 'name'),
          ('gym_locations', 'status'),
          ('gym_location_classes', 'gym_location_id'),
          ('gym_location_classes', 'class_id'),
          ('gym_location_classes', 'is_available'),
          ('gym_location_packages', 'gym_location_id'),
          ('gym_location_packages', 'package_id'),
          ('gym_location_packages', 'is_available'),
          ('gym_location_trainers', 'gym_location_id'),
          ('gym_location_trainers', 'trainer_id'),
          ('gym_location_trainers', 'is_available'),
          ('reminders', 'id'),
          ('reminders', 'customer_id'),
          ('reminders', 'schedule_id'),
          ('reminders', 'type'),
          ('reminders', 'channel'),
          ('reminders', 'message'),
          ('reminders', 'status'),
          ('reminders', 'sent_at'),
          ('reminders', 'responded_at'),
          ('reminders', 'created_at'),
          ('reminders', 'gym_location_id'),
          ('reminders', 'scheduled_at'),
          ('reminders', 'updated_at'),
          ('reminders', 'approval_status'),
          ('reminders', 'assigned_to'),
          ('reminders', 'lead_minutes'),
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
          ('followups', 'reminder_id')
      ),
      targets(table_name) AS (
        VALUES
          ('schedules'),
          ('schedule_members'),
          ('gym_locations'),
          ('gym_location_classes'),
          ('gym_location_packages'),
          ('gym_location_trainers'),
          ('reminders'),
          ('followups')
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
        JOIN targets ON targets.table_name = relation.relname
        WHERE namespace.nspname = 'public'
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
          'Schedule write SELECT column ACL differs from the allowlist: %',
          acl_violation;
      END IF;

      WITH expected(table_name, column_name, privilege_type) AS (
        VALUES
          ('schedules', 'title', 'INSERT'),
          ('schedules', 'description', 'INSERT'),
          ('schedules', 'type', 'INSERT'),
          ('schedules', 'customer_id', 'INSERT'),
          ('schedules', 'trainer_name', 'INSERT'),
          ('schedules', 'location', 'INSERT'),
          ('schedules', 'starts_at', 'INSERT'),
          ('schedules', 'ends_at', 'INSERT'),
          ('schedules', 'reminder_2h_enabled', 'INSERT'),
          ('schedules', 'created_by', 'INSERT'),
          ('schedules', 'class_id', 'INSERT'),
          ('schedules', 'package_id', 'INSERT'),
          ('schedules', 'trainer_id', 'INSERT'),
          ('schedules', 'location_id', 'INSERT'),
          ('schedules', 'gym_location_id', 'INSERT'),
          ('schedule_members', 'schedule_id', 'INSERT'),
          ('schedule_members', 'customer_id', 'INSERT'),
          ('gym_location_classes', 'gym_location_id', 'INSERT'),
          ('gym_location_classes', 'class_id', 'INSERT'),
          ('gym_location_classes', 'is_available', 'INSERT'),
          ('gym_location_packages', 'gym_location_id', 'INSERT'),
          ('gym_location_packages', 'package_id', 'INSERT'),
          ('gym_location_packages', 'is_available', 'INSERT'),
          ('gym_location_trainers', 'gym_location_id', 'INSERT'),
          ('gym_location_trainers', 'trainer_id', 'INSERT'),
          ('gym_location_trainers', 'is_available', 'INSERT'),
          ('schedules', 'title', 'UPDATE'),
          ('schedules', 'description', 'UPDATE'),
          ('schedules', 'type', 'UPDATE'),
          ('schedules', 'customer_id', 'UPDATE'),
          ('schedules', 'trainer_name', 'UPDATE'),
          ('schedules', 'location', 'UPDATE'),
          ('schedules', 'starts_at', 'UPDATE'),
          ('schedules', 'ends_at', 'UPDATE'),
          ('schedules', 'reminder_2h_enabled', 'UPDATE'),
          ('schedules', 'class_id', 'UPDATE'),
          ('schedules', 'package_id', 'UPDATE'),
          ('schedules', 'trainer_id', 'UPDATE'),
          ('schedules', 'location_id', 'UPDATE'),
          ('schedules', 'gym_location_id', 'UPDATE'),
          ('schedules', 'deleted_at', 'UPDATE'),
          ('schedules', 'updated_at', 'UPDATE'),
          ('schedule_members', 'removed_at', 'UPDATE'),
          ('gym_locations', 'updated_at', 'UPDATE'),
          ('gym_location_classes', 'is_available', 'UPDATE'),
          ('gym_location_classes', 'updated_at', 'UPDATE'),
          ('gym_location_packages', 'is_available', 'UPDATE'),
          ('gym_location_packages', 'updated_at', 'UPDATE'),
          ('gym_location_trainers', 'is_available', 'UPDATE'),
          ('gym_location_trainers', 'updated_at', 'UPDATE'),
          ('reminders', 'message', 'UPDATE'),
          ('reminders', 'approval_status', 'UPDATE'),
          ('reminders', 'assigned_to', 'UPDATE'),
          ('reminders', 'approved_by', 'UPDATE'),
          ('reminders', 'approved_at', 'UPDATE'),
          ('reminders', 'updated_at', 'UPDATE'),
          ('reminders', 'status', 'UPDATE'),
          ('reminders', 'sent_at', 'UPDATE'),
          ('reminders', 'sent_by', 'UPDATE'),
          ('reminders', 'responded_at', 'UPDATE'),
          ('reminders', 'gym_location_id', 'UPDATE'),
          ('reminders', 'scheduled_at', 'UPDATE'),
          ('followups', 'gym_location_id', 'UPDATE'),
          ('followups', 'updated_at', 'UPDATE')
      ),
      targets(table_name) AS (
        VALUES
          ('schedules'),
          ('schedule_members'),
          ('gym_locations'),
          ('gym_location_classes'),
          ('gym_location_packages'),
          ('gym_location_trainers'),
          ('reminders'),
          ('followups')
      ),
      actual(table_name, column_name, privilege_type) AS (
        SELECT relation.relname, attribute.attname, privilege.privilege_type
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        JOIN pg_catalog.pg_attribute attribute
          ON attribute.attrelid = relation.oid
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped
        JOIN targets ON targets.table_name = relation.relname
        CROSS JOIN LATERAL unnest(ARRAY[
          'INSERT', 'UPDATE', 'REFERENCES'
        ]::text[]) privilege(privilege_type)
        WHERE namespace.nspname = 'public'
          AND pg_catalog.has_column_privilege(
            'gymnasium_app',
            relation.oid,
            attribute.attnum,
            privilege.privilege_type
          )
      ),
      violations(table_name, column_name, privilege_type) AS (
        SELECT expected.table_name, expected.column_name,
          expected.privilege_type
        FROM expected
        WHERE NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          pg_catalog.format('public.%I', expected.table_name),
          expected.column_name,
          expected.privilege_type
        )
        UNION ALL
        SELECT actual.table_name, actual.column_name, actual.privilege_type
        FROM actual
        WHERE NOT EXISTS (
          SELECT 1
          FROM expected
          WHERE expected.table_name = actual.table_name
            AND expected.column_name = actual.column_name
            AND expected.privilege_type = actual.privilege_type
        )
      )
      SELECT pg_catalog.string_agg(
        violations.table_name || '.' || violations.column_name || ':'
          || violations.privilege_type,
        ', ' ORDER BY violations.table_name,
          violations.column_name, violations.privilege_type
      )
      INTO acl_violation
      FROM violations;

      IF acl_violation IS NOT NULL THEN
        RAISE EXCEPTION
          'Schedule write DML column ACL differs from the allowlist: %',
          acl_violation;
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Schedule and location mapping write ACL is forward-only.');
};
