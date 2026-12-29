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
          'Customer registration rate-limit migration must run as gymnasium_owner';
      END IF;
    END;
    $preflight$;

    CREATE TABLE public.customer_portal_registration_attempts (
      fingerprint bytea PRIMARY KEY,
      attempted_at timestamptz[] NOT NULL DEFAULT ARRAY[]::timestamptz[],
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT customer_portal_registration_fingerprint_len_ck
        CHECK (octet_length(fingerprint) = 32),
      CONSTRAINT customer_portal_registration_attempts_limit_ck
        CHECK (cardinality(attempted_at) <= 5),
      CONSTRAINT customer_portal_registration_attempts_no_null_ck
        CHECK (
          array_position(attempted_at, NULL::timestamptz) IS NULL
        )
    );

    CREATE FUNCTION
      public.consume_customer_portal_registration_attempt(p_fingerprint bytea)
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_now timestamptz := pg_catalog.clock_timestamp();
      v_attempts timestamptz[];
    BEGIN
      IF p_fingerprint IS NULL
        OR pg_catalog.octet_length(p_fingerprint) <> 32 THEN
        RAISE EXCEPTION 'Invalid registration rate-limit fingerprint'
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.customer_portal_registration_attempts (
        fingerprint
      )
      VALUES (p_fingerprint)
      ON CONFLICT (fingerprint) DO NOTHING;

      SELECT attempt_row.attempted_at
      INTO v_attempts
      FROM public.customer_portal_registration_attempts AS attempt_row
      WHERE attempt_row.fingerprint = p_fingerprint
      FOR UPDATE;

      SELECT COALESCE(
        pg_catalog.array_agg(recent_attempt.attempted_at
          ORDER BY recent_attempt.attempted_at),
        ARRAY[]::timestamptz[]
      )
      INTO v_attempts
      FROM pg_catalog.unnest(v_attempts) AS recent_attempt(attempted_at)
      WHERE recent_attempt.attempted_at
        > v_now - interval '15 minutes';

      IF pg_catalog.cardinality(v_attempts) >= 5 THEN
        UPDATE public.customer_portal_registration_attempts
        SET attempted_at = v_attempts,
            updated_at = v_now
        WHERE fingerprint = p_fingerprint;
        RETURN FALSE;
      END IF;

      UPDATE public.customer_portal_registration_attempts
      SET attempted_at = pg_catalog.array_append(v_attempts, v_now),
          updated_at = v_now
      WHERE fingerprint = p_fingerprint;

      RETURN TRUE;
    END;
    $function$;

    ALTER TABLE public.customer_portal_registration_attempts
      OWNER TO gymnasium_owner;
    ALTER FUNCTION
      public.consume_customer_portal_registration_attempt(bytea)
      OWNER TO gymnasium_owner;

    REVOKE ALL ON TABLE public.customer_portal_registration_attempts
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION
      public.consume_customer_portal_registration_attempt(bytea)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.consume_customer_portal_registration_attempt(bytea)
      TO gymnasium_app;
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('This migration is forward-only');
};
