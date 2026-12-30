import Joi from 'joi';

const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] });

const scheduleFields = {
  title: Joi.string().trim().min(2).max(150),
  description: Joi.string().allow('', null),
  type: Joi.string().valid('group_class', 'personal_training'),
  customer_id: uuid.allow(null),
  member_ids: Joi.array().items(uuid).unique(),
  trainer_name: Joi.string().trim().max(150).allow('', null),
  location: Joi.string().trim().max(150).allow('', null),
  class_id: uuid.allow(null),
  package_id: uuid.allow(null),
  trainer_id: uuid.allow(null),
  location_id: uuid.allow(null),
  capacity: Joi.number().integer().min(1).max(100),
  starts_at: Joi.date().iso(),
  ends_at: Joi.date().iso(),
  reminder_2h_enabled: Joi.boolean(),
};

const validateSchedule = (value, helpers, allowOmittedFields = false) => {
  if (value.starts_at && value.ends_at && value.ends_at <= value.starts_at) {
    return helpers.error('any.invalid');
  }
  if (
    !value.class_id
    && !value.package_id
    && !allowOmittedFields
  ) {
    return helpers.error('schedule.categoryRequired');
  }
  const participantIds = value.member_ids?.length
    ? value.member_ids
    : value.customer_id
      ? [value.customer_id]
      : [];
  const participantsProvided = Object.hasOwn(value, 'member_ids')
    || Object.hasOwn(value, 'customer_id');
  if (
    value.type === 'personal_training'
    && !participantIds.length
    && (!allowOmittedFields || participantsProvided)
  ) {
    return helpers.error('any.invalid');
  }
  if (value.type === 'group_class' && value.customer_id) {
    return helpers.error('any.invalid');
  }
  if (
    value.type === 'personal_training'
    && value.customer_id
    && value.member_ids?.length
    && !value.member_ids.includes(value.customer_id)
  ) {
    return helpers.error('any.invalid');
  }
  return value;
};

const scheduleMessages = {
  'schedule.categoryRequired': 'Pilih minimal satu nama kelas atau paket untuk jadwal.',
  'any.invalid': 'Tipe jadwal, pelanggan, dan waktu mulai/selesai tidak sesuai.',
};

export const scheduleIdSchema = Joi.object({
  id: uuid.required(),
});

export const listSchedulesSchema = Joi.object({
  upcoming: Joi.boolean().truthy('true').falsy('false').default(false),
});

export const createScheduleSchema = Joi.object({
  ...scheduleFields,
  type: scheduleFields.type.required(),
  trainer_id: uuid.required(),
  starts_at: scheduleFields.starts_at.required(),
  ends_at: scheduleFields.ends_at.required(),
  capacity: Joi.number().integer().min(1).max(100)
    .default(12)
    .when('type', {
      is: 'personal_training',
      then: Joi.number().integer().min(1).max(100).default(1),
    }),
})
  .custom(validateSchedule)
  .messages(scheduleMessages);

export const updateScheduleSchema = Joi.object(scheduleFields)
  .fork(
    ['type', 'trainer_id', 'starts_at', 'ends_at'],
    (schema) => schema.required(),
  )
  .custom((value, helpers) => validateSchedule(value, helpers, true))
  .messages(scheduleMessages);
