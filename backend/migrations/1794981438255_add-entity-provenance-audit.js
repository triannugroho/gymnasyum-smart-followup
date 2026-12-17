const entityTargets = [
  {
    table: 'customers',
    eventTable: 'customer_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['customer_id'],
    safeFields: ['status', 'membership_package_id', 'membership_class_id', 'contact_permission', 'pic_id'],
  },
  {
    table: 'customer_memberships',
    eventTable: 'customer_membership_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['membership_id'],
    safeFields: ['customer_id', 'gym_location_id', 'membership_package_id', 'membership_class_id', 'membership_start', 'membership_end', 'status', 'contact_permission', 'pic_id'],
  },
  {
    table: 'schedules',
    eventTable: 'schedule_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['schedule_id'],
    safeFields: ['type', 'customer_id', 'starts_at', 'ends_at', 'status', 'class_id', 'package_id', 'trainer_id', 'location_id', 'gym_location_id', 'deleted_at'],
  },
  {
    table: 'schedule_members',
    eventTable: 'schedule_member_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['schedule_member_id'],
    safeFields: ['schedule_id', 'customer_id', 'removed_at'],
  },
  {
    table: 'attendances',
    eventTable: 'attendance_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['attendance_id'],
    safeFields: ['schedule_id', 'customer_id', 'status', 'checked_in_at', 'recorded_by'],
  },
  {
    table: 'reminders',
    eventTable: 'reminder_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['reminder_id'],
    safeFields: ['customer_id', 'schedule_id', 'status', 'scheduled_at', 'sent_at', 'responded_at', 'lead_minutes', 'approval_status', 'assigned_to', 'approved_by', 'sent_by', 'gym_location_id'],
  },
  {
    table: 'followups',
    eventTable: 'followup_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['followup_id'],
    safeFields: ['customer_id', 'reminder_id', 'status', 'priority', 'due_at', 'completed_at', 'assigned_to', 'approved_by', 'gym_location_id'],
  },
  {
    table: 'followup_recommendations',
    eventTable: 'followup_recommendation_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['recommendation_id'],
    safeFields: ['customer_id', 'followup_id', 'status', 'priority', 'recommended_action', 'assigned_to', 'reviewed_by', 'gym_location_id'],
  },
  {
    table: 'staff_notifications',
    eventTable: 'staff_notification_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['notification_id'],
    safeFields: ['user_id', 'notification_type', 'notification_date', 'read_at', 'gym_location_id'],
  },
  {
    table: 'gym_locations',
    eventTable: 'gym_location_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['gym_location_id'],
    safeFields: ['status'],
  },
  {
    table: 'gym_location_classes',
    eventTable: 'gym_location_class_audit_events',
    sourceKeys: ['gym_location_id', 'class_id'],
    eventKeys: ['gym_location_id', 'class_id'],
    safeFields: ['is_available'],
  },
  {
    table: 'gym_location_packages',
    eventTable: 'gym_location_package_audit_events',
    sourceKeys: ['gym_location_id', 'package_id'],
    eventKeys: ['gym_location_id', 'package_id'],
    safeFields: ['is_available'],
  },
  {
    table: 'gym_location_trainers',
    eventTable: 'gym_location_trainer_audit_events',
    sourceKeys: ['gym_location_id', 'trainer_id'],
    eventKeys: ['gym_location_id', 'trainer_id'],
    safeFields: ['is_available'],
  },
  {
    table: 'schedule_classes',
    eventTable: 'schedule_class_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['class_id'],
    safeFields: ['archived_at'],
  },
  {
    table: 'schedule_packages',
    eventTable: 'schedule_package_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['package_id'],
    safeFields: ['usage_type', 'archived_at'],
  },
  {
    table: 'schedule_trainers',
    eventTable: 'schedule_trainer_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['trainer_id'],
    safeFields: ['archived_at'],
  },
  {
    table: 'schedule_locations',
    eventTable: 'schedule_location_audit_events',
    sourceKeys: ['id'],
    eventKeys: ['location_id'],
    safeFields: ['archived_at'],
  },
];

const provenanceColumns = [
  `source_type TEXT NOT NULL DEFAULT 'legacy_unknown'`,
  'ingestion_batch_id UUID',
  `actor_type TEXT NOT NULL DEFAULT 'unknown'
    CHECK (actor_type IN ('user', 'system', 'service', 'unknown'))`,
  'actor_id UUID',
  `actor_role TEXT
    CHECK (actor_role IN ('admin', 'spv', 'staff', 'customer'))`,
  'source_reference TEXT',
  'correlation_id UUID',
  `provenance_contract_version SMALLINT NOT NULL DEFAULT 0
    CHECK (provenance_contract_version >= 0)`,
];

const batchSourceCheck = (name) => `
  ALTER TABLE ${name}
    ADD CONSTRAINT ${name.slice(0, 34)}_batch_required_ck
    CHECK (
      source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
      OR ingestion_batch_id IS NOT NULL
    );
`;

const entityEventColumns = (target) => target.eventKeys
  .map((key) => `${key} UUID NOT NULL`)
  .join(',\n      ');

const entityEventFk = (target) => {
  const columns = target.eventKeys.join(', ');
  const referencedColumns = target.sourceKeys.join(', ');
  return `FOREIGN KEY (${columns}) REFERENCES ${target.table} (${referencedColumns}) ON DELETE RESTRICT`;
};

const triggerArguments = (target) => [
  target.eventTable,
  target.sourceKeys.join(','),
  target.eventKeys.join(','),
  target.safeFields.join(','),
].map((argument) => `'${argument}'`).join(', ');

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE schedules ADD COLUMN deleted_at TIMESTAMPTZ;
    ALTER TABLE schedule_members ADD COLUMN removed_at TIMESTAMPTZ;
    ALTER TABLE schedule_members DROP CONSTRAINT schedule_members_unique;

    CREATE UNIQUE INDEX schedule_members_active_schedule_customer_uq
      ON schedule_members (schedule_id, customer_id)
      WHERE removed_at IS NULL;
    CREATE INDEX schedules_active_starts_at_idx
      ON schedules (starts_at)
      WHERE deleted_at IS NULL;

    ALTER TABLE schedule_classes ADD COLUMN archived_at TIMESTAMPTZ;
    ALTER TABLE schedule_packages ADD COLUMN archived_at TIMESTAMPTZ;
    ALTER TABLE schedule_trainers ADD COLUMN archived_at TIMESTAMPTZ;
    ALTER TABLE schedule_locations ADD COLUMN archived_at TIMESTAMPTZ;

    ALTER TABLE schedule_classes DROP CONSTRAINT schedule_classes_name_key;
    ALTER TABLE schedule_packages DROP CONSTRAINT schedule_packages_name_key;
    ALTER TABLE schedule_trainers DROP CONSTRAINT schedule_trainers_name_key;
    ALTER TABLE schedule_locations DROP CONSTRAINT schedule_locations_name_key;

    CREATE UNIQUE INDEX schedule_classes_active_name_uq
      ON schedule_classes (name) WHERE archived_at IS NULL;
    CREATE UNIQUE INDEX schedule_packages_active_name_uq
      ON schedule_packages (name) WHERE archived_at IS NULL;
    CREATE UNIQUE INDEX schedule_trainers_active_name_uq
      ON schedule_trainers (name) WHERE archived_at IS NULL;
    CREATE UNIQUE INDEX schedule_locations_active_name_uq
      ON schedule_locations (name) WHERE archived_at IS NULL;

    CREATE FUNCTION provenance_safe_snapshot(row_data JSONB, allowed_fields TEXT[])
    RETURNS JSONB
    LANGUAGE SQL
    IMMUTABLE
    AS $$
      SELECT COALESCE(jsonb_object_agg(fields.field_name, row_data -> fields.field_name), '{}'::jsonb)
      FROM unnest(allowed_fields) AS fields(field_name)
      WHERE row_data ? fields.field_name;
    $$;

    CREATE FUNCTION provenance_current_context()
    RETURNS JSONB
    LANGUAGE plpgsql
    STABLE
    AS $$
    DECLARE
      context_text TEXT;
    BEGIN
      context_text := NULLIF(current_setting('app.provenance_context', TRUE), '');
      IF context_text IS NULL THEN
        RETURN '{}'::jsonb;
      END IF;
      RETURN context_text::jsonb;
    END;
    $$;

    CREATE FUNCTION provenance_validate_context(
      context JSONB,
      target_table TEXT,
      operation_type TEXT
    )
    RETURNS VOID
    LANGUAGE plpgsql
    AS $$
    DECLARE
      source_value TEXT;
      actor_value TEXT;
      actor_id_value UUID;
      actor_role_value TEXT;
      batch_id_value UUID;
      correlation_value UUID;
      contract_value SMALLINT;
      mapped_source TEXT;
      batch_row data_ingestion_batches%ROWTYPE;
    BEGIN
      source_value := COALESCE(NULLIF(context ->> 'source_type', ''), 'legacy_unknown');
      actor_value := COALESCE(NULLIF(context ->> 'actor_type', ''), 'unknown');
      actor_id_value := NULLIF(context ->> 'actor_id', '')::uuid;
      actor_role_value := NULLIF(context ->> 'actor_role', '');
      batch_id_value := NULLIF(context ->> 'ingestion_batch_id', '')::uuid;
      correlation_value := NULLIF(context ->> 'correlation_id', '')::uuid;
      contract_value := COALESCE(NULLIF(context ->> 'provenance_contract_version', '')::smallint, 0);

      IF NOT EXISTS (
        SELECT 1 FROM provenance_source_types WHERE source_type = source_value
      ) THEN
        RAISE EXCEPTION 'Unrecognized provenance source type';
      END IF;

      IF actor_value NOT IN ('user', 'system', 'service', 'unknown') THEN
        RAISE EXCEPTION 'Unrecognized provenance actor type';
      END IF;

      IF actor_value = 'user' THEN
        IF actor_id_value IS NULL
          OR actor_role_value IS NULL
          OR actor_role_value NOT IN ('admin', 'spv', 'staff', 'customer') THEN
          RAISE EXCEPTION 'User provenance requires a user id and role snapshot';
        END IF;
      ELSIF actor_id_value IS NOT NULL OR actor_role_value IS NOT NULL THEN
        RAISE EXCEPTION 'Non-user provenance cannot carry a user id or role';
      END IF;

      IF contract_value > 0 AND correlation_value IS NULL THEN
        RAISE EXCEPTION 'Provenance v2 writes require a server correlation id';
      END IF;

      IF source_value = 'manual_admin'
        AND (actor_value <> 'user' OR actor_role_value <> 'admin') THEN
        RAISE EXCEPTION 'Manual admin provenance requires an Admin actor';
      END IF;

      IF source_value IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
        AND batch_id_value IS NULL THEN
        RAISE EXCEPTION 'This provenance source requires an ingestion batch';
      END IF;

      SELECT source_type INTO mapped_source
      FROM provenance_writer_role_map
      WHERE login_role = session_user::name AND is_active;

      IF FOUND THEN
        IF mapped_source <> source_value THEN
          RAISE EXCEPTION 'Database login role is not authorized for this source type';
        END IF;
      ELSE
        INSERT INTO provenance_write_gaps (
          login_role, target_table, operation_type, source_type,
          writer_contract_version, correlation_id
        )
        VALUES (
          session_user::name, target_table, operation_type, source_value,
          contract_value, correlation_value
        );
      END IF;

      IF batch_id_value IS NOT NULL THEN
        SELECT * INTO batch_row
        FROM data_ingestion_batches
        WHERE id = batch_id_value AND source_type = source_value
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Ingestion batch is missing or has a different source type';
        END IF;

        IF batch_row.status IN ('succeeded', 'failed', 'cancelled') THEN
          RAISE EXCEPTION 'A terminal ingestion batch cannot accept writes';
        END IF;

        IF source_value = 'scheduler'
          AND (
            batch_row.status IS DISTINCT FROM 'running'
            OR batch_row.lease_token IS DISTINCT FROM NULLIF(context ->> 'lease_token', '')::uuid
            OR batch_row.lease_until IS NULL
            OR batch_row.lease_until <= clock_timestamp()
          ) THEN
          RAISE EXCEPTION 'Missing, expired, or stale scheduler lease';
        END IF;
      END IF;
    END;
    $$;

    CREATE FUNCTION populate_entity_provenance()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      context JSONB := provenance_current_context();
      source_value TEXT;
      batch_id_value UUID;
      batch_reference TEXT;
    BEGIN
      PERFORM provenance_validate_context(context, TG_TABLE_NAME, TG_OP);
      source_value := COALESCE(NULLIF(context ->> 'source_type', ''), 'legacy_unknown');
      batch_id_value := NULLIF(context ->> 'ingestion_batch_id', '')::uuid;

      IF batch_id_value IS NOT NULL THEN
        SELECT source_reference INTO batch_reference
        FROM data_ingestion_batches
        WHERE id = batch_id_value AND source_type = source_value;
      END IF;

      IF TG_OP = 'INSERT' THEN
        NEW.source_type := source_value;
        NEW.ingestion_batch_id := batch_id_value;
        NEW.actor_type := COALESCE(NULLIF(context ->> 'actor_type', ''), 'unknown');
        NEW.actor_id := NULLIF(context ->> 'actor_id', '')::uuid;
        NEW.actor_role := NULLIF(context ->> 'actor_role', '');
        NEW.source_reference := COALESCE(
          NULLIF(context ->> 'source_reference', ''),
          batch_reference
        );
        NEW.correlation_id := NULLIF(context ->> 'correlation_id', '')::uuid;
        NEW.provenance_contract_version :=
          COALESCE(NULLIF(context ->> 'provenance_contract_version', '')::smallint, 0);
        RETURN NEW;
      END IF;

      IF ROW(
        NEW.source_type,
        NEW.ingestion_batch_id,
        NEW.actor_type,
        NEW.actor_id,
        NEW.actor_role,
        NEW.source_reference,
        NEW.correlation_id,
        NEW.provenance_contract_version
      ) IS DISTINCT FROM ROW(
        OLD.source_type,
        OLD.ingestion_batch_id,
        OLD.actor_type,
        OLD.actor_id,
        OLD.actor_role,
        OLD.source_reference,
        OLD.correlation_id,
        OLD.provenance_contract_version
      ) THEN
        RAISE EXCEPTION 'Entity creation provenance is immutable';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION capture_entity_provenance_event()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      context JSONB := provenance_current_context();
      old_data JSONB := CASE WHEN TG_OP = 'INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;
      new_data JSONB := CASE WHEN TG_OP = 'DELETE' THEN '{}'::jsonb ELSE to_jsonb(NEW) END;
      row_data JSONB;
      key_json JSONB := '{}'::jsonb;
      key_source_columns TEXT[] := string_to_array(TG_ARGV[1], ',');
      key_event_columns TEXT[] := string_to_array(TG_ARGV[2], ',');
      safe_fields TEXT[] := string_to_array(TG_ARGV[3], ',');
      changed_fields TEXT[];
      before_snapshot JSONB;
      after_snapshot JSONB;
      source_value TEXT;
      actor_value TEXT;
      actor_id_value UUID;
      actor_role_value TEXT;
      batch_id_value UUID;
      correlation_value UUID;
      operation_value UUID;
      contract_value SMALLINT;
      event_value TEXT := lower(TG_OP);
      effect_key_value TEXT;
      inserted_count INTEGER;
      key_columns_sql TEXT;
      key_values_sql TEXT;
      event_table TEXT := TG_ARGV[0];
      row_value JSONB;
      i INTEGER;
    BEGIN
      row_value := CASE WHEN TG_OP = 'DELETE' THEN old_data ELSE new_data END;
      source_value := COALESCE(NULLIF(context ->> 'source_type', ''), 'legacy_unknown');
      actor_value := COALESCE(NULLIF(context ->> 'actor_type', ''), 'unknown');
      actor_id_value := NULLIF(context ->> 'actor_id', '')::uuid;
      actor_role_value := NULLIF(context ->> 'actor_role', '');
      batch_id_value := NULLIF(context ->> 'ingestion_batch_id', '')::uuid;
      correlation_value := NULLIF(context ->> 'correlation_id', '')::uuid;
      contract_value := COALESCE(NULLIF(context ->> 'provenance_contract_version', '')::smallint, 0);
      operation_value := COALESCE(
        NULLIF(context ->> 'operation_id', '')::uuid,
        gen_random_uuid()
      );

      FOR i IN 1..array_length(key_source_columns, 1) LOOP
        key_json := key_json || jsonb_build_object(
          key_event_columns[i],
          row_value -> key_source_columns[i]
        );
      END LOOP;

      SELECT COALESCE(array_agg(changes.field_name ORDER BY changes.field_name), ARRAY[]::TEXT[])
      INTO changed_fields
      FROM (
        SELECT COALESCE(new_fields.key, old_fields.key) AS field_name,
          new_fields.value AS new_value,
          old_fields.value AS old_value
        FROM jsonb_each(new_data) AS new_fields
        FULL JOIN jsonb_each(old_data) AS old_fields USING (key)
      ) AS changes
      WHERE changes.new_value IS DISTINCT FROM changes.old_value
        AND changes.field_name NOT IN (
          'created_at',
          'updated_at',
          'source_type',
          'ingestion_batch_id',
          'actor_type',
          'actor_id',
          'actor_role',
          'source_reference',
          'correlation_id',
          'provenance_contract_version'
        );

      before_snapshot := provenance_safe_snapshot(old_data, safe_fields);
      after_snapshot := provenance_safe_snapshot(new_data, safe_fields);

      IF TG_OP = 'UPDATE' AND cardinality(changed_fields) = 0 THEN
        IF batch_id_value IS NOT NULL THEN
          effect_key_value := COALESCE(
            NULLIF(context ->> 'effect_key', ''),
            TG_TABLE_NAME || ':' || key_json::text || ':no_change:' || operation_value::text
          );
          INSERT INTO data_ingestion_batch_effects (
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
          UPDATE data_ingestion_batch_effects
          SET status = 'no_change', completed_at = clock_timestamp()
          WHERE batch_id = batch_id_value AND effect_key = effect_key_value;
        END IF;
        RETURN NULL;
      END IF;

      IF batch_id_value IS NOT NULL THEN
        effect_key_value := COALESCE(
          NULLIF(context ->> 'effect_key', ''),
          TG_TABLE_NAME || ':' || key_json::text || ':' || event_value || ':'
            || md5(changed_fields::text || before_snapshot::text || after_snapshot::text)
            || ':' || operation_value::text
        );
        INSERT INTO data_ingestion_batch_effects (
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

      SELECT string_agg(format('%I', column_name), ', ')
      INTO key_columns_sql
      FROM unnest(key_event_columns) AS keys(column_name);

      SELECT string_agg(format('($1 ->> %L)::uuid', column_name), ', ')
      INTO key_values_sql
      FROM unnest(key_event_columns) AS keys(column_name);

      EXECUTE format(
        'INSERT INTO %I (
           event_id, %s, event_type, occurred_at, recorded_at,
           actor_type, actor_id, actor_role, source_type, ingestion_batch_id,
           source_reference, correlation_id, operation_id,
           writer_contract_version, db_transaction_id, changed_fields,
           before_state, after_state, event_schema_version, reason_code
         )
         VALUES (
           gen_random_uuid(), %s, $2, NULLIF($3, '''')::timestamptz,
           clock_timestamp(), $4, $5, $6, $7, $8, $9, $10, $11, $12,
           pg_current_xact_id(), $13, $14, $15, 1, NULLIF($16, '''')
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
        UPDATE data_ingestion_batch_effects
        SET status = 'applied', completed_at = clock_timestamp()
        WHERE batch_id = batch_id_value AND effect_key = effect_key_value;
      END IF;

      RETURN NULL;
    END;
    $$;

    CREATE FUNCTION reject_audited_entity_delete()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'Hard delete of an audited entity is prohibited; use its soft-delete state';
    END;
    $$;

    CREATE FUNCTION reject_provenance_event_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'Provenance events are append-only';
    END;
    $$;

    CREATE FUNCTION populate_business_event_provenance()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      context JSONB := provenance_current_context();
      source_value TEXT;
      batch_id_value UUID;
      batch_reference TEXT;
    BEGIN
      PERFORM provenance_validate_context(context, TG_TABLE_NAME, TG_OP);
      source_value := COALESCE(NULLIF(context ->> 'source_type', ''), 'legacy_unknown');
      batch_id_value := NULLIF(context ->> 'ingestion_batch_id', '')::uuid;

      IF batch_id_value IS NOT NULL THEN
        SELECT source_reference INTO batch_reference
        FROM data_ingestion_batches
        WHERE id = batch_id_value AND source_type = source_value;
      END IF;

      NEW.source_type := source_value;
      NEW.ingestion_batch_id := batch_id_value;
      NEW.actor_type := COALESCE(NULLIF(context ->> 'actor_type', ''), 'unknown');
      NEW.actor_id := NULLIF(context ->> 'actor_id', '')::uuid;
      NEW.actor_role := NULLIF(context ->> 'actor_role', '');
      NEW.source_reference := COALESCE(
        NULLIF(context ->> 'source_reference', ''),
        batch_reference
      );
      NEW.correlation_id := NULLIF(context ->> 'correlation_id', '')::uuid;
      NEW.operation_id := COALESCE(
        NULLIF(context ->> 'operation_id', '')::uuid,
        NEW.operation_id,
        gen_random_uuid()
      );
      NEW.writer_contract_version :=
        COALESCE(NULLIF(context ->> 'provenance_contract_version', '')::smallint, 0);
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION record_business_event_effect()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      effect_key_value TEXT;
      inserted_count INTEGER;
    BEGIN
      IF NEW.ingestion_batch_id IS NULL THEN
        RETURN NEW;
      END IF;

      effect_key_value := 'business_event:' || TG_TABLE_NAME || ':' || NEW.id::text;
      INSERT INTO data_ingestion_batch_effects (
        batch_id, effect_key, operation_id, result_entity_type,
        result_entity_key, status
      )
      VALUES (
        NEW.ingestion_batch_id, effect_key_value, NEW.operation_id,
        TG_TABLE_NAME, jsonb_build_object('id', NEW.id), 'applying'
      )
      ON CONFLICT (batch_id, effect_key) DO NOTHING;

      GET DIAGNOSTICS inserted_count = ROW_COUNT;
      IF inserted_count = 0 THEN
        RAISE EXCEPTION 'Business event already has an ingestion effect';
      END IF;

      UPDATE data_ingestion_batch_effects
      SET status = 'applied', completed_at = clock_timestamp()
      WHERE batch_id = NEW.ingestion_batch_id AND effect_key = effect_key_value;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_business_event_correction()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      previous_event JSONB;
      key_column TEXT;
      key_columns TEXT[] := string_to_array(TG_ARGV[0], ',');
      event_id_column TEXT := COALESCE(NULLIF(TG_ARGV[1], ''), 'id');
    BEGIN
      IF NEW.event_type <> 'correction' THEN
        RETURN NEW;
      END IF;

      EXECUTE format(
        'SELECT to_jsonb(event_row) FROM %I event_row WHERE %I = $1',
        TG_TABLE_NAME,
        event_id_column
      )
      INTO previous_event
      USING NEW.supersedes_event_id;

      IF previous_event IS NULL THEN
        RAISE EXCEPTION 'Correction target does not exist';
      END IF;

      FOREACH key_column IN ARRAY key_columns LOOP
        IF (previous_event -> key_column)
          IS DISTINCT FROM (to_jsonb(NEW) -> key_column) THEN
          RAISE EXCEPTION 'A correction must refer to the same entity';
        END IF;
      END LOOP;

      RETURN NEW;
    END;
    $$;
  `);

  for (const target of entityTargets) {
    const eventKeys = target.eventKeys.join(', ');
    const sourceColumnConstraints = `
      ALTER TABLE ${target.table}
        ${provenanceColumns.map((column) => `ADD COLUMN ${column}`).join(',\n        ')},
        ADD CONSTRAINT ${target.table.slice(0, 30)}_source_fk
          FOREIGN KEY (source_type)
          REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
        ADD CONSTRAINT ${target.table.slice(0, 30)}_actor_fk
          FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE RESTRICT,
        ADD CONSTRAINT ${target.table.slice(0, 30)}_actor_ck CHECK (
          (actor_type = 'user' AND actor_id IS NOT NULL
            AND actor_role IN ('admin', 'spv', 'staff', 'customer'))
          OR
          (actor_type <> 'user' AND actor_id IS NULL AND actor_role IS NULL)
        ),
        ADD CONSTRAINT ${target.table.slice(0, 30)}_batch_source_fk
          FOREIGN KEY (ingestion_batch_id, source_type)
          REFERENCES data_ingestion_batches(id, source_type) ON DELETE RESTRICT;
      CREATE INDEX ${target.table.slice(0, 35)}_batch_idx
        ON ${target.table} (ingestion_batch_id);
      ${batchSourceCheck(target.table)}
    `;
    pgm.sql(sourceColumnConstraints);

    const eventKeyDefinitions = entityEventColumns(target);
    const eventTableSql = `
      CREATE TABLE ${target.eventTable} (
        event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ${eventKeyDefinitions},
        event_type TEXT NOT NULL CHECK (event_type IN ('insert', 'update', 'delete', 'correction')),
        occurred_at TIMESTAMPTZ,
        recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        actor_type TEXT NOT NULL CHECK (actor_type IN ('user', 'system', 'service', 'unknown')),
        actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
        actor_role TEXT CHECK (actor_role IN ('admin', 'spv', 'staff', 'customer')),
        source_type TEXT NOT NULL REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
        ingestion_batch_id UUID,
        source_reference TEXT,
        correlation_id UUID,
        operation_id UUID NOT NULL UNIQUE,
        writer_contract_version SMALLINT NOT NULL DEFAULT 0 CHECK (writer_contract_version >= 0),
        db_transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
        changed_fields TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
        before_state JSONB,
        after_state JSONB,
        event_schema_version SMALLINT NOT NULL DEFAULT 1 CHECK (event_schema_version > 0),
        reason_code TEXT,
        supersedes_event_id UUID,
        correction_reason_code TEXT,
        ${entityEventFk(target)},
        FOREIGN KEY (ingestion_batch_id, source_type)
          REFERENCES data_ingestion_batches(id, source_type) ON DELETE RESTRICT,
        FOREIGN KEY (ingestion_batch_id, operation_id)
          REFERENCES data_ingestion_batch_effects(batch_id, operation_id)
          DEFERRABLE INITIALLY DEFERRED,
        FOREIGN KEY (supersedes_event_id)
          REFERENCES ${target.eventTable}(event_id) ON DELETE RESTRICT,
        CHECK (
          (actor_type = 'user' AND actor_id IS NOT NULL
            AND actor_role IN ('admin', 'spv', 'staff', 'customer'))
          OR (actor_type <> 'user' AND actor_id IS NULL AND actor_role IS NULL)
        ),
        CHECK (
          source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
          OR ingestion_batch_id IS NOT NULL
        ),
        CHECK (before_state IS NULL OR jsonb_typeof(before_state) = 'object'),
        CHECK (after_state IS NULL OR jsonb_typeof(after_state) = 'object'),
        CHECK (
          (event_type = 'correction'
            AND supersedes_event_id IS NOT NULL
            AND NULLIF(BTRIM(correction_reason_code), '') IS NOT NULL)
          OR
          (event_type <> 'correction'
            AND supersedes_event_id IS NULL
            AND correction_reason_code IS NULL)
        )
      );

      CREATE UNIQUE INDEX ${target.eventTable.slice(0, 36)}_successor_uq
        ON ${target.eventTable} (supersedes_event_id)
        WHERE supersedes_event_id IS NOT NULL;
      CREATE INDEX ${target.eventTable.slice(0, 35)}_batch_recorded_idx
        ON ${target.eventTable} (ingestion_batch_id, recorded_at);
      CREATE INDEX ${target.eventTable.slice(0, 35)}_correlation_idx
        ON ${target.eventTable} (correlation_id)
        WHERE correlation_id IS NOT NULL;
      CREATE INDEX ${target.eventTable.slice(0, 35)}_target_recorded_idx
        ON ${target.eventTable} (${eventKeys}, recorded_at);

      CREATE TRIGGER ${target.eventTable.slice(0, 35)}_append_only
        BEFORE UPDATE OR DELETE ON ${target.eventTable}
        FOR EACH ROW EXECUTE FUNCTION reject_provenance_event_mutation();
      CREATE TRIGGER ${target.eventTable.slice(0, 35)}_no_truncate
        BEFORE TRUNCATE ON ${target.eventTable}
        FOR EACH STATEMENT EXECUTE FUNCTION reject_provenance_event_mutation();
      CREATE TRIGGER ${target.eventTable.slice(0, 35)}_correction_target
        BEFORE INSERT ON ${target.eventTable}
        FOR EACH ROW EXECUTE FUNCTION validate_business_event_correction('${eventKeys}', 'event_id');

      CREATE TRIGGER ${target.table.slice(0, 30)}_provenance_before
        BEFORE INSERT OR UPDATE ON ${target.table}
        FOR EACH ROW EXECUTE FUNCTION populate_entity_provenance();
      CREATE TRIGGER ${target.table.slice(0, 30)}_audit_after
        AFTER INSERT OR UPDATE ON ${target.table}
        FOR EACH ROW EXECUTE FUNCTION capture_entity_provenance_event(
          ${triggerArguments(target)}
        );
      CREATE TRIGGER ${target.table.slice(0, 30)}_no_hard_delete
        BEFORE DELETE ON ${target.table}
        FOR EACH ROW EXECUTE FUNCTION reject_audited_entity_delete();
    `;
    pgm.sql(eventTableSql);
  }

  pgm.sql(`
    ALTER TABLE reminder_events
      DROP CONSTRAINT reminder_events_type_check;
    ALTER TABLE reminder_events
      ADD CONSTRAINT reminder_events_type_check CHECK (
        event_type IN (
          'created', 'draft_updated', 'approved', 'rejected', 'assigned',
          'staff_approved', 'sent', 'responded', 'no_response', 'cancelled',
          'rescheduled', 'correction'
        )
      );

    ALTER TABLE followup_events
      DROP CONSTRAINT followup_events_type_check;
    ALTER TABLE followup_events
      ADD CONSTRAINT followup_events_type_check CHECK (
        event_type IN ('status', 'activity', 'recommendation', 'approved', 'assigned', 'correction')
      );

    ALTER TABLE reminder_events
      ADD COLUMN source_type TEXT NOT NULL DEFAULT 'legacy_unknown',
      ADD COLUMN ingestion_batch_id UUID,
      ADD COLUMN actor_type TEXT NOT NULL DEFAULT 'unknown'
        CHECK (actor_type IN ('user', 'system', 'service', 'unknown')),
      ADD COLUMN actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
      ADD COLUMN actor_role TEXT
        CHECK (actor_role IN ('admin', 'spv', 'staff', 'customer')),
      ADD COLUMN source_reference TEXT,
      ADD COLUMN correlation_id UUID,
      ADD COLUMN operation_id UUID NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN writer_contract_version SMALLINT NOT NULL DEFAULT 0
        CHECK (writer_contract_version >= 0),
      ADD COLUMN supersedes_event_id UUID,
      ADD COLUMN correction_reason_code TEXT,
      ADD CONSTRAINT reminder_events_source_fk
        FOREIGN KEY (source_type)
        REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
      ADD CONSTRAINT reminder_events_batch_source_fk
        FOREIGN KEY (ingestion_batch_id, source_type)
        REFERENCES data_ingestion_batches(id, source_type) ON DELETE RESTRICT,
      ADD CONSTRAINT reminder_events_batch_operation_fk
        FOREIGN KEY (ingestion_batch_id, operation_id)
        REFERENCES data_ingestion_batch_effects(batch_id, operation_id)
        DEFERRABLE INITIALLY DEFERRED,
      ADD CONSTRAINT reminder_events_supersedes_fk
        FOREIGN KEY (supersedes_event_id) REFERENCES reminder_events(id) ON DELETE RESTRICT,
      ADD CONSTRAINT reminder_events_operation_uq UNIQUE (operation_id),
      ADD CONSTRAINT reminder_events_actor_ck CHECK (
        (actor_type = 'user' AND actor_id IS NOT NULL
          AND actor_role IN ('admin', 'spv', 'staff', 'customer'))
        OR (actor_type <> 'user' AND actor_id IS NULL AND actor_role IS NULL)
      ),
      ADD CONSTRAINT reminder_events_batch_required_ck CHECK (
        source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
        OR ingestion_batch_id IS NOT NULL
      ),
      ADD CONSTRAINT reminder_events_correction_ck CHECK (
        (event_type = 'correction'
          AND supersedes_event_id IS NOT NULL
          AND NULLIF(BTRIM(correction_reason_code), '') IS NOT NULL)
        OR
        (event_type <> 'correction'
          AND supersedes_event_id IS NULL
          AND correction_reason_code IS NULL)
      );

    CREATE UNIQUE INDEX reminder_events_successor_uq
      ON reminder_events (supersedes_event_id)
      WHERE supersedes_event_id IS NOT NULL;
    CREATE INDEX reminder_events_batch_recorded_idx
      ON reminder_events (ingestion_batch_id, created_at);
    CREATE INDEX reminder_events_correlation_idx
      ON reminder_events (correlation_id) WHERE correlation_id IS NOT NULL;

    ALTER TABLE followup_events
      ADD COLUMN source_type TEXT NOT NULL DEFAULT 'legacy_unknown',
      ADD COLUMN ingestion_batch_id UUID,
      ADD COLUMN actor_type TEXT NOT NULL DEFAULT 'unknown'
        CHECK (actor_type IN ('user', 'system', 'service', 'unknown')),
      ADD COLUMN actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
      ADD COLUMN actor_role TEXT
        CHECK (actor_role IN ('admin', 'spv', 'staff', 'customer')),
      ADD COLUMN source_reference TEXT,
      ADD COLUMN correlation_id UUID,
      ADD COLUMN operation_id UUID NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN writer_contract_version SMALLINT NOT NULL DEFAULT 0
        CHECK (writer_contract_version >= 0),
      ADD COLUMN supersedes_event_id UUID,
      ADD COLUMN correction_reason_code TEXT,
      ADD CONSTRAINT followup_events_source_fk
        FOREIGN KEY (source_type)
        REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
      ADD CONSTRAINT followup_events_batch_source_fk
        FOREIGN KEY (ingestion_batch_id, source_type)
        REFERENCES data_ingestion_batches(id, source_type) ON DELETE RESTRICT,
      ADD CONSTRAINT followup_events_batch_operation_fk
        FOREIGN KEY (ingestion_batch_id, operation_id)
        REFERENCES data_ingestion_batch_effects(batch_id, operation_id)
        DEFERRABLE INITIALLY DEFERRED,
      ADD CONSTRAINT followup_events_supersedes_fk
        FOREIGN KEY (supersedes_event_id) REFERENCES followup_events(id) ON DELETE RESTRICT,
      ADD CONSTRAINT followup_events_operation_uq UNIQUE (operation_id),
      ADD CONSTRAINT followup_events_actor_ck CHECK (
        (actor_type = 'user' AND actor_id IS NOT NULL
          AND actor_role IN ('admin', 'spv', 'staff', 'customer'))
        OR (actor_type <> 'user' AND actor_id IS NULL AND actor_role IS NULL)
      ),
      ADD CONSTRAINT followup_events_batch_required_ck CHECK (
        source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
        OR ingestion_batch_id IS NOT NULL
      ),
      ADD CONSTRAINT followup_events_correction_ck CHECK (
        (event_type = 'correction'
          AND supersedes_event_id IS NOT NULL
          AND NULLIF(BTRIM(correction_reason_code), '') IS NOT NULL)
        OR
        (event_type <> 'correction'
          AND supersedes_event_id IS NULL
          AND correction_reason_code IS NULL)
      );

    CREATE UNIQUE INDEX followup_events_successor_uq
      ON followup_events (supersedes_event_id)
      WHERE supersedes_event_id IS NOT NULL;
    CREATE INDEX followup_events_batch_recorded_idx
      ON followup_events (ingestion_batch_id, created_at);
    CREATE INDEX followup_events_correlation_idx
      ON followup_events (correlation_id) WHERE correlation_id IS NOT NULL;

    CREATE TRIGGER reminder_events_provenance_before
      BEFORE INSERT ON reminder_events
      FOR EACH ROW EXECUTE FUNCTION populate_business_event_provenance();
    CREATE TRIGGER reminder_events_effect_after
      AFTER INSERT ON reminder_events
      FOR EACH ROW EXECUTE FUNCTION record_business_event_effect();
    CREATE TRIGGER reminder_events_append_only
      BEFORE UPDATE OR DELETE ON reminder_events
      FOR EACH ROW EXECUTE FUNCTION reject_provenance_event_mutation();
    CREATE TRIGGER reminder_events_no_truncate
      BEFORE TRUNCATE ON reminder_events
      FOR EACH STATEMENT EXECUTE FUNCTION reject_provenance_event_mutation();
    CREATE TRIGGER reminder_events_correction_target
      BEFORE INSERT ON reminder_events
      FOR EACH ROW EXECUTE FUNCTION validate_business_event_correction('reminder_id', 'id');

    CREATE TRIGGER followup_events_provenance_before
      BEFORE INSERT ON followup_events
      FOR EACH ROW EXECUTE FUNCTION populate_business_event_provenance();
    CREATE TRIGGER followup_events_effect_after
      AFTER INSERT ON followup_events
      FOR EACH ROW EXECUTE FUNCTION record_business_event_effect();
    CREATE TRIGGER followup_events_append_only
      BEFORE UPDATE OR DELETE ON followup_events
      FOR EACH ROW EXECUTE FUNCTION reject_provenance_event_mutation();
    CREATE TRIGGER followup_events_no_truncate
      BEFORE TRUNCATE ON followup_events
      FOR EACH STATEMENT EXECUTE FUNCTION reject_provenance_event_mutation();
    CREATE TRIGGER followup_events_correction_target
      BEFORE INSERT ON followup_events
      FOR EACH ROW EXECUTE FUNCTION validate_business_event_correction(
        'customer_id,followup_id', 'id'
      );
  `);

  for (const target of entityTargets) {
    pgm.sql(`
      CREATE INDEX ${target.table.slice(0, 35)}_source_idx
        ON ${target.table} (source_type);
      CREATE INDEX ${target.table.slice(0, 35)}_correlation_idx
        ON ${target.table} (correlation_id)
        WHERE correlation_id IS NOT NULL;
    `);
  }
};

/**
 * Event history and entity provenance are retained; rollback must be an application rollback.
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {never}
 */
export const down = () => {
  throw new Error('Entity provenance and audit events are intentionally irreversible.');
};
