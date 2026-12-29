/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      v_table_oid oid;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Unused email verification token cleanup must run as gymnasium_owner';
      END IF;

      v_table_oid := pg_catalog.to_regclass(
        'public.customer_email_verification_tokens'
      );
      IF v_table_oid IS NULL THEN
        RAISE EXCEPTION
          'Expected unused email verification token table is missing';
      END IF;

      IF pg_catalog.pg_get_userbyid(
        (SELECT relowner FROM pg_catalog.pg_class WHERE oid = v_table_oid)
      ) <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Email verification token table ownership is unexpected';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.customer_email_verification_tokens
      ) THEN
        RAISE EXCEPTION
          'Email verification token table is not empty; refusing to drop it';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_constraint
        WHERE contype = 'f'
          AND confrelid = v_table_oid
      ) OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_trigger
        WHERE tgrelid = v_table_oid
          AND NOT tgisinternal
      ) OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_depend
        WHERE refclassid = 'pg_catalog.pg_class'::regclass
          AND refobjid = v_table_oid
          AND classid = 'pg_catalog.pg_rewrite'::regclass
      ) OR EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc
        WHERE prosrc ILIKE '%customer_email_verification_tokens%'
      ) THEN
        RAISE EXCEPTION
          'Email verification token table has dependent database objects';
      END IF;

      IF pg_catalog.has_table_privilege(
        'gymnasium_app', v_table_oid, 'SELECT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', v_table_oid, 'INSERT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', v_table_oid, 'UPDATE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_app', v_table_oid, 'DELETE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_scheduler', v_table_oid, 'SELECT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_scheduler', v_table_oid, 'INSERT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_scheduler', v_table_oid, 'UPDATE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_scheduler', v_table_oid, 'DELETE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_user_admin', v_table_oid, 'SELECT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_user_admin', v_table_oid, 'INSERT'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_user_admin', v_table_oid, 'UPDATE'
      ) OR pg_catalog.has_table_privilege(
        'gymnasium_user_admin', v_table_oid, 'DELETE'
      ) THEN
        RAISE EXCEPTION
          'Runtime roles have access to the email verification token table';
      END IF;
    END;
    $preflight$;

    DROP TABLE public.customer_email_verification_tokens;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    CREATE TABLE public.customer_email_verification_tokens (
      user_id uuid PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,
      token_hash char(64) NOT NULL UNIQUE,
      expires_at timestamptz NOT NULL,
      last_sent_at timestamptz NOT NULL,
      send_window_started_at timestamptz NOT NULL,
      send_count integer NOT NULL DEFAULT 1,
      consumed_at timestamptz,
      CONSTRAINT customer_email_verification_send_count_check
        CHECK (send_count >= 1)
    );
  `);
};
