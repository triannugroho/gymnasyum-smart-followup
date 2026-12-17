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
          'Schedule master deletion requires separated, non-elevated runtime roles';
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
            'schedule_trainers',
            'gym_location_classes',
            'gym_location_packages',
            'gym_location_trainers',
            'schedule_class_audit_events',
            'schedule_package_audit_events',
            'schedule_trainer_audit_events',
            'gym_location_class_audit_events',
            'gym_location_package_audit_events',
            'gym_location_trainer_audit_events'
          ]::name[])
          AND relation.relkind IN ('r', 'p')
          AND pg_catalog.pg_get_userbyid(relation.relowner)
            <> 'gymnasium_owner'
      ) THEN
        RAISE EXCEPTION
          'Schedule master, mapping, and audit tables must remain owned by gymnasium_owner';
      END IF;
    END;
    $preflight$;

    DROP TRIGGER schedule_classes_no_hard_delete
      ON public.schedule_classes;
    DROP TRIGGER schedule_packages_no_hard_delete
      ON public.schedule_packages;
    DROP TRIGGER schedule_trainers_no_hard_delete
      ON public.schedule_trainers;
    DROP TRIGGER gym_location_classes_no_hard_delete
      ON public.gym_location_classes;
    DROP TRIGGER gym_location_packages_no_hard_delete
      ON public.gym_location_packages;
    DROP TRIGGER gym_location_trainers_no_hard_delete
      ON public.gym_location_trainers;

    DO $drop_source_audit_foreign_keys$
    DECLARE
      target_row record;
    BEGIN
      FOR target_row IN
        SELECT constraint_row.conrelid::regclass AS audit_table,
          constraint_row.conname AS constraint_name
        FROM pg_catalog.pg_constraint constraint_row
        JOIN (
          VALUES
            ('public.schedule_class_audit_events'::regclass, 'public.schedule_classes'::regclass),
            ('public.schedule_package_audit_events'::regclass, 'public.schedule_packages'::regclass),
            ('public.schedule_trainer_audit_events'::regclass, 'public.schedule_trainers'::regclass),
            ('public.gym_location_class_audit_events'::regclass, 'public.gym_location_classes'::regclass),
            ('public.gym_location_package_audit_events'::regclass, 'public.gym_location_packages'::regclass),
            ('public.gym_location_trainer_audit_events'::regclass, 'public.gym_location_trainers'::regclass)
        ) AS targets(audit_oid, source_oid)
          ON constraint_row.conrelid = targets.audit_oid
          AND constraint_row.confrelid = targets.source_oid
        WHERE constraint_row.contype = 'f'
      LOOP
        EXECUTE pg_catalog.format(
          'ALTER TABLE %s DROP CONSTRAINT %I',
          target_row.audit_table,
          target_row.constraint_name
        );
      END LOOP;
    END;
    $drop_source_audit_foreign_keys$;

    ALTER TABLE public.gym_location_classes
      DROP CONSTRAINT gym_location_classes_class_id_fkey,
      ADD CONSTRAINT gym_location_classes_class_id_fkey
        FOREIGN KEY (class_id)
        REFERENCES public.schedule_classes(id)
        ON DELETE CASCADE;
    ALTER TABLE public.gym_location_packages
      DROP CONSTRAINT gym_location_packages_package_id_fkey,
      ADD CONSTRAINT gym_location_packages_package_id_fkey
        FOREIGN KEY (package_id)
        REFERENCES public.schedule_packages(id)
        ON DELETE CASCADE;
    ALTER TABLE public.gym_location_trainers
      DROP CONSTRAINT gym_location_trainers_trainer_id_fkey,
      ADD CONSTRAINT gym_location_trainers_trainer_id_fkey
        FOREIGN KEY (trainer_id)
        REFERENCES public.schedule_trainers(id)
        ON DELETE CASCADE;

    CREATE FUNCTION public.prevent_used_schedule_master_delete()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      is_used boolean := FALSE;
    BEGIN
      IF TG_TABLE_NAME = 'schedule_packages' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedules WHERE package_id = OLD.id
          UNION ALL
          SELECT 1 FROM public.customer_memberships
            WHERE membership_package_id = OLD.id
          UNION ALL
          SELECT 1 FROM public.customers
            WHERE membership_package_id = OLD.id
        ) INTO is_used;
      ELSIF TG_TABLE_NAME = 'schedule_classes' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedules WHERE class_id = OLD.id
          UNION ALL
          SELECT 1 FROM public.customer_memberships
            WHERE membership_class_id = OLD.id
          UNION ALL
          SELECT 1 FROM public.customers
            WHERE membership_class_id = OLD.id
        ) INTO is_used;
      ELSIF TG_TABLE_NAME = 'schedule_trainers' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedules WHERE trainer_id = OLD.id
        ) INTO is_used;
      ELSE
        RAISE EXCEPTION 'Unsupported schedule master table';
      END IF;

      IF is_used THEN
        RAISE EXCEPTION
          'Schedule master data is used by a schedule or customer membership'
          USING ERRCODE = '23503',
            CONSTRAINT = 'schedule_master_in_use';
      END IF;

      RETURN OLD;
    END;
    $function$;
    ALTER FUNCTION public.prevent_used_schedule_master_delete()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.prevent_used_schedule_master_delete()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;

    CREATE FUNCTION public.prevent_direct_location_master_mapping_delete()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      parent_exists boolean := FALSE;
    BEGIN
      IF TG_TABLE_NAME = 'gym_location_classes' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedule_classes WHERE id = OLD.class_id
        ) INTO parent_exists;
      ELSIF TG_TABLE_NAME = 'gym_location_packages' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedule_packages WHERE id = OLD.package_id
        ) INTO parent_exists;
      ELSIF TG_TABLE_NAME = 'gym_location_trainers' THEN
        SELECT EXISTS (
          SELECT 1 FROM public.schedule_trainers WHERE id = OLD.trainer_id
        ) INTO parent_exists;
      ELSE
        RAISE EXCEPTION 'Unsupported location master mapping table';
      END IF;

      IF parent_exists THEN
        RAISE EXCEPTION
          'Location master mappings can only be removed with their master record'
          USING ERRCODE = '42501',
            CONSTRAINT = 'location_master_mapping_delete_restricted';
      END IF;

      RETURN OLD;
    END;
    $function$;
    ALTER FUNCTION public.prevent_direct_location_master_mapping_delete()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.prevent_direct_location_master_mapping_delete()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;

    CREATE TRIGGER schedule_classes_safe_delete
      BEFORE DELETE ON public.schedule_classes
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_used_schedule_master_delete();
    CREATE TRIGGER schedule_packages_safe_delete
      BEFORE DELETE ON public.schedule_packages
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_used_schedule_master_delete();
    CREATE TRIGGER schedule_trainers_safe_delete
      BEFORE DELETE ON public.schedule_trainers
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_used_schedule_master_delete();

    CREATE TRIGGER gym_location_classes_parent_delete_only
      BEFORE DELETE ON public.gym_location_classes
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_direct_location_master_mapping_delete();
    CREATE TRIGGER gym_location_packages_parent_delete_only
      BEFORE DELETE ON public.gym_location_packages
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_direct_location_master_mapping_delete();
    CREATE TRIGGER gym_location_trainers_parent_delete_only
      BEFORE DELETE ON public.gym_location_trainers
      FOR EACH ROW
      EXECUTE FUNCTION public.prevent_direct_location_master_mapping_delete();

    CREATE TRIGGER schedule_classes_audit_delete
      AFTER DELETE ON public.schedule_classes
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'schedule_class_audit_events', 'id', 'class_id', 'archived_at'
      );
    CREATE TRIGGER schedule_packages_audit_delete
      AFTER DELETE ON public.schedule_packages
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'schedule_package_audit_events', 'id', 'package_id',
        'usage_type,archived_at'
      );
    CREATE TRIGGER schedule_trainers_audit_delete
      AFTER DELETE ON public.schedule_trainers
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'schedule_trainer_audit_events', 'id', 'trainer_id', 'archived_at'
      );
    CREATE TRIGGER gym_location_classes_audit_delete
      AFTER DELETE ON public.gym_location_classes
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'gym_location_class_audit_events',
        'gym_location_id,class_id',
        'gym_location_id,class_id',
        'is_available'
      );
    CREATE TRIGGER gym_location_packages_audit_delete
      AFTER DELETE ON public.gym_location_packages
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'gym_location_package_audit_events',
        'gym_location_id,package_id',
        'gym_location_id,package_id',
        'is_available'
      );
    CREATE TRIGGER gym_location_trainers_audit_delete
      AFTER DELETE ON public.gym_location_trainers
      FOR EACH ROW
      EXECUTE FUNCTION public.capture_entity_provenance_event(
        'gym_location_trainer_audit_events',
        'gym_location_id,trainer_id',
        'gym_location_id,trainer_id',
        'is_available'
      );

    REVOKE DELETE, TRUNCATE ON TABLE
      public.schedule_classes,
      public.schedule_packages,
      public.schedule_trainers
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT DELETE ON TABLE
      public.schedule_classes,
      public.schedule_packages,
      public.schedule_trainers
      TO gymnasium_app;

    REVOKE UPDATE (archived_at) ON TABLE
      public.schedule_classes,
      public.schedule_packages,
      public.schedule_trainers
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT UPDATE (archived_at) ON TABLE
      public.schedule_classes,
      public.schedule_packages,
      public.schedule_trainers
      TO gymnasium_app;

    DO $verify$
    DECLARE
      table_name text;
      mapping_table text;
      audit_table text;
      expected_owner text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[
        'schedule_classes',
        'schedule_packages',
        'schedule_trainers'
      ] LOOP
        IF NOT pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || table_name, 'TRUNCATE'
           )
          OR NOT pg_catalog.has_column_privilege(
             'gymnasium_app', 'public.' || table_name, 'archived_at', 'UPDATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_scheduler', 'public.' || table_name, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_user_admin', 'public.' || table_name, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_scheduler', 'public.' || table_name, 'UPDATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_user_admin', 'public.' || table_name, 'UPDATE'
           )
          OR pg_catalog.has_column_privilege(
             'gymnasium_scheduler', 'public.' || table_name,
             'archived_at', 'UPDATE'
           )
          OR pg_catalog.has_column_privilege(
             'gymnasium_user_admin', 'public.' || table_name,
             'archived_at', 'UPDATE'
           )
          OR pg_catalog.pg_get_userbyid((
            SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            JOIN pg_catalog.pg_namespace namespace
              ON namespace.oid = relation.relnamespace
            WHERE namespace.nspname = 'public'
              AND relation.relname = table_name
          )) <> 'gymnasium_owner' THEN
          RAISE EXCEPTION
            'Schedule master DELETE/ARCHIVE ACL verification failed for %',
            table_name;
        END IF;
      END LOOP;

      FOREACH mapping_table IN ARRAY ARRAY[
        'gym_location_classes',
        'gym_location_packages',
        'gym_location_trainers'
      ] LOOP
        IF pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || mapping_table, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || mapping_table, 'TRUNCATE'
           ) THEN
          RAISE EXCEPTION
            'Location mapping DELETE/TRUNCATE must remain unavailable to gymnasium_app';
        END IF;
      END LOOP;

      FOREACH audit_table IN ARRAY ARRAY[
        'schedule_class_audit_events',
        'schedule_package_audit_events',
        'schedule_trainer_audit_events',
        'gym_location_class_audit_events',
        'gym_location_package_audit_events',
        'gym_location_trainer_audit_events'
      ] LOOP
        IF pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || audit_table, 'INSERT'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || audit_table, 'UPDATE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || audit_table, 'DELETE'
           )
          OR pg_catalog.has_table_privilege(
             'gymnasium_app', 'public.' || audit_table, 'TRUNCATE'
           ) THEN
          RAISE EXCEPTION
            'Schedule master audit events must remain immutable to gymnasium_app';
        END IF;
      END LOOP;

      IF pg_catalog.has_table_privilege(
           'gymnasium_scheduler', 'public.gym_location_classes', 'DELETE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_user_admin', 'public.gym_location_packages', 'DELETE'
         ) THEN
        RAISE EXCEPTION
          'Schedule master DELETE privileges must remain role-separated';
      END IF;

      IF pg_catalog.has_table_privilege(
           'gymnasium_scheduler', 'public.schedule_classes', 'TRUNCATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_user_admin', 'public.schedule_classes', 'TRUNCATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_scheduler', 'public.schedule_packages', 'TRUNCATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_user_admin', 'public.schedule_packages', 'TRUNCATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_scheduler', 'public.schedule_trainers', 'TRUNCATE'
         )
        OR pg_catalog.has_table_privilege(
           'gymnasium_user_admin', 'public.schedule_trainers', 'TRUNCATE'
         ) THEN
        RAISE EXCEPTION
          'Schedule master TRUNCATE privileges must remain unavailable';
      END IF;

      FOREACH table_name IN ARRAY ARRAY[
        'schedule_classes',
        'schedule_packages',
        'schedule_trainers'
      ] LOOP
        IF NOT EXISTS (
          SELECT 1
          FROM pg_catalog.pg_trigger trigger_row
          JOIN pg_catalog.pg_class relation
            ON relation.oid = trigger_row.tgrelid
          JOIN pg_catalog.pg_namespace namespace
            ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname = 'public'
            AND relation.relname = table_name
            AND trigger_row.tgname = table_name || '_safe_delete'
            AND NOT trigger_row.tgisinternal
        ) THEN
          RAISE EXCEPTION
            'Schedule master usage guard is missing for %', table_name;
        END IF;
      END LOOP;

      expected_owner := pg_catalog.pg_get_userbyid((
        SELECT relation.relowner
        FROM pg_catalog.pg_class relation
        JOIN pg_catalog.pg_namespace namespace
          ON namespace.oid = relation.relnamespace
        WHERE namespace.nspname = 'public'
          AND relation.relname = 'schedule_classes'
      ));
      IF expected_owner <> 'gymnasium_owner' THEN
        RAISE EXCEPTION 'Schedule master ownership changed unexpectedly';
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
  throw new Error('Safe schedule master deletion migration is forward-only.');
};
