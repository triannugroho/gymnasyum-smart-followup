import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import {
  createSchedule,
  deleteSchedule,
  getScheduleById,
  getSchedules,
  updateSchedule,
} from '../controller/schedule-controller.js';
import {
  createScheduleSchema,
  listSchedulesSchema,
  scheduleIdSchema,
  updateScheduleSchema,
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

router.use(
  authentication,
  authorization('admin', 'spv'),
  requireAssignedLocation,
);
router.get(
  '/',
  validate(listSchedulesSchema, 'query'),
  getSchedules,
);
router.use(authorization('spv'));
router.get(
  '/:id',
  validate(scheduleIdSchema, 'params'),
  getScheduleById,
);
router.post(
  '/',
  validate(createScheduleSchema),
  createSchedule,
);
router.put(
  '/:id',
  validate(scheduleIdSchema, 'params'),
  validate(updateScheduleSchema),
  updateSchedule,
);
router.delete(
  '/:id',
  validate(scheduleIdSchema, 'params'),
  deleteSchedule,
);

export default router;
