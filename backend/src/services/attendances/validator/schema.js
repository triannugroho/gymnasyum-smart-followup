import Joi from 'joi';

const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] });
const uuidV4 = Joi.string().guid({ version: ['uuidv4'] });

export const attendanceIdSchema = Joi.object({
  id: uuid.required(),
});

export const listAttendancesSchema = Joi.object({
  search: Joi.string().allow('').default(''),
  include_all_statuses: Joi.boolean()
    .truthy('true')
    .falsy('false')
    .default(false),
});

export const createAttendanceSchema = Joi.object({
  schedule_id: uuid.required(),
  customer_id: uuid.required(),
});

export const attendanceIdempotencyKeySchema = uuidV4.required();

export const updateAttendanceNotesSchema = Joi.object({
  notes: Joi.string().trim().max(1000).allow('').required(),
});

export const attendanceStatusSchema = Joi.object({
  status: Joi.string().valid('present', 'absent', 'late', 'excused').required(),
});

export const attendanceCorrectionSchema = Joi.object({
  status: Joi.string().valid('present', 'absent', 'late', 'excused').required(),
  supersedes_event_id: uuid.required(),
  correction_reason_code: Joi.string()
    .valid('incorrect_status', 'verified_record', 'system_correction')
    .required(),
});
