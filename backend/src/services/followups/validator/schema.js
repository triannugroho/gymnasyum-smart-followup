import Joi from 'joi';

const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] });

export const customerIdSchema = Joi.object({
  customerId: uuid.required(),
});

export const priorityInferenceQuerySchema = Joi.object({
  prediction_at: Joi.date().iso().max('now').optional(),
});

export const followupIdSchema = Joi.object({
  followupId: uuid.required(),
});

export const assignFollowupSchema = Joi.object({
  followup_id: uuid,
  recommendation_id: uuid,
  assigned_to: uuid.required(),
}).xor('followup_id', 'recommendation_id');

export const listFollowupsSchema = Joi.object({
  search: Joi.string().allow('').default(''),
});

export const updateFollowupStatusSchema = Joi.object({
  status: Joi.string().valid('completed').required(),
  confirmReply: Joi.boolean().valid(true).required(),
});

export const createFollowupActivitySchema = Joi.object({
  channel: Joi.string().valid('WhatsApp').required(),
  note: Joi.string().trim().min(1).max(5000).required(),
  result: Joi.string().allow('').max(5000).default(''),
});

export const createFollowupProgressSchema = Joi.object({
  status: Joi.string()
    .valid('needs_contact', 'contacted', 'reschedule', 'renew_membership')
    .required(),
  note: Joi.string().trim().min(1).max(5000).required(),
});

export const confirmFollowupSentSchema = Joi.object({
  message: Joi.string().trim().min(1).max(5000).required(),
  messagePurpose: Joi.string().valid(
    'promo',
    'membership_reminder',
    'session_followup',
    'reactivation',
  ).optional(),
});

export const draftGenerationRequestSchema = Joi.object({
  purpose: Joi.string().valid(
    'promo',
    'membership_reminder',
    'session_followup',
    'reactivation',
  ).optional(),
  tone: Joi.string().valid(
    'friendly',
    'formal',
    'persuasive',
    'concise',
  ).default('friendly'),
  variation: Joi.number().integer().min(0).max(1000).default(0),
  previousDraft: Joi.string().max(5000).allow('').default(''),
}).unknown(false);

export const saveFollowupDraftSchema = Joi.object({
  message: Joi.string().trim().max(5000).allow('').required(),
  recommendation_id: uuid,
});

export const recommendationIdSchema = Joi.object({
  id: uuid.required(),
});

export const approveRecommendationSchema = Joi.object({
  assigned_to: uuid.required(),
  draft_message: Joi.string().allow('').max(10000).default(''),
});

export const dismissRecommendationSchema = Joi.object({
  note: Joi.string().allow('').max(2000).default(''),
});
