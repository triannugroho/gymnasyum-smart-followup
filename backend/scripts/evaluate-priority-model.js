import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const PRIORITY_CLASSES = ['low', 'medium', 'high'];

const requiredFields = [
  'schema_version',
  'dataset_version',
  'label_definition_id',
  'subject_ref',
  'split',
  'label',
  'label_source',
  'label_status',
  'label_definition_status',
  'observation_window_days',
  'prediction_horizon_days',
  'prediction_at',
  'feature_as_of_at',
  'label_observed_at',
  'dataset_cutoff_at',
];

const parseTimestamp = (value, fieldName, lineNumber) => {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new Error(`Line ${lineNumber}: invalid ${fieldName}`);
  }
  return parsed;
};

const validateRow = (row, lineNumber) => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    throw new Error(`Line ${lineNumber}: expected a JSON object`);
  }

  const allowedFields = new Set([
    ...requiredFields,
    'model_prediction',
    'rule_prediction',
    'features',
  ]);
  const unexpectedField = Object.keys(row).find((field) => !allowedFields.has(field));
  if (unexpectedField) {
    throw new Error(`Line ${lineNumber}: unexpected field ${unexpectedField}`);
  }

  for (const field of requiredFields) {
    if (row[field] === undefined || row[field] === null || row[field] === '') {
      throw new Error(`Line ${lineNumber}: missing ${field}`);
    }
  }
  if (row.schema_version !== 'priority-evaluation-v1') {
    throw new Error(`Line ${lineNumber}: unsupported schema_version`);
  }
  if (!/^(subj_[a-f0-9]{16,64}|synthetic_[a-z0-9_-]{1,64})$/i.test(row.subject_ref)) {
    throw new Error(`Line ${lineNumber}: subject_ref must be pseudonymous or synthetic`);
  }
  if (!['train', 'validation', 'test'].includes(row.split)) {
    throw new Error(`Line ${lineNumber}: invalid split`);
  }
  if (!PRIORITY_CLASSES.includes(row.label)) {
    throw new Error(`Line ${lineNumber}: invalid label`);
  }
  const approvedGroundTruth = row.label_source === 'ground_truth'
    && row.label_status === 'approved'
    && row.label_definition_status === 'approved';
  const researchProxy = row.label_source === 'rule_generated'
    && row.label_status === 'proxy_research_only'
    && row.label_definition_status === 'proxy_research_only';
  if (!approvedGroundTruth && !researchProxy) {
    throw new Error(`Line ${lineNumber}: consistent approved ground truth or research-only proxy labels are required`);
  }
  if (row.observation_window_days !== 30) {
    throw new Error(`Line ${lineNumber}: observation_window_days must be 30`);
  }
  if (!Number.isFinite(row.prediction_horizon_days) || row.prediction_horizon_days <= 0) {
    throw new Error(`Line ${lineNumber}: prediction_horizon_days must be positive`);
  }

  const predictionAt = parseTimestamp(row.prediction_at, 'prediction_at', lineNumber);
  const featureAsOfAt = parseTimestamp(row.feature_as_of_at, 'feature_as_of_at', lineNumber);
  const labelObservedAt = parseTimestamp(row.label_observed_at, 'label_observed_at', lineNumber);
  const datasetCutoffAt = parseTimestamp(row.dataset_cutoff_at, 'dataset_cutoff_at', lineNumber);
  const observationStart = predictionAt.getTime() - 30 * 86400000;
  const horizonEnd = predictionAt.getTime()
    + row.prediction_horizon_days * 86400000;
  if (
    featureAsOfAt.getTime() > predictionAt.getTime()
    || featureAsOfAt.getTime() < observationStart
  ) {
    throw new Error(`Line ${lineNumber}: feature_as_of_at is outside the observation window`);
  }
  if (
    labelObservedAt.getTime() <= predictionAt.getTime()
    || labelObservedAt.getTime() > horizonEnd
    || labelObservedAt.getTime() > datasetCutoffAt.getTime()
  ) {
    throw new Error(`Line ${lineNumber}: label observation is outside the approved horizon`);
  }
  if (
    row.split === 'test'
    && !PRIORITY_CLASSES.includes(row.model_prediction)
  ) {
    throw new Error(`Line ${lineNumber}: valid model_prediction is required for test rows`);
  }
  if (
    row.split !== 'test'
    && row.model_prediction !== undefined
    && !PRIORITY_CLASSES.includes(row.model_prediction)
  ) {
    throw new Error(`Line ${lineNumber}: invalid model_prediction`);
  }
  if (row.split === 'test' && row.label_source === 'rule_generated'
    && !PRIORITY_CLASSES.includes(row.rule_prediction)) {
    throw new Error(`Line ${lineNumber}: research proxy rows require rule_prediction`);
  }

  return {
    ...row,
    predictionTime: predictionAt.getTime(),
  };
};

const countLabels = (rows) => PRIORITY_CLASSES.reduce((counts, label) => {
  counts[label] = rows.filter((row) => row.label === label).length;
  return counts;
}, {});

const chooseMajorityLabel = (rows) => {
  const counts = countLabels(rows);
  return PRIORITY_CLASSES.reduce((winner, candidate) => (
    counts[candidate] > counts[winner] ? candidate : winner
  ), PRIORITY_CLASSES[0]);
};

export const calculateMetrics = (rows, predictionFor) => {
  const confusion = Object.fromEntries(PRIORITY_CLASSES.map((actual) => [
    actual,
    Object.fromEntries(PRIORITY_CLASSES.map((predicted) => [predicted, 0])),
  ]));

  for (const row of rows) {
    confusion[row.label][predictionFor(row)] += 1;
  }

  const perClass = Object.fromEntries(PRIORITY_CLASSES.map((label) => {
    const truePositive = confusion[label][label];
    const falsePositive = PRIORITY_CLASSES.reduce(
      (sum, actual) => sum + (actual === label ? 0 : confusion[actual][label]),
      0,
    );
    const falseNegative = PRIORITY_CLASSES.reduce(
      (sum, predicted) => sum + (predicted === label ? 0 : confusion[label][predicted]),
      0,
    );
    const precision = truePositive + falsePositive
      ? truePositive / (truePositive + falsePositive)
      : 0;
    const recall = truePositive + falseNegative
      ? truePositive / (truePositive + falseNegative)
      : 0;
    const f1 = precision + recall
      ? 2 * precision * recall / (precision + recall)
      : 0;
    return [label, { precision, recall, f1, support: truePositive + falseNegative }];
  }));
  const correct = PRIORITY_CLASSES.reduce(
    (sum, label) => sum + confusion[label][label],
    0,
  );
  const total = rows.length;

  return {
    sample_count: total,
    accuracy: total ? correct / total : null,
    macro_f1: total
      ? PRIORITY_CLASSES.reduce((sum, label) => sum + perClass[label].f1, 0)
        / PRIORITY_CLASSES.length
      : null,
    per_class: perClass,
    confusion_matrix: confusion,
  };
};

export const evaluatePriorityDataset = (inputRows, { modelVersion } = {}) => {
  if (!Array.isArray(inputRows) || !modelVersion) {
    throw new Error('Rows and modelVersion are required');
  }
  if (!inputRows.length) throw new Error('Evaluation dataset is empty');

  const rows = inputRows.map((row, index) => validateRow(row, index + 1));
  const datasetVersions = new Set(rows.map(({ dataset_version }) => dataset_version));
  const definitionIds = new Set(rows.map(({ label_definition_id }) => label_definition_id));
  const horizons = new Set(rows.map(({ prediction_horizon_days }) => prediction_horizon_days));
  const cutoffs = new Set(rows.map(({ dataset_cutoff_at }) => dataset_cutoff_at));
  const labelModes = new Set(rows.map(({ label_source, label_status }) => (
    `${label_source}:${label_status}`
  )));
  if (
    datasetVersions.size !== 1
    || definitionIds.size !== 1
    || horizons.size !== 1
    || cutoffs.size !== 1
    || labelModes.size !== 1
  ) {
    throw new Error('Rows must use one dataset, label definition, horizon, and cutoff');
  }

  const splitsBySubject = new Map();
  for (const row of rows) {
    const splits = splitsBySubject.get(row.subject_ref) || new Set();
    splits.add(row.split);
    splitsBySubject.set(row.subject_ref, splits);
  }
  if ([...splitsBySubject.values()].some((splits) => splits.size > 1)) {
    throw new Error('A subject appears in more than one data split');
  }

  const splitRows = Object.fromEntries(
    ['train', 'validation', 'test'].map((split) => [
      split,
      rows.filter((row) => row.split === split),
    ]),
  );
  if (!splitRows.train.length || !splitRows.test.length) {
    throw new Error('Both train and test splits must contain approved labels');
  }
  const presentSplits = ['train', 'validation', 'test']
    .filter((split) => splitRows[split].length);
  for (let index = 1; index < presentSplits.length; index += 1) {
    const previous = splitRows[presentSplits[index - 1]];
    const next = splitRows[presentSplits[index]];
    const previousEnd = Math.max(...previous.map(({ predictionTime }) => predictionTime));
    const nextStart = Math.min(...next.map(({ predictionTime }) => predictionTime));
    if (previousEnd >= nextStart) {
      throw new Error('Split prediction times must be strictly chronological');
    }
  }

  const testRows = splitRows.test;
  const baselineLabel = chooseMajorityLabel(splitRows.train);
  const proxyResearchOnly = rows[0].label_source === 'rule_generated';
  return {
    evaluation_status: 'evaluated',
    evidence_scope: proxyResearchOnly
      ? 'research_only_proxy_labels'
      : 'approved_ground_truth_test_set',
    research_only: proxyResearchOnly,
    label_source: rows[0].label_source,
    dataset_version: rows[0].dataset_version,
    label_definition_id: rows[0].label_definition_id,
    model_version: modelVersion,
    prediction_horizon_days: rows[0].prediction_horizon_days,
    split_counts: Object.fromEntries(
      Object.entries(splitRows).map(([split, splitItems]) => [split, splitItems.length]),
    ),
    test_class_support: countLabels(testRows),
    baseline: {
      method: 'majority_class_from_train_only',
      predicted_class: baselineLabel,
      metrics: calculateMetrics(testRows, () => baselineLabel),
    },
    model: {
      metrics: calculateMetrics(testRows, ({ model_prediction }) => model_prediction),
    },
    ...(proxyResearchOnly ? {
      operational_rule_baseline: {
        method: 'rule_prediction_supplied_by_dataset_pipeline',
        metrics: calculateMetrics(testRows, ({ rule_prediction }) => rule_prediction),
      },
    } : {}),
  };
};

const syntheticRows = [
  ['train', 'synthetic_a', 'low'],
  ['train', 'synthetic_b', 'low'],
  ['train', 'synthetic_c', 'medium'],
  ['train', 'synthetic_d', 'high'],
  ['test', 'synthetic_e', 'low', 'low'],
  ['test', 'synthetic_f', 'medium', 'low'],
  ['test', 'synthetic_g', 'high', 'high'],
].map(([split, subject_ref, label, model_prediction], index) => {
  const predictionAt = new Date(Date.UTC(
    2025,
    split === 'train' ? 0 : 1,
    index + 1,
  ));
  return {
    schema_version: 'priority-evaluation-v1',
    dataset_version: 'synthetic-demonstration-v1',
    label_definition_id: 'synthetic-demonstration-only',
    subject_ref,
    split,
    label,
    label_source: 'rule_generated',
    label_status: 'proxy_research_only',
    label_definition_status: 'proxy_research_only',
    observation_window_days: 30,
    prediction_horizon_days: 30,
    prediction_at: predictionAt.toISOString(),
    feature_as_of_at: new Date(
      predictionAt.getTime() - 29 * 86400000,
    ).toISOString(),
    label_observed_at: new Date(
      predictionAt.getTime() + 86400000,
    ).toISOString(),
    dataset_cutoff_at: '2025-04-01T00:00:00.000Z',
    ...(model_prediction ? {
      model_prediction,
      rule_prediction: model_prediction,
    } : {}),
  };
});

const usage = () => {
  console.error(
    'Usage: node scripts/evaluate-priority-model.js --input <dataset.jsonl> --model-version <version> | --demo',
  );
  process.exitCode = 2;
};

const runCli = async (args) => {
  if (args.length === 1 && args[0] === '--demo') {
    console.log(JSON.stringify({
      ...evaluatePriorityDataset(syntheticRows, {
        modelVersion: 'synthetic-model-demo',
      }),
      evidence_scope: 'synthetic_demonstration_not_production_evidence',
    }, null, 2));
    return;
  }

  const inputIndex = args.indexOf('--input');
  const versionIndex = args.indexOf('--model-version');
  if (
    inputIndex < 0
    || versionIndex < 0
    || !args[inputIndex + 1]
    || !args[versionIndex + 1]
    || args.length !== 4
  ) {
    usage();
    return;
  }

  try {
    const content = await readFile(args[inputIndex + 1], 'utf8');
    const rows = content.split(/\r?\n/).filter((line) => line.trim()).map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`Line ${index + 1}: invalid JSON`);
      }
    });
    console.log(JSON.stringify(
      evaluatePriorityDataset(rows, { modelVersion: args[versionIndex + 1] }),
      null,
      2,
    ));
  } catch (error) {
    console.error(`Priority evaluation failed: ${error.message}`);
    process.exitCode = 1;
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runCli(process.argv.slice(2));
}
