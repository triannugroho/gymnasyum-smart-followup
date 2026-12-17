/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    REVOKE INSERT, UPDATE ON TABLE public.users
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler;
    REVOKE ALL ON TABLE public.users FROM gymnasium_scheduler;

    GRANT USAGE ON SCHEMA public TO gymnasium_user_admin;

    GRANT UPDATE (
      name, email, password_hash, is_active, updated_at,
      profile_photo, profile_photo_mime_type, gym_location_id
    ) ON TABLE public.users TO gymnasium_app;

    GRANT SELECT (id, name, email, role, is_active, gym_location_id, created_at)
      ON TABLE public.users TO gymnasium_user_admin;
    GRANT INSERT (name, email, password_hash, role, gym_location_id)
      ON TABLE public.users TO gymnasium_user_admin;
    GRANT UPDATE (
      name, email, password_hash, role, is_active, gym_location_id, updated_at
    ) ON TABLE public.users TO gymnasium_user_admin;

    CREATE OR REPLACE FUNCTION public.register_customer_user(
      p_name text,
      p_email text,
      p_password_hash text,
      p_whatsapp_number text
    )
    RETURNS TABLE (id uuid, name character varying, email character varying, role character varying)
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    BEGIN
      IF p_name IS NULL OR p_email IS NULL OR p_password_hash IS NULL THEN
        RAISE EXCEPTION 'Customer registration requires name, email, and password hash'
          USING ERRCODE = '22023';
      END IF;

      RETURN QUERY
      INSERT INTO public.users (name, email, password_hash, role, whatsapp_number)
      VALUES (p_name, p_email, p_password_hash, 'customer', p_whatsapp_number)
      RETURNING public.users.id, public.users.name, public.users.email, public.users.role;
    END;
    $function$;

    ALTER FUNCTION public.register_customer_user(text, text, text, text)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.register_customer_user(text, text, text, text)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_user_admin;
    GRANT EXECUTE ON FUNCTION public.register_customer_user(text, text, text, text)
      TO gymnasium_app;

    CREATE OR REPLACE FUNCTION public.capture_entity_provenance_event()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      context jsonb := public.provenance_current_context();
      old_data jsonb := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
      new_data jsonb := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
      row_data jsonb;
      key_json jsonb := '{}'::jsonb;
      key_source_columns text[];
      key_event_columns text[];
      safe_fields text[];
      changed_fields text[];
      before_snapshot jsonb;
      after_snapshot jsonb;
      source_value text;
      actor_value text;
      actor_id_value uuid;
      actor_role_value text;
      batch_id_value uuid;
      correlation_value uuid;
      operation_value uuid;
      contract_value smallint;
      event_value text := lower(TG_OP);
      effect_key_value text;
      inserted_count integer;
      key_columns_sql text;
      key_values_sql text;
      event_table text;
      expected_source_columns text;
      expected_event_columns text;
      expected_safe_fields text;
      row_value jsonb;
      i integer;
    BEGIN
      SELECT allowed.event_table, allowed.source_columns,
        allowed.event_columns, allowed.safe_fields
      INTO event_table, expected_source_columns, expected_event_columns, expected_safe_fields
      FROM (VALUES
        ('attendances', 'attendance_audit_events', 'id', 'attendance_id', 'schedule_id,customer_id,status,checked_in_at,recorded_by'),
        ('customer_memberships', 'customer_membership_audit_events', 'id', 'membership_id', 'customer_id,gym_location_id,membership_package_id,membership_class_id,membership_start,membership_end,status,contact_permission,pic_id'),
        ('customers', 'customer_audit_events', 'id', 'customer_id', 'status,membership_package_id,membership_class_id,contact_permission,pic_id'),
        ('followup_recommendations', 'followup_recommendation_audit_events', 'id', 'recommendation_id', 'customer_id,followup_id,status,priority,recommended_action,assigned_to,reviewed_by,gym_location_id'),
        ('followups', 'followup_audit_events', 'id', 'followup_id', 'customer_id,reminder_id,status,priority,due_at,completed_at,assigned_to,approved_by,gym_location_id'),
        ('gym_location_classes', 'gym_location_class_audit_events', 'gym_location_id,class_id', 'gym_location_id,class_id', 'is_available'),
        ('gym_location_packages', 'gym_location_package_audit_events', 'gym_location_id,package_id', 'gym_location_id,package_id', 'is_available'),
        ('gym_location_trainers', 'gym_location_trainer_audit_events', 'gym_location_id,trainer_id', 'gym_location_id,trainer_id', 'is_available'),
        ('gym_locations', 'gym_location_audit_events', 'id', 'gym_location_id', 'status'),
        ('reminders', 'reminder_audit_events', 'id', 'reminder_id', 'customer_id,schedule_id,status,scheduled_at,sent_at,responded_at,lead_minutes,approval_status,assigned_to,approved_by,sent_by,gym_location_id'),
        ('schedule_classes', 'schedule_class_audit_events', 'id', 'class_id', 'archived_at'),
        ('schedule_locations', 'schedule_location_audit_events', 'id', 'location_id', 'archived_at'),
        ('schedule_members', 'schedule_member_audit_events', 'id', 'schedule_member_id', 'schedule_id,customer_id,removed_at'),
        ('schedule_packages', 'schedule_package_audit_events', 'id', 'package_id', 'usage_type,archived_at'),
        ('schedule_trainers', 'schedule_trainer_audit_events', 'id', 'trainer_id', 'archived_at'),
        ('schedules', 'schedule_audit_events', 'id', 'schedule_id', 'type,customer_id,starts_at,ends_at,status,class_id,package_id,trainer_id,location_id,gym_location_id,deleted_at'),
        ('staff_notifications', 'staff_notification_audit_events', 'id', 'notification_id', 'user_id,notification_type,notification_date,read_at,gym_location_id')
      ) AS allowed(source_table, event_table, source_columns, event_columns, safe_fields)
      WHERE allowed.source_table = TG_TABLE_NAME
        AND TG_TABLE_SCHEMA = 'public';

      IF NOT FOUND
        OR TG_NARGS <> 4
        OR TG_ARGV[0] IS DISTINCT FROM event_table
        OR TG_ARGV[1] IS DISTINCT FROM expected_source_columns
        OR TG_ARGV[2] IS DISTINCT FROM expected_event_columns
        OR TG_ARGV[3] IS DISTINCT FROM expected_safe_fields THEN
        RAISE EXCEPTION 'Unrecognized audited entity trigger configuration';
      END IF;

      key_source_columns := string_to_array(expected_source_columns, ',');
      key_event_columns := string_to_array(expected_event_columns, ',');
      safe_fields := string_to_array(expected_safe_fields, ',');
      row_data := CASE WHEN TG_OP = 'DELETE' THEN old_data ELSE new_data END;
      source_value := COALESCE(NULLIF(context ->> 'source_type', ''), 'legacy_unknown');
      actor_value := COALESCE(NULLIF(context ->> 'actor_type', ''), 'unknown');
      actor_id_value := NULLIF(context ->> 'actor_id', '')::uuid;
      actor_role_value := NULLIF(context ->> 'actor_role', '');
      batch_id_value := NULLIF(context ->> 'ingestion_batch_id', '')::uuid;
      correlation_value := NULLIF(context ->> 'correlation_id', '')::uuid;
      contract_value := COALESCE(NULLIF(context ->> 'provenance_contract_version', '')::smallint, 0);
      operation_value := COALESCE(
        NULLIF(context ->> 'operation_id', '')::uuid,
        pg_catalog.gen_random_uuid()
      );

      FOR i IN 1..array_length(key_source_columns, 1) LOOP
        key_json := key_json || pg_catalog.jsonb_build_object(
          key_event_columns[i],
          row_data -> key_source_columns[i]
        );
      END LOOP;

      SELECT COALESCE(
        pg_catalog.array_agg(changes.field_name ORDER BY changes.field_name),
        ARRAY[]::text[]
      )
      INTO changed_fields
      FROM (
        SELECT COALESCE(new_fields.key, old_fields.key) AS field_name,
          new_fields.value AS new_value,
          old_fields.value AS old_value
        FROM pg_catalog.jsonb_each(new_data) AS new_fields
        FULL JOIN pg_catalog.jsonb_each(old_data) AS old_fields USING (key)
      ) AS changes
      WHERE changes.new_value IS DISTINCT FROM changes.old_value
        AND changes.field_name NOT IN (
          'created_at', 'updated_at', 'source_type', 'ingestion_batch_id',
          'actor_type', 'actor_id', 'actor_role', 'source_reference',
          'correlation_id', 'provenance_contract_version'
        );

      before_snapshot := public.provenance_safe_snapshot(old_data, safe_fields);
      after_snapshot := public.provenance_safe_snapshot(new_data, safe_fields);

      IF TG_OP = 'UPDATE' AND pg_catalog.cardinality(changed_fields) = 0 THEN
        IF batch_id_value IS NOT NULL THEN
          effect_key_value := COALESCE(
            NULLIF(context ->> 'effect_key', ''),
            TG_TABLE_NAME || ':' || key_json::text || ':no_change:' || operation_value::text
          );
          INSERT INTO public.data_ingestion_batch_effects (
            batch_id, effect_key, operation_id, result_entity_type,
            result_entity_key, status
          )
          VALUES (
            batch_id_value, effect_key_value, operation_value, TG_TABLE_NAME,
            key_json, 'applying'
          )
          ON CONFLICT (batch_id, effect_key) DO NOTHING;

          GET DIAGNOSTICS inserted_count = ROW_COUNT;
          IF inserted_count = 0 THEN
            RAISE EXCEPTION 'Effect key has already been used; resolve idempotency before writing';
          END IF;
          UPDATE public.data_ingestion_batch_effects
          SET status = 'no_change', completed_at = pg_catalog.clock_timestamp()
          WHERE batch_id = batch_id_value AND effect_key = effect_key_value;
        END IF;
        RETURN NULL;
      END IF;

      IF batch_id_value IS NOT NULL THEN
        effect_key_value := COALESCE(
          NULLIF(context ->> 'effect_key', ''),
          TG_TABLE_NAME || ':' || key_json::text || ':' || event_value || ':'
            || pg_catalog.md5(changed_fields::text || before_snapshot::text || after_snapshot::text)
            || ':' || operation_value::text
        );
        INSERT INTO public.data_ingestion_batch_effects (
          batch_id, effect_key, operation_id, result_entity_type,
          result_entity_key, status
        )
        VALUES (
          batch_id_value, effect_key_value, operation_value, TG_TABLE_NAME,
          key_json, 'applying'
        )
        ON CONFLICT (batch_id, effect_key) DO NOTHING;

        GET DIAGNOSTICS inserted_count = ROW_COUNT;
        IF inserted_count = 0 THEN
          RAISE EXCEPTION 'Effect key has already been used; resolve idempotency before writing';
        END IF;
      END IF;

      SELECT pg_catalog.string_agg(pg_catalog.format('%I', column_name), ', ')
      INTO key_columns_sql
      FROM pg_catalog.unnest(key_event_columns) AS keys(column_name);

      SELECT pg_catalog.string_agg(
        pg_catalog.format('($1 ->> %L)::uuid', column_name), ', '
      )
      INTO key_values_sql
      FROM pg_catalog.unnest(key_event_columns) AS keys(column_name);

      EXECUTE pg_catalog.format(
        'INSERT INTO public.%I (
           event_id, %s, event_type, occurred_at, recorded_at,
           actor_type, actor_id, actor_role, source_type, ingestion_batch_id,
           source_reference, correlation_id, operation_id,
           writer_contract_version, db_transaction_id, changed_fields,
           before_state, after_state, event_schema_version, reason_code
         )
         VALUES (
           pg_catalog.gen_random_uuid(), %s, $2, NULLIF($3, '''')::timestamptz,
           pg_catalog.clock_timestamp(), $4, $5, $6, $7, $8, $9, $10, $11, $12,
           pg_catalog.pg_current_xact_id(), $13, $14, $15, 1, NULLIF($16, '''')
         )',
        event_table,
        key_columns_sql,
        key_values_sql
      )
      USING
        key_json,
        event_value,
        context ->> 'occurred_at',
        actor_value,
        actor_id_value,
        actor_role_value,
        source_value,
        batch_id_value,
        NULLIF(context ->> 'source_reference', ''),
        correlation_value,
        operation_value,
        contract_value,
        changed_fields,
        before_snapshot,
        after_snapshot,
        context ->> 'reason_code';

      IF batch_id_value IS NOT NULL THEN
        UPDATE public.data_ingestion_batch_effects
        SET status = 'applied', completed_at = pg_catalog.clock_timestamp()
        WHERE batch_id = batch_id_value AND effect_key = effect_key_value;
      END IF;

      RETURN NULL;
    END;
    $function$;

    ALTER FUNCTION public.capture_entity_provenance_event()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.capture_entity_provenance_event()
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_ml, gymnasium_migrator;

    ALTER DEFAULT PRIVILEGES FOR ROLE gymnasium_owner
      REVOKE ALL ON TABLES FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_ml, gymnasium_migrator;
    ALTER DEFAULT PRIVILEGES FOR ROLE gymnasium_owner
      REVOKE ALL ON SEQUENCES FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_ml, gymnasium_migrator;
    ALTER DEFAULT PRIVILEGES FOR ROLE gymnasium_owner
      REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, gymnasium_app, gymnasium_scheduler,
        gymnasium_ml, gymnasium_migrator;
  `);
};

export const down = () => {
  throw new Error('This migration is forward-only');
};
