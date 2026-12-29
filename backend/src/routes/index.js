import { Router } from 'express';
import pool from '../config/database.js';
import {
  createReadinessHandler,
  livenessHandler,
} from './health.js';

import authenticationRoutes from '../services/authentication/routes/index.js';
import userRoutes from '../services/users/routes/index.js';
import customerRoutes from '../services/customers/routes/index.js';
import scheduleRoutes from '../services/schedules/routes/index.js';
import scheduleMasterRoutes from '../services/schedule-masters/routes/index.js';
import locationRoutes from '../services/locations/routes/index.js';
import attendanceRoutes from '../services/attendances/routes/index.js';
import followupRoutes from '../services/followups/routes/index.js';
import reminderRoutes from '../services/reminders/routes/index.js';
import reportRoutes from '../services/reports/routes/index.js';

const router = Router();

router.get('/health', livenessHandler);
router.get('/health/ready', createReadinessHandler(pool));

router.use('/auth', authenticationRoutes);
router.use('/users', userRoutes);
router.use('/customers', customerRoutes);
router.use('/schedules', scheduleRoutes);
router.use('/schedule-masters', scheduleMasterRoutes);
router.use('/gym-locations', locationRoutes);
router.use('/attendances', attendanceRoutes);
router.use('/followups', followupRoutes);
router.use('/reminders', reminderRoutes);
router.use('/reports', reportRoutes);

export default router;