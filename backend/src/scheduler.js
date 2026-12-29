import './config/environment.js';

import { closeSchedulerPool } from './config/database.js';
import ReminderSchedulerService from './services/reminders/services/reminder-scheduler-service.js';
import { logServerError } from './utils/server-error-logger.js';

ReminderSchedulerService.startReminderScheduler();

let isShuttingDown = false;

const shutdown = async (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`${signal} received. Shutting down scheduler...`);

  try {
    await ReminderSchedulerService.stopReminderScheduler();
    await closeSchedulerPool();
    console.log('Scheduler PostgreSQL pool closed.');
    process.exit(0);
  } catch (error) {
    logServerError('scheduler.shutdown_failed', error);
    process.exit(1);
  }
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
