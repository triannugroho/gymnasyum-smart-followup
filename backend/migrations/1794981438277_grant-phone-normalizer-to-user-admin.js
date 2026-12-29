/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      normalizer_owner text;
      normalizer_volatility "char";
      normalizer_security_definer boolean;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(function_row.proowner),
        function_row.provolatile,
        function_row.prosecdef
      INTO normalizer_owner, normalizer_volatility,
        normalizer_security_definer
      FROM pg_catalog.pg_proc function_row
      WHERE function_row.oid =
        'public.normalize_customer_phone(text)'::regprocedure;

      IF current_user <> 'gymnasium_owner'
        OR normalizer_owner <> 'gymnasium_owner'
        OR normalizer_volatility <> 'i'
        OR normalizer_security_definer
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_scheduler',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_migrator',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_proc function_row
          CROSS JOIN LATERAL pg_catalog.aclexplode(
            COALESCE(
              function_row.proacl,
              pg_catalog.acldefault('f', function_row.proowner)
            )
          ) function_acl
          WHERE function_row.oid =
            'public.normalize_customer_phone(text)'::regprocedure
            AND function_acl.grantee = 0
            AND function_acl.privilege_type = 'EXECUTE'
        ) THEN
        RAISE EXCEPTION
          'Phone normalizer must remain an owner-owned immutable helper isolated from scheduler and PUBLIC';
      END IF;
    END;
    $preflight$;

    GRANT EXECUTE ON FUNCTION public.normalize_customer_phone(text)
      TO gymnasium_user_admin;

    DO $verify_acl$
    BEGIN
      IF NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_scheduler',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_migrator',
          'public.normalize_customer_phone(text)',
          'EXECUTE'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_proc function_row
          CROSS JOIN LATERAL pg_catalog.aclexplode(
            COALESCE(
              function_row.proacl,
              pg_catalog.acldefault('f', function_row.proowner)
            )
          ) function_acl
          WHERE function_row.oid =
            'public.normalize_customer_phone(text)'::regprocedure
            AND function_acl.grantee = 0
            AND function_acl.privilege_type = 'EXECUTE'
        ) THEN
        RAISE EXCEPTION
          'Phone normalizer EXECUTE must be limited to app and user_admin';
      END IF;
    END;
    $verify_acl$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('User-admin phone normalizer access is forward-only');
};
