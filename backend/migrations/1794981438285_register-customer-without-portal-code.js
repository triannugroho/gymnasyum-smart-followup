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
          'Self-service Customer registration migration must run as gymnasium_owner';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.customers
      ALTER COLUMN membership_package DROP NOT NULL,
      ALTER COLUMN membership_end DROP NOT NULL;

    CREATE FUNCTION public.register_customer_account(
      p_name text,
      p_email text,
      p_password_hash text,
      p_whatsapp_number text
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
        OR p_whatsapp_number IS NULL THEN
        RAISE EXCEPTION 'Customer registration fields are required'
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
          'provenance_contract_version', 2
        )::text,
        TRUE
      );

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

    ALTER FUNCTION public.register_customer_account(text, text, text, text)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION
      public.register_customer_account(text, text, text, text)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.register_customer_account(text, text, text, text)
      TO gymnasium_app;

    COMMENT ON FUNCTION
      public.register_customer_account(text, text, text, text)
      IS 'Creates a customer login and its unassigned active profile atomically; the verified backend is the identity trust boundary.';
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Self-service Customer registration is forward-only');
};
