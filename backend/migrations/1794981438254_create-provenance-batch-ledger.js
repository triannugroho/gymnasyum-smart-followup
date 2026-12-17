/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE provenance_source_types (
      source_type TEXT PRIMARY KEY,
      CHECK (source_type IN (
        'operational_api',
        'fixture',
        'migration',
        'bootstrap',
        'import',
        'manual_admin',
        'legacy_unknown',
        'scheduler'
      ))
    );

    INSERT INTO provenance_source_types (source_type)
    VALUES
      ('operational_api'),
      ('fixture'),
      ('migration'),
      ('bootstrap'),
      ('import'),
      ('manual_admin'),
      ('legacy_unknown'),
      ('scheduler');

    CREATE FUNCTION reject_provenance_catalog_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'Provenance catalogs are immutable';
    END;
    $$;

    CREATE TRIGGER provenance_source_types_no_row_mutation
      BEFORE UPDATE OR DELETE ON provenance_source_types
      FOR EACH ROW EXECUTE FUNCTION reject_provenance_catalog_mutation();

    CREATE TRIGGER provenance_source_types_no_truncate
      BEFORE TRUNCATE ON provenance_source_types
      FOR EACH STATEMENT EXECUTE FUNCTION reject_provenance_catalog_mutation();

    CREATE TABLE data_ingestion_batches (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      source_type TEXT NOT NULL
        REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
      source_reference TEXT,
      manifest_sha256 CHAR(64),
      actor_type TEXT NOT NULL
        CHECK (actor_type IN ('user', 'system', 'service', 'unknown')),
      actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
      actor_role TEXT
        CHECK (actor_role IN ('admin', 'spv', 'staff', 'customer')),
      correlation_id UUID,
      job_name TEXT,
      scheduled_for TIMESTAMPTZ,
      status TEXT NOT NULL
        CHECK (status IN ('queued', 'running', 'retryable', 'succeeded', 'failed', 'cancelled')),
      started_at TIMESTAMPTZ,
      completed_at TIMESTAMPTZ,
      processed_count BIGINT NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
      success_count BIGINT NOT NULL DEFAULT 0 CHECK (success_count >= 0),
      failed_count BIGINT NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
      attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
      active_attempt_no INTEGER,
      lease_token UUID,
      lease_until TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (id, source_type),
      CHECK (
        (actor_type = 'user' AND actor_id IS NOT NULL AND actor_role IS NOT NULL)
        OR
        (actor_type <> 'user' AND actor_id IS NULL AND actor_role IS NULL)
      ),
      CHECK (
        source_type <> 'manual_admin'
        OR (actor_type = 'user' AND actor_role = 'admin')
      ),
      CHECK (
        source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import', 'scheduler')
        OR (
          source_reference IS NOT NULL
          AND BTRIM(source_reference) <> ''
        )
      ),
      CHECK (
        source_type NOT IN ('fixture', 'migration', 'bootstrap', 'import')
        OR (
          manifest_sha256 IS NOT NULL
          AND manifest_sha256 ~ '^[0-9a-f]{64}$'
        )
      ),
      CHECK (
        manifest_sha256 IS NULL OR manifest_sha256 ~ '^[0-9a-f]{64}$'
      ),
      CHECK (
        (source_type = 'scheduler'
          AND NULLIF(BTRIM(job_name), '') IS NOT NULL
          AND scheduled_for IS NOT NULL)
        OR
        (source_type <> 'scheduler' AND job_name IS NULL AND scheduled_for IS NULL)
      ),
      CHECK (
        (status = 'running' AND source_type = 'scheduler'
          AND active_attempt_no IS NOT NULL
          AND lease_token IS NOT NULL
          AND lease_until IS NOT NULL)
        OR
        (status = 'running' AND source_type <> 'scheduler'
          AND active_attempt_no IS NULL
          AND lease_token IS NULL
          AND lease_until IS NULL)
        OR
        (status <> 'running'
          AND active_attempt_no IS NULL
          AND lease_token IS NULL
          AND lease_until IS NULL)
      ),
      CHECK (
        active_attempt_no IS NULL
        OR active_attempt_no BETWEEN 1 AND attempt_count
      ),
      CHECK (
        (status IN ('succeeded', 'failed', 'cancelled')
          AND completed_at IS NOT NULL
          AND processed_count = success_count + failed_count)
        OR
        (status NOT IN ('succeeded', 'failed', 'cancelled')
          AND completed_at IS NULL)
      )
    );

    CREATE INDEX data_ingestion_batches_status_idx
      ON data_ingestion_batches (source_type, status, scheduled_for);

    CREATE UNIQUE INDEX data_ingestion_batches_scheduler_slot_uq
      ON data_ingestion_batches (job_name, scheduled_for)
      WHERE source_type = 'scheduler';

    CREATE TABLE data_ingestion_batch_attempts (
      attempt_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      batch_id UUID NOT NULL
        REFERENCES data_ingestion_batches(id) ON DELETE RESTRICT,
      attempt_no INTEGER NOT NULL CHECK (attempt_no > 0),
      lease_token UUID,
      lease_until TIMESTAMPTZ,
      status TEXT NOT NULL
        CHECK (status IN ('running', 'succeeded', 'failed', 'abandoned')),
      started_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      completed_at TIMESTAMPTZ,
      processed_count BIGINT NOT NULL DEFAULT 0 CHECK (processed_count >= 0),
      success_count BIGINT NOT NULL DEFAULT 0 CHECK (success_count >= 0),
      failed_count BIGINT NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
      failure_reason_code TEXT,
      UNIQUE (batch_id, attempt_no),
      UNIQUE (batch_id, attempt_no, lease_token, lease_until),
      CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
      CHECK (
        (status = 'running' AND completed_at IS NULL)
        OR
        (status <> 'running' AND completed_at IS NOT NULL
          AND processed_count = success_count + failed_count)
      )
    );

    CREATE FUNCTION validate_ingestion_batch_attempt()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      batch_source TEXT;
      expected_attempt_count INTEGER;
    BEGIN
      SELECT source_type, attempt_count
      INTO batch_source, expected_attempt_count
      FROM data_ingestion_batches
      WHERE id = NEW.batch_id
      FOR UPDATE;

      IF NOT FOUND OR NEW.attempt_no > expected_attempt_count THEN
        RAISE EXCEPTION 'Batch attempt does not match an existing batch attempt number';
      END IF;

      IF (batch_source = 'scheduler'
        AND (NEW.lease_token IS NULL OR NEW.lease_until IS NULL))
        OR
        (batch_source <> 'scheduler'
          AND (NEW.lease_token IS NOT NULL OR NEW.lease_until IS NOT NULL)) THEN
        RAISE EXCEPTION 'Lease fields are required only for scheduler attempts';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER data_ingestion_batch_attempts_lease_guard
      BEFORE INSERT OR UPDATE ON data_ingestion_batch_attempts
      FOR EACH ROW EXECUTE FUNCTION validate_ingestion_batch_attempt();

    CREATE FUNCTION guard_ingestion_batch_transition()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status NOT IN ('queued', 'running') THEN
          RAISE EXCEPTION 'Ingestion batches must start queued or running';
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Ingestion batch history is retained';
      END IF;

      IF ROW(
        OLD.id, OLD.source_type, OLD.source_reference, OLD.manifest_sha256,
        OLD.actor_type, OLD.actor_id, OLD.actor_role, OLD.correlation_id,
        OLD.job_name, OLD.scheduled_for, OLD.created_at
      ) IS DISTINCT FROM ROW(
        NEW.id, NEW.source_type, NEW.source_reference, NEW.manifest_sha256,
        NEW.actor_type, NEW.actor_id, NEW.actor_role, NEW.correlation_id,
        NEW.job_name, NEW.scheduled_for, NEW.created_at
      ) THEN
        RAISE EXCEPTION 'Ingestion batch identity is immutable';
      END IF;

      IF OLD.status IN ('succeeded', 'failed', 'cancelled')
        OR NEW.status NOT IN ('queued', 'running', 'retryable', 'succeeded', 'failed', 'cancelled')
        OR NOT (
          NEW.status = OLD.status
          OR (OLD.status = 'queued' AND NEW.status IN ('running', 'cancelled'))
          OR (OLD.status = 'running'
            AND NEW.status IN ('retryable', 'succeeded', 'failed', 'cancelled'))
          OR (OLD.status = 'retryable' AND NEW.status IN ('running', 'failed', 'cancelled'))
        ) THEN
        RAISE EXCEPTION 'Invalid or terminal ingestion batch transition';
      END IF;

      IF NEW.attempt_count < OLD.attempt_count
        OR NEW.attempt_count > OLD.attempt_count + 1 THEN
        RAISE EXCEPTION 'Ingestion batch attempt numbers must increase sequentially';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER data_ingestion_batches_transition
      BEFORE INSERT OR UPDATE OR DELETE ON data_ingestion_batches
      FOR EACH ROW EXECUTE FUNCTION guard_ingestion_batch_transition();

    CREATE FUNCTION guard_ingestion_batch_attempt_transition()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'running' THEN
          RAISE EXCEPTION 'Batch attempts must start running';
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Ingestion batch attempt history is retained';
      END IF;

      IF ROW(
        OLD.batch_id, OLD.attempt_no, OLD.lease_token, OLD.lease_until, OLD.started_at
      ) IS DISTINCT FROM ROW(
        NEW.batch_id, NEW.attempt_no, NEW.lease_token, NEW.lease_until, NEW.started_at
      ) OR OLD.status <> 'running'
        OR NEW.status NOT IN ('running', 'succeeded', 'failed', 'abandoned') THEN
        RAISE EXCEPTION 'Invalid or terminal ingestion batch attempt transition';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER data_ingestion_batch_attempts_transition
      BEFORE INSERT OR UPDATE OR DELETE ON data_ingestion_batch_attempts
      FOR EACH ROW EXECUTE FUNCTION guard_ingestion_batch_attempt_transition();

    CREATE FUNCTION assert_ingestion_batch_consistency(batch_id_value UUID)
    RETURNS VOID
    LANGUAGE plpgsql
    AS $$
    DECLARE
      batch_row data_ingestion_batches%ROWTYPE;
      actual_count BIGINT;
      running_attempt_count BIGINT;
      latest_attempt data_ingestion_batch_attempts%ROWTYPE;
    BEGIN
      SELECT * INTO batch_row
      FROM data_ingestion_batches
      WHERE id = batch_id_value
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Ingestion batch is required for attempt validation';
      END IF;

      SELECT COUNT(*) INTO actual_count
      FROM data_ingestion_batch_attempts
      WHERE batch_id = batch_row.id;

      SELECT COUNT(*) INTO running_attempt_count
      FROM data_ingestion_batch_attempts
      WHERE batch_id = batch_row.id AND status = 'running';

      SELECT * INTO latest_attempt
      FROM data_ingestion_batch_attempts
      WHERE batch_id = batch_row.id
      ORDER BY attempt_no DESC
      LIMIT 1;

      IF actual_count <> batch_row.attempt_count THEN
        RAISE EXCEPTION 'Ingestion batch attempt_count does not match attempt ledger';
      END IF;

      IF batch_row.status = 'queued' AND (
        batch_row.attempt_count <> 0
        OR batch_row.processed_count <> 0
        OR batch_row.success_count <> 0
        OR batch_row.failed_count <> 0
      ) THEN
        RAISE EXCEPTION 'Queued ingestion batches cannot have attempts or completed effects';
      END IF;

      IF batch_row.status = 'running' AND (
        batch_row.attempt_count = 0
        OR latest_attempt.status IS DISTINCT FROM 'running'
        OR running_attempt_count <> 1
        OR batch_row.active_attempt_no IS DISTINCT FROM latest_attempt.attempt_no
      ) THEN
        RAISE EXCEPTION 'Running ingestion batches require a running attempt';
      END IF;

      IF batch_row.status <> 'running' AND running_attempt_count <> 0 THEN
        RAISE EXCEPTION 'Non-running ingestion batches cannot have a running attempt';
      END IF;

      IF batch_row.status = 'succeeded' AND (
        batch_row.attempt_count = 0
        OR latest_attempt.status IS DISTINCT FROM 'succeeded'
      ) THEN
        RAISE EXCEPTION 'Successful ingestion batches require a successful attempt';
      END IF;

      IF batch_row.status = 'failed' AND (
        batch_row.attempt_count = 0
        OR (
          latest_attempt.status IS DISTINCT FROM 'failed'
          AND latest_attempt.status IS DISTINCT FROM 'abandoned'
        )
      ) THEN
        RAISE EXCEPTION 'Failed ingestion batches require a finished attempt';
      END IF;

      IF batch_row.status = 'cancelled' AND batch_row.attempt_count > 0 AND (
        latest_attempt.status IS DISTINCT FROM 'failed'
        AND latest_attempt.status IS DISTINCT FROM 'abandoned'
      ) THEN
        RAISE EXCEPTION 'Failed or cancelled ingestion batches require a finished attempt';
      END IF;

      IF batch_row.status = 'cancelled' AND batch_row.attempt_count = 0 AND (
        batch_row.processed_count <> 0
        OR batch_row.success_count <> 0
        OR batch_row.failed_count <> 0
      ) THEN
        RAISE EXCEPTION 'Cancelled ingestion batches without attempts cannot have effect counts';
      END IF;

      IF batch_row.status = 'retryable' AND (
        batch_row.attempt_count = 0
        OR (
          latest_attempt.status IS DISTINCT FROM 'failed'
          AND latest_attempt.status IS DISTINCT FROM 'abandoned'
        )
      ) THEN
        RAISE EXCEPTION 'Retryable ingestion batches require a failed or abandoned attempt';
      END IF;

      IF batch_row.status IN ('succeeded', 'failed', 'cancelled')
        AND batch_row.attempt_count > 0
        AND ROW(
          batch_row.processed_count, batch_row.success_count, batch_row.failed_count
        ) IS DISTINCT FROM ROW(
          latest_attempt.processed_count,
          latest_attempt.success_count,
          latest_attempt.failed_count
        ) THEN
        RAISE EXCEPTION 'Terminal ingestion batch counters must match the latest attempt';
      END IF;

      RETURN;
    END;
    $$;

    CREATE FUNCTION validate_ingestion_batch_attempt_count()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      PERFORM assert_ingestion_batch_consistency(NEW.id);
      RETURN NULL;
    END;
    $$;

    CREATE FUNCTION validate_ingestion_batch_attempt_change()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
        PERFORM assert_ingestion_batch_consistency(OLD.batch_id);
      END IF;

      IF TG_OP = 'INSERT' THEN
        PERFORM assert_ingestion_batch_consistency(NEW.batch_id);
      ELSIF TG_OP = 'UPDATE' AND NEW.batch_id IS DISTINCT FROM OLD.batch_id THEN
        PERFORM assert_ingestion_batch_consistency(NEW.batch_id);
      END IF;

      RETURN NULL;
    END;
    $$;

    CREATE CONSTRAINT TRIGGER data_ingestion_batches_attempt_count
      AFTER INSERT OR UPDATE ON data_ingestion_batches
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_ingestion_batch_attempt_count();

    CREATE CONSTRAINT TRIGGER data_ingestion_batch_attempts_consistency
      AFTER INSERT OR UPDATE OR DELETE ON data_ingestion_batch_attempts
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION validate_ingestion_batch_attempt_change();

    ALTER TABLE data_ingestion_batches
      ADD CONSTRAINT data_ingestion_batches_active_attempt_fk
      FOREIGN KEY (id, active_attempt_no, lease_token, lease_until)
      REFERENCES data_ingestion_batch_attempts
        (batch_id, attempt_no, lease_token, lease_until)
      DEFERRABLE INITIALLY DEFERRED;

    CREATE INDEX data_ingestion_batch_attempts_batch_idx
      ON data_ingestion_batch_attempts (batch_id, attempt_no DESC);

    CREATE TABLE data_ingestion_batch_effects (
      batch_id UUID NOT NULL
        REFERENCES data_ingestion_batches(id) ON DELETE RESTRICT,
      effect_key TEXT NOT NULL CHECK (NULLIF(BTRIM(effect_key), '') IS NOT NULL),
      operation_id UUID NOT NULL UNIQUE,
      result_entity_type TEXT NOT NULL,
      result_entity_key JSONB NOT NULL
        CHECK (jsonb_typeof(result_entity_key) = 'object'),
      status TEXT NOT NULL
        CHECK (status IN ('applying', 'applied', 'no_change')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      completed_at TIMESTAMPTZ,
      PRIMARY KEY (batch_id, effect_key),
      UNIQUE (batch_id, operation_id),
      CHECK (
        (status = 'applying' AND completed_at IS NULL)
        OR
        (status IN ('applied', 'no_change') AND completed_at IS NOT NULL)
      )
    );

    CREATE FUNCTION enforce_ingestion_effect_transition()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Ingestion effects are immutable';
      END IF;

      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'applying' OR NEW.completed_at IS NOT NULL THEN
          RAISE EXCEPTION 'Ingestion effects must start in applying status';
        END IF;
        RETURN NEW;
      END IF;

      IF ROW(
        OLD.batch_id,
        OLD.effect_key,
        OLD.operation_id,
        OLD.result_entity_type,
        OLD.result_entity_key,
        OLD.created_at
      ) IS DISTINCT FROM ROW(
        NEW.batch_id,
        NEW.effect_key,
        NEW.operation_id,
        NEW.result_entity_type,
        NEW.result_entity_key,
        NEW.created_at
      ) THEN
        RAISE EXCEPTION 'Ingestion effect identity is immutable';
      END IF;

      IF OLD.status <> 'applying'
        OR NEW.status NOT IN ('applied', 'no_change')
        OR NEW.completed_at IS NULL THEN
        RAISE EXCEPTION 'Only applying effects may transition to a final status';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE TRIGGER data_ingestion_batch_effects_transition
      BEFORE INSERT OR UPDATE OR DELETE ON data_ingestion_batch_effects
      FOR EACH ROW EXECUTE FUNCTION enforce_ingestion_effect_transition();

    CREATE FUNCTION enforce_ingestion_effect_terminal()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      final_status TEXT;
    BEGIN
      SELECT status INTO final_status
      FROM data_ingestion_batch_effects
      WHERE batch_id = NEW.batch_id AND effect_key = NEW.effect_key;

      IF final_status IS DISTINCT FROM 'applied'
        AND final_status IS DISTINCT FROM 'no_change' THEN
        RAISE EXCEPTION 'An applying ingestion effect cannot be committed';
      END IF;

      RETURN NULL;
    END;
    $$;

    CREATE CONSTRAINT TRIGGER data_ingestion_batch_effects_terminal
      AFTER INSERT OR UPDATE ON data_ingestion_batch_effects
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION enforce_ingestion_effect_terminal();

    CREATE TABLE provenance_writer_role_map (
      login_role NAME PRIMARY KEY,
      source_type TEXT NOT NULL
        REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
      contract_version SMALLINT NOT NULL CHECK (contract_version > 0),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE provenance_write_gaps (
      gap_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      login_role NAME NOT NULL,
      target_table TEXT NOT NULL,
      operation_type TEXT NOT NULL
        CHECK (operation_type IN ('INSERT', 'UPDATE', 'DELETE')),
      source_type TEXT NOT NULL
        REFERENCES provenance_source_types(source_type) ON DELETE RESTRICT,
      writer_contract_version SMALLINT NOT NULL DEFAULT 0,
      correlation_id UUID,
      db_transaction_id xid8 NOT NULL DEFAULT pg_current_xact_id(),
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE INDEX provenance_write_gaps_recorded_idx
      ON provenance_write_gaps (recorded_at DESC);
  `);
};

/**
 * Provenance and audit records are retained; rollback must be an application rollback.
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {never}
 */
export const down = () => {
  throw new Error('Provenance batch ledger is intentionally irreversible.');
};
