/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.users'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_user_admin', 'public.users', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'DELETE'
        ) THEN
        RAISE EXCEPTION
          'Hard delete must use the owner-controlled function without runtime table DELETE grants';
      END IF;
    END;
    $preflight$;

    CREATE FUNCTION public.protect_last_active_admin()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      lock_admin_change boolean := FALSE;
      removes_active_admin boolean := FALSE;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        lock_admin_change := NEW.role = 'admin' AND NEW.is_active;
      ELSIF TG_OP = 'UPDATE' THEN
        lock_admin_change :=
          (OLD.role = 'admin' AND OLD.is_active)
          OR (NEW.role = 'admin' AND NEW.is_active);
        removes_active_admin :=
          OLD.role = 'admin'
          AND OLD.is_active
          AND (NEW.role <> 'admin' OR NOT NEW.is_active);
      ELSE
        lock_admin_change := OLD.role = 'admin' AND OLD.is_active;
        removes_active_admin := lock_admin_change;
      END IF;

      IF lock_admin_change THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(183549, 1);
      END IF;

      IF removes_active_admin THEN
        IF NOT EXISTS (
          SELECT 1
          FROM public.users other_admin
          WHERE other_admin.role = 'admin'
            AND other_admin.is_active
            AND other_admin.id <> OLD.id
        ) THEN
          RAISE EXCEPTION USING
            ERRCODE = 'P1002',
            MESSAGE = 'Cannot remove the only active Admin account';
        END IF;
      END IF;

      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END;
    $function$;

    ALTER FUNCTION public.protect_last_active_admin()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.protect_last_active_admin()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;

    CREATE TRIGGER users_protect_last_active_admin_insert_delete
      BEFORE INSERT OR DELETE ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.protect_last_active_admin();
    CREATE TRIGGER users_protect_last_active_admin_update
      BEFORE UPDATE OF role, is_active ON public.users
      FOR EACH ROW EXECUTE FUNCTION public.protect_last_active_admin();

    CREATE FUNCTION public.hard_delete_internal_user(
      p_user_id uuid,
      p_actor_id uuid
    )
    RETURNS uuid
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      target_role text;
      target_is_active boolean;
    BEGIN
      IF p_user_id = p_actor_id THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P1001',
          MESSAGE = 'Cannot permanently delete the account currently in use';
      END IF;

      PERFORM pg_catalog.pg_advisory_xact_lock(183549, 1);

      PERFORM 1
      FROM public.users actor
      WHERE actor.id = p_actor_id
        AND actor.role = 'admin'
        AND actor.is_active
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P1004',
          MESSAGE = 'An active Admin account is required';
      END IF;

      SELECT target.role, target.is_active
      INTO target_role, target_is_active
      FROM public.users target
      WHERE target.id = p_user_id
      FOR UPDATE;

      IF NOT FOUND OR target_role NOT IN ('admin', 'spv', 'staff') THEN
        RETURN NULL;
      END IF;

      IF target_role = 'admin' AND target_is_active AND NOT EXISTS (
        SELECT 1
        FROM public.users other_admin
        WHERE other_admin.role = 'admin'
          AND other_admin.is_active
          AND other_admin.id <> p_user_id
      ) THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P1002',
          MESSAGE = 'Cannot remove the only active Admin account';
      END IF;

      BEGIN
        DELETE FROM public.users
        WHERE id = p_user_id;
      EXCEPTION WHEN foreign_key_violation THEN
        RAISE EXCEPTION USING
          ERRCODE = 'P1003',
          MESSAGE = 'Account is referenced by retained operational or audit history';
      END;

      RETURN p_user_id;
    END;
    $function$;

    ALTER FUNCTION public.hard_delete_internal_user(uuid, uuid)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.hard_delete_internal_user(uuid, uuid)
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.hard_delete_internal_user(uuid, uuid)
      TO gymnasium_user_admin;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_user_admin', 'public.users', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.users', 'DELETE'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.hard_delete_internal_user(uuid,uuid)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.hard_delete_internal_user(uuid,uuid)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_scheduler',
          'public.hard_delete_internal_user(uuid,uuid)',
          'EXECUTE'
        ) THEN
        RAISE EXCEPTION
          'Hard-delete function ACL is incomplete or grants broader access than intended';
      END IF;
    END;
    $verify_acl$;
  `);
};

export const down = () => {
  throw new Error('Hard-delete and last-Admin protections are forward-only.');
};
