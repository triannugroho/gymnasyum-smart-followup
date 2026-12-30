import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import {
  archiveScheduleMaster,
  createScheduleMaster,
  deleteScheduleMaster,
  getScheduleMasters,
  restoreScheduleMaster,
  updateScheduleMaster,
} from '../controller/schedule-master-controller.js';
import {
  scheduleMasterDataSchema,
  scheduleMasterResourceIdSchema,
  scheduleMasterResourceSchema,
  scheduleMasterUpdateDataSchema,
} from '../validator/schema.js';

const router = Router();

const validate = (schema, source = 'body') => (req, res, next) => {
  const { error, value } = schema.validate(req[source], {
    context: { resource: req.validated?.resource },
  });
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = { ...req.validated, ...value };
  return next();
};

router.use(authentication);
router.get('/', authorization('spv'), requireAssignedLocation, getScheduleMasters);
router.post(
  '/:resource',
  authorization('admin'),
  validate(scheduleMasterResourceSchema, 'params'),
  validate(scheduleMasterDataSchema),
  createScheduleMaster,
);
router.put(
  '/:resource/:id',
  authorization('admin'),
  validate(scheduleMasterResourceIdSchema, 'params'),
  validate(scheduleMasterUpdateDataSchema),
  updateScheduleMaster,
);
router.patch(
  '/:resource/:id/archive',
  authorization('admin'),
  validate(scheduleMasterResourceIdSchema, 'params'),
  archiveScheduleMaster,
);
router.patch(
  '/:resource/:id/restore',
  authorization('admin'),
  validate(scheduleMasterResourceIdSchema, 'params'),
  restoreScheduleMaster,
);
router.delete(
  '/:resource/:id',
  authorization('admin'),
  validate(scheduleMasterResourceIdSchema, 'params'),
  deleteScheduleMaster,
);

export default router;
