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
          WHERE relation.oid = 'public.followup_events'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_events', 'INSERT'
        ) THEN
        RAISE EXCEPTION
          'Follow-up event insert ACL requires owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT INSERT (
      customer_id, followup_id, pic_id, recommendation_id, event_type,
      note, result, performed_by, gym_location_id, genai_provider,
      genai_model, genai_prompt_version, previous_status, new_status,
      channel, created_at
    ) ON TABLE public.followup_events TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_events', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_events', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_events', 'DELETE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid =
            'public.followup_events'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app',
              attribute.attrelid,
              attribute.attnum,
              'INSERT'
            )
            AND attribute.attname NOT IN (
              'customer_id', 'followup_id', 'pic_id', 'recommendation_id',
              'event_type', 'note', 'result', 'performed_by',
              'gym_location_id', 'genai_provider', 'genai_model',
              'genai_prompt_version', 'previous_status', 'new_status',
              'channel', 'created_at'
            )
        ) THEN
        RAISE EXCEPTION
          'Follow-up event insert ACL must remain column-scoped and minimal';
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
  throw new Error('Follow-up event insert ACL is forward-only');
};
