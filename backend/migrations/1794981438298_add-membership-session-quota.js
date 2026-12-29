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
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_class relation
          WHERE relation.oid IN (
            'public.schedule_packages'::regclass,
            'public.customer_memberships'::regclass
          )
            AND pg_catalog.pg_get_userbyid(relation.relowner)
              <> 'gymnasium_owner'
        ) THEN
        RAISE EXCEPTION
          'Session quota provisioning requires owner-owned tables and separated runtime roles';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.schedule_packages
      ADD COLUMN IF NOT EXISTS session_quota integer;
    ALTER TABLE public.customer_memberships
      ADD COLUMN IF NOT EXISTS session_quota integer;

    DO $constraints$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.schedule_packages'::regclass
          AND conname = 'schedule_packages_session_quota_check'
      ) THEN
        ALTER TABLE public.schedule_packages
          ADD CONSTRAINT schedule_packages_session_quota_check
          CHECK (session_quota IS NULL OR session_quota >= 0);
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE conrelid = 'public.customer_memberships'::regclass
          AND conname = 'customer_memberships_session_quota_check'
      ) THEN
        ALTER TABLE public.customer_memberships
          ADD CONSTRAINT customer_memberships_session_quota_check
          CHECK (session_quota IS NULL OR session_quota >= 0);
      END IF;
    END;
    $constraints$;

    REVOKE SELECT (session_quota), INSERT (session_quota),
      UPDATE (session_quota)
      ON TABLE public.schedule_packages, public.customer_memberships
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;

    REVOKE SELECT ON TABLE public.customer_memberships
      FROM gymnasium_scheduler;

    GRANT SELECT (
      id, customer_id, gym_location_id, status, membership_start, membership_end,
      contact_permission, pic_id, created_at
    ) ON TABLE public.customer_memberships TO gymnasium_scheduler;

    GRANT SELECT (session_quota)
      ON TABLE public.schedule_packages, public.customer_memberships
      TO gymnasium_app;
    GRANT INSERT (session_quota), UPDATE (session_quota)
      ON TABLE public.schedule_packages TO gymnasium_app;
    GRANT INSERT (session_quota)
      ON TABLE public.customer_memberships TO gymnasium_app;

    DO $verify$
    BEGIN
      IF pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.schedule_packages', 'INSERT'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.schedule_packages', 'UPDATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.customer_memberships', 'INSERT'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_app', 'public.customer_memberships', 'UPDATE'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_packages', 'session_quota', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_packages', 'session_quota', 'INSERT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_packages', 'session_quota', 'UPDATE'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.customer_memberships', 'session_quota', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.customer_memberships', 'session_quota', 'INSERT'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.schedule_packages', 'session_quota', 'SELECT'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.schedule_packages', 'session_quota', 'INSERT'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.schedule_packages', 'session_quota', 'UPDATE'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'session_quota', 'SELECT'
         )
         OR pg_catalog.has_table_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'id', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'customer_id', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'gym_location_id', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'status', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'membership_start', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'membership_end', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'contact_permission', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'pic_id', 'SELECT'
         )
         OR NOT pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'created_at', 'SELECT'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'session_quota', 'INSERT'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_scheduler', 'public.customer_memberships', 'session_quota', 'UPDATE'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.schedule_packages', 'session_quota', 'SELECT'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.schedule_packages', 'session_quota', 'INSERT'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.schedule_packages', 'session_quota', 'UPDATE'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.customer_memberships', 'session_quota', 'SELECT'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.customer_memberships', 'session_quota', 'INSERT'
         )
         OR pg_catalog.has_column_privilege(
           'gymnasium_user_admin', 'public.customer_memberships', 'session_quota', 'UPDATE'
         )
        OR pg_catalog.pg_get_userbyid(
          (SELECT relowner FROM pg_catalog.pg_class
           WHERE oid = 'public.schedule_packages'::regclass)
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (SELECT relowner FROM pg_catalog.pg_class
           WHERE oid = 'public.customer_memberships'::regclass)
        ) <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Session quota column ACL or table ownership verification failed';
      END IF;
    END;
    $verify$;
  `);
};

/**
 * Session quota snapshots are forward-only to preserve membership history.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Membership session quota is forward-only');
};
