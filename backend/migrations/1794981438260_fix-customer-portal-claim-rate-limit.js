/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      function_oid oid := pg_catalog.to_regprocedure(
        'public.claim_customer_portal_link_code(uuid,smallint[],bytea[])'
      );
      function_owner oid;
      function_is_security_definer boolean;
      function_settings text[];
      function_acl aclitem[];
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer portal claim rate-limit migration must run as gymnasium_owner';
      END IF;

      IF function_oid IS NULL THEN
        RAISE EXCEPTION
          'Customer portal claim function is missing';
      END IF;

      SELECT function_row.proowner,
             function_row.prosecdef,
             function_row.proconfig,
             function_row.proacl
      INTO function_owner,
           function_is_security_definer,
           function_settings,
           function_acl
      FROM pg_catalog.pg_proc AS function_row
      WHERE function_row.oid = function_oid;

      IF function_owner <> (
           SELECT role_row.oid
           FROM pg_catalog.pg_roles AS role_row
           WHERE role_row.rolname = 'gymnasium_owner'
         )
        OR NOT function_is_security_definer
        OR NOT COALESCE(
          function_settings
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[],
          FALSE
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app', function_oid, 'EXECUTE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(
            COALESCE(
              function_acl,
              pg_catalog.acldefault('f', function_owner)
            )
          ) AS function_grant
          WHERE function_grant.privilege_type = 'EXECUTE'
            AND function_grant.grantee NOT IN (
              function_owner,
              (
                SELECT role_row.oid
                FROM pg_catalog.pg_roles AS role_row
                WHERE role_row.rolname = 'gymnasium_app'
              )
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles AS runtime_role
          WHERE runtime_role.rolcanlogin
            AND NOT runtime_role.rolsuper
            AND runtime_role.rolname NOT IN (
              'gymnasium_owner', 'gymnasium_app'
            )
            AND pg_catalog.has_function_privilege(
              runtime_role.rolname, function_oid, 'EXECUTE'
            )
        ) THEN
        RAISE EXCEPTION
          'Customer portal claim function ownership or EXECUTE ACL precondition failed';
      END IF;
    END;
    $preflight$;

    CREATE OR REPLACE FUNCTION public.claim_customer_portal_link_code(
      p_claimant_user_id uuid,
      p_key_versions smallint[],
      p_code_hmacs bytea[]
    )
    RETURNS TABLE (
      result text,
      linked_customer_id uuid,
      retry_after timestamptz
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_now timestamptz := pg_catalog.clock_timestamp();
      v_failed_at timestamptz[];
      v_retry_after timestamptz;
      v_code_ids uuid[];
      v_customer_ids uuid[];
      v_code_id uuid;
      v_customer_id uuid;
      v_customer_user_id uuid;
      v_code_key_version smallint;
      v_code_hmac bytea;
      v_code_expires_at timestamptz;
      v_code_consumed_at timestamptz;
      v_code_revoked_at timestamptz;
      v_invalid boolean := FALSE;
    BEGIN
      IF p_key_versions IS NULL
        OR p_code_hmacs IS NULL
        OR pg_catalog.cardinality(p_key_versions) = 0
        OR pg_catalog.cardinality(p_key_versions)
          <> pg_catalog.cardinality(p_code_hmacs) THEN
        RAISE EXCEPTION 'Invalid HMAC candidate set'
          USING ERRCODE = '22023';
      END IF;

      LOCK TABLE public.customer_portal_link_hmac_key_versions
        IN SHARE MODE;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.unnest(p_key_versions, p_code_hmacs)
          AS supplied(key_version, code_hmac)
        LEFT JOIN public.customer_portal_link_hmac_key_versions AS key_rows
          ON key_rows.key_version = supplied.key_version
        WHERE key_rows.key_version IS NULL
          OR NOT key_rows.can_verify
          OR supplied.code_hmac IS NULL
          OR pg_catalog.octet_length(supplied.code_hmac) <> 32
      ) OR (
        SELECT pg_catalog.count(DISTINCT supplied.key_version)
        FROM pg_catalog.unnest(p_key_versions, p_code_hmacs)
          AS supplied(key_version, code_hmac)
      ) <> pg_catalog.cardinality(p_key_versions)
      OR pg_catalog.cardinality(p_key_versions) <> (
        SELECT pg_catalog.count(*)
        FROM public.customer_portal_link_hmac_key_versions AS key_rows
        WHERE key_rows.can_verify
      ) THEN
        RAISE EXCEPTION 'HMAC candidate set does not match verification policy'
          USING ERRCODE = '55000';
      END IF;

      PERFORM 1
      FROM public.users AS claimant
      WHERE claimant.id = p_claimant_user_id
        AND claimant.role = 'customer'
        AND claimant.is_active
      FOR UPDATE;

      IF NOT FOUND THEN
        RETURN QUERY
        SELECT 'account_ineligible'::text, NULL::uuid, NULL::timestamptz;
        RETURN;
      END IF;

      INSERT INTO public.customer_portal_link_claim_attempts (user_id)
      VALUES (p_claimant_user_id)
      ON CONFLICT (user_id) DO NOTHING;

      SELECT attempts.failed_at
      INTO v_failed_at
      FROM public.customer_portal_link_claim_attempts AS attempts
      WHERE attempts.user_id = p_claimant_user_id
      FOR UPDATE;

      SELECT COALESCE(
        pg_catalog.array_agg(recent.attempted_at ORDER BY recent.attempted_at),
        ARRAY[]::timestamptz[]
      )
      INTO v_failed_at
      FROM pg_catalog.unnest(v_failed_at) AS recent(attempted_at)
      WHERE recent.attempted_at > v_now - interval '15 minutes';

      UPDATE public.customer_portal_link_claim_attempts AS attempts
      SET failed_at = v_failed_at,
          updated_at = v_now
      WHERE attempts.user_id = p_claimant_user_id;

      IF pg_catalog.cardinality(v_failed_at) >= 5 THEN
        SELECT pg_catalog.min(recent.attempted_at) + interval '15 minutes'
        INTO v_retry_after
        FROM pg_catalog.unnest(v_failed_at) AS recent(attempted_at);

        RETURN QUERY
        SELECT 'rate_limited'::text, NULL::uuid, v_retry_after;
        RETURN;
      END IF;

      SELECT
        pg_catalog.array_agg(code_row.id ORDER BY code_row.id),
        pg_catalog.array_agg(code_row.customer_id ORDER BY code_row.id)
      INTO v_code_ids, v_customer_ids
      FROM public.customer_portal_link_codes AS code_row
      JOIN pg_catalog.unnest(p_key_versions, p_code_hmacs)
        AS supplied(key_version, code_hmac)
        ON supplied.key_version = code_row.key_version
        AND supplied.code_hmac = code_row.code_hmac;

      IF COALESCE(pg_catalog.cardinality(v_code_ids), 0) <> 1 THEN
        v_invalid := TRUE;
      ELSE
        v_code_id := v_code_ids[1];
        v_customer_id := v_customer_ids[1];

        SELECT customer.user_id
        INTO v_customer_user_id
        FROM public.customers AS customer
        WHERE customer.id = v_customer_id
        FOR UPDATE;

        IF NOT FOUND THEN
          v_invalid := TRUE;
        ELSE
          SELECT
            code_row.key_version,
            code_row.code_hmac,
            code_row.expires_at,
            code_row.consumed_at,
            code_row.revoked_at
          INTO
            v_code_key_version,
            v_code_hmac,
            v_code_expires_at,
            v_code_consumed_at,
            v_code_revoked_at
          FROM public.customer_portal_link_codes AS code_row
          WHERE code_row.id = v_code_id
            AND code_row.customer_id = v_customer_id
          FOR UPDATE;

          IF NOT FOUND
            OR v_code_expires_at <= v_now
            OR v_code_consumed_at IS NOT NULL
            OR v_code_revoked_at IS NOT NULL
            OR NOT EXISTS (
              SELECT 1
              FROM pg_catalog.unnest(p_key_versions, p_code_hmacs)
                AS supplied(key_version, code_hmac)
              WHERE supplied.key_version = v_code_key_version
                AND supplied.code_hmac = v_code_hmac
            )
            OR v_customer_user_id IS NOT NULL
            OR EXISTS (
              SELECT 1
              FROM public.customers AS other_customer
              WHERE other_customer.user_id = p_claimant_user_id
            ) THEN
            v_invalid := TRUE;
          END IF;
        END IF;
      END IF;

      IF v_invalid THEN
        v_failed_at := pg_catalog.array_append(v_failed_at, v_now);

        UPDATE public.customer_portal_link_claim_attempts AS attempts
        SET failed_at = v_failed_at,
            updated_at = v_now
        WHERE attempts.user_id = p_claimant_user_id;

        RETURN QUERY
        SELECT 'invalid_code'::text, NULL::uuid, NULL::timestamptz;
        RETURN;
      END IF;

      UPDATE public.customers AS customer
      SET user_id = p_claimant_user_id
      WHERE customer.id = v_customer_id
        AND customer.user_id IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer link changed during claim';
      END IF;

      UPDATE public.customer_portal_link_codes AS code_row
      SET consumed_by = p_claimant_user_id,
          consumed_at = v_now
      WHERE code_row.id = v_code_id
        AND code_row.consumed_at IS NULL
        AND code_row.revoked_at IS NULL;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer Linking code changed during claim';
      END IF;

      UPDATE public.customer_portal_link_claim_attempts AS attempts
      SET failed_at = ARRAY[]::timestamptz[],
          updated_at = v_now
      WHERE attempts.user_id = p_claimant_user_id;

      RETURN QUERY
      SELECT 'linked'::text, v_customer_id, NULL::timestamptz;
    END;
    $function$;

    DO $postflight$
    DECLARE
      function_oid oid := pg_catalog.to_regprocedure(
        'public.claim_customer_portal_link_code(uuid,smallint[],bytea[])'
      );
      function_owner oid;
      function_is_security_definer boolean;
      function_settings text[];
      function_acl aclitem[];
      function_source text;
    BEGIN
      SELECT function_row.proowner,
             function_row.prosecdef,
             function_row.proconfig,
             function_row.proacl,
             function_row.prosrc
      INTO function_owner,
           function_is_security_definer,
           function_settings,
           function_acl,
           function_source
      FROM pg_catalog.pg_proc AS function_row
      WHERE function_row.oid = function_oid;

      IF function_owner <> (
           SELECT role_row.oid
           FROM pg_catalog.pg_roles AS role_row
           WHERE role_row.rolname = 'gymnasium_owner'
         )
        OR NOT function_is_security_definer
        OR NOT COALESCE(
          function_settings
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[],
          FALSE
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app', function_oid, 'EXECUTE'
        )
        OR pg_catalog.strpos(
          function_source,
          'v_retry_after := v_failed_at[1] + interval ''15 minutes'''
        ) > 0
        OR pg_catalog.strpos(
          function_source,
          'SELECT ''invalid_code''::text, NULL::uuid, NULL::timestamptz'
        ) = 0
        OR pg_catalog.strpos(
          function_source,
          'IF pg_catalog.cardinality(v_failed_at) >= 5 THEN'
        ) = 0
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.aclexplode(
            COALESCE(
              function_acl,
              pg_catalog.acldefault('f', function_owner)
            )
          ) AS function_grant
          WHERE function_grant.privilege_type = 'EXECUTE'
            AND function_grant.grantee NOT IN (
              function_owner,
              (
                SELECT role_row.oid
                FROM pg_catalog.pg_roles AS role_row
                WHERE role_row.rolname = 'gymnasium_app'
              )
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles AS runtime_role
          WHERE runtime_role.rolcanlogin
            AND NOT runtime_role.rolsuper
            AND runtime_role.rolname NOT IN (
              'gymnasium_owner', 'gymnasium_app'
            )
            AND pg_catalog.has_function_privilege(
              runtime_role.rolname, function_oid, 'EXECUTE'
            )
        ) THEN
        RAISE EXCEPTION
          'Customer portal claim function postflight verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error(
    'Migration 8260 is forward-only; reverting would restore the incorrect rate-limit threshold',
  );
};
