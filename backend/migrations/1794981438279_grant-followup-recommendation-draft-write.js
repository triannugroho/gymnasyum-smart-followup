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
          WHERE relation.oid =
            'public.followup_recommendations'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'UPDATE'
        ) THEN
        RAISE EXCEPTION
          'Follow-up draft update requires owner-owned table and isolated API role';
      END IF;
    END;
    $preflight$;

    GRANT SELECT (draft_message, source_snapshot),
      UPDATE (draft_message, updated_at)
      ON TABLE public.followup_recommendations TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'draft_message',
          'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'source_snapshot',
          'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'draft_message',
          'UPDATE'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.followup_recommendations',
          'updated_at',
          'UPDATE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute attribute
          WHERE attribute.attrelid =
            'public.followup_recommendations'::regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND attribute.attname NOT IN ('draft_message', 'updated_at')
            AND pg_catalog.has_column_privilege(
              'gymnasium_app',
              attribute.attrelid,
              attribute.attnum,
              'UPDATE'
            )
        ) THEN
        RAISE EXCEPTION
          'Follow-up recommendation ACL must remain column-scoped and limited to draft review';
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
  throw new Error('Follow-up recommendation draft write is forward-only');
};
