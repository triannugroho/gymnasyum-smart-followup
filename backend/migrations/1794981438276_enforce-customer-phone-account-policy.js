/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    CREATE OR REPLACE FUNCTION public.normalize_customer_phone(p_phone text)
    RETURNS text
    LANGUAGE sql
    IMMUTABLE
    PARALLEL SAFE
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
      SELECT CASE
        WHEN normalized.digits LIKE '0%'
          THEN '62' || pg_catalog.substr(normalized.digits, 2)
        ELSE normalized.digits
      END
      FROM (
        SELECT pg_catalog.regexp_replace(
          COALESCE(p_phone, ''),
          '[^0-9]',
          '',
          'g'
        ) AS digits
      ) normalized
    $function$;

    ALTER FUNCTION public.normalize_customer_phone(text)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.normalize_customer_phone(text)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION public.normalize_customer_phone(text)
      TO gymnasium_app;

    DO $preflight$
    DECLARE
      invalid_customer_phones bigint;
      duplicate_customer_phones bigint;
      invalid_account_phones bigint;
      duplicate_account_phones bigint;
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Customer phone policy migration requires gymnasium_owner';
      END IF;

      SELECT COUNT(*)
      INTO invalid_customer_phones
      FROM public.customers customer
      WHERE public.normalize_customer_phone(customer.phone)
        !~ '^[0-9]{8,15}$';

      SELECT COUNT(*)
      INTO duplicate_customer_phones
      FROM (
        SELECT public.normalize_customer_phone(customer.phone)
        FROM public.customers customer
        GROUP BY public.normalize_customer_phone(customer.phone)
        HAVING COUNT(*) > 1
      ) duplicate_phones;

      SELECT COUNT(*)
      INTO invalid_account_phones
      FROM public.users user_account
      WHERE user_account.role = 'customer'
        AND (
          user_account.whatsapp_number IS NULL
          OR public.normalize_customer_phone(user_account.whatsapp_number)
            !~ '^[0-9]{8,15}$'
        );

      SELECT COUNT(*)
      INTO duplicate_account_phones
      FROM (
        SELECT public.normalize_customer_phone(user_account.whatsapp_number)
        FROM public.users user_account
        WHERE user_account.role = 'customer'
        GROUP BY public.normalize_customer_phone(user_account.whatsapp_number)
        HAVING COUNT(*) > 1
      ) duplicate_phones;

      IF invalid_customer_phones > 0
        OR duplicate_customer_phones > 0
        OR invalid_account_phones > 0
        OR duplicate_account_phones > 0 THEN
        RAISE EXCEPTION
          'Customer phone policy preflight failed: invalid customer phones %, duplicate customer phone groups %, invalid account phones %, duplicate account phone groups %',
          invalid_customer_phones,
          duplicate_customer_phones,
          invalid_account_phones,
          duplicate_account_phones;
      END IF;
    END;
    $preflight$;

    CREATE OR REPLACE FUNCTION public.normalize_customer_profile_phone()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      normalized_phone text;
    BEGIN
      NEW.phone := public.normalize_customer_phone(NEW.phone);
      normalized_phone := NEW.phone;

      IF normalized_phone !~ '^[0-9]{8,15}$' THEN
        RAISE EXCEPTION 'Customer phone must contain 8 to 15 digits'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER FUNCTION public.normalize_customer_profile_phone()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.normalize_customer_profile_phone()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_user_admin, gymnasium_migrator;

    CREATE TRIGGER customers_normalize_phone
      BEFORE INSERT OR UPDATE OF phone ON public.customers
      FOR EACH ROW
      EXECUTE FUNCTION public.normalize_customer_profile_phone();

    CREATE OR REPLACE FUNCTION public.normalize_customer_account_phone()
    RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      normalized_phone text;
    BEGIN
      IF NEW.role <> 'customer' THEN
        RETURN NEW;
      END IF;

      NEW.whatsapp_number :=
        public.normalize_customer_phone(NEW.whatsapp_number);
      normalized_phone := NEW.whatsapp_number;

      IF normalized_phone !~ '^[0-9]{8,15}$' THEN
        RAISE EXCEPTION 'Customer account phone must contain 8 to 15 digits'
          USING ERRCODE = '23514';
      END IF;

      RETURN NEW;
    END;
    $function$;

    ALTER FUNCTION public.normalize_customer_account_phone()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.normalize_customer_account_phone()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_user_admin, gymnasium_migrator;

    CREATE TRIGGER users_normalize_customer_phone
      BEFORE INSERT OR UPDATE OF role, whatsapp_number ON public.users
      FOR EACH ROW
      EXECUTE FUNCTION public.normalize_customer_account_phone();

    ALTER TABLE public.customers
      ADD CONSTRAINT customers_phone_normalized_check
      CHECK (
        public.normalize_customer_phone(phone) ~ '^[0-9]{8,15}$'
      );

    ALTER TABLE public.users
      ADD CONSTRAINT users_customer_phone_required_check
      CHECK (
        role <> 'customer'
        OR (
          whatsapp_number IS NOT NULL
          AND pg_catalog.length(pg_catalog.regexp_replace(
            whatsapp_number,
            '[^0-9]',
            '',
            'g'
          )) BETWEEN 8 AND 15
        )
      );

    CREATE UNIQUE INDEX customers_normalized_phone_uq
      ON public.customers (
        public.normalize_customer_phone(phone)
      );
    CREATE UNIQUE INDEX users_customer_normalized_phone_uq
      ON public.users (
        public.normalize_customer_phone(whatsapp_number)
      )
      WHERE role = 'customer';

    DO $acl_check$
    BEGIN
      IF pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'DELETE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_app', 'public.customers', 'TRUNCATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_scheduler', 'public.users', 'UPDATE'
        )
        OR pg_catalog.has_table_privilege(
          'gymnasium_user_admin', 'public.customers', 'DELETE'
        ) THEN
        RAISE EXCEPTION
          'Customer phone policy must not grant deletion or runtime escalation';
      END IF;

      IF (
        SELECT pg_catalog.pg_get_userbyid(relation.relowner)
        FROM pg_catalog.pg_class relation
        WHERE relation.oid = 'public.customers'::regclass
      ) <> 'gymnasium_owner'
        OR (
          SELECT pg_catalog.pg_get_userbyid(relation.relowner)
          FROM pg_catalog.pg_class relation
          WHERE relation.oid = 'public.users'::regclass
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_user_admin', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Customer phone policy requires separated ownership and runtime roles';
      END IF;
    END;
    $acl_check$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Customer phone/account identity policy is forward-only');
};
