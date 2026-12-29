import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import {
  createAttendance,
  updateAttendanceStatus,
  correctAttendance,
  getAttendances,
  updateAttendanceNotes,
} from '../controller/attendance-controller.js';
import {
  attendanceIdSchema,
  attendanceIdempotencyKeySchema,
  attendanceStatusSchema,
  attendanceCorrectionSchema,
  createAttendanceSchema,
  listAttendancesSchema,
  updateAttendanceNotesSchema,
} from '../validator/schema.js';

const router = Router();

const validate = (schema, source = 'body') => (req, res, next) => {
  const { error, value } = schema.validate(req[source]);
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = value;
  return next();
};

const validateIdempotencyKey = (req, res, next) => {
  const { error, value } = attendanceIdempotencyKeySchema.validate(
    req.get('Idempotency-Key'),
    { convert: false },
  );
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: 'A UUID v4 Idempotency-Key header is required',
    });
  }
  req.idempotencyKey = value;
  return next();
};

router.use(
  authentication,
  authorization('spv'),
  requireAssignedLocation,
);
router.get('/', validate(listAttendancesSchema, 'query'), getAttendances);
router.post(
  '/',
  validate(createAttendanceSchema),
  validateIdempotencyKey,
  createAttendance,
);
router.patch(
  '/:id/status',
  authorization('spv'),
  validate(attendanceIdSchema, 'params'),
  validate(attendanceStatusSchema),
  validateIdempotencyKey,
  updateAttendanceStatus,
);
router.patch(
  '/:id/correction',
  authorization('spv'),
  validate(attendanceIdSchema, 'params'),
  validate(attendanceCorrectionSchema),
  validateIdempotencyKey,
  correctAttendance,
);
router.patch(
  '/:id/notes',
  authorization('spv'),
  validate(attendanceIdSchema, 'params'),
  validate(updateAttendanceNotesSchema),
  updateAttendanceNotes,
);

export default router;
