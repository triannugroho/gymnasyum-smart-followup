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
          WHERE relation.oid = 'public.reminders'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminders', 'SELECT'
        ) THEN
        RAISE EXCEPTION
          'Reminder read ACL requires owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (approved_by, approved_at, sent_by)
      ON TABLE public.reminders TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminders', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.unnest(ARRAY[
            'id', 'customer_id', 'schedule_id', 'type', 'channel', 'message',
            'status', 'sent_at', 'responded_at', 'created_at',
            'gym_location_id', 'scheduled_at', 'updated_at',
            'approval_status', 'assigned_to', 'lead_minutes', 'approved_by',
            'approved_at', 'sent_by'
          ]::text[]) AS expected(column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app',
            'public.reminders',
            expected.column_name,
            'SELECT'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.reminders'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app',
              attribute.attrelid,
              attribute.attnum,
              'SELECT'
            )
            AND attribute.attname NOT IN (
              'id', 'customer_id', 'schedule_id', 'type', 'channel', 'message',
              'status', 'sent_at', 'responded_at', 'created_at',
              'gym_location_id', 'scheduled_at', 'updated_at',
              'approval_status', 'assigned_to', 'lead_minutes', 'approved_by',
              'approved_at', 'sent_by'
            )
        ) THEN
        RAISE EXCEPTION
          'Reminder SELECT ACL must remain column-scoped and minimal';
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
  throw new Error('Reminder list read ACL is forward-only');
};
