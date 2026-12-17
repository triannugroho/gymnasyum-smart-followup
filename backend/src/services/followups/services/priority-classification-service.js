import pool from '../../../config/database.js';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { predictPriorityModel } from './priority-ml-research.js';

const researchModelPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../artifacts/priority-research/model.json',
);

const readResearchModel = async () => {
  try {
    return JSON.parse(await readFile(researchModelPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};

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

const validateFeatures = (features) => {
  if (!features || typeof features !== 'object' || Array.isArray(features)) {
    throw new Error('Priority feature extractor returned an invalid object');
  }

  const allowedNames = new Set(featureNames);
  const entries = Object.entries(features);
  if (entries.length !== featureNames.length) {
    throw new Error('Priority feature extractor returned an incomplete feature vector');
  }

  for (const [name, value] of entries) {
    if (
      !allowedNames.has(name)
      || (
        name === 'membership_started'
          ? typeof value !== 'boolean'
          : typeof value !== 'number'
            || !Number.isFinite(value)
            || (name !== 'membership_days_remaining' && value < 0)
      )
    ) {
      throw new Error(`Priority feature extractor returned an invalid ${name} value`);
    }
  }
  return features;
};

const buildEvidence = (features) => {
  const evidence = [
    {
      code: 'membership_days_remaining',
      value: features.membership_days_remaining,
      source: 'membership_audit_as_of_prediction_at',
    },
    {
      code: 'membership_started',
      value: features.membership_started,
      source: 'membership_audit_as_of_prediction_at',
    },
    {
      code: 'attendance_present',
      value: features.attendance_present,
      source: 'trusted_attendance_events',
    },
    {
      code: 'attendance_late',
      value: features.attendance_late,
      source: 'trusted_attendance_events',
    },
    {
      code: 'attendance_absent',
      value: features.attendance_absent,
      source: 'trusted_attendance_events',
    },
    {
      code: 'reminder_responded',
      value: features.reminder_responded,
      source: 'reminder_events',
    },
    {
      code: 'reminder_no_response',
      value: features.reminder_no_response,
      source: 'reminder_events',
    },
    {
      code: 'followup_replied',
      value: features.followup_replied,
      source: 'followup_events',
    },
    {
      code: 'followup_no_response',
      value: features.followup_no_response,
      source: 'followup_events',
    },
  ];
  return evidence.filter(({ value }) => value !== 0);
};

const classifyCustomer = async ({ customerId, locationId, predictionAt = new Date() }) => {
  const predictionDate = new Date(predictionAt);
  if (!Number.isFinite(predictionDate.getTime()) || predictionDate > new Date()) {
    return { invalidPredictionAt: true };
  }

  const result = await pool.query(
    `SELECT public.get_followup_priority_features($1, $2, $3) AS features`,
    [customerId, locationId, predictionDate],
  );
  const rawFeatures = result.rows[0]?.features;
  if (!rawFeatures) return { notFound: true };

  const features = validateFeatures(rawFeatures);
  const model = await readResearchModel();
  const shadowInference = model
    ? {
      status: 'research_only',
      priority: predictPriorityModel(model, features),
      modelVersion: model.modelVersion,
      affectsOperationalPriority: false,
      affectsDraftContent: false,
    }
    : null;
  return {
    status: 'deferred',
    priority: null,
    modelVersion: null,
    predictionAt: predictionDate.toISOString(),
    observationWindowDays: 30,
    featureDefinitionVersion: 'priority-features-v1',
    features,
    evidence: buildEvidence(features),
    shadowInference,
    blockers: [
      'approved_ground_truth_definition_unavailable',
      ...(model ? [] : ['research_priority_model_artifact_unavailable']),
    ],
  };
};

const PriorityClassificationService = {
  classifyCustomer,
  validateFeatures,
};

export default PriorityClassificationService;
