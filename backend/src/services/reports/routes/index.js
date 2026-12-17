import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';
import getReport, {
  getAdminDashboard,
} from '../controller/report-controller.js';
import {
  adminDashboardLocationSchema,
  reportPeriodSchema,
} from '../validator/schema.js';

const router = Router();

const validateAdminDashboardLocation = (req, res, next) => {
  const { error, value } = adminDashboardLocationSchema.validate(req.query);
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = value;
  return next();
};

router.get(
  '/admin-dashboard',
  authentication,
  authorization('admin'),
  validateAdminDashboardLocation,
  getAdminDashboard,
);

router.use(
  authentication,
  authorization('spv'),
  requireAssignedLocation,
);
router.get('/', (req, res, next) => {
  const { error, value } = reportPeriodSchema.validate(req.query);
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = value;
  return next();
}, getReport);

export default router;
