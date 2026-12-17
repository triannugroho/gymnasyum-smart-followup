import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import {
  getDraftGeneratorStatus,
  getNotifications,
  getReminderEvents,
  getReminders,
  generateReminderDraft,
  markNotificationRead,
  markReminderSent,
  reviewReminder,
  setReminderResponse,
} from '../controller/reminder-controller.js';
import {
  listRemindersSchema,
  reminderIdSchema,
  reminderNoteSchema,
  emptyDraftRequestSchema,
  reviewReminderSchema,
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

const validateId = validate(reminderIdSchema, 'params');

router.use(
  authentication,
  authorization('spv'),
  requireAssignedLocation,
);
router.get('/', validate(listRemindersSchema, 'query'), getReminders);
router.get('/notifications', getNotifications);
router.patch(
  '/notifications/:id/read',
  validateId,
  markNotificationRead,
);
router.get('/draft-status', getDraftGeneratorStatus);
router.post(
  '/:id/generate-draft',
  validateId,
  validate(emptyDraftRequestSchema),
  generateReminderDraft,
);
router.get('/:id/history', validateId, getReminderEvents);
router.patch(
  '/:id/review',
  authorization('spv'),
  validateId,
  validate(reviewReminderSchema),
  reviewReminder,
);
router.post(
  '/:id/send',
  authorization('spv'),
  validateId,
  markReminderSent,
);
router.post(
  '/:id/responded',
  validateId,
  validate(reminderNoteSchema),
  setReminderResponse,
);
router.post(
  '/:id/no-response',
  validateId,
  validate(reminderNoteSchema),
  setReminderResponse,
);

export default router;
