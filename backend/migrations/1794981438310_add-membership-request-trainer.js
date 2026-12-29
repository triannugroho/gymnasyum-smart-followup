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
          WHERE relation.oid = 'public.customer_membership_requests'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.schedule_trainers'::regclass
        ) <> 'gymnasium_owner'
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
          'Membership request trainer requires owner-owned tables and separated runtime roles';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customer_membership_requests
      ADD COLUMN trainer_id uuid
        REFERENCES public.schedule_trainers(id) ON DELETE RESTRICT;

    REVOKE SELECT (trainer_id), INSERT (trainer_id), UPDATE (trainer_id)
      ON TABLE public.customer_membership_requests
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT SELECT (trainer_id), INSERT (trainer_id)
      ON TABLE public.customer_membership_requests TO gymnasium_app;

    DO $verify$
    BEGIN
      IF pg_catalog.pg_get_userbyid(
          (SELECT relation.relowner
           FROM pg_catalog.pg_class relation
           WHERE relation.oid =
             'public.customer_membership_requests'::regclass)
        ) <> 'gymnasium_owner'
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'trainer_id',
          'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'trainer_id',
          'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app',
          'public.customer_membership_requests',
          'trainer_id',
          'UPDATE'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler',
          'public.customer_membership_requests',
          'trainer_id',
          'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_scheduler',
          'public.customer_membership_requests',
          'trainer_id',
          'INSERT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin',
          'public.customer_membership_requests',
          'trainer_id',
          'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_user_admin',
          'public.customer_membership_requests',
          'trainer_id',
          'INSERT'
        ) THEN
        RAISE EXCEPTION
          'Membership request trainer ACL or ownership is broader than expected';
      END IF;
    END;
    $verify$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error(
    'This migration is forward-only because requests may now contain trainer assignments.',
  );
};
