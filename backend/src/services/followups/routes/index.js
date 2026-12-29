import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import {
  createFollowupActivity,
  createFollowupProgress,
  confirmFollowupSent,
  assignFollowup,
  dismissRecommendation,
  getDraftGeneratorStatus,
  getFollowupDashboard,
  getFollowupHistory,
  getFollowupSentMessages,
  generateFollowupTaskDraft,
  generateFollowupDraft,
  getFollowups,
  getPriorityClassification,
  getRecommendations,
  reviewRecommendation,
  saveFollowupDraft,
  updateFollowupStatus,
} from '../controller/followup-controller.js';
import {
  createFollowupActivitySchema,
  createFollowupProgressSchema,
  confirmFollowupSentSchema,
  approveRecommendationSchema,
  assignFollowupSchema,
  customerIdSchema,
  dismissRecommendationSchema,
  draftGenerationRequestSchema,
  followupIdSchema,
  listFollowupsSchema,
  priorityInferenceQuerySchema,
  recommendationIdSchema,
  saveFollowupDraftSchema,
  updateFollowupStatusSchema,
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

const validateCustomerId = validate(customerIdSchema, 'params');

router.use(
  authentication,
  authorization('spv'),
  requireAssignedLocation,
);
router.get(
  '/recommendations',
  authorization('spv'),
  getRecommendations,
);
router.get(
  '/priority/:customerId',
  validateCustomerId,
  validate(priorityInferenceQuerySchema, 'query'),
  getPriorityClassification,
);
router.get('/dashboard', getFollowupDashboard);
router.get('/draft-status', getDraftGeneratorStatus);
router.get('/sent-messages', authorization('spv'), getFollowupSentMessages);
router.post(
  '/assignments',
  authorization('spv'),
  validate(assignFollowupSchema),
  assignFollowup,
);
router.post(
  '/recommendations/:id/approve',
  authorization('spv'),
  validate(recommendationIdSchema, 'params'),
  validate(approveRecommendationSchema),
  reviewRecommendation,
);
router.post(
  '/recommendations/:id/generate-draft',
  authorization('spv'),
  validate(recommendationIdSchema, 'params'),
  validate(draftGenerationRequestSchema),
  generateFollowupDraft,
);
router.post(
  '/:followupId/generate-draft',
  authorization('spv'),
  validate(followupIdSchema, 'params'),
  validate(draftGenerationRequestSchema),
  generateFollowupTaskDraft,
);
router.post(
  '/recommendations/:id/dismiss',
  authorization('spv'),
  validate(recommendationIdSchema, 'params'),
  validate(dismissRecommendationSchema),
  dismissRecommendation,
);
router.get('/', validate(listFollowupsSchema, 'query'), getFollowups);
router.post(
  '/recommendations/:id/confirm-sent',
  authorization('spv'),
  validate(recommendationIdSchema, 'params'),
  validate(confirmFollowupSentSchema),
  confirmFollowupSent,
);
router.post(
  '/:followupId/confirm-sent',
  validate(followupIdSchema, 'params'),
  validate(confirmFollowupSentSchema),
  confirmFollowupSent,
);
router.put(
  '/:customerId/draft',
  validateCustomerId,
  validate(saveFollowupDraftSchema),
  saveFollowupDraft,
);
router.get(
  '/:customerId/history',
  validateCustomerId,
  getFollowupHistory,
);
router.patch(
  '/:customerId/status',
  authorization('spv'),
  validateCustomerId,
  validate(updateFollowupStatusSchema),
  updateFollowupStatus,
);
router.post(
  '/:customerId/activities',
  authorization('spv'),
  validateCustomerId,
  validate(createFollowupActivitySchema),
  createFollowupActivity,
);
router.post(
  '/:customerId/progress',
  authorization('spv'),
  validateCustomerId,
  validate(createFollowupProgressSchema),
  createFollowupProgress,
);

export default router;
