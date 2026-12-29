/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE public.users
      ADD COLUMN auth_token_version integer NOT NULL DEFAULT 0,
      ADD CONSTRAINT users_auth_token_version_nonnegative_ck
        CHECK (auth_token_version >= 0);

    GRANT SELECT (auth_token_version)
      ON TABLE public.users TO gymnasium_app;

    CREATE FUNCTION public.deactivate_internal_user(p_user_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      UPDATE public.users
      SET is_active = FALSE,
          auth_token_version = auth_token_version + 1,
          updated_at = pg_catalog.clock_timestamp()
      WHERE id = p_user_id
        AND role IN ('admin', 'spv', 'staff')
        AND is_active = TRUE;

      IF NOT FOUND THEN
        RETURN FALSE;
      END IF;

      UPDATE public.sessions
      SET revoked_at = pg_catalog.clock_timestamp()
      WHERE user_id = p_user_id
        AND revoked_at IS NULL;

      RETURN TRUE;
    END;
    $function$;

    ALTER FUNCTION public.deactivate_internal_user(uuid)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.deactivate_internal_user(uuid)
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.deactivate_internal_user(uuid)
      TO gymnasium_user_admin;

    CREATE FUNCTION public.bump_customer_auth_token_version(p_user_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      UPDATE public.users
      SET auth_token_version = auth_token_version + 1
      WHERE id = p_user_id
        AND role = 'customer'
        AND is_active = FALSE;

      RETURN FOUND;
    END;
    $function$;

    ALTER FUNCTION public.bump_customer_auth_token_version(uuid)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.bump_customer_auth_token_version(uuid)
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.bump_customer_auth_token_version(uuid)
      TO gymnasium_app;
  `);
};

export const down = (pgm) => {
  pgm.sql(`
    DROP FUNCTION public.bump_customer_auth_token_version(uuid);
    DROP FUNCTION public.deactivate_internal_user(uuid);
    REVOKE SELECT (auth_token_version)
      ON TABLE public.users FROM gymnasium_app;
    ALTER TABLE public.users
      DROP CONSTRAINT users_auth_token_version_nonnegative_ck,
      DROP COLUMN auth_token_version;
  `);
};
