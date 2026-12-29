/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE FUNCTION ml_is_numeric_feature_object(feature_values JSONB)
    RETURNS BOOLEAN
    LANGUAGE plpgsql
    IMMUTABLE
    AS $$
    DECLARE
      feature RECORD;
    BEGIN
      IF feature_values IS NULL OR jsonb_typeof(feature_values) <> 'object' THEN
        RETURN FALSE;
      END IF;

      FOR feature IN SELECT key, value FROM jsonb_each(feature_values) LOOP
        IF feature.key !~ '^[a-z][a-z0-9_]{0,62}$'
          OR jsonb_typeof(feature.value) NOT IN ('number', 'boolean', 'null') THEN
          RETURN FALSE;
        END IF;
      END LOOP;

      RETURN TRUE;
    END;
    $$;

    CREATE FUNCTION ml_is_nonnegative_integer_object(count_values JSONB)
    RETURNS BOOLEAN
    LANGUAGE plpgsql
    IMMUTABLE
    AS $$
    DECLARE
      item RECORD;
      count_value NUMERIC;
    BEGIN
      IF count_values IS NULL OR jsonb_typeof(count_values) <> 'object' THEN
        RETURN FALSE;
      END IF;

      FOR item IN SELECT key, value FROM jsonb_each(count_values) LOOP
        IF item.key !~ '^[a-z][a-z0-9_]{0,62}$'
          OR jsonb_typeof(item.value) <> 'number' THEN
          RETURN FALSE;
        END IF;

        count_value := item.value::text::numeric;
        IF count_value < 0 OR count_value <> trunc(count_value) THEN
          RETURN FALSE;
        END IF;
      END LOOP;

      RETURN TRUE;
    END;
    $$;

    CREATE FUNCTION ml_is_json_object(input_json JSONB)
    RETURNS BOOLEAN
    LANGUAGE SQL
    IMMUTABLE
    AS $$
      SELECT input_json IS NOT NULL AND jsonb_typeof(input_json) = 'object';
    $$;

    CREATE SCHEMA ml_private;
    REVOKE ALL ON SCHEMA ml_private FROM PUBLIC;

    CREATE TABLE ml_label_definitions (
      label_definition_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      label_name TEXT NOT NULL CHECK (label_name ~ '^[a-z][a-z0-9_-]{0,62}$'),
      version INTEGER NOT NULL CHECK (version > 0),
      target_definition TEXT NOT NULL CHECK (target_definition ~ '^[a-z][a-z0-9_./:-]{0,127}$'),
      observation_window INTERVAL NOT NULL CHECK (observation_window > INTERVAL '0'),
      prediction_horizon INTERVAL NOT NULL CHECK (prediction_horizon > INTERVAL '0'),
      label_kind TEXT NOT NULL CHECK (label_kind IN ('ground_truth', 'proxy', 'rule_generated')),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending_qa', 'approved', 'rejected', 'proxy_research_only')),
      created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      approval_reason_code TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      approved_at TIMESTAMPTZ,
      UNIQUE (label_name, version),
      CHECK (
        (
          status IN ('approved', 'proxy_research_only')
          AND reviewed_by IS NOT NULL
          AND approved_at IS NOT NULL
          AND NULLIF(BTRIM(approval_reason_code), '') IS NOT NULL
        )
        OR (
          status = 'rejected'
          AND reviewed_by IS NOT NULL
          AND approved_at IS NULL
          AND NULLIF(BTRIM(approval_reason_code), '') IS NOT NULL
        )
        OR (
          status IN ('draft', 'pending_qa')
          AND reviewed_by IS NULL
          AND approved_at IS NULL
        )
      ),
      CHECK (
        (label_kind = 'ground_truth' AND status <> 'proxy_research_only')
        OR
        (label_kind <> 'ground_truth' AND status <> 'approved')
      ),
      CHECK (
        approval_reason_code IS NULL
        OR approval_reason_code ~ '^[a-z0-9_./:-]{1,128}$'
      )
    );

    CREATE TABLE ml_dataset_versions (
      dataset_version_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_name TEXT NOT NULL CHECK (dataset_name ~ '^[a-z][a-z0-9_-]{0,62}$'),
      version_number INTEGER NOT NULL CHECK (version_number > 0),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending_qa', 'approved', 'rejected', 'proxy_research_only')),
      schema_version TEXT NOT NULL,
      feature_definition_version TEXT NOT NULL,
      split_strategy TEXT NOT NULL,
      split_algorithm_version TEXT NOT NULL,
      random_seed TEXT,
      cutoff_at TIMESTAMPTZ NOT NULL,
      observation_window INTERVAL NOT NULL CHECK (observation_window > INTERVAL '0'),
      prediction_horizon INTERVAL NOT NULL CHECK (prediction_horizon > INTERVAL '0'),
      source_inclusion_policy JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (ml_is_json_object(source_inclusion_policy)),
      source_watermarks JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (ml_is_json_object(source_watermarks)),
      row_counts JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (ml_is_nonnegative_integer_object(row_counts)),
      manifest_sha256 CHAR(64),
      code_version TEXT NOT NULL,
      created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      approval_reason_code TEXT,
      revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      approved_at TIMESTAMPTZ,
      sealed_at TIMESTAMPTZ,
      UNIQUE (dataset_name, version_number),
      CHECK (
        manifest_sha256 IS NULL OR manifest_sha256 ~ '^[0-9a-f]{64}$'
      ),
      CHECK (
        approval_reason_code IS NULL
        OR approval_reason_code ~ '^[a-z0-9_./:-]{1,128}$'
      ),
      CHECK (
        (
          status IN ('approved', 'proxy_research_only')
          AND manifest_sha256 IS NOT NULL
          AND manifest_sha256 ~ '^[0-9a-f]{64}$'
          AND reviewed_by IS NOT NULL
          AND approved_at IS NOT NULL
          AND sealed_at IS NOT NULL
        )
        OR (
          status = 'rejected'
          AND reviewed_by IS NOT NULL
          AND approved_at IS NOT NULL
          AND sealed_at IS NULL
          AND NULLIF(BTRIM(approval_reason_code), '') IS NOT NULL
        )
        OR (
          status IN ('draft', 'pending_qa')
          AND reviewed_by IS NULL
          AND approved_at IS NULL
          AND sealed_at IS NULL
        )
      )
    );

    CREATE INDEX ml_dataset_versions_status_idx
      ON ml_dataset_versions (status, created_at DESC);

    CREATE TABLE ml_dataset_label_definitions (
      dataset_version_id UUID NOT NULL
        REFERENCES ml_dataset_versions(dataset_version_id) ON DELETE RESTRICT,
      label_definition_id UUID NOT NULL
        REFERENCES ml_label_definitions(label_definition_id) ON DELETE RESTRICT,
      PRIMARY KEY (dataset_version_id, label_definition_id)
    );

    CREATE TABLE ml_private.ml_dataset_subjects (
      dataset_version_id UUID NOT NULL
        REFERENCES ml_dataset_versions(dataset_version_id) ON DELETE RESTRICT,
      subject_key UUID NOT NULL,
      customer_id UUID NOT NULL
        REFERENCES customers(id) ON DELETE RESTRICT,
      PRIMARY KEY (dataset_version_id, subject_key),
      UNIQUE (dataset_version_id, customer_id),
      UNIQUE (dataset_version_id, subject_key, customer_id)
    );

    REVOKE ALL ON TABLE ml_private.ml_dataset_subjects FROM PUBLIC;

    CREATE TABLE ml_examples (
      example_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_version_id UUID NOT NULL
        REFERENCES ml_dataset_versions(dataset_version_id) ON DELETE RESTRICT,
      subject_key UUID NOT NULL,
      prediction_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (dataset_version_id, example_id),
      UNIQUE (dataset_version_id, example_id, subject_key),
      FOREIGN KEY (dataset_version_id, subject_key)
        REFERENCES ml_private.ml_dataset_subjects(dataset_version_id, subject_key)
        ON DELETE RESTRICT
    );

    CREATE TABLE ml_feature_snapshots (
      feature_snapshot_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_version_id UUID NOT NULL,
      example_id UUID NOT NULL,
      feature_definition_version TEXT NOT NULL,
      feature_as_of_at TIMESTAMPTZ NOT NULL,
      feature_values JSONB NOT NULL
        CHECK (ml_is_numeric_feature_object(feature_values)),
      snapshot_sha256 CHAR(64) NOT NULL
        CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
      captured_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (dataset_version_id, example_id, feature_snapshot_id),
      FOREIGN KEY (dataset_version_id, example_id)
        REFERENCES ml_examples(dataset_version_id, example_id) ON DELETE RESTRICT
    );

    CREATE TABLE ml_example_labels (
      label_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_version_id UUID NOT NULL,
      label_definition_id UUID NOT NULL,
      example_id UUID NOT NULL,
      feature_snapshot_id UUID NOT NULL,
      label_value JSONB NOT NULL
        CHECK (jsonb_typeof(label_value) IN ('number', 'boolean')),
      label_source TEXT NOT NULL
        CHECK (label_source IN ('ground_truth', 'rule_generated', 'derived_proxy')),
      label_observed_at TIMESTAMPTZ NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'pending_qa', 'approved', 'rejected', 'proxy_research_only')),
      evidence_code TEXT CHECK (
        evidence_code IS NULL OR evidence_code ~ '^[a-z0-9_./:-]{1,128}$'
      ),
      reviewed_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      UNIQUE (dataset_version_id, label_definition_id, example_id, feature_snapshot_id, label_id),
      FOREIGN KEY (dataset_version_id, label_definition_id)
        REFERENCES ml_dataset_label_definitions(dataset_version_id, label_definition_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (dataset_version_id, example_id, feature_snapshot_id)
        REFERENCES ml_feature_snapshots(dataset_version_id, example_id, feature_snapshot_id)
        ON DELETE RESTRICT,
      CHECK (
        (status = 'approved'
          AND label_source = 'ground_truth'
          AND reviewed_by IS NOT NULL
          AND reviewed_at IS NOT NULL
          AND NULLIF(BTRIM(evidence_code), '') IS NOT NULL)
        OR
        (
          status IN ('rejected', 'proxy_research_only')
          AND reviewed_by IS NOT NULL
          AND reviewed_at IS NOT NULL
        )
        OR (
          status IN ('draft', 'pending_qa')
          AND reviewed_by IS NULL
          AND reviewed_at IS NULL
        )
      ),
      CHECK (
        label_source = 'ground_truth'
        OR status IN ('draft', 'pending_qa', 'rejected', 'proxy_research_only')
      )
    );

    CREATE TABLE ml_dataset_subject_splits (
      dataset_version_id UUID NOT NULL,
      label_definition_id UUID NOT NULL,
      subject_key UUID NOT NULL,
      split_name TEXT NOT NULL CHECK (split_name IN ('train', 'validation', 'test')),
      PRIMARY KEY (dataset_version_id, label_definition_id, subject_key),
      UNIQUE (
        dataset_version_id, label_definition_id,
        subject_key, split_name
      ),
      FOREIGN KEY (dataset_version_id, label_definition_id)
        REFERENCES ml_dataset_label_definitions(dataset_version_id, label_definition_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (dataset_version_id, subject_key)
        REFERENCES ml_private.ml_dataset_subjects(dataset_version_id, subject_key)
        ON DELETE RESTRICT
    );

    CREATE TABLE ml_dataset_membership (
      dataset_version_id UUID NOT NULL,
      label_definition_id UUID NOT NULL,
      example_id UUID NOT NULL,
      subject_key UUID NOT NULL,
      disposition TEXT NOT NULL CHECK (disposition IN ('included', 'excluded')),
      split_name TEXT CHECK (split_name IN ('train', 'validation', 'test')),
      feature_snapshot_id UUID,
      label_id UUID,
      exclusion_reason_code TEXT CHECK (
        exclusion_reason_code IS NULL OR exclusion_reason_code ~ '^[a-z0-9_./:-]{1,128}$'
      ),
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (dataset_version_id, label_definition_id, example_id),
      FOREIGN KEY (dataset_version_id, label_definition_id)
        REFERENCES ml_dataset_label_definitions(dataset_version_id, label_definition_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (dataset_version_id, example_id, subject_key)
        REFERENCES ml_examples(dataset_version_id, example_id, subject_key)
        ON DELETE RESTRICT,
      FOREIGN KEY (dataset_version_id, example_id, feature_snapshot_id)
        REFERENCES ml_feature_snapshots(dataset_version_id, example_id, feature_snapshot_id)
        ON DELETE RESTRICT,
      FOREIGN KEY (
        dataset_version_id, label_definition_id, example_id,
        feature_snapshot_id, label_id
      )
        REFERENCES ml_example_labels(
          dataset_version_id, label_definition_id, example_id,
          feature_snapshot_id, label_id
        )
        ON DELETE RESTRICT,
      FOREIGN KEY (
        dataset_version_id, label_definition_id, subject_key, split_name
      )
        REFERENCES ml_dataset_subject_splits(
          dataset_version_id, label_definition_id, subject_key, split_name
        )
        ON DELETE RESTRICT,
      CHECK (
        (
          disposition = 'included'
          AND split_name IS NOT NULL
          AND feature_snapshot_id IS NOT NULL
          AND label_id IS NOT NULL
          AND exclusion_reason_code IS NULL
        )
        OR
        (
          disposition = 'excluded'
          AND split_name IS NULL
          AND label_id IS NULL
          AND NULLIF(BTRIM(exclusion_reason_code), '') IS NOT NULL
        )
      )
    );

    CREATE INDEX ml_dataset_membership_split_idx
      ON ml_dataset_membership (dataset_version_id, label_definition_id, split_name);

    CREATE TABLE ml_dataset_approval_events (
      approval_event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_version_id UUID NOT NULL UNIQUE
        REFERENCES ml_dataset_versions(dataset_version_id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'proxy_research_only')),
      reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      reason_code TEXT,
      manifest_sha256 CHAR(64),
      reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      CHECK (reason_code ~ '^[a-z0-9_./:-]{1,128}$'),
      CHECK (manifest_sha256 IS NULL OR manifest_sha256 ~ '^[0-9a-f]{64}$')
    );

    CREATE TABLE ml_label_definition_reviews (
      review_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      label_definition_id UUID NOT NULL UNIQUE
        REFERENCES ml_label_definitions(label_definition_id) ON DELETE RESTRICT,
      reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'proxy_research_only')),
      reason_code TEXT NOT NULL CHECK (reason_code ~ '^[a-z0-9_./:-]{1,128}$'),
      reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE ml_label_reviews (
      review_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      label_id UUID NOT NULL UNIQUE REFERENCES ml_example_labels(label_id) ON DELETE RESTRICT,
      reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'proxy_research_only')),
      reason_code TEXT NOT NULL CHECK (reason_code ~ '^[a-z0-9_./:-]{1,128}$'),
      reviewed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );

    CREATE TABLE ml_runs (
      run_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      dataset_version_id UUID NOT NULL
        REFERENCES ml_dataset_versions(dataset_version_id) ON DELETE RESTRICT,
      run_type TEXT NOT NULL CHECK (run_type IN ('training', 'evaluation', 'rule_baseline')),
      code_version TEXT NOT NULL,
      model_or_rule_version TEXT NOT NULL,
      parameter_sha256 CHAR(64) NOT NULL CHECK (parameter_sha256 ~ '^[0-9a-f]{64}$'),
      runtime_manifest_sha256 CHAR(64) NOT NULL
        CHECK (runtime_manifest_sha256 ~ '^[0-9a-f]{64}$'),
      split_strategy TEXT NOT NULL,
      random_seed TEXT,
      cutoff_at TIMESTAMPTZ NOT NULL,
      example_counts JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (ml_is_nonnegative_integer_object(example_counts)),
      metrics JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (ml_is_numeric_feature_object(metrics)),
      artifact_reference TEXT
        CHECK (artifact_reference IS NULL OR artifact_reference ~ '^[a-z0-9_./:-]{1,256}$'),
      artifact_sha256 CHAR(64)
        CHECK (artifact_sha256 IS NULL OR artifact_sha256 ~ '^[0-9a-f]{64}$'),
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed')),
      research_only BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      completed_at TIMESTAMPTZ,
      CHECK (
        (status IN ('succeeded', 'failed') AND completed_at IS NOT NULL)
        OR (status IN ('queued', 'running') AND completed_at IS NULL)
      )
    );

    CREATE INDEX ml_runs_dataset_created_idx
      ON ml_runs (dataset_version_id, created_at DESC);

    CREATE FUNCTION validate_ml_feature_snapshot()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      prediction_at_value TIMESTAMPTZ;
      feature_version_value TEXT;
      dataset_cutoff TIMESTAMPTZ;
      dataset_observation_window INTERVAL;
    BEGIN
      SELECT example.prediction_at, dataset.feature_definition_version,
        dataset.cutoff_at, dataset.observation_window
      INTO prediction_at_value, feature_version_value,
        dataset_cutoff, dataset_observation_window
      FROM ml_examples example
      JOIN ml_dataset_versions dataset
        ON dataset.dataset_version_id = example.dataset_version_id
      WHERE example.dataset_version_id = NEW.dataset_version_id
        AND example.example_id = NEW.example_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Feature snapshot example or dataset version does not exist';
      END IF;

      IF NEW.feature_definition_version <> feature_version_value
        OR NEW.feature_as_of_at < prediction_at_value - dataset_observation_window
        OR NEW.feature_as_of_at > prediction_at_value
        OR prediction_at_value > dataset_cutoff THEN
        RAISE EXCEPTION 'Feature snapshot violates dataset version or temporal boundaries';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_ml_dataset_label_temporal_contract()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      dataset_observation_window INTERVAL;
      dataset_prediction_horizon INTERVAL;
      label_observation_window INTERVAL;
      label_prediction_horizon INTERVAL;
    BEGIN
      SELECT dataset.observation_window, dataset.prediction_horizon,
        definition.observation_window, definition.prediction_horizon
      INTO dataset_observation_window, dataset_prediction_horizon,
        label_observation_window, label_prediction_horizon
      FROM ml_dataset_versions dataset
      JOIN ml_label_definitions definition
        ON definition.label_definition_id = NEW.label_definition_id
      WHERE dataset.dataset_version_id = NEW.dataset_version_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Dataset version or label definition does not exist';
      END IF;

      IF dataset_observation_window IS DISTINCT FROM label_observation_window
        OR dataset_prediction_horizon IS DISTINCT FROM label_prediction_horizon THEN
        RAISE EXCEPTION 'Dataset and label definition temporal windows must match';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION guard_ml_dataset_child()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      target_version UUID;
      parent_status TEXT;
    BEGIN
      IF TG_OP = 'DELETE' THEN
        target_version := OLD.dataset_version_id;
      ELSE
        target_version := NEW.dataset_version_id;
      END IF;

      IF target_version IS NULL THEN
        RAISE EXCEPTION 'dataset_version_id is required';
      END IF;

      IF TG_OP = 'UPDATE'
        AND NEW.dataset_version_id IS DISTINCT FROM OLD.dataset_version_id THEN
        RAISE EXCEPTION 'A child row cannot move between dataset versions';
      END IF;

      SELECT status INTO parent_status
      FROM ml_dataset_versions
      WHERE dataset_version_id = target_version
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Dataset version does not exist';
      END IF;

      IF parent_status IS DISTINCT FROM 'draft' THEN
        RAISE EXCEPTION 'Dataset version is immutable';
      END IF;

      UPDATE ml_dataset_versions
      SET revision = revision + 1
      WHERE dataset_version_id = target_version;

      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION guard_ml_dataset_version()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      invalid_memberships BIGINT;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'draft' THEN
          RAISE EXCEPTION 'Dataset versions must start as draft';
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN
          RAISE EXCEPTION 'Only draft dataset versions may be deleted';
        END IF;
        RETURN OLD;
      END IF;

      IF OLD.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Final dataset versions are immutable';
      END IF;

      IF OLD.status = 'draft' THEN
        IF NEW.status NOT IN ('draft', 'pending_qa') THEN
          RAISE EXCEPTION 'Dataset versions must enter pending_qa before review';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.status NOT IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Pending QA datasets require a final QA decision';
      END IF;

      IF (to_jsonb(NEW) - ARRAY[
        'status', 'reviewed_by', 'approval_reason_code', 'approved_at', 'sealed_at'
      ]) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY[
        'status', 'reviewed_by', 'approval_reason_code', 'approved_at', 'sealed_at'
      ]) THEN
        RAISE EXCEPTION 'Dataset contents and manifest are immutable after QA submission';
      END IF;

      IF NEW.reviewed_by IS NULL
        OR NEW.approved_at IS NULL
        OR NULLIF(BTRIM(NEW.approval_reason_code), '') IS NULL THEN
        RAISE EXCEPTION 'Dataset decisions require reviewer, time, and reason code';
      END IF;

      IF NEW.status IN ('approved', 'proxy_research_only') THEN
        IF EXISTS (
          SELECT 1
          FROM ml_dataset_label_definitions dataset_label
          JOIN ml_label_definitions definition
            ON definition.label_definition_id = dataset_label.label_definition_id
          WHERE dataset_label.dataset_version_id = NEW.dataset_version_id
            AND (
              definition.observation_window IS DISTINCT FROM NEW.observation_window
              OR definition.prediction_horizon IS DISTINCT FROM NEW.prediction_horizon
            )
        ) THEN
          RAISE EXCEPTION 'Dataset and label definition temporal windows must match';
        END IF;

        IF NEW.manifest_sha256 IS NULL OR NEW.sealed_at IS NULL THEN
          RAISE EXCEPTION 'Approved datasets require a sealed manifest';
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM ml_dataset_membership membership
          WHERE membership.dataset_version_id = NEW.dataset_version_id
            AND membership.disposition = 'included'
        ) THEN
          RAISE EXCEPTION 'A dataset requires included examples before approval';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM ml_examples example
          WHERE example.dataset_version_id = NEW.dataset_version_id
            AND example.prediction_at + NEW.prediction_horizon > NEW.cutoff_at
        ) THEN
          RAISE EXCEPTION 'Dataset cutoff does not cover every label prediction horizon';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM ml_dataset_membership membership
          JOIN ml_examples example
            ON example.dataset_version_id = membership.dataset_version_id
            AND example.example_id = membership.example_id
          JOIN ml_example_labels label
            ON label.label_id = membership.label_id
          WHERE membership.dataset_version_id = NEW.dataset_version_id
            AND membership.disposition = 'included'
            AND (
              label.label_observed_at <= example.prediction_at
              OR label.label_observed_at > example.prediction_at + NEW.prediction_horizon
              OR label.label_observed_at > NEW.cutoff_at
            )
        ) THEN
          RAISE EXCEPTION 'Included labels must be observed within the prediction horizon and dataset cutoff';
        END IF;

        SELECT COUNT(*) INTO invalid_memberships
        FROM ml_dataset_membership membership
        JOIN ml_example_labels label
          ON label.label_id = membership.label_id
        WHERE membership.dataset_version_id = NEW.dataset_version_id
          AND membership.disposition = 'included'
          AND (
            (NEW.status = 'approved'
              AND (label.label_source <> 'ground_truth' OR label.status <> 'approved'))
            OR
            (NEW.status = 'proxy_research_only'
              AND label.status NOT IN ('approved', 'proxy_research_only'))
          );

        IF invalid_memberships > 0 THEN
          RAISE EXCEPTION 'Dataset contains labels not allowed by the approval decision';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM ml_dataset_label_definitions dataset_label
          JOIN ml_label_definitions definition
            ON definition.label_definition_id = dataset_label.label_definition_id
          WHERE dataset_label.dataset_version_id = NEW.dataset_version_id
            AND (
              (NEW.status = 'approved' AND definition.status <> 'approved')
              OR
              (NEW.status = 'proxy_research_only'
                AND definition.status NOT IN ('approved', 'proxy_research_only'))
            )
        ) THEN
          RAISE EXCEPTION 'Dataset contains an unreviewed label definition';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM ml_dataset_label_definitions dataset_label
          JOIN ml_examples example
            ON example.dataset_version_id = dataset_label.dataset_version_id
          WHERE dataset_label.dataset_version_id = NEW.dataset_version_id
            AND NOT EXISTS (
              SELECT 1
              FROM ml_dataset_membership membership
              WHERE membership.dataset_version_id = dataset_label.dataset_version_id
                AND membership.label_definition_id = dataset_label.label_definition_id
                AND membership.example_id = example.example_id
            )
        ) THEN
          RAISE EXCEPTION 'Every dataset example must have an explicit membership decision';
        END IF;
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION record_ml_dataset_approval()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        INSERT INTO ml_dataset_approval_events (
          dataset_version_id, decision, reviewer_id, reason_code, manifest_sha256, reviewed_at
        )
        VALUES (
          NEW.dataset_version_id, NEW.status, NEW.reviewed_by,
          NEW.approval_reason_code, NEW.manifest_sha256, NEW.approved_at
        );
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION guard_ml_label_definition()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'draft' THEN
          RAISE EXCEPTION 'Label definitions must start as draft';
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN
          RAISE EXCEPTION 'Reviewed label definitions are immutable';
        END IF;
        RETURN OLD;
      END IF;

      IF OLD.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Reviewed label definitions are immutable';
      END IF;

      IF OLD.status = 'draft' THEN
        IF NEW.status NOT IN ('draft', 'pending_qa') THEN
          RAISE EXCEPTION 'Label definitions must enter pending_qa before review';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.status NOT IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Pending QA label definitions require a final decision';
      END IF;

      IF (to_jsonb(NEW) - ARRAY[
        'status', 'reviewed_by', 'approval_reason_code', 'approved_at'
      ]) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY[
        'status', 'reviewed_by', 'approval_reason_code', 'approved_at'
      ]) THEN
        RAISE EXCEPTION 'Label definition is immutable after QA submission';
      END IF;

      IF NEW.reviewed_by IS NULL
        OR NULLIF(BTRIM(NEW.approval_reason_code), '') IS NULL
        OR (NEW.status IN ('approved', 'proxy_research_only') AND NEW.approved_at IS NULL)
        OR (NEW.status = 'rejected' AND NEW.approved_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Label review requires a valid reviewer decision';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION record_ml_label_definition_review()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        INSERT INTO ml_label_definition_reviews (
          label_definition_id, reviewer_id, decision, reason_code, reviewed_at
        )
        VALUES (
          NEW.label_definition_id, NEW.reviewed_by, NEW.status,
          NEW.approval_reason_code, COALESCE(NEW.approved_at, clock_timestamp())
        );
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_ml_label_source()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      definition_kind TEXT;
      expected_source TEXT;
      definition_observation_window INTERVAL;
      definition_prediction_horizon INTERVAL;
      dataset_observation_window INTERVAL;
      dataset_prediction_horizon INTERVAL;
      example_prediction_at TIMESTAMPTZ;
      dataset_cutoff TIMESTAMPTZ;
    BEGIN
      SELECT definition.label_kind, definition.observation_window,
        definition.prediction_horizon, dataset.observation_window,
        dataset.prediction_horizon, example.prediction_at, dataset.cutoff_at
      INTO definition_kind, definition_observation_window,
        definition_prediction_horizon, dataset_observation_window,
        dataset_prediction_horizon, example_prediction_at, dataset_cutoff
      FROM ml_label_definitions definition
      JOIN ml_dataset_label_definitions dataset_label
        ON dataset_label.label_definition_id = definition.label_definition_id
        AND dataset_label.dataset_version_id = NEW.dataset_version_id
      JOIN ml_dataset_versions dataset
        ON dataset.dataset_version_id = dataset_label.dataset_version_id
      JOIN ml_examples example
        ON example.dataset_version_id = dataset.dataset_version_id
        AND example.example_id = NEW.example_id
      WHERE definition.label_definition_id = NEW.label_definition_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Label, dataset, or example temporal definition does not exist';
      END IF;

      expected_source := CASE definition_kind
        WHEN 'ground_truth' THEN 'ground_truth'
        WHEN 'rule_generated' THEN 'rule_generated'
        WHEN 'proxy' THEN 'derived_proxy'
      END;

      IF expected_source IS NULL OR NEW.label_source <> expected_source THEN
        RAISE EXCEPTION 'Label source does not match its approved definition';
      END IF;

      IF definition_observation_window IS DISTINCT FROM dataset_observation_window
        OR definition_prediction_horizon IS DISTINCT FROM dataset_prediction_horizon
        OR NEW.label_observed_at <= example_prediction_at
        OR NEW.label_observed_at > example_prediction_at + definition_prediction_horizon
        OR NEW.label_observed_at > dataset_cutoff THEN
        RAISE EXCEPTION 'Label observation violates the dataset temporal contract';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION guard_ml_example_label()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'draft' THEN
          RAISE EXCEPTION 'Example labels must start as draft';
        END IF;
        RETURN NEW;
      END IF;

      IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN
          RAISE EXCEPTION 'Reviewed example labels are immutable';
        END IF;
        RETURN OLD;
      END IF;

      IF OLD.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Reviewed example labels are immutable';
      END IF;

      IF OLD.status = 'draft' THEN
        IF NEW.status NOT IN ('draft', 'pending_qa') THEN
          RAISE EXCEPTION 'Example labels must enter pending_qa before review';
        END IF;
        RETURN NEW;
      END IF;

      IF NEW.status NOT IN ('approved', 'rejected', 'proxy_research_only') THEN
        RAISE EXCEPTION 'Pending QA labels require a final decision';
      END IF;

      IF (to_jsonb(NEW) - ARRAY['status', 'reviewed_by', 'reviewed_at'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'reviewed_by', 'reviewed_at']) THEN
        RAISE EXCEPTION 'Label content is immutable after QA submission';
      END IF;

      IF NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL THEN
        RAISE EXCEPTION 'Label review requires a reviewer and timestamp';
      END IF;

      IF NEW.status = 'approved' AND NEW.label_source <> 'ground_truth' THEN
        RAISE EXCEPTION 'Only ground-truth labels may be approved';
      END IF;

      IF NEW.status = 'proxy_research_only' AND NEW.label_source = 'ground_truth' THEN
        RAISE EXCEPTION 'Ground-truth labels cannot be marked proxy-only';
      END IF;

      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION record_ml_label_review()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.status IS DISTINCT FROM OLD.status
        AND NEW.status IN ('approved', 'rejected', 'proxy_research_only') THEN
        INSERT INTO ml_label_reviews (label_id, reviewer_id, decision, reason_code, reviewed_at)
        VALUES (
          NEW.label_id, NEW.reviewed_by, NEW.status,
          COALESCE(NEW.evidence_code, NEW.status), NEW.reviewed_at
        );
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_ml_label_review()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM ml_example_labels label
        WHERE label.label_id = NEW.label_id
          AND label.status = NEW.decision
          AND label.reviewed_by = NEW.reviewer_id
          AND label.reviewed_at = NEW.reviewed_at
          AND NEW.reason_code = COALESCE(label.evidence_code, label.status)
      ) THEN
        RAISE EXCEPTION 'Label review must match the reviewed label state';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_ml_label_definition_review()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM ml_label_definitions definition
        WHERE definition.label_definition_id = NEW.label_definition_id
          AND definition.status = NEW.decision
          AND definition.reviewed_by = NEW.reviewer_id
          AND definition.approval_reason_code = NEW.reason_code
      ) THEN
        RAISE EXCEPTION 'Definition review must match the reviewed definition state';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION validate_ml_dataset_approval_event()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM ml_dataset_versions dataset
        WHERE dataset.dataset_version_id = NEW.dataset_version_id
          AND dataset.status = NEW.decision
          AND dataset.reviewed_by = NEW.reviewer_id
          AND dataset.approval_reason_code = NEW.reason_code
          AND dataset.manifest_sha256 IS NOT DISTINCT FROM NEW.manifest_sha256
          AND dataset.approved_at = NEW.reviewed_at
      ) THEN
        RAISE EXCEPTION 'Dataset approval event must match the final dataset state';
      END IF;
      RETURN NEW;
    END;
    $$;

    CREATE FUNCTION guard_ml_run()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    DECLARE
      dataset_status TEXT;
      dataset_cutoff TIMESTAMPTZ;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'queued' THEN
          RAISE EXCEPTION 'ML runs must start queued';
        END IF;
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.status IN ('succeeded', 'failed') THEN
          RAISE EXCEPTION 'Completed ML runs are immutable';
        END IF;

        IF (to_jsonb(NEW) - ARRAY[
          'status', 'metrics', 'artifact_reference', 'artifact_sha256', 'completed_at'
        ]) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY[
          'status', 'metrics', 'artifact_reference', 'artifact_sha256', 'completed_at'
        ]) THEN
          RAISE EXCEPTION 'ML run identity is immutable';
        END IF;

        IF NOT (
          (OLD.status = 'queued' AND NEW.status IN ('running', 'failed'))
          OR (OLD.status = 'running' AND NEW.status IN ('succeeded', 'failed'))
        ) THEN
          RAISE EXCEPTION 'Invalid ML run status transition';
        END IF;

        IF NEW.status = 'succeeded' AND NEW.artifact_sha256 IS NULL THEN
          RAISE EXCEPTION 'Successful ML runs require an artifact checksum';
        END IF;
      ELSE
        RAISE EXCEPTION 'ML runs are retained';
      END IF;

      SELECT status, cutoff_at INTO dataset_status, dataset_cutoff
      FROM ml_dataset_versions
      WHERE dataset_version_id = NEW.dataset_version_id;

      IF dataset_status NOT IN ('approved', 'proxy_research_only')
        OR (dataset_status = 'proxy_research_only' AND NOT NEW.research_only)
        OR NEW.cutoff_at IS DISTINCT FROM dataset_cutoff THEN
        RAISE EXCEPTION 'ML runs require an approved dataset and proxy runs must be research-only';
      END IF;

      RETURN NEW;
    END;
    $$;
  `);

  const childTables = [
    'ml_dataset_label_definitions',
    'ml_private.ml_dataset_subjects',
    'ml_examples',
    'ml_feature_snapshots',
    'ml_example_labels',
    'ml_dataset_subject_splits',
    'ml_dataset_membership',
  ];

  for (const table of childTables) {
    const triggerName = table.replace('.', '_').slice(0, 40);
    pgm.sql(`
      CREATE TRIGGER ${triggerName}_draft_guard
        BEFORE INSERT OR UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION guard_ml_dataset_child();
    `);
  }

  pgm.sql(`
    CREATE TRIGGER ml_dataset_versions_guard
      BEFORE INSERT OR UPDATE OR DELETE ON ml_dataset_versions
      FOR EACH ROW EXECUTE FUNCTION guard_ml_dataset_version();

    CREATE TRIGGER ml_dataset_label_definitions_temporal_guard
      BEFORE INSERT OR UPDATE ON ml_dataset_label_definitions
      FOR EACH ROW EXECUTE FUNCTION validate_ml_dataset_label_temporal_contract();

    CREATE TRIGGER ml_dataset_versions_approval_event
      AFTER UPDATE ON ml_dataset_versions
      FOR EACH ROW EXECUTE FUNCTION record_ml_dataset_approval();

    CREATE TRIGGER ml_label_definitions_guard
      BEFORE INSERT OR UPDATE OR DELETE ON ml_label_definitions
      FOR EACH ROW EXECUTE FUNCTION guard_ml_label_definition();

    CREATE TRIGGER ml_label_definitions_review_event
      AFTER UPDATE ON ml_label_definitions
      FOR EACH ROW EXECUTE FUNCTION record_ml_label_definition_review();

    CREATE TRIGGER ml_example_labels_source_guard
      BEFORE INSERT OR UPDATE ON ml_example_labels
      FOR EACH ROW EXECUTE FUNCTION validate_ml_label_source();
    CREATE TRIGGER ml_feature_snapshots_temporal_guard
      BEFORE INSERT OR UPDATE ON ml_feature_snapshots
      FOR EACH ROW EXECUTE FUNCTION validate_ml_feature_snapshot();
    CREATE TRIGGER ml_example_labels_review_guard
      BEFORE INSERT OR UPDATE OR DELETE ON ml_example_labels
      FOR EACH ROW EXECUTE FUNCTION guard_ml_example_label();
    CREATE TRIGGER ml_example_labels_review_event
      AFTER UPDATE ON ml_example_labels
      FOR EACH ROW EXECUTE FUNCTION record_ml_label_review();

    CREATE TRIGGER ml_dataset_approval_events_validate
      BEFORE INSERT ON ml_dataset_approval_events
      FOR EACH ROW EXECUTE FUNCTION validate_ml_dataset_approval_event();
    CREATE TRIGGER ml_label_definition_reviews_validate
      BEFORE INSERT ON ml_label_definition_reviews
      FOR EACH ROW EXECUTE FUNCTION validate_ml_label_definition_review();
    CREATE TRIGGER ml_label_reviews_validate
      BEFORE INSERT ON ml_label_reviews
      FOR EACH ROW EXECUTE FUNCTION validate_ml_label_review();

    CREATE TRIGGER ml_runs_guard
      BEFORE INSERT OR UPDATE OR DELETE ON ml_runs
      FOR EACH ROW EXECUTE FUNCTION guard_ml_run();

    CREATE FUNCTION reject_ml_lineage_mutation()
    RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      RAISE EXCEPTION 'ML lineage review records are append-only';
    END;
    $$;

    CREATE TRIGGER ml_dataset_approval_events_append_only
      BEFORE UPDATE OR DELETE ON ml_dataset_approval_events
      FOR EACH ROW EXECUTE FUNCTION reject_ml_lineage_mutation();
    CREATE TRIGGER ml_dataset_approval_events_no_truncate
      BEFORE TRUNCATE ON ml_dataset_approval_events
      FOR EACH STATEMENT EXECUTE FUNCTION reject_ml_lineage_mutation();

    CREATE TRIGGER ml_label_reviews_append_only
      BEFORE UPDATE OR DELETE ON ml_label_reviews
      FOR EACH ROW EXECUTE FUNCTION reject_ml_lineage_mutation();
    CREATE TRIGGER ml_label_reviews_no_truncate
      BEFORE TRUNCATE ON ml_label_reviews
      FOR EACH STATEMENT EXECUTE FUNCTION reject_ml_lineage_mutation();

    CREATE TRIGGER ml_label_definition_reviews_append_only
      BEFORE UPDATE OR DELETE ON ml_label_definition_reviews
      FOR EACH ROW EXECUTE FUNCTION reject_ml_lineage_mutation();
    CREATE TRIGGER ml_label_definition_reviews_no_truncate
      BEFORE TRUNCATE ON ml_label_definition_reviews
      FOR EACH STATEMENT EXECUTE FUNCTION reject_ml_lineage_mutation();
  `);

  const protectedTables = [
    'ml_label_definitions',
    'ml_dataset_versions',
    'ml_dataset_label_definitions',
    'ml_private.ml_dataset_subjects',
    'ml_examples',
    'ml_feature_snapshots',
    'ml_example_labels',
    'ml_dataset_subject_splits',
    'ml_dataset_membership',
    'ml_runs',
  ];

  for (const table of protectedTables) {
    const triggerName = table.replace('.', '_').slice(0, 40);
    pgm.sql(`
      CREATE TRIGGER ${triggerName}_no_truncate
        BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION reject_ml_lineage_mutation();
    `);
  }
};

/**
 * Approved dataset lineage is immutable and retained; rollback must be an application rollback.
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {never}
 */
export const down = () => {
  throw new Error('ML dataset lineage is intentionally irreversible.');
};
