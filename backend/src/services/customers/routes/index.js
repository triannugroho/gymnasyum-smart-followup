import { Router } from 'express';

import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';

import {
  getCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  deactivateCustomer,
} from '../controller/customer-controller.js';
import {
  issuePortalLinkCode,
  getPortalProfile,
  getPortalMemberships,
  updatePortalMembershipContactPermission,
  getPortalDashboard,
  getPortalMembershipOptions,
  getPortalSchedulePreview,
  createPortalMembershipRequest,
  cancelPortalMembershipRequest,
  getMembershipRequests,
  approveMembershipRequest,
  rejectMembershipRequest,
  getPortalSchedules,
  getPortalAvailableSchedules,
  bookPortalSchedule,
  cancelPortalSchedule,
  getPortalAttendance,
  getPortalReminders,
} from '../controller/customer-portal-controller.js';

import {
  createCustomerSchema,
  updateCustomerSchema,
  customerIdSchema,
  listCustomerSchema,
  membershipOptionsQuerySchema,
  schedulePreviewQuerySchema,
  createMembershipRequestSchema,
  membershipIdSchema,
  scheduleIdSchema,
  scheduleBookingSchema,
  membershipContactPermissionSchema,
  membershipRequestIdSchema,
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
  next();
};

const validateId = validate(customerIdSchema, 'params');

const validateScheduleBooking = (req, res, next) => {
  const params = scheduleIdSchema.validate(req.params);
  const body = scheduleBookingSchema.validate(req.body);
  const error = params.error || body.error;
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = { ...params.value, ...body.value };
  return next();
};

const validateMembershipContactPermission = (req, res, next) => {
  const params = membershipIdSchema.validate(req.params);
  const body = membershipContactPermissionSchema.validate(req.body);
  const error = params.error || body.error;
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = { ...params.value, ...body.value };
  return next();
};

router.post(
  '/:id/portal-link-code',
  authentication,
  authorization('spv'),
  requireAssignedLocation,
  validateId,
  issuePortalLinkCode,
);
router.get(
  '/me',
  authentication,
  authorization('customer'),
  getPortalProfile,
);
router.get(
  '/me/memberships',
  authentication,
  authorization('customer'),
  getPortalMemberships,
);
router.patch(
  '/me/memberships/:id/contact-permission',
  authentication,
  authorization('customer'),
  validateMembershipContactPermission,
  updatePortalMembershipContactPermission,
);
router.get(
  '/me/dashboard',
  authentication,
  authorization('customer'),
  getPortalDashboard,
);
router.get(
  '/me/membership-options',
  authentication,
  authorization('customer'),
  validate(membershipOptionsQuerySchema, 'query'),
  getPortalMembershipOptions,
);
router.get(
  '/me/schedules/preview',
  authentication,
  authorization('customer'),
  validate(schedulePreviewQuerySchema, 'query'),
  getPortalSchedulePreview,
);
router.post(
  '/me/membership-requests',
  authentication,
  authorization('customer'),
  validate(createMembershipRequestSchema),
  createPortalMembershipRequest,
);
router.post(
  '/me/membership-requests/:id/cancel',
  authentication,
  authorization('customer'),
  validate(membershipRequestIdSchema, 'params'),
  cancelPortalMembershipRequest,
);
router.get(
  '/me/schedules',
  authentication,
  authorization('customer'),
  getPortalSchedules,
);
router.get(
  '/me/schedules/available',
  authentication,
  authorization('customer'),
  getPortalAvailableSchedules,
);
router.post(
  '/me/schedules/:id/book',
  authentication,
  authorization('customer'),
  validateScheduleBooking,
  bookPortalSchedule,
);
router.delete(
  '/me/schedules/:id',
  authentication,
  authorization('customer'),
  validate(scheduleIdSchema, 'params'),
  cancelPortalSchedule,
);
router.get(
  '/me/attendance',
  authentication,
  authorization('customer'),
  getPortalAttendance,
);
router.get(
  '/me/reminders',
  authentication,
  authorization('customer'),
  getPortalReminders,
);

router.use(
  authentication,
  authorization('admin', 'spv'),
  requireAssignedLocation,
);

router.get('/membership-requests', authorization('spv'), getMembershipRequests);
router.post(
  '/membership-requests/:id/approve',
  authorization('spv'),
  validate(membershipRequestIdSchema, 'params'),
  approveMembershipRequest,
);
router.post(
  '/membership-requests/:id/reject',
  authorization('spv'),
  validate(membershipRequestIdSchema, 'params'),
  rejectMembershipRequest,
);
router.get('/', validate(listCustomerSchema, 'query'), getCustomers);
router.use(authorization('spv'));
router.get('/:id', validateId, getCustomerById);
router.post('/', validate(createCustomerSchema), createCustomer);
router.put('/:id', validateId, validate(updateCustomerSchema), updateCustomer);
router.patch('/:id/deactivate', validateId, deactivateCustomer);

export default router;