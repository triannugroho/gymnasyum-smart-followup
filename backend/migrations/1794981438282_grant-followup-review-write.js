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
          WHERE relation.oid = 'public.followups'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid =
            'public.followup_recommendations'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_recommendations', 'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Follow-up review write ACL requires owner-owned tables and an isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT INSERT (
      customer_id, subject, status, priority, assigned_to, created_by,
      draft_message, approved_by, approved_at, gym_location_id
    ) ON TABLE public.followups TO gymnasium_app;
    GRANT UPDATE (
      assigned_to, approved_by, approved_at, draft_message, updated_at
    ) ON TABLE public.followups TO gymnasium_app;
    GRANT UPDATE (
      status, followup_id, assigned_to, reviewed_by, reviewed_at, updated_at
    ) ON TABLE public.followup_recommendations TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followups', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.followup_recommendations', 'UPDATE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.followups'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'INSERT'
            )
            AND attribute.attname NOT IN (
              'customer_id', 'subject', 'status', 'priority', 'assigned_to',
              'created_by', 'draft_message', 'approved_by', 'approved_at',
              'gym_location_id'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid = 'public.followups'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'UPDATE'
            )
            AND attribute.attname NOT IN (
              'gym_location_id', 'assigned_to', 'approved_by', 'approved_at',
              'draft_message', 'updated_at'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid =
              'public.followup_recommendations'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND pg_catalog.has_column_privilege(
              'gymnasium_app', attribute.attrelid, attribute.attnum, 'UPDATE'
            )
            AND attribute.attname NOT IN (
              'status', 'followup_id', 'assigned_to', 'reviewed_by',
              'reviewed_at', 'updated_at', 'draft_message'
            )
        ) THEN
        RAISE EXCEPTION
          'Follow-up review grants must remain column-scoped and minimal';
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
  throw new Error('Follow-up review write ACL is forward-only');
};
