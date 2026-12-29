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
          WHERE relation.oid = 'public.reminder_events'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminder_events', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.reminder_events'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'SELECT'
            )
            AND attribute.attname NOT IN (
              'id', 'reminder_id', 'customer_id', 'pic_id', 'event_type',
              'previous_status', 'new_status', 'approval_status',
              'message_snapshot', 'note', 'genai_provider', 'genai_model',
              'genai_prompt_version', 'created_at', 'performed_by',
              'gym_location_id'
            )
        ) THEN
        RAISE EXCEPTION
          'Reminder event read ACL requires an owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (
      id, reminder_id, customer_id, pic_id, event_type, previous_status,
      new_status, approval_status, message_snapshot, note, genai_provider,
      genai_model, genai_prompt_version, created_at, performed_by,
      gym_location_id
    ) ON TABLE public.reminder_events TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.reminder_events', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.reminder_events'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND NOT pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'SELECT'
            )
            AND attribute.attname IN (
              'id', 'reminder_id', 'customer_id', 'pic_id', 'event_type',
              'previous_status', 'new_status', 'approval_status',
              'message_snapshot', 'note', 'genai_provider', 'genai_model',
              'genai_prompt_version', 'created_at', 'performed_by',
              'gym_location_id'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.reminder_events'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'SELECT'
            )
            AND attribute.attname NOT IN (
              'id', 'reminder_id', 'customer_id', 'pic_id', 'event_type',
              'previous_status', 'new_status', 'approval_status',
              'message_snapshot', 'note', 'genai_provider', 'genai_model',
              'genai_prompt_version', 'created_at', 'performed_by',
              'gym_location_id'
            )
        ) THEN
        RAISE EXCEPTION
          'Reminder event SELECT ACL must remain column-scoped and minimal';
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
  throw new Error('Reminder event read ACL is forward-only');
};
