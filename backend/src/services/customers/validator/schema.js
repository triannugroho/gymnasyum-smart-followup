import Joi from 'joi';

const validateMembershipDates = (value, helpers) => {
  if (
    value.membership_start &&
    value.membership_end &&
    value.membership_start > value.membership_end
  ) {
    return helpers.error('any.invalid');
  }

  return value;
};

const membershipDateMessage = {
  'any.invalid': 'Tanggal mulai membership harus sebelum tanggal berakhir.',
};

const validateMembershipSelection = (value, helpers) => {
  if (!value.membership_package_id && !value.membership_class_id) {
    return helpers.error('membership.required');
  }
  return value;
};

const validateUpdateMembershipSelection = (value, helpers) => {
  const packageProvided = Object.hasOwn(value, 'membership_package_id');
  const classProvided = Object.hasOwn(value, 'membership_class_id');

  if (
    packageProvided
    && classProvided
    && !value.membership_package_id
    && !value.membership_class_id
  ) {
    return helpers.error('membership.required');
  }
  return value;
};

const membershipMessages = {
  ...membershipDateMessage,
  'membership.required': 'Select at least one membership option: Paket Membership or Class Membership.',
};

export const createCustomerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(150).required(),
  email: Joi.string().email().max(150).allow('', null).optional(),
  phone: Joi.string().trim().min(8).max(30).required(),
  gender: Joi.string()
    .valid('male', 'female', 'other')
    .allow('', null)
    .optional(),
  address: Joi.string().allow('', null).optional(),
  notes: Joi.string().allow('', null).optional(),
  membership_package_id: Joi.string()
    .guid({ version: ['uuidv4', 'uuidv5'] })
    .allow('', null)
    .optional(),
  membership_class_id: Joi.string()
    .guid({ version: ['uuidv4', 'uuidv5'] })
    .allow('', null)
    .optional(),
  membership_start: Joi.date().iso().allow(null).optional(),
  membership_end: Joi.date().iso().required(),
  session_quota: Joi.number().integer().min(0).max(1000).allow(null).optional(),
  contact_permission: Joi.boolean().required(),
  pic_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).allow(null).optional(),
  trainer_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).allow(null).optional(),
})
  .custom(validateMembershipDates)
  .custom(validateMembershipSelection)
  .messages(membershipMessages);

export const updateCustomerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(150),
  email: Joi.string().email().max(150).allow('', null),
  phone: Joi.string().trim().min(8).max(30),
  gender: Joi.string()
    .valid('male', 'female', 'other')
    .allow('', null),
  address: Joi.string().allow('', null),
  notes: Joi.string().allow('', null),
  membership_package_id: Joi.string()
    .guid({ version: ['uuidv4', 'uuidv5'] })
    .allow('', null),
  membership_class_id: Joi.string()
    .guid({ version: ['uuidv4', 'uuidv5'] })
    .allow('', null),
  membership_start: Joi.date().iso().allow(null),
  membership_end: Joi.date().iso().allow(null),
  session_quota: Joi.number().integer().min(0).max(1000).allow(null),
  contact_permission: Joi.boolean(),
  pic_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).allow(null),
  trainer_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).allow(null),
  status: Joi.string().valid('active', 'inactive'),
})
  .min(1)
  .custom(validateMembershipDates)
  .custom(validateUpdateMembershipSelection)
  .messages(membershipMessages);

export const customerIdSchema = Joi.object({
  id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const membershipOptionsQuerySchema = Joi.object({
  location_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const schedulePreviewQuerySchema = Joi.object({
  location_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
  target_type: Joi.string().valid('package', 'class').required(),
  target_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const createMembershipRequestSchema = Joi.object({
  location_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
  package_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).optional(),
  trainer_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
  request_mode: Joi.string().valid('add', 'replace').default('add'),
  target_class_id: Joi.when('package_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
  }),
  target_schedule_id: Joi.when('package_id', {
    is: Joi.exist(),
    then: Joi.forbidden(),
    otherwise: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
  }),
  membership_id: Joi.when('request_mode', {
    is: 'replace',
    then: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
    otherwise: Joi.forbidden(),
  }),
});

export const membershipRequestIdSchema = Joi.object({
  id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const scheduleBookingSchema = Joi.object({
  membership_id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).optional(),
});

export const membershipIdSchema = Joi.object({
  id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const scheduleIdSchema = Joi.object({
  id: Joi.string().guid({ version: ['uuidv4', 'uuidv5'] }).required(),
});

export const membershipContactPermissionSchema = Joi.object({
  contact_permission: Joi.boolean().strict().required(),
});

export const listCustomerSchema = Joi.object({
  search: Joi.string().allow('').default(''),
  status: Joi.string().valid('active', 'inactive').optional(),
  active_membership: Joi.boolean().truthy('true').falsy('false').default(false),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
});