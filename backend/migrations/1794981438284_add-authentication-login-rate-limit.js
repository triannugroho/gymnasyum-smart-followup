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
          'Authentication login rate-limit migration must run as gymnasium_owner';
      END IF;
    END;
    $preflight$;

    CREATE TABLE public.authentication_login_failures (
      fingerprint bytea PRIMARY KEY,
      failed_at timestamptz[] NOT NULL DEFAULT ARRAY[]::timestamptz[],
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT authentication_login_fingerprint_len_ck
        CHECK (octet_length(fingerprint) = 32),
      CONSTRAINT authentication_login_failures_limit_ck
        CHECK (cardinality(failed_at) <= 5),
      CONSTRAINT authentication_login_failures_no_null_ck
        CHECK (array_position(failed_at, NULL::timestamptz) IS NULL)
    );

    CREATE TABLE public.authentication_login_reservations (
      fingerprint bytea NOT NULL,
      attempt_id uuid NOT NULL,
      expires_at timestamptz NOT NULL,
      CONSTRAINT authentication_login_reservations_pkey
        PRIMARY KEY (fingerprint, attempt_id),
      CONSTRAINT authentication_login_reservations_fingerprint_len_ck
        CHECK (octet_length(fingerprint) = 32)
    );

    CREATE INDEX authentication_login_failures_updated_at_idx
      ON public.authentication_login_failures (updated_at);
    CREATE INDEX authentication_login_reservations_expires_at_idx
      ON public.authentication_login_reservations (expires_at);

    CREATE FUNCTION public.reserve_authentication_login_attempt(
      p_fingerprint bytea,
      p_attempt_id uuid
    )
    RETURNS boolean
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_now timestamptz := pg_catalog.clock_timestamp();
      v_failed_at timestamptz[];
      v_pending_count integer;
      v_inserted integer;
    BEGIN
      IF p_fingerprint IS NULL
        OR pg_catalog.octet_length(p_fingerprint) <> 32
        OR p_attempt_id IS NULL THEN
        RAISE EXCEPTION 'Invalid authentication rate-limit input'
          USING ERRCODE = '22023';
      END IF;

      DELETE FROM public.authentication_login_reservations
      WHERE expires_at <= v_now;

      DELETE FROM public.authentication_login_failures
      WHERE updated_at <= v_now - interval '1 day';

      INSERT INTO public.authentication_login_failures (fingerprint)
      VALUES (p_fingerprint)
      ON CONFLICT (fingerprint) DO NOTHING;

      SELECT failure_row.failed_at
      INTO v_failed_at
      FROM public.authentication_login_failures AS failure_row
      WHERE failure_row.fingerprint = p_fingerprint
      FOR UPDATE;

      SELECT COALESCE(
        pg_catalog.array_agg(recent_failure.failed_at
          ORDER BY recent_failure.failed_at),
        ARRAY[]::timestamptz[]
      )
      INTO v_failed_at
      FROM pg_catalog.unnest(v_failed_at) AS recent_failure(failed_at)
      WHERE recent_failure.failed_at > v_now - interval '15 minutes';

      UPDATE public.authentication_login_failures
      SET failed_at = v_failed_at,
          updated_at = v_now
      WHERE fingerprint = p_fingerprint;

      SELECT pg_catalog.count(*)::integer
      INTO v_pending_count
      FROM public.authentication_login_reservations AS reservation
      WHERE reservation.fingerprint = p_fingerprint;

      IF pg_catalog.cardinality(v_failed_at) + v_pending_count >= 5 THEN
        RETURN FALSE;
      END IF;

      INSERT INTO public.authentication_login_reservations (
        fingerprint, attempt_id, expires_at
      )
      VALUES (p_fingerprint, p_attempt_id, v_now + interval '5 minutes')
      ON CONFLICT (fingerprint, attempt_id) DO NOTHING;
      GET DIAGNOSTICS v_inserted = ROW_COUNT;

      RETURN v_inserted = 1;
    END;
    $function$;

    CREATE FUNCTION public.complete_authentication_login_attempt(
      p_fingerprint bytea,
      p_attempt_id uuid,
      p_outcome text
    )
    RETURNS void
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      v_now timestamptz := pg_catalog.clock_timestamp();
      v_failed_at timestamptz[];
    BEGIN
      IF p_fingerprint IS NULL
        OR pg_catalog.octet_length(p_fingerprint) <> 32
        OR p_attempt_id IS NULL
        OR p_outcome NOT IN ('failure', 'success', 'aborted') THEN
        RAISE EXCEPTION 'Invalid authentication rate-limit completion'
          USING ERRCODE = '22023';
      END IF;

      INSERT INTO public.authentication_login_failures (fingerprint)
      VALUES (p_fingerprint)
      ON CONFLICT (fingerprint) DO NOTHING;

      SELECT failure_row.failed_at
      INTO v_failed_at
      FROM public.authentication_login_failures AS failure_row
      WHERE failure_row.fingerprint = p_fingerprint
      FOR UPDATE;

      DELETE FROM public.authentication_login_reservations
      WHERE fingerprint = p_fingerprint
        AND attempt_id = p_attempt_id;

      IF p_outcome = 'success' THEN
        DELETE FROM public.authentication_login_failures
        WHERE fingerprint = p_fingerprint;
        RETURN;
      END IF;

      IF p_outcome = 'aborted' THEN
        RETURN;
      END IF;

      SELECT COALESCE(
        pg_catalog.array_agg(recent_failure.failed_at
          ORDER BY recent_failure.failed_at),
        ARRAY[]::timestamptz[]
      )
      INTO v_failed_at
      FROM pg_catalog.unnest(v_failed_at) AS recent_failure(failed_at)
      WHERE recent_failure.failed_at > v_now - interval '15 minutes';

      IF pg_catalog.cardinality(v_failed_at) < 5 THEN
        v_failed_at := pg_catalog.array_append(v_failed_at, v_now);
      END IF;

      UPDATE public.authentication_login_failures
      SET failed_at = v_failed_at,
          updated_at = v_now
      WHERE fingerprint = p_fingerprint;
    END;
    $function$;

    ALTER TABLE public.authentication_login_failures
      OWNER TO gymnasium_owner;
    ALTER TABLE public.authentication_login_reservations
      OWNER TO gymnasium_owner;
    ALTER FUNCTION
      public.reserve_authentication_login_attempt(bytea, uuid)
      OWNER TO gymnasium_owner;
    ALTER FUNCTION
      public.complete_authentication_login_attempt(bytea, uuid, text)
      OWNER TO gymnasium_owner;

    REVOKE ALL ON TABLE public.authentication_login_failures
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON TABLE public.authentication_login_reservations
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION
      public.reserve_authentication_login_attempt(bytea, uuid)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    REVOKE ALL ON FUNCTION
      public.complete_authentication_login_attempt(bytea, uuid, text)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.reserve_authentication_login_attempt(bytea, uuid)
      TO gymnasium_app;
    GRANT EXECUTE ON FUNCTION
      public.complete_authentication_login_attempt(bytea, uuid, text)
      TO gymnasium_app;

    DO $verify$
    BEGIN
      IF pg_catalog.pg_get_userbyid((
           SELECT relation.relowner
           FROM pg_catalog.pg_class AS relation
           JOIN pg_catalog.pg_namespace AS namespace
             ON namespace.oid = relation.relnamespace
           WHERE namespace.nspname = 'public'
             AND relation.relname = 'authentication_login_failures'
         )) <> 'gymnasium_owner'
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.authentication_login_failures', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.authentication_login_failures', 'INSERT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.authentication_login_reservations', 'SELECT'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.authentication_login_reservations', 'INSERT'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.reserve_authentication_login_attempt(bytea,uuid)',
          'EXECUTE'
        )
        OR NOT pg_catalog.has_function_privilege(
          'gymnasium_app',
          'public.complete_authentication_login_attempt(bytea,uuid,text)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_scheduler',
          'public.reserve_authentication_login_attempt(bytea,uuid)',
          'EXECUTE'
        )
        OR pg_catalog.has_function_privilege(
          'gymnasium_user_admin',
          'public.complete_authentication_login_attempt(bytea,uuid,text)',
          'EXECUTE'
        ) THEN
        RAISE EXCEPTION 'Authentication login rate-limit ACL verification failed';
      END IF;
    END;
    $verify$;
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('This migration is forward-only');
};
