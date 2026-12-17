/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner'
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.deactivate_internal_user(uuid)',
          'EXECUTE'
        ) THEN
        RAISE EXCEPTION
          'Admin mutation lock update requires the owner-managed deactivation function';
      END IF;
    END;
    $preflight$;

    CREATE OR REPLACE FUNCTION public.deactivate_internal_user(p_user_id uuid)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      PERFORM pg_catalog.pg_advisory_xact_lock(183549, 1);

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

    DO $verify_function$
    DECLARE
      function_definition text;
    BEGIN
      SELECT pg_catalog.pg_get_functiondef(function_row.oid)
      INTO function_definition
      FROM pg_catalog.pg_proc function_row
      JOIN pg_catalog.pg_namespace namespace
        ON namespace.oid = function_row.pronamespace
      WHERE namespace.nspname = 'public'
        AND function_row.proname = 'deactivate_internal_user'
        AND pg_catalog.pg_get_function_identity_arguments(function_row.oid)
          = 'p_user_id uuid';

      IF function_definition IS NULL
        OR function_definition NOT LIKE '%pg_advisory_xact_lock(183549, 1)%'
        OR pg_catalog.pg_get_userbyid((
          SELECT function_row.proowner
          FROM pg_catalog.pg_proc function_row
          JOIN pg_catalog.pg_namespace namespace
            ON namespace.oid = function_row.pronamespace
          WHERE namespace.nspname = 'public'
            AND function_row.proname = 'deactivate_internal_user'
            AND pg_catalog.pg_get_function_identity_arguments(function_row.oid)
              = 'p_user_id uuid'
        )) <> 'gymnasium_owner'
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.deactivate_internal_user(uuid)',
          'EXECUTE'
        ) THEN
        RAISE EXCEPTION
          'Deactivation function lock ordering or ACL verification failed';
      END IF;
    END;
    $verify_function$;
  `);
};

export const down = () => {
  throw new Error('Admin mutation lock ordering is forward-only.');
};
