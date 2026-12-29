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
      function_source text;
      function_source_flat text;
      old_unnest text :=
        'pg_catalog.unnest(p_key_versions, p_code_hmacs)';
      paired_unnest text :=
        'ROWS FROM (pg_catalog.unnest(p_key_versions), pg_catalog.unnest(p_code_hmacs))';
      function_definition text;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer portal claim array-pairing migration must run as gymnasium_owner';
      END IF;

      IF function_oid IS NULL THEN
        RAISE EXCEPTION
          'Customer portal claim function is missing';
      END IF;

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
        OR pg_catalog.strpos(
          function_source,
          'pg_catalog.cardinality(p_key_versions)'
        ) = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'cardinality(p_key_versions) <> pg_catalog.cardinality(p_code_hmacs)'
        ) = 0 THEN
        RAISE EXCEPTION
          'Customer portal claim function signature, implementation, or EXECUTE ACL precondition failed';
      END IF;

      function_definition := pg_catalog.pg_get_functiondef(function_oid);
      function_definition := pg_catalog.replace(
        function_definition,
        old_unnest,
        paired_unnest
      );
      EXECUTE function_definition;
    END;
    $preflight$;

    ALTER FUNCTION public.claim_customer_portal_link_code(
      uuid, smallint[], bytea[]
    ) OWNER TO gymnasium_owner;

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
      function_source_flat text;
      old_unnest text :=
        'pg_catalog.unnest(p_key_versions, p_code_hmacs)';
      paired_unnest text :=
        'ROWS FROM (pg_catalog.unnest(p_key_versions), pg_catalog.unnest(p_code_hmacs))';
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
        OR NOT COALESCE(
          function_settings
            @> ARRAY['search_path=pg_catalog, public, pg_temp']::text[],
          FALSE
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app', function_oid, 'EXECUTE'
        )
        OR (
          pg_catalog.length(function_source)
          - pg_catalog.length(
            pg_catalog.replace(function_source, paired_unnest, '')
          )
        ) <> pg_catalog.length(paired_unnest) * 4
        OR pg_catalog.strpos(function_source, old_unnest) > 0
        OR pg_catalog.strpos(
          function_source,
          'pg_catalog.cardinality(p_key_versions)'
        ) = 0
        OR pg_catalog.strpos(
          function_source_flat,
          'cardinality(p_key_versions) <> pg_catalog.cardinality(p_code_hmacs)'
        ) = 0
        OR pg_catalog.strpos(
          function_source,
          'IF pg_catalog.cardinality(v_failed_at) >= 5 THEN'
        ) = 0
        OR pg_catalog.strpos(
          function_source,
          'SELECT ''invalid_code''::text, NULL::uuid, NULL::timestamptz'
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
          'Customer portal claim function array-pairing postflight verification failed';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error(
    'Migration 8261 is forward-only; reverting would restore invalid multi-array unnest calls',
  );
};
