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
        RAISE EXCEPTION 'Customer linking migration must run as gymnasium_owner';
      END IF;

      IF has_schema_privilege('gymnasium_app', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'gymnasium_app must not have CREATE on public';
      END IF;

      IF pg_catalog.pg_has_role(
        'gymnasium_app', 'gymnasium_owner', 'MEMBER'
      ) THEN
        RAISE EXCEPTION 'gymnasium_app must not be a member of gymnasium_owner';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_namespace AS schema_row
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(
            schema_row.nspacl,
            pg_catalog.acldefault('n', schema_row.nspowner)
          )
        ) AS schema_acl
        WHERE schema_row.nspname = 'public'
          AND schema_acl.grantee = 0
          AND schema_acl.privilege_type = 'CREATE'
      ) THEN
        RAISE EXCEPTION 'PUBLIC must not have CREATE on public';
      END IF;

    END;
    $preflight$;

    ALTER TABLE public.customers
      ADD COLUMN user_id uuid;

    ALTER TABLE public.customers
      ADD CONSTRAINT customers_user_id_fkey
      FOREIGN KEY (user_id)
      REFERENCES public.users(id)
      ON DELETE RESTRICT;

    ALTER TABLE public.customers
      ADD CONSTRAINT customers_user_id_key UNIQUE (user_id);

    CREATE TABLE public.customer_portal_link_hmac_key_versions (
      key_version smallint PRIMARY KEY CHECK (key_version > 0),
      can_issue boolean NOT NULL,
      can_verify boolean NOT NULL,
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT customer_portal_link_key_issue_implies_verify_ck
        CHECK (NOT can_issue OR can_verify)
    );

    CREATE UNIQUE INDEX customer_portal_link_one_issuing_key_uq
      ON public.customer_portal_link_hmac_key_versions (can_issue)
      WHERE can_issue;

    INSERT INTO public.customer_portal_link_hmac_key_versions
      (key_version, can_issue, can_verify)
    VALUES (1, TRUE, TRUE);

    CREATE TABLE public.customer_portal_link_codes (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      customer_id uuid NOT NULL
        REFERENCES public.customers(id) ON DELETE RESTRICT,
      code_hmac bytea NOT NULL,
      key_version smallint NOT NULL
        REFERENCES public.customer_portal_link_hmac_key_versions(key_version)
        ON DELETE RESTRICT,
      issued_by uuid NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
      identity_verified_by uuid NOT NULL
        REFERENCES public.users(id) ON DELETE RESTRICT,
      identity_verified_at timestamptz NOT NULL,
      issued_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_by uuid
        REFERENCES public.users(id) ON DELETE RESTRICT,
      consumed_at timestamptz,
      revoked_by uuid
        REFERENCES public.users(id) ON DELETE RESTRICT,
      revoked_at timestamptz,
      CONSTRAINT customer_portal_link_codes_digest_len_ck
        CHECK (octet_length(code_hmac) = 32),
      CONSTRAINT customer_portal_link_codes_expiry_ck
        CHECK (
          expires_at > issued_at
          AND expires_at <= issued_at + interval '15 minutes'
        ),
      CONSTRAINT customer_portal_link_codes_consumed_pair_ck
        CHECK ((consumed_at IS NULL) = (consumed_by IS NULL)),
      CONSTRAINT customer_portal_link_codes_revoked_pair_ck
        CHECK ((revoked_at IS NULL) = (revoked_by IS NULL)),
      CONSTRAINT customer_portal_link_codes_terminal_ck
        CHECK (consumed_at IS NULL OR revoked_at IS NULL)
    );

    CREATE UNIQUE INDEX customer_portal_link_codes_hmac_uq
      ON public.customer_portal_link_codes (key_version, code_hmac);

    CREATE UNIQUE INDEX customer_portal_link_codes_one_pending_per_customer_uq
      ON public.customer_portal_link_codes (customer_id)
      WHERE consumed_at IS NULL AND revoked_at IS NULL;

    CREATE FUNCTION public.prevent_customer_portal_link_key_retirement()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      IF OLD.can_verify
        AND NOT NEW.can_verify
        AND EXISTS (
          SELECT 1
          FROM public.customer_portal_link_codes AS code_row
          WHERE code_row.key_version = OLD.key_version
            AND code_row.consumed_at IS NULL
            AND code_row.revoked_at IS NULL
            AND code_row.expires_at > pg_catalog.clock_timestamp()
        ) THEN
        RAISE EXCEPTION
          'Cannot disable Customer Linking verification while unexpired, unrevoked codes exist'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER FUNCTION public.prevent_customer_portal_link_key_retirement()
      OWNER TO gymnasium_owner;

    REVOKE ALL ON FUNCTION
      public.prevent_customer_portal_link_key_retirement()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;

    CREATE TRIGGER customer_portal_link_key_verification_guard
      BEFORE UPDATE OF can_verify
      ON public.customer_portal_link_hmac_key_versions
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_customer_portal_link_key_retirement();

    CREATE TABLE public.customer_portal_link_claim_attempts (
      user_id uuid PRIMARY KEY
        REFERENCES public.users(id) ON DELETE CASCADE,
      failed_at timestamptz[] NOT NULL DEFAULT ARRAY[]::timestamptz[],
      updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      CONSTRAINT customer_portal_link_claim_attempts_limit_ck
        CHECK (cardinality(failed_at) <= 5),
      CONSTRAINT customer_portal_link_claim_attempts_no_null_ck
        CHECK (array_position(failed_at, NULL::timestamptz) IS NULL)
    );

    CREATE FUNCTION public.get_customer_portal_link_hmac_key_policy()
    RETURNS TABLE (
      key_version smallint,
      can_issue boolean,
      can_verify boolean
    )
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
      SELECT key_rows.key_version, key_rows.can_issue, key_rows.can_verify
      FROM public.customer_portal_link_hmac_key_versions AS key_rows
      WHERE key_rows.can_issue OR key_rows.can_verify
      ORDER BY key_rows.key_version;
    $function$;

    CREATE FUNCTION public.issue_customer_portal_link_code(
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
      FROM pg_catalog.unnest(p_key_versions, p_code_hmacs)
        AS supplied(key_version, code_hmac)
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
        JOIN pg_catalog.unnest(p_key_versions, p_code_hmacs)
          AS supplied(key_version, code_hmac)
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

    CREATE FUNCTION public.claim_customer_portal_link_code(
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

        IF pg_catalog.cardinality(v_failed_at) >= 5 THEN
          v_retry_after := v_failed_at[1] + interval '15 minutes';
          RETURN QUERY
          SELECT 'rate_limited'::text, NULL::uuid, v_retry_after;
        ELSE
          RETURN QUERY
          SELECT 'invalid_code'::text, NULL::uuid, NULL::timestamptz;
        END IF;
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

    ALTER FUNCTION public.get_customer_portal_link_hmac_key_policy()
      OWNER TO gymnasium_owner;
    ALTER FUNCTION public.issue_customer_portal_link_code(
      uuid, uuid, smallint[], bytea[]
    ) OWNER TO gymnasium_owner;
    ALTER FUNCTION public.claim_customer_portal_link_code(
      uuid, smallint[], bytea[]
    ) OWNER TO gymnasium_owner;

    REVOKE ALL ON TABLE
      public.customer_portal_link_hmac_key_versions,
      public.customer_portal_link_codes,
      public.customer_portal_link_claim_attempts
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;

    REVOKE ALL ON FUNCTION
      public.get_customer_portal_link_hmac_key_policy(),
      public.issue_customer_portal_link_code(uuid, uuid, smallint[], bytea[]),
      public.claim_customer_portal_link_code(uuid, smallint[], bytea[])
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml,
           gymnasium_user_admin, gymnasium_migrator;

    GRANT EXECUTE ON FUNCTION
      public.get_customer_portal_link_hmac_key_policy(),
      public.issue_customer_portal_link_code(uuid, uuid, smallint[], bytea[]),
      public.claim_customer_portal_link_code(uuid, smallint[], bytea[])
      TO gymnasium_app;

    COMMENT ON FUNCTION
      public.get_customer_portal_link_hmac_key_policy()
      IS 'Returns non-secret HMAC key-version policy only; key material must remain in the external runtime secret provider.';

    COMMENT ON FUNCTION
      public.issue_customer_portal_link_code(uuid, uuid, smallint[], bytea[])
      IS 'Trust boundary: p_issuer_user_id must come from a verified backend JWT. PostgreSQL does not independently validate JWTs. The provenance GUC is audit context, not independent authentication.';

    COMMENT ON FUNCTION
      public.claim_customer_portal_link_code(uuid, smallint[], bytea[])
      IS 'Trust boundary: p_claimant_user_id must come from a verified backend JWT. PostgreSQL does not independently validate JWTs. The provenance GUC is audit context, not independent authentication.';

    COMMENT ON FUNCTION
      public.prevent_customer_portal_link_key_retirement()
      IS 'Prevents disabling verification for a key version while any unexpired, unrevoked code still references it.';

    REVOKE INSERT, UPDATE ON TABLE public.customers
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
           gymnasium_ml, gymnasium_user_admin, gymnasium_migrator;

    DO $customer_column_write_acl$
    DECLARE
      customer_columns text;
    BEGIN
      SELECT pg_catalog.string_agg(
        pg_catalog.quote_ident(attribute.attname),
        ', ' ORDER BY attribute.attnum
      )
      INTO customer_columns
      FROM pg_catalog.pg_attribute AS attribute
      WHERE attribute.attrelid = 'public.customers'::pg_catalog.regclass
        AND attribute.attnum > 0
        AND NOT attribute.attisdropped;

      IF customer_columns IS NULL THEN
        RAISE EXCEPTION 'Could not enumerate customer columns for ACL hardening';
      END IF;

      EXECUTE pg_catalog.format(
        'REVOKE INSERT (%1$s), UPDATE (%1$s) ON TABLE public.customers '
          || 'FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml, '
          || 'gymnasium_user_admin, gymnasium_migrator',
        customer_columns
      );
    END;
    $customer_column_write_acl$;

    GRANT INSERT (
      name, email, phone, gender, address, notes, membership_package,
      membership_start, membership_end, contact_permission, pic_id,
      status, created_by, membership_package_id, membership_class_id
    ) ON TABLE public.customers TO gymnasium_app;

    GRANT UPDATE (
      name, email, phone, gender, address, updated_at, membership_package,
      contact_permission, pic_id, status
    ) ON TABLE public.customers TO gymnasium_app;

    DO $audit_allowlist$
    DECLARE
      function_definition text;
      old_customer_entry text :=
        $old_entry$('customers', 'customer_audit_events', 'id', 'customer_id', 'status,membership_package_id,membership_class_id,contact_permission,pic_id')$old_entry$;
      new_customer_entry text :=
        $new_entry$('customers', 'customer_audit_events', 'id', 'customer_id', 'status,membership_package_id,membership_class_id,contact_permission,pic_id,user_id')$new_entry$;
      old_trigger_definition text;
    BEGIN
      SELECT pg_catalog.pg_get_functiondef(
        'public.capture_entity_provenance_event()'::pg_catalog.regprocedure
      )
      INTO function_definition;

      IF function_definition IS NULL
        OR pg_catalog.length(function_definition)
        - pg_catalog.length(
          pg_catalog.replace(function_definition, old_customer_entry, '')
        ) <> pg_catalog.length(old_customer_entry) THEN
        RAISE EXCEPTION 'Audit function customer allowlist precondition failed';
      END IF;

      IF pg_catalog.strpos(function_definition, new_customer_entry) <> 0 THEN
        RAISE EXCEPTION 'Audit function customer allowlist is already modified';
      END IF;

      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO old_trigger_definition
      FROM pg_catalog.pg_trigger AS trigger_row
      JOIN pg_catalog.pg_class AS table_row
        ON table_row.oid = trigger_row.tgrelid
      JOIN pg_catalog.pg_namespace AS schema_row
        ON schema_row.oid = table_row.relnamespace
      WHERE schema_row.nspname = 'public'
        AND table_row.relname = 'customers'
        AND trigger_row.tgname = 'customers_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';

      IF NOT FOUND
        OR pg_catalog.strpos(
          old_trigger_definition,
          'status,membership_package_id,membership_class_id,contact_permission,pic_id'
        ) = 0 THEN
        RAISE EXCEPTION 'Customer audit trigger precondition failed';
      END IF;

      EXECUTE pg_catalog.replace(
        function_definition, old_customer_entry, new_customer_entry
      );

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = function_row.pronamespace
        WHERE schema_row.nspname = 'public'
          AND function_row.proname = 'capture_entity_provenance_event'
          AND function_row.prosecdef
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND function_row.proconfig @>
            ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
          AND pg_catalog.strpos(
            pg_catalog.pg_get_functiondef(function_row.oid),
            new_customer_entry
          ) > 0
      ) THEN
        RAISE EXCEPTION 'Hardened audit function verification failed';
      END IF;

      EXECUTE 'DROP TRIGGER customers_audit_after ON public.customers';
      EXECUTE $create_trigger$
        CREATE TRIGGER customers_audit_after
        AFTER INSERT OR UPDATE ON public.customers
        FOR EACH ROW
        EXECUTE FUNCTION public.capture_entity_provenance_event(
          'customer_audit_events',
          'id',
          'customer_id',
          'status,membership_package_id,membership_class_id,contact_permission,pic_id,user_id'
        )
      $create_trigger$;
    END;
    $audit_allowlist$;

    DO $postflight$
    DECLARE
      unexpected_customer_writers text;
    BEGIN
      -- LOGIN roles and named runtime roles are privilege principals.
      WITH runtime_principals(role_name) AS (
        SELECT role_row.rolname
        FROM pg_catalog.pg_roles AS role_row
        WHERE role_row.rolcanlogin
          AND NOT role_row.rolsuper
          AND role_row.rolname NOT IN (
            'gymnasium_owner', 'gymnasium_migrator'
          )
        UNION
        SELECT runtime_roles.role_name
        FROM (
          VALUES
            ('gymnasium_app'::name),
            ('gymnasium_scheduler'::name),
            ('gymnasium_user_admin'::name),
            ('gymnasium_ml'::name)
        ) AS runtime_roles(role_name)
      )
      SELECT pg_catalog.string_agg(
        DISTINCT unexpected_roles.role_name,
        ', ' ORDER BY unexpected_roles.role_name
      )
      INTO unexpected_customer_writers
      FROM (
        -- Owner/deployment principals and superusers are separate trust boundaries.
        SELECT role_row.rolname::text AS role_name
        FROM pg_catalog.pg_roles AS role_row
        WHERE role_row.rolname NOT IN (
            'gymnasium_owner', 'gymnasium_migrator'
          )
          AND NOT role_row.rolsuper
          AND (
            role_row.rolcanlogin
            OR role_row.rolname IN (
              'gymnasium_app', 'gymnasium_scheduler',
              'gymnasium_user_admin', 'gymnasium_ml'
            )
            OR EXISTS (
              SELECT 1
              FROM runtime_principals AS principal
              WHERE pg_catalog.pg_has_role(
                principal.role_name, role_row.rolname, 'USAGE'
              )
                OR pg_catalog.pg_has_role(
                  principal.role_name, role_row.rolname, 'SET'
                )
              )
          )
          AND (
            has_table_privilege(
              role_row.rolname, 'public.customers', 'INSERT'
            )
            OR has_table_privilege(
              role_row.rolname, 'public.customers', 'UPDATE'
            )
            OR pg_catalog.pg_has_role(
              role_row.rolname, 'gymnasium_owner', 'USAGE'
            )
            OR pg_catalog.pg_has_role(
              role_row.rolname, 'gymnasium_owner', 'SET'
            )
            OR pg_catalog.pg_has_role(
              role_row.rolname, 'gymnasium_migrator', 'USAGE'
            )
            OR pg_catalog.pg_has_role(
              role_row.rolname, 'gymnasium_migrator', 'SET'
            )
            OR has_column_privilege(
              role_row.rolname, 'public.customers', 'user_id', 'INSERT'
            )
            OR has_column_privilege(
              role_row.rolname, 'public.customers', 'user_id', 'UPDATE'
            )
            OR EXISTS (
              SELECT 1
              FROM pg_catalog.pg_attribute AS attribute
              WHERE attribute.attrelid = 'public.customers'::pg_catalog.regclass
                AND attribute.attnum > 0
                AND NOT attribute.attisdropped
                AND (
                  (
                    role_row.rolname <> 'gymnasium_app'
                    AND (
                      has_column_privilege(
                        role_row.rolname,
                        'public.customers',
                        attribute.attname,
                        'INSERT'
                      )
                      OR has_column_privilege(
                        role_row.rolname,
                        'public.customers',
                        attribute.attname,
                        'UPDATE'
                      )
                    )
                  )
                  OR (
                    role_row.rolname = 'gymnasium_app'
                    AND (
                      (
                        has_column_privilege(
                          role_row.rolname,
                          'public.customers',
                          attribute.attname,
                          'INSERT'
                        )
                        AND attribute.attname <> ALL (
                          ARRAY[
                            'name', 'email', 'phone', 'gender', 'address',
                            'notes', 'membership_package', 'membership_start',
                            'membership_end', 'contact_permission', 'pic_id',
                            'status', 'created_by', 'membership_package_id',
                            'membership_class_id'
                          ]::name[]
                        )
                      )
                      OR (
                        has_column_privilege(
                          role_row.rolname,
                          'public.customers',
                          attribute.attname,
                          'UPDATE'
                        )
                        AND attribute.attname <> ALL (
                          ARRAY[
                            'name', 'email', 'phone', 'gender', 'address',
                            'updated_at', 'membership_package',
                            'contact_permission', 'pic_id', 'status'
                          ]::name[]
                        )
                      )
                    )
                  )
                )
            )
          )

        UNION

        SELECT 'PUBLIC'
        WHERE EXISTS (
          SELECT 1
          FROM pg_catalog.pg_class AS table_row
          CROSS JOIN LATERAL pg_catalog.aclexplode(
            COALESCE(
              table_row.relacl,
              pg_catalog.acldefault('r', table_row.relowner)
            )
          ) AS table_acl
          WHERE table_row.oid = 'public.customers'::pg_catalog.regclass
            AND table_acl.grantee = 0
            AND table_acl.privilege_type IN ('INSERT', 'UPDATE')
        ) OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute AS attribute
          CROSS JOIN LATERAL pg_catalog.aclexplode(attribute.attacl)
            AS column_acl
          WHERE attribute.attrelid = 'public.customers'::pg_catalog.regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND column_acl.grantee = 0
            AND column_acl.privilege_type IN ('INSERT', 'UPDATE')
        )
      ) AS unexpected_roles;

      IF unexpected_customer_writers IS NOT NULL THEN
        RAISE EXCEPTION
          'Unexpected effective customer write privileges for role(s): %',
          unexpected_customer_writers;
      END IF;

      IF NOT has_table_privilege(
          'gymnasium_app', 'public.customers', 'SELECT'
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute AS attribute
          WHERE attribute.attrelid = 'public.customers'::pg_catalog.regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND attribute.attname <> ALL (
              ARRAY[
                'name', 'email', 'phone', 'gender', 'address', 'notes',
                'membership_package', 'membership_start', 'membership_end',
                'contact_permission', 'pic_id', 'status', 'created_by',
                'membership_package_id', 'membership_class_id'
              ]::name[]
            )
            AND has_column_privilege(
              'gymnasium_app',
              'public.customers',
              attribute.attname,
              'INSERT'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM pg_catalog.pg_attribute AS attribute
          WHERE attribute.attrelid = 'public.customers'::pg_catalog.regclass
            AND attribute.attnum > 0
            AND NOT attribute.attisdropped
            AND attribute.attname <> ALL (
              ARRAY[
                'name', 'email', 'phone', 'gender', 'address', 'updated_at',
                'membership_package', 'contact_permission', 'pic_id', 'status'
              ]::name[]
            )
            AND has_column_privilege(
              'gymnasium_app',
              'public.customers',
              attribute.attname,
              'UPDATE'
            )
        )
        OR EXISTS (
          SELECT 1
          FROM (
            VALUES
              ('name'), ('email'), ('phone'), ('gender'), ('address'),
              ('notes'), ('membership_package'), ('membership_start'),
              ('membership_end'), ('contact_permission'), ('pic_id'),
              ('status'), ('created_by'), ('membership_package_id'),
              ('membership_class_id')
          ) AS allowed(column_name)
          WHERE NOT has_column_privilege(
            'gymnasium_app',
            'public.customers',
            allowed.column_name,
            'INSERT'
          )
        )
        OR EXISTS (
          SELECT 1
          FROM (
            VALUES
              ('name'), ('email'), ('phone'), ('gender'), ('address'),
              ('updated_at'), ('membership_package'), ('contact_permission'),
              ('pic_id'), ('status')
          ) AS allowed(column_name)
          WHERE NOT has_column_privilege(
            'gymnasium_app',
            'public.customers',
            allowed.column_name,
            'UPDATE'
          )
        ) THEN
        RAISE EXCEPTION 'Customer call-site privileges were not preserved';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = function_row.pronamespace
        WHERE schema_row.nspname = 'public'
          AND function_row.oid IN (
            'public.get_customer_portal_link_hmac_key_policy()'::pg_catalog.regprocedure,
            'public.issue_customer_portal_link_code(uuid,uuid,smallint[],bytea[])'::pg_catalog.regprocedure,
            'public.claim_customer_portal_link_code(uuid,smallint[],bytea[])'::pg_catalog.regprocedure
          )
          AND (
            NOT function_row.prosecdef
            OR pg_catalog.pg_get_userbyid(function_row.proowner)
              <> 'gymnasium_owner'
            OR NOT (
              function_row.proconfig @>
              ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
            )
            OR NOT has_function_privilege(
              'gymnasium_app', function_row.oid, 'EXECUTE'
            )
            OR has_function_privilege(
              'gymnasium_scheduler', function_row.oid, 'EXECUTE'
            )
            OR has_function_privilege(
              'gymnasium_ml', function_row.oid, 'EXECUTE'
            )
            OR has_function_privilege(
              'gymnasium_user_admin', function_row.oid, 'EXECUTE'
            )
            OR has_function_privilege(
              'gymnasium_migrator', function_row.oid, 'EXECUTE'
            )
            OR EXISTS (
              SELECT 1
              FROM pg_catalog.aclexplode(
                COALESCE(
                  function_row.proacl,
                  pg_catalog.acldefault('f', function_row.proowner)
                )
              ) AS function_acl
              WHERE function_acl.grantee = 0
                AND function_acl.privilege_type = 'EXECUTE'
            )
          )
      ) OR (
        SELECT pg_catalog.count(*)
        FROM pg_catalog.pg_proc AS function_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = function_row.pronamespace
        WHERE schema_row.nspname = 'public'
          AND function_row.oid IN (
            'public.get_customer_portal_link_hmac_key_policy()'::pg_catalog.regprocedure,
            'public.issue_customer_portal_link_code(uuid,uuid,smallint[],bytea[])'::pg_catalog.regprocedure,
            'public.claim_customer_portal_link_code(uuid,smallint[],bytea[])'::pg_catalog.regprocedure
          )
      ) <> 3 THEN
        RAISE EXCEPTION 'Customer Linking function ACL or ownership verification failed';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM (
          VALUES
            ('gymnasium_app'::name),
            ('gymnasium_scheduler'::name),
            ('gymnasium_user_admin'::name),
            ('gymnasium_ml'::name),
            ('gymnasium_migrator'::name)
        ) AS runtime_roles(role_name)
        CROSS JOIN (
          VALUES
            ('public.customer_portal_link_hmac_key_versions'),
            ('public.customer_portal_link_codes'),
            ('public.customer_portal_link_claim_attempts')
        ) AS protected_tables(table_name)
        WHERE has_table_privilege(
            runtime_roles.role_name, protected_tables.table_name, 'SELECT'
          )
          OR has_table_privilege(
            runtime_roles.role_name, protected_tables.table_name, 'INSERT'
          )
          OR has_table_privilege(
            runtime_roles.role_name, protected_tables.table_name, 'UPDATE'
          )
          OR has_table_privilege(
            runtime_roles.role_name, protected_tables.table_name, 'DELETE'
          )
      ) THEN
        RAISE EXCEPTION 'A runtime role has direct access to Customer Linking tables';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS table_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = table_row.relnamespace
        WHERE schema_row.nspname = 'public'
          AND table_row.relname IN (
            'customer_portal_link_hmac_key_versions',
            'customer_portal_link_codes',
            'customer_portal_link_claim_attempts'
          )
          AND pg_catalog.pg_get_userbyid(table_row.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION 'Linking tables are not owned by gymnasium_owner';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class AS table_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = table_row.relnamespace
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(
            table_row.relacl,
            pg_catalog.acldefault('r', table_row.relowner)
          )
        ) AS table_acl
        WHERE schema_row.nspname = 'public'
          AND table_row.relname IN (
            'customer_portal_link_hmac_key_versions',
            'customer_portal_link_codes',
            'customer_portal_link_claim_attempts'
          )
          AND table_acl.grantee = 0
          AND table_acl.privilege_type IN (
            'SELECT', 'INSERT', 'UPDATE', 'DELETE'
          )
      ) THEN
        RAISE EXCEPTION 'PUBLIC retains access to Customer Linking tables';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_proc AS function_row
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = function_row.pronamespace
        WHERE schema_row.nspname = 'public'
          AND function_row.oid =
            'public.prevent_customer_portal_link_key_retirement()'::pg_catalog.regprocedure
          AND function_row.prosecdef
          AND pg_catalog.pg_get_userbyid(function_row.proowner)
            = 'gymnasium_owner'
          AND function_row.proconfig @>
            ARRAY['search_path=pg_catalog, public, pg_temp']::text[]
          AND NOT has_function_privilege(
            'gymnasium_app', function_row.oid, 'EXECUTE'
          )
          AND NOT has_function_privilege(
            'gymnasium_scheduler', function_row.oid, 'EXECUTE'
          )
          AND NOT has_function_privilege(
            'gymnasium_ml', function_row.oid, 'EXECUTE'
          )
          AND NOT has_function_privilege(
            'gymnasium_user_admin', function_row.oid, 'EXECUTE'
          )
          AND NOT has_function_privilege(
            'gymnasium_migrator', function_row.oid, 'EXECUTE'
          )
          AND NOT EXISTS (
            SELECT 1
            FROM pg_catalog.aclexplode(
              COALESCE(
                function_row.proacl,
                pg_catalog.acldefault('f', function_row.proowner)
              )
            ) AS function_acl
            WHERE function_acl.grantee = 0
              AND function_acl.privilege_type = 'EXECUTE'
          )
      ) OR NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_trigger AS trigger_row
        WHERE trigger_row.tgrelid =
          'public.customer_portal_link_hmac_key_versions'::pg_catalog.regclass
          AND trigger_row.tgname =
            'customer_portal_link_key_verification_guard'
          AND trigger_row.tgfoid =
            'public.prevent_customer_portal_link_key_retirement()'::pg_catalog.regprocedure
          AND NOT trigger_row.tgisinternal
          AND trigger_row.tgenabled = 'O'
          AND pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
            ~* 'BEFORE UPDATE OF can_verify'
      ) THEN
        RAISE EXCEPTION 'HMAC key retirement guard verification failed';
      END IF;

      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_trigger AS trigger_row
        JOIN pg_catalog.pg_class AS table_row
          ON table_row.oid = trigger_row.tgrelid
        JOIN pg_catalog.pg_namespace AS schema_row
          ON schema_row.oid = table_row.relnamespace
        WHERE schema_row.nspname = 'public'
          AND table_row.relname = 'customers'
          AND trigger_row.tgname = 'customers_audit_after'
          AND NOT trigger_row.tgisinternal
          AND trigger_row.tgenabled = 'O'
          AND pg_catalog.strpos(
            pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE),
            'status,membership_package_id,membership_class_id,contact_permission,pic_id,user_id'
          ) > 0
      ) THEN
        RAISE EXCEPTION 'Customer audit trigger verification failed';
      END IF;

      IF has_function_privilege(
          'gymnasium_app',
          'public.capture_entity_provenance_event()',
          'EXECUTE'
        ) THEN
        RAISE EXCEPTION 'Runtime app must not execute the audit writer directly';
      END IF;
    END;
    $postflight$;
  `);
};

export const down = () => {
  throw new Error(
    'Migration 8259 is forward-only; disable linking without deleting links or audit history',
  );
};
