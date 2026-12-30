import Joi from 'joi';

const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] });
const resource = Joi.string().valid(
  'classes',
  'packages',
  'trainers',
);

export const scheduleMasterResourceSchema = Joi.object({
  resource: resource.required(),
});

export const scheduleMasterResourceIdSchema = Joi.object({
  resource: resource.required(),
  id: uuid.required(),
});

export const scheduleMasterDataSchema = Joi.object({
  name: Joi.string().trim().min(2).max(150).required(),
  gym_location_id: uuid.when('$resource', {
    is: 'trainers',
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),
  usage_type: Joi.string()
    .valid('group_class', 'personal_training', 'open_gym')
    .when('$resource', {
      is: 'packages',
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
  session_quota: Joi.number()
    .integer()
    .min(0)
    .allow(null)
    .when('$resource', {
      is: 'packages',
      otherwise: Joi.forbidden(),
    }),
  tier: Joi.string()
    .valid('Junior Coach', 'Senior Coach', 'Master Trainer')
    .when('$resource', {
      is: 'trainers',
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
  specialization: Joi.string().trim().min(2).max(150).when('$resource', {
    is: 'trainers',
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),
  whatsapp_number: Joi.string()
    .trim()
    .min(7)
    .max(32)
    .pattern(/^\+?[0-9][0-9\s().-]{5,30}$/)
    .when('$resource', {
      is: 'trainers',
      then: Joi.required(),
      otherwise: Joi.forbidden(),
    }),
  is_active: Joi.boolean().when('$resource', {
    is: 'trainers',
    then: Joi.required(),
    otherwise: Joi.forbidden(),
  }),
});

export const scheduleMasterUpdateDataSchema = scheduleMasterDataSchema.fork(
  ['gym_location_id'],
  (schema) => schema.forbidden(),
);
