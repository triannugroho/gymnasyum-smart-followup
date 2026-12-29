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
          'gymnasium_app', 'public.followup_events', 'SELECT'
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
              'SELECT'
            )
            AND attribute.attname NOT IN (
              'id', 'customer_id', 'followup_id', 'gym_location_id',
              'event_type', 'previous_status', 'new_status', 'channel',
              'result', 'note', 'pic_id', 'performed_by', 'created_at',
              'genai_provider', 'genai_model', 'genai_prompt_version',
              'recommendation_id'
            )
        ) THEN
        RAISE EXCEPTION
          'Follow-up history read ACL requires an owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (
      previous_status, pic_id, genai_provider, genai_model,
      genai_prompt_version, recommendation_id
    ) ON TABLE public.followup_events TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_events', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.unnest(ARRAY[
            'id', 'customer_id', 'followup_id', 'gym_location_id',
            'event_type', 'previous_status', 'new_status', 'channel',
            'result', 'note', 'pic_id', 'performed_by', 'created_at',
            'genai_provider', 'genai_model', 'genai_prompt_version',
            'recommendation_id'
          ]::text[]) AS expected(column_name)
          WHERE NOT pg_catalog.has_column_privilege(
            'gymnasium_app',
            'public.followup_events',
            expected.column_name,
            'SELECT'
          )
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
              'SELECT'
            )
            AND attribute.attname NOT IN (
              'id', 'customer_id', 'followup_id', 'gym_location_id',
              'event_type', 'previous_status', 'new_status', 'channel',
              'result', 'note', 'pic_id', 'performed_by', 'created_at',
              'genai_provider', 'genai_model', 'genai_prompt_version',
              'recommendation_id'
            )
        ) THEN
        RAISE EXCEPTION
          'Follow-up history SELECT ACL must remain column-scoped and minimal';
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
  throw new Error('Follow-up event history read ACL is forward-only');
};
