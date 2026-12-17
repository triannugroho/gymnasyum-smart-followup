const priorities = ['low', 'medium', 'high'];
const featureNames = [
  'observation_window_days',
  'membership_days_remaining',
  'membership_started',
  'attendance_total',
  'attendance_present',
  'attendance_late',
  'attendance_absent',
  'attendance_excused',
  'reminder_sent',
  'reminder_responded',
  'reminder_no_response',
  'followup_sent',
  'followup_replied',
  'followup_no_response',
];

const isValidFeatureVector = (features) => {
  if (!features || typeof features !== 'object' || Array.isArray(features)) return false;
  const keys = Object.keys(features).sort();
  if (keys.join(',') !== [...featureNames].sort().join(',')) return false;
  return keys.every((key) => (
    key === 'membership_started'
      ? typeof features[key] === 'boolean'
      : typeof features[key] === 'number'
        && Number.isFinite(features[key])
        && (key === 'membership_days_remaining' || features[key] >= 0)
  ));
};

const dateValue = (value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

const partitionTemporalSubjects = (
  rows,
  { trainCutoff, validationCutoff, cutoffAt },
) => {
  const trainEnd = dateValue(trainCutoff);
  const validationEnd = dateValue(validationCutoff);
  const datasetEnd = dateValue(cutoffAt);
  if (!Array.isArray(rows) || !trainEnd || !validationEnd || !datasetEnd) {
    throw new Error('Invalid temporal split boundaries');
  }
  if (trainEnd >= validationEnd || validationEnd >= datasetEnd) {
    throw new Error('Temporal split boundaries must be strictly increasing');
  }

  const candidates = [];
  const excluded = [];
  rows.forEach((row, index) => {
    const rowIndex = Number.isInteger(row.index) ? row.index : index;
    const predictionAt = dateValue(row.predictionAt);
    if (!row.customerId || !predictionAt) {
      excluded.push({ index: rowIndex, reason: 'invalid_split_subject_or_prediction_time' });
      return;
    }
    if (predictionAt > datasetEnd) {
      excluded.push({ index: rowIndex, reason: 'prediction_after_dataset_cutoff' });
      return;
    }
    const split = predictionAt <= trainEnd
      ? 'train'
      : predictionAt <= validationEnd
        ? 'validation'
        : 'test';
    candidates.push({ index: rowIndex, customerId: row.customerId, split });
  });

  const customerSplits = new Map();
  for (const candidate of candidates) {
    const assigned = customerSplits.get(candidate.customerId) || new Set();
    assigned.add(candidate.split);
    customerSplits.set(candidate.customerId, assigned);
  }

  const included = [];
  for (const candidate of candidates) {
    if (customerSplits.get(candidate.customerId).size > 1) {
      excluded.push({
        index: candidate.index,
        reason: 'customer_crosses_temporal_splits',
      });
    } else {
      included.push(candidate);
    }
  }

  const subjects = new Map();
  for (const row of included) {
    const splitSubjects = subjects.get(row.split) || new Set();
    splitSubjects.add(row.customerId);
    subjects.set(row.split, splitSubjects);
  }
  const trainSubjects = subjects.get('train') || new Set();
  const validationSubjects = subjects.get('validation') || new Set();
  const testSubjects = subjects.get('test') || new Set();
  const leakageFree = ![...trainSubjects].some(
    (customerId) => validationSubjects.has(customerId) || testSubjects.has(customerId),
  ) && ![...validationSubjects].some(
    (customerId) => testSubjects.has(customerId),
  );

  return { included, excluded, leakageFree };
};

const auditPriorityDataset = (
  rows,
  {
    trainCutoff,
    validationCutoff,
    cutoffAt,
    predictionHorizonMs,
  },
) => {
  const trainEnd = dateValue(trainCutoff);
  const validationEnd = dateValue(validationCutoff);
  const datasetEnd = dateValue(cutoffAt);
  if (
    !Array.isArray(rows)
    || !trainEnd
    || !validationEnd
    || !datasetEnd
    || trainEnd >= validationEnd
    || validationEnd >= datasetEnd
    || !Number.isFinite(predictionHorizonMs)
    || predictionHorizonMs <= 0
  ) {
    throw new Error('Invalid priority dataset time boundaries');
  }

  const excluded = [];
  const candidates = [];
  rows.forEach((row, index) => {
    const predictionAt = dateValue(row.predictionAt);
    const featureAsOfAt = dateValue(row.featureAsOfAt);
    const labelObservedAt = dateValue(row.labelObservedAt);
    const reason = !row.customerId
      ? 'missing_customer_subject'
      : row.labelSource !== 'ground_truth'
        ? 'label_is_not_ground_truth'
        : row.labelStatus !== 'approved'
          ? 'ground_truth_label_not_approved'
          : row.labelDefinitionStatus !== 'approved'
            ? 'ground_truth_label_definition_not_approved'
            : row.labelDefinitionKind !== 'ground_truth'
              ? 'label_definition_is_not_ground_truth'
              : row.labelObservationWindowDays !== 30
                ? 'label_observation_window_must_be_30_days'
                : row.labelPredictionHorizonMs !== predictionHorizonMs
                  ? 'label_prediction_horizon_mismatch'
                  : !priorities.includes(row.label)
                    ? 'label_not_in_priority_classes'
                    : !predictionAt || !featureAsOfAt || !labelObservedAt
                      ? 'invalid_temporal_value'
                      : !isValidFeatureVector(row.features)
                        ? 'invalid_feature_vector'
                        : row.features.observation_window_days !== 30
                          ? 'observation_window_must_be_30_days'
                          : featureAsOfAt > predictionAt
                            || featureAsOfAt < new Date(predictionAt.getTime() - 30 * 86400000)
                            ? 'feature_snapshot_outside_observation_window'
                            : predictionAt > datasetEnd
                              || labelObservedAt <= predictionAt
                              || labelObservedAt > predictionAt.getTime() + predictionHorizonMs
                              || labelObservedAt > datasetEnd
                                ? 'label_outside_prediction_horizon_or_cutoff'
                                : predictionAt <= trainEnd
                                  ? null
                                  : predictionAt <= validationEnd
                                    ? null
                                    : predictionAt <= datasetEnd
                                      ? null
                                      : 'prediction_after_dataset_cutoff';

    if (reason) {
      excluded.push({ index, reason });
      return;
    }

    const split = predictionAt <= trainEnd
      ? 'train'
      : predictionAt <= validationEnd
        ? 'validation'
        : 'test';
    candidates.push({
      index,
      customerId: row.customerId,
      predictionAt,
      featureAsOfAt,
      labelObservedAt,
      label: row.label,
      features: row.features,
      split,
    });
  });

  const partition = partitionTemporalSubjects(candidates, {
    trainCutoff: trainEnd,
    validationCutoff: validationEnd,
    cutoffAt: datasetEnd,
  });
  const splitByIndex = new Map(
    partition.included.map((row) => [row.index, row.split]),
  );
  const included = candidates
    .filter((candidate) => splitByIndex.has(candidate.index))
    .map((candidate) => ({
      ...candidate,
      split: splitByIndex.get(candidate.index),
    }));
  excluded.push(...partition.excluded);

  return {
    included,
    excluded,
    validCount: included.length,
    splitCounts: {
      train: included.filter((row) => row.split === 'train').length,
      validation: included.filter((row) => row.split === 'validation').length,
      test: included.filter((row) => row.split === 'test').length,
    },
    integrity: {
      leakageFree: partition.leakageFree,
      observationWindowDays: 30,
      labelSource: 'approved_ground_truth_only',
      splitStrategy: 'strict_temporal_customer_disjoint_v1',
    },
  };
};

const evaluatePriorityPredictions = (rows) => {
  if (!Array.isArray(rows)) {
    throw new Error('Priority evaluation rows must be an array');
  }
  if (!rows.length) {
    return {
      status: 'unavailable',
      sampleCount: 0,
      classes: priorities,
      perClass: null,
      confusionMatrix: null,
      macroF1: null,
    };
  }

  for (const row of rows) {
    if (
      row.labelSource !== 'ground_truth'
      || row.labelStatus !== 'approved'
      || !priorities.includes(row.actual)
      || !priorities.includes(row.predicted)
    ) {
      throw new Error('Evaluation requires approved ground-truth labels and valid predictions');
    }
  }

  const confusionMatrix = Object.fromEntries(
    priorities.map((actual) => [
      actual,
      Object.fromEntries(priorities.map((predicted) => [predicted, 0])),
    ]),
  );
  for (const row of rows) confusionMatrix[row.actual][row.predicted] += 1;

  const perClass = Object.fromEntries(priorities.map((priority) => {
    const truePositive = confusionMatrix[priority][priority];
    const falsePositive = priorities.reduce(
      (total, actual) => total + (
        actual === priority ? 0 : confusionMatrix[actual][priority]
      ),
      0,
    );
    const falseNegative = priorities.reduce(
      (total, predicted) => total + (
        predicted === priority ? 0 : confusionMatrix[priority][predicted]
      ),
      0,
    );
    const precision = truePositive + falsePositive
      ? truePositive / (truePositive + falsePositive)
      : 0;
    const recall = truePositive + falseNegative
      ? truePositive / (truePositive + falseNegative)
      : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    return [priority, { precision, recall, f1, support: truePositive + falseNegative }];
  }));
  const macroF1 = priorities.reduce(
    (total, priority) => total + perClass[priority].f1,
    0,
  ) / priorities.length;

  return {
    status: 'evaluated',
    sampleCount: rows.length,
    classes: priorities,
    perClass,
    confusionMatrix,
    macroF1,
  };
};

const comparePriorityPredictions = ({
  groundTruthRows,
  modelPredictions,
  baselinePredictions,
}) => {
  if (
    !Array.isArray(groundTruthRows)
    || !Array.isArray(modelPredictions)
    || !Array.isArray(baselinePredictions)
    || groundTruthRows.length !== modelPredictions.length
    || groundTruthRows.length !== baselinePredictions.length
  ) {
    throw new Error('Model and baseline predictions must align with ground-truth rows');
  }
  if (!groundTruthRows.length) {
    const unavailable = evaluatePriorityPredictions([]);
    return { status: 'unavailable', model: unavailable, baseline: unavailable };
  }

  const alignPredictions = (predictions) => groundTruthRows.map((row, index) => ({
    labelSource: row.labelSource,
    labelStatus: row.labelStatus,
    actual: row.label,
    predicted: predictions[index],
  }));
  return {
    status: 'evaluated',
    model: evaluatePriorityPredictions(alignPredictions(modelPredictions)),
    baseline: evaluatePriorityPredictions(alignPredictions(baselinePredictions)),
  };
};

const PriorityDatasetIntegrity = {
  auditPriorityDataset,
  comparePriorityPredictions,
  evaluatePriorityPredictions,
  partitionTemporalSubjects,
};

export default PriorityDatasetIntegrity;
