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
          WHERE relation.oid = 'public.users'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.customers'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(routine.proowner)
          FROM pg_catalog.pg_proc routine
          WHERE routine.oid =
            'public.hard_delete_customer_account(uuid,uuid)'::regprocedure
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'TRUNCATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'TRUNCATE'
        )
        OR (
          SELECT role.rolsuper
          FROM pg_catalog.pg_roles role
          WHERE role.rolname = 'gymnasium_app'
        ) THEN
        RAISE EXCEPTION
          'Customer dummy protection requires owner-controlled tables and an isolated non-superuser API role';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.users
      ADD COLUMN is_protected_dummy BOOLEAN;

    GRANT SELECT (is_protected_dummy)
      ON TABLE public.users TO gymnasium_app;

    CREATE OR REPLACE FUNCTION public.hard_delete_customer_account(
      p_user_id uuid,
      p_actor_id uuid
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      actor_role text;
      actor_is_active boolean;
      actor_location_id uuid;
      target_role text;
      target_location_id uuid;
      target_is_protected_dummy boolean;
      profile_id uuid;
    BEGIN
      SELECT actor.role, actor.is_active, actor.gym_location_id
      INTO actor_role, actor_is_active, actor_location_id
      FROM public.users actor
      WHERE actor.id = p_actor_id;

      IF NOT FOUND OR NOT actor_is_active
        OR actor_role NOT IN ('admin', 'spv') THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P2004',
          MESSAGE = 'An active Admin or SPV account is required';
      END IF;

      SELECT target.role, target.gym_location_id,
        target.is_protected_dummy
      INTO target_role, target_location_id, target_is_protected_dummy
      FROM public.users target
      WHERE target.id = p_user_id
      FOR UPDATE;

      IF NOT FOUND OR target_role <> 'customer'
        OR (
          actor_role = 'spv'
          AND (
            actor_location_id IS NULL
            OR target_location_id IS DISTINCT FROM actor_location_id
          )
        ) THEN
        RETURN NULL;
      END IF;

      IF target_is_protected_dummy IS TRUE THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P2005',
          MESSAGE = 'Core dummy Customer accounts are protected';
      END IF;

      SELECT customer.id
      INTO profile_id
      FROM public.customers customer
      WHERE customer.user_id = p_user_id
      FOR UPDATE;

      BEGIN
        IF profile_id IS NOT NULL THEN
          PERFORM pg_catalog.set_config(
            'app.customer_hard_delete_id', profile_id::text, TRUE
          );
          DELETE FROM public.customers
          WHERE id = profile_id;
          PERFORM pg_catalog.set_config(
            'app.customer_hard_delete_id', '', TRUE
          );
        END IF;

        DELETE FROM public.users
        WHERE id = p_user_id AND role = 'customer';
      EXCEPTION
        WHEN foreign_key_violation OR restrict_violation THEN
          RAISE EXCEPTION USING
            ERRCODE = 'P2003',
            MESSAGE = 'Customer account has retained operational or audit history';
      END;

      RETURN p_user_id;
    END;
    $function$;

    ALTER FUNCTION public.hard_delete_customer_account(uuid, uuid)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.hard_delete_customer_account(uuid, uuid)
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
        gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.hard_delete_customer_account(uuid, uuid)
      TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.users'::regclass
        ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(routine.proowner)
          FROM pg_catalog.pg_proc routine
          WHERE routine.oid =
            'public.hard_delete_customer_account(uuid,uuid)'::regprocedure
        ) <> 'gymnasium_owner'
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.users', 'is_protected_dummy', 'SELECT'
        )
        OR pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.users', 'is_protected_dummy', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'TRUNCATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'TRUNCATE'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.hard_delete_customer_account(uuid,uuid)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_scheduler',
          'public.hard_delete_customer_account(uuid,uuid)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.hard_delete_customer_account(uuid,uuid)',
          'EXECUTE'
        )
        OR (
          SELECT role.rolsuper
          FROM pg_catalog.pg_roles role
          WHERE role.rolname = 'gymnasium_app'
        ) THEN
        RAISE EXCEPTION
          'Customer dummy protection ACL verification failed';
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Customer dummy protection is forward-only.');
};
