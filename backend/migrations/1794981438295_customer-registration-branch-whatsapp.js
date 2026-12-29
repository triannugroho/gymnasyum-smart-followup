/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer branch registration migration must run as gymnasium_owner';
      END IF;
    END;
    $preflight$;

    CREATE FUNCTION public.register_customer_account(
      p_name text,
      p_email text,
      p_password_hash text,
      p_whatsapp_number text,
      p_gym_location_id uuid
    )
    RETURNS TABLE (user_id uuid, customer_id uuid)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      registered_user record;
      registered_customer_id uuid;
    BEGIN
      IF p_name IS NULL
        OR pg_catalog.btrim(p_name) = ''
        OR p_email IS NULL
        OR pg_catalog.btrim(p_email) = ''
        OR p_password_hash IS NULL
        OR p_whatsapp_number IS NULL
        OR p_gym_location_id IS NULL THEN
        RAISE EXCEPTION 'Customer registration fields are required'
          USING ERRCODE = '22023';
      END IF;

      PERFORM 1
      FROM public.gym_locations AS location
      WHERE location.id = p_gym_location_id
        AND location.status = 'active'
      FOR SHARE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Select an active Gymnasyum location'
          USING ERRCODE = '22023';
      END IF;

      SELECT account.id, account.name, account.email, account.role
      INTO registered_user
      FROM public.register_customer_user(
        p_name, p_email, p_password_hash, p_whatsapp_number
      ) AS account;

      PERFORM pg_catalog.set_config(
        'app.provenance_context',
        pg_catalog.jsonb_build_object(
          'source_type', 'operational_api',
          'actor_type', 'user',
          'actor_id', registered_user.id,
          'actor_role', 'customer',
          'correlation_id', pg_catalog.gen_random_uuid(),
          'provenance_contract_version', 2
        )::text,
        TRUE
      );

      UPDATE public.users
      SET gym_location_id = p_gym_location_id,
          updated_at = pg_catalog.clock_timestamp()
      WHERE id = registered_user.id
        AND role = 'customer';

      INSERT INTO public.customers (
        name, email, phone, user_id, status
      )
      VALUES (
        registered_user.name,
        registered_user.email,
        p_whatsapp_number,
        registered_user.id,
        'active'
      )
      RETURNING id INTO registered_customer_id;

      RETURN QUERY
      SELECT registered_user.id, registered_customer_id;
    END;
    $function$;

    ALTER FUNCTION
      public.register_customer_account(text, text, text, text, uuid)
      OWNER TO gymnasium_owner;

    REVOKE ALL ON FUNCTION
      public.register_customer_account(text, text, text, text)
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION
      public.register_customer_account(text, text, text, text, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.register_customer_account(text, text, text, text, uuid)
      TO gymnasium_app;

    COMMENT ON FUNCTION
      public.register_customer_account(text, text, text, text, uuid)
      IS 'Creates a Customer account and profile at the selected active location; the backend validates registration input.';

    CREATE FUNCTION public.set_customer_registration_location(
      p_user_id uuid,
      p_gym_location_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      actor_context jsonb := public.provenance_current_context();
    BEGIN
      IF actor_context ->> 'actor_type' IS DISTINCT FROM 'user'
        OR actor_context ->> 'actor_role' IS DISTINCT FROM 'customer'
        OR actor_context ->> 'actor_id' IS DISTINCT FROM p_user_id::text THEN
        RAISE EXCEPTION 'Customer registration location update is not authorized'
          USING ERRCODE = '42501';
      END IF;

      PERFORM 1
      FROM public.users AS account
      JOIN public.customers AS customer
        ON customer.user_id = account.id
        AND customer.status = 'active'
      JOIN public.customer_memberships AS membership
        ON membership.customer_id = customer.id
        AND membership.gym_location_id = p_gym_location_id
      JOIN public.gym_locations AS location
        ON location.id = membership.gym_location_id
        AND location.status = 'active'
      WHERE account.id = p_user_id
        AND account.role = 'customer'
        AND account.is_active
      FOR SHARE OF account, customer, membership, location;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected location does not match the linked Customer profile'
          USING ERRCODE = '22023';
      END IF;

      UPDATE public.users
      SET gym_location_id = p_gym_location_id,
          updated_at = pg_catalog.clock_timestamp()
      WHERE id = p_user_id
        AND role = 'customer'
        AND is_active;

      RETURN FOUND;
    END;
    $function$;

    ALTER FUNCTION public.set_customer_registration_location(uuid, uuid)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION
      public.set_customer_registration_location(uuid, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.set_customer_registration_location(uuid, uuid)
      TO gymnasium_app;

    CREATE FUNCTION public.update_customer_whatsapp(
      p_user_id uuid,
      p_whatsapp_number text
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      actor_context jsonb := public.provenance_current_context();
      updated_profiles integer;
    BEGIN
      IF actor_context ->> 'actor_type' IS DISTINCT FROM 'user'
        OR actor_context ->> 'actor_role' IS DISTINCT FROM 'customer'
        OR actor_context ->> 'actor_id' IS DISTINCT FROM p_user_id::text THEN
        RAISE EXCEPTION 'Customer WhatsApp update is not authorized'
          USING ERRCODE = '42501';
      END IF;

      IF p_whatsapp_number IS NULL
        OR p_whatsapp_number !~ '^[0-9]{8,15}$' THEN
        RAISE EXCEPTION 'WhatsApp number must contain 8 to 15 digits'
          USING ERRCODE = '22023';
      END IF;

      UPDATE public.users
      SET whatsapp_number = p_whatsapp_number,
          updated_at = pg_catalog.clock_timestamp()
      WHERE id = p_user_id
        AND role = 'customer'
        AND is_active;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active Customer account not found'
          USING ERRCODE = 'P0002';
      END IF;

      UPDATE public.customers
      SET phone = p_whatsapp_number,
          updated_at = pg_catalog.clock_timestamp()
      WHERE user_id = p_user_id
        AND status = 'active';

      GET DIAGNOSTICS updated_profiles = ROW_COUNT;
      IF updated_profiles = 0 THEN
        RAISE EXCEPTION 'Active Customer profile not found'
          USING ERRCODE = 'P0002';
      END IF;

      RETURN TRUE;
    END;
    $function$;

    ALTER FUNCTION public.update_customer_whatsapp(uuid, text)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.update_customer_whatsapp(uuid, text)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.update_customer_whatsapp(uuid, text)
      TO gymnasium_app;

    DO $verify_acl$
    BEGIN
      IF pg_catalog.has_function_privilege(
        'gymnasium_app',
        'public.register_customer_account(text,text,text,text)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_scheduler',
        'public.register_customer_account(text,text,text,text,uuid)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_user_admin',
        'public.register_customer_account(text,text,text,text,uuid)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_scheduler',
        'public.set_customer_registration_location(uuid,uuid)',
        'EXECUTE'
      ) OR pg_catalog.has_function_privilege(
        'gymnasium_user_admin',
        'public.update_customer_whatsapp(uuid,text)',
        'EXECUTE'
      ) THEN
        RAISE EXCEPTION 'Customer registration function ACL is broader than intended';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Customer branch registration and profile migration is forward-only');
};
