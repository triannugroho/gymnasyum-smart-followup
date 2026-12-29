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
        'public.issue_customer_portal_link_code(uuid,uuid,smallint[],bytea[])'
      );
      function_owner oid;
      function_is_security_definer boolean;
      function_returns_set boolean;
      function_settings text[];
      function_acl aclitem[];
      function_source text;
      function_source_flat text;
      old_unnest text :=
        'pg_catalog.unnest(p_key_versions, p_code_hmacs)';
      paired_unnest text :=
        'ROWS FROM (pg_catalog.unnest(p_key_versions), pg_catalog.unnest(p_code_hmacs))';
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer portal issue array-pairing migration must run as gymnasium_owner';
      END IF;

      IF function_oid IS NULL THEN
        RAISE EXCEPTION
          'Customer portal issue function is missing';
      END IF;

      SELECT function_row.proowner,
             function_row.prosecdef,
             function_row.proretset,
             function_row.proconfig,
             function_row.proacl,
             function_row.prosrc
      INTO function_owner,
           function_is_security_definer,
           function_returns_set,
           function_settings,
           function_acl,
           function_source
      FROM pg_catalog.pg_proc AS function_row
      WHERE function_row.oid = function_oid;

      function_source_flat := pg_catalog.regexp_replace(
        function_source,
        '[[:space:]]+',
        ' ',
        'g'
      );

      IF function_owner <> (
           SELECT role_row.oid
           FROM pg_catalog.pg_roles AS role_row
           WHERE role_row.rolname = 'gymnasium_owner'
         )
        OR NOT function_is_security_definer
        OR NOT function_returns_set
        OR pg_catalog.pg_get_function_result(function_oid)
          <> 'TABLE(code_id uuid, expires_at timestamp with time zone, active_key_version smallint)'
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
        )
        OR (
          pg_catalog.length(function_source)
          - pg_catalog.length(
            pg_catalog.replace(function_source, old_unnest, '')
          )
        ) <> pg_catalog.length(old_unnest) * 4
        OR pg_catalog.strpos(function_source, paired_unnest) > 0
        OR pg_catalog.strpos(function_source_flat, 'p_key_versions IS NULL') = 0
        OR pg_catalog.strpos(function_source_flat, 'p_code_hmacs IS NULL') = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'pg_catalog.cardinality(p_key_versions) = 0'
        ) = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'pg_catalog.cardinality(p_key_versions) <> pg_catalog.cardinality(p_code_hmacs)'
        ) = 0
        OR pg_catalog.strpos(function_source, 'USING ERRCODE = ''22023''') = 0 THEN
        RAISE EXCEPTION
          'Customer portal issue function signature, implementation, or EXECUTE ACL precondition failed';
      END IF;
    END;
    $preflight$;

    CREATE OR REPLACE FUNCTION public.issue_customer_portal_link_code(
      p_customer_id uuid,
      p_issuer_user_id uuid,
      p_key_versions smallint[],
      p_code_hmacs bytea[]
    )
    RETURNS TABLE (
      code_id uuid,
      expires_at timestamptz,
      active_key_version smallint
    )
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_now timestamptz := pg_catalog.clock_timestamp();
      v_location_id uuid;
      v_customer_user_id uuid;
      v_active_key_version smallint;
      v_active_code_hmac bytea;
      v_code_id uuid;
      v_expires_at timestamptz;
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
        FROM ROWS FROM (
          pg_catalog.unnest(p_key_versions),
          pg_catalog.unnest(p_code_hmacs)
        ) AS supplied(key_version, code_hmac)
        LEFT JOIN public.customer_portal_link_hmac_key_versions AS key_rows
          ON key_rows.key_version = supplied.key_version
        WHERE key_rows.key_version IS NULL
          OR NOT key_rows.can_verify
          OR supplied.code_hmac IS NULL
          OR pg_catalog.octet_length(supplied.code_hmac) <> 32
      ) OR (
        SELECT pg_catalog.count(DISTINCT supplied.key_version)
        FROM ROWS FROM (
          pg_catalog.unnest(p_key_versions),
          pg_catalog.unnest(p_code_hmacs)
        ) AS supplied(key_version, code_hmac)
      ) <> pg_catalog.cardinality(p_key_versions)
      OR pg_catalog.cardinality(p_key_versions) <> (
        SELECT pg_catalog.count(*)
        FROM public.customer_portal_link_hmac_key_versions AS key_rows
        WHERE key_rows.can_verify
      ) THEN
        RAISE EXCEPTION 'HMAC candidate set does not match verification policy'
          USING ERRCODE = '55000';
      END IF;

      SELECT key_rows.key_version
      INTO v_active_key_version
      FROM public.customer_portal_link_hmac_key_versions AS key_rows
      WHERE key_rows.can_issue AND key_rows.can_verify
      FOR SHARE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'No active Customer Linking HMAC key version'
          USING ERRCODE = '55000';
      END IF;

      SELECT supplied.code_hmac
      INTO v_active_code_hmac
      FROM ROWS FROM (
        pg_catalog.unnest(p_key_versions),
        pg_catalog.unnest(p_code_hmacs)
      ) AS supplied(key_version, code_hmac)
      WHERE supplied.key_version = v_active_key_version;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Active HMAC version is missing from candidate set'
          USING ERRCODE = '55000';
      END IF;

      SELECT issuer.gym_location_id
      INTO v_location_id
      FROM public.users AS issuer
      JOIN public.gym_locations AS location
        ON location.id = issuer.gym_location_id
        AND location.status = 'active'
      WHERE issuer.id = p_issuer_user_id
        AND issuer.role = 'spv'
        AND issuer.is_active
      FOR SHARE OF issuer, location;

      IF NOT FOUND OR v_location_id IS NULL THEN
        RAISE EXCEPTION 'Issuer is not an active SPV at an active location'
          USING ERRCODE = '42501';
      END IF;

      SELECT customer.user_id
      INTO v_customer_user_id
      FROM public.customers AS customer
      WHERE customer.id = p_customer_id
        AND EXISTS (
          SELECT 1
          FROM public.customer_memberships AS membership
          WHERE membership.customer_id = customer.id
            AND membership.gym_location_id = v_location_id
        )
      FOR UPDATE OF customer;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Customer is outside issuer location scope'
          USING ERRCODE = 'P0002';
      END IF;

      IF v_customer_user_id IS NOT NULL THEN
        RAISE EXCEPTION 'Customer is already linked'
          USING ERRCODE = '23505';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.customer_portal_link_codes AS existing_code
        JOIN ROWS FROM (
          pg_catalog.unnest(p_key_versions),
          pg_catalog.unnest(p_code_hmacs)
        ) AS supplied(key_version, code_hmac)
          ON supplied.key_version = existing_code.key_version
          AND supplied.code_hmac = existing_code.code_hmac
        WHERE existing_code.consumed_at IS NULL
          AND existing_code.revoked_at IS NULL
          AND existing_code.expires_at > v_now
      ) THEN
        RAISE EXCEPTION 'Generated Customer Linking code collision; regenerate'
          USING ERRCODE = '23505';
      END IF;

      UPDATE public.customer_portal_link_codes
      SET revoked_by = p_issuer_user_id,
          revoked_at = v_now
      WHERE customer_id = p_customer_id
        AND consumed_at IS NULL
        AND revoked_at IS NULL;

      INSERT INTO public.customer_portal_link_codes AS inserted_code (
        customer_id,
        code_hmac,
        key_version,
        issued_by,
        identity_verified_by,
        identity_verified_at,
        issued_at,
        expires_at
      )
      VALUES (
        p_customer_id,
        v_active_code_hmac,
        v_active_key_version,
        p_issuer_user_id,
        p_issuer_user_id,
        v_now,
        v_now,
        v_now + interval '15 minutes'
      )
      RETURNING inserted_code.id, inserted_code.expires_at
      INTO v_code_id, v_expires_at;

      RETURN QUERY
      SELECT v_code_id, v_expires_at, v_active_key_version;
    END;
    $function$;

    ALTER FUNCTION public.issue_customer_portal_link_code(
      uuid, uuid, smallint[], bytea[]
    ) OWNER TO gymnasium_owner;

    DO $postflight$
    DECLARE
      function_oid oid := pg_catalog.to_regprocedure(
        'public.issue_customer_portal_link_code(uuid,uuid,smallint[],bytea[])'
      );
      function_owner oid;
      function_is_security_definer boolean;
      function_returns_set boolean;
      function_settings text[];
      function_acl aclitem[];
      function_source text;
      function_source_flat text;
      old_unnest text :=
        'pg_catalog.unnest(p_key_versions, p_code_hmacs)';
      paired_unnest text :=
        'ROWS FROM ( pg_catalog.unnest(p_key_versions), pg_catalog.unnest(p_code_hmacs) )';
    BEGIN
      SELECT function_row.proowner,
             function_row.prosecdef,
             function_row.proretset,
             function_row.proconfig,
             function_row.proacl,
             function_row.prosrc
      INTO function_owner,
           function_is_security_definer,
           function_returns_set,
           function_settings,
           function_acl,
           function_source
      FROM pg_catalog.pg_proc AS function_row
      WHERE function_row.oid = function_oid;

      function_source_flat := pg_catalog.regexp_replace(
        function_source,
        '[[:space:]]+',
        ' ',
        'g'
      );

      IF function_owner <> (
           SELECT role_row.oid
           FROM pg_catalog.pg_roles AS role_row
           WHERE role_row.rolname = 'gymnasium_owner'
         )
        OR NOT function_is_security_definer
        OR NOT function_returns_set
        OR pg_catalog.pg_get_function_result(function_oid)
          <> 'TABLE(code_id uuid, expires_at timestamp with time zone, active_key_version smallint)'
        OR NOT COALESCE(
          function_settings
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[],
          FALSE
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app', function_oid, 'EXECUTE'
        )
        OR (
          pg_catalog.length(function_source_flat)
          - pg_catalog.length(
            pg_catalog.replace(function_source_flat, paired_unnest, '')
          )
        ) <> pg_catalog.length(paired_unnest) * 4
        OR pg_catalog.strpos(function_source, old_unnest) > 0
        OR pg_catalog.strpos(function_source_flat, 'p_key_versions IS NULL') = 0
        OR pg_catalog.strpos(function_source_flat, 'p_code_hmacs IS NULL') = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'pg_catalog.cardinality(p_key_versions) = 0'
        ) = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'pg_catalog.cardinality(p_key_versions) <> pg_catalog.cardinality(p_code_hmacs)'
        ) = 0
        OR pg_catalog.strpos(function_source, 'USING ERRCODE = ''22023''') = 0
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
          'Customer portal issue function array-pairing postflight verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error(
    'Migration 8262 is forward-only; reverting would restore invalid multi-array unnest calls',
  );
};
