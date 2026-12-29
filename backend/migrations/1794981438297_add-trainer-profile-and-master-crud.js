/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    DECLARE
      database_owner text;
    BEGIN
      SELECT pg_catalog.pg_get_userbyid(database_row.datdba)
      INTO database_owner
      FROM pg_catalog.pg_database database_row
      WHERE database_row.datname = current_database();

      IF current_user <> 'gymnasium_owner'
        OR database_owner <> 'gymnasium_owner'
        OR NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_roles app_role
          WHERE app_role.rolname = 'gymnasium_app'
            AND app_role.rolcanlogin
            AND NOT app_role.rolinherit
            AND NOT app_role.rolsuper
            AND NOT app_role.rolcreatedb
            AND NOT app_role.rolcreaterole
            AND NOT app_role.rolreplication
            AND NOT app_role.rolbypassrls
        )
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
          'Schedule master provisioning requires separated, non-elevated runtime roles';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = ANY(ARRAY[
            'schedule_classes',
            'schedule_packages',
            'schedule_trainers'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Schedule master tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.schedule_trainers
      ADD COLUMN tier varchar(32),
      ADD COLUMN specialization varchar(150),
      ADD COLUMN whatsapp_number varchar(32),
      ADD COLUMN is_active boolean NOT NULL DEFAULT TRUE,
      ADD CONSTRAINT schedule_trainers_tier_check
        CHECK (
          tier IS NULL
          OR tier IN ('Junior Coach', 'Senior Coach', 'Master Trainer')
        ),
      ADD CONSTRAINT schedule_trainers_specialization_check
        CHECK (
          specialization IS NULL
          OR length(pg_catalog.btrim(specialization)) BETWEEN 2 AND 150
        ),
      ADD CONSTRAINT schedule_trainers_whatsapp_check
        CHECK (
          whatsapp_number IS NULL
          OR length(pg_catalog.btrim(whatsapp_number)) BETWEEN 7 AND 32
        );

    REVOKE INSERT, UPDATE, DELETE, TRUNCATE
      ON TABLE public.schedule_classes,
        public.schedule_packages,
        public.schedule_trainers
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;

    GRANT SELECT (tier, specialization, whatsapp_number, is_active)
      ON TABLE public.schedule_trainers TO gymnasium_app;
    GRANT INSERT (name), UPDATE (name, updated_at)
      ON TABLE public.schedule_classes TO gymnasium_app;
    GRANT INSERT (name, usage_type),
      UPDATE (name, usage_type, updated_at)
      ON TABLE public.schedule_packages TO gymnasium_app;
    GRANT INSERT (
      name, tier, specialization, whatsapp_number, is_active
    ), UPDATE (
      name, tier, specialization, whatsapp_number, is_active, updated_at
    ) ON TABLE public.schedule_trainers TO gymnasium_app;

    DO $verify$
    DECLARE
      table_name text;
      column_name text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'schedule_classes',
        'schedule_packages',
        'schedule_trainers'
      ] LOOP
        IF pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'INSERT'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'UPDATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'TRUNCATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_scheduler', 'public.' || table_name, 'INSERT'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_scheduler', 'public.' || table_name, 'UPDATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_user_admin', 'public.' || table_name, 'INSERT'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_user_admin', 'public.' || table_name, 'UPDATE'
           ) THEN
          RAISE EXCEPTION
            'Schedule master privileges must remain column-scoped and role-separated';
        END IF;
      END LOOP;

      FOREACH column_name IN ARRAY ARRAY[
        'name', 'updated_at'
      ] LOOP
        IF NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_classes', column_name, 'UPDATE'
        ) THEN
          RAISE EXCEPTION
            'Schedule class update ACL verification failed';
        END IF;
      END LOOP;

      IF NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_classes', 'name', 'INSERT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_packages', 'usage_type', 'INSERT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'tier', 'INSERT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'whatsapp_number', 'UPDATE'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'tier', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'specialization', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'whatsapp_number', 'SELECT'
         )
        OR NOT pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'is_active', 'SELECT'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'archived_at', 'UPDATE'
         )
        OR pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers', 'id', 'INSERT'
         ) THEN
        RAISE EXCEPTION
          'Schedule master column ACL verification failed';
      END IF;
    END;
    $verify$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Trainer profile and schedule master ACL migration is forward-only.');
};
