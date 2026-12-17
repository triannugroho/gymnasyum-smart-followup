import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  labelDefinition,
  predictOperationalProxy,
  predictPriorityModel,
  stableLineageUuid,
  trainPriorityModel,
} from '../src/services/followups/services/priority-ml-research.js';
import { evaluatePriorityDataset } from './evaluate-priority-model.js';

const millisecondsPerDay = 86400000;
const defaultOutputDirectory = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../artifacts/priority-research',
);

const makeSyntheticObservation = (index, splitIndex) => {
  const profile = index % 3;
  const operationalContext = {
    membership_days_remaining: profile === 0
      ? 20 + (index % 90)
      : profile === 1
        ? 4 + (index % 11)
        : index % 7 - 3,
    last_visit_days_ago: profile === 1
      ? 14 + (index % 16)
      : index % 14,
    no_response_count: profile === 2 ? 2 + (index % 2) : profile === 1 ? 1 : 0,
    visits_last_30_days: profile === 0
      ? 4 + (index % 9)
      : profile === 1
        ? 2 + (index % 3)
        : 4 + (index % 9),
  };
  if (splitIndex === 1 && profile === 0) {
    operationalContext.membership_days_remaining = 8 + (index % 7);
    operationalContext.last_visit_days_ago = index % 10;
  }
  const attendancePresent = Math.floor(
    operationalContext.visits_last_30_days * 0.75,
  );
  const attendanceLate = operationalContext.visits_last_30_days - attendancePresent;
  const attendanceAbsent = index % 2;
  const attendanceExcused = index % 4;
  const features = {
    observation_window_days: 30,
    membership_days_remaining: operationalContext.membership_days_remaining,
    membership_started: true,
    attendance_total: operationalContext.visits_last_30_days
      + attendanceAbsent + attendanceExcused,
    attendance_present: attendancePresent,
    attendance_late: attendanceLate,
    attendance_absent: attendanceAbsent,
    attendance_excused: attendanceExcused,
    reminder_sent: index % 5,
    reminder_responded: index % 3,
    reminder_no_response: operationalContext.no_response_count,
    followup_sent: index % 4,
    followup_replied: index % 3,
    followup_no_response: index % 3,
  };
  return { features, operationalContext };
};

export const buildSyntheticPriorityDataset = () => {
  const rows = [];
  const splitDefinitions = [
    { name: 'train', count: 60, start: Date.UTC(2025, 0, 1) },
    { name: 'validation', count: 30, start: Date.UTC(2025, 5, 1) },
    { name: 'test', count: 30, start: Date.UTC(2025, 8, 1) },
  ];
  let index = 0;
  for (const [splitIndex, definition] of splitDefinitions.entries()) {
    for (let splitRow = 0; splitRow < definition.count; splitRow += 1) {
      const predictionAt = new Date(
        definition.start + splitRow * millisecondsPerDay,
      );
      const { features, operationalContext } = makeSyntheticObservation(index, splitIndex);
      const label = predictOperationalProxy(operationalContext);
      rows.push({
        schema_version: 'priority-evaluation-v1',
        dataset_version: 'synthetic-priority-proxy-v1',
        label_definition_id: stableLineageUuid(`label:${labelDefinition.id}`),
        subject_ref: `synthetic_subject_${String(index).padStart(4, '0')}`,
        split: definition.name,
        label,
        rule_prediction: label,
        label_source: 'rule_generated',
        label_status: 'proxy_research_only',
        label_definition_status: 'proxy_research_only',
        observation_window_days: 30,
        prediction_horizon_days: 30,
        prediction_at: predictionAt.toISOString(),
        feature_as_of_at: new Date(
          predictionAt.getTime() - 29 * millisecondsPerDay,
        ).toISOString(),
        label_observed_at: new Date(
          predictionAt.getTime() + millisecondsPerDay,
        ).toISOString(),
        dataset_cutoff_at: '2025-11-01T00:00:00.000Z',
        features,
      });
      index += 1;
    }
  }
  const datasetFingerprint = JSON.stringify(rows.map((row) => {
    const fingerprintRow = { ...row };
    delete fingerprintRow.dataset_version;
    return fingerprintRow;
  }));
  const datasetVersionId = stableLineageUuid(`dataset:${datasetFingerprint}`);
  for (const row of rows) row.dataset_version = datasetVersionId;
  return rows;
};

const createManifest = (rows) => {
  const serializedRows = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
  const hash = createHash('sha256').update(serializedRows).digest('hex');
  const splits = Object.fromEntries(['train', 'validation', 'test'].map((split) => [
    split,
    rows.filter((row) => row.split === split).length,
  ]));
  const datasetVersionId = rows[0].dataset_version;
  const labelDefinitionId = rows[0].label_definition_id;
  return {
    schemaVersion: 'priority-research-dataset-v1',
    datasetVersion: 'synthetic-priority-proxy-v1',
    datasetSha256: hash,
    rowCount: rows.length,
    splitCounts: splits,
    splitStrategy: 'chronological_windows_with_subject_disjoint_splits_v1',
    subjectLeakage: false,
    labelDefinition,
    lineageDatabaseStatus: 'not_recorded',
    lineageDatabaseReason: 'Runtime role has no ml_* table privileges; proxy research rows are not approved lineage.',
    proposedDatabaseLineage: {
      ml_label_definitions: {
        label_definition_id: labelDefinitionId,
        label_name: 'priority_proxy',
        version: 1,
        target_definition: labelDefinition.id,
        observation_window: '30 days',
        prediction_horizon: '30 days',
        label_kind: 'rule_generated',
        status: 'draft',
      },
      ml_dataset_versions: {
        dataset_version_id: datasetVersionId,
        dataset_name: 'synthetic_priority_proxy',
        version_number: 1,
        status: 'draft',
        schema_version: 'priority-evaluation-v1',
        feature_definition_version: 'priority-features-v1',
        split_strategy: 'chronological_windows_with_subject_disjoint_splits_v1',
        split_algorithm_version: 'priority-research-dataset-v1',
        cutoff_at: '2025-11-01T00:00:00.000Z',
        observation_window: '30 days',
        prediction_horizon: '30 days',
        row_counts: splits,
        manifest_sha256: hash,
        code_version: 'priority-ml-research-v1',
      },
      ml_dataset_label_definitions: {
        dataset_version_id: datasetVersionId,
        label_definition_id: labelDefinitionId,
      },
      ml_runs: {
        status: 'not_recorded',
        reason: 'Existing lineage guard requires an approved or reviewed proxy-research-only dataset; no reviewer was fabricated.',
      },
    },
    evidenceScope: 'synthetic_demonstration_not_production_evidence',
  };
};

const verifyDisjointChronologicalSplits = (rows) => {
  const splitSubjects = new Map();
  const splitTimes = new Map();
  for (const row of rows) {
    const subjects = splitSubjects.get(row.split) || new Set();
    subjects.add(row.subject_ref);
    splitSubjects.set(row.split, subjects);
    const times = splitTimes.get(row.split) || [];
    times.push(Date.parse(row.prediction_at));
    splitTimes.set(row.split, times);
  }
  const allSubjects = [...splitSubjects.values()];
  if (allSubjects.some((subjects, index) => (
    allSubjects.slice(index + 1).some((other) => (
      [...subjects].some((subject) => other.has(subject))
    ))
  ))) throw new Error('A subject appears in more than one split');
  const orderedSplits = ['train', 'validation', 'test']
    .filter((split) => splitTimes.has(split));
  for (let index = 1; index < orderedSplits.length; index += 1) {
    const previousEnd = Math.max(...splitTimes.get(orderedSplits[index - 1]));
    const nextStart = Math.min(...splitTimes.get(orderedSplits[index]));
    if (previousEnd >= nextStart) throw new Error('Dataset splits are not chronological');
  }
};

const runPipeline = async (outputDirectory) => {
  const rows = buildSyntheticPriorityDataset();
  verifyDisjointChronologicalSplits(rows);
  const datasetPath = resolve(outputDirectory, 'dataset.jsonl');
  const manifestPath = resolve(outputDirectory, 'manifest.json');
  const modelPath = resolve(outputDirectory, 'model.json');
  const evaluationPath = resolve(outputDirectory, 'evaluation.json');
  const evaluationInputPath = resolve(outputDirectory, 'evaluation-input.jsonl');
  await mkdir(outputDirectory, { recursive: true });

  const manifest = createManifest(rows);
  await writeFile(
    datasetPath,
    rows.map((row) => JSON.stringify(row)).join('\n') + '\n',
    { mode: 0o600 },
  );
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
  });

  const model = trainPriorityModel(rows, { modelVersion: 'priority-proxy-tree-v1' });
  await writeFile(modelPath, `${JSON.stringify(model, null, 2)}\n`, { mode: 0o600 });

  const evaluationRows = rows.filter((row) => row.split === 'test').map((row) => ({
    ...row,
    model_prediction: predictPriorityModel(model, row.features),
  }));
  const evaluationInputRows = rows.map((row) => ({
    ...row,
    ...(row.split === 'test' ? {
      model_prediction: evaluationRows.find(
        (testRow) => testRow.subject_ref === row.subject_ref,
      ).model_prediction,
      rule_prediction: row.rule_prediction,
    } : {}),
  }));
  await writeFile(
    evaluationInputPath,
    evaluationInputRows.map((row) => JSON.stringify(row)).join('\n') + '\n',
    { mode: 0o600 },
  );
  const evaluation = {
    ...evaluatePriorityDataset(evaluationInputRows, {
      modelVersion: model.modelVersion,
    }),
    evidence_scope: 'synthetic_proxy_research_only_not_production_evidence',
    limitation: 'Labels are generated by the deterministic rule baseline; agreement is a pipeline smoke test, not independent predictive evidence.',
  };
  await writeFile(
    evaluationPath,
    `${JSON.stringify(evaluation, null, 2)}\n`,
    { mode: 0o600 },
  );

  console.log(JSON.stringify({
    status: 'completed',
    evidenceScope: manifest.evidenceScope,
    outputDirectory,
    evaluationInputPath,
    splitCounts: manifest.splitCounts,
    datasetSha256: manifest.datasetSha256,
    modelVersion: model.modelVersion,
    lineageDatabaseStatus: manifest.lineageDatabaseStatus,
    evaluation: {
      majorityBaseline: evaluation.baseline.metrics,
      operationalRuleBaseline: evaluation.operational_rule_baseline.metrics,
      model: evaluation.model.metrics,
    },
  }, null, 2));
};

const run = async (args) => {
  if (args[0] !== '--demo' || args.length > 3) {
    console.error('Usage: node scripts/priority-ml-research.js --demo [--output-dir <path>]');
    process.exitCode = 2;
    return;
  }
  const outputIndex = args.indexOf('--output-dir');
  if (outputIndex >= 0 && !args[outputIndex + 1]) {
    console.error('The --output-dir option requires a directory path');
    process.exitCode = 2;
    return;
  }
  const outputDirectory = outputIndex >= 0
    ? resolve(args[outputIndex + 1])
    : defaultOutputDirectory;
  await runPipeline(outputDirectory);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run(process.argv.slice(2));
  } catch (error) {
    console.error(`Priority research pipeline failed: ${error.message}`);
    process.exitCode = 1;
  }
}
