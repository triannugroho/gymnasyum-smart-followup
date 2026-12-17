import './config/environment.js';

import app from './app.js';
import pool, {
  closeSchedulerPool,
  closeUserAdminPool,
} from './config/database.js';
import { logServerError } from './utils/server-error-logger.js';

const PORT = Number(process.env.PORT) || 3000;

const server = app.listen(PORT, () => {
  console.log(`Gymnasyum API running on port ${PORT}`);
  console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
});

const shutdown = async (signal) => {
  console.log(`${signal} received. Shutting down server...`);

  server.close(async () => {
    try {
      await Promise.all([
        pool.end(),
        closeSchedulerPool(),
        closeUserAdminPool(),
      ]);
      console.log('PostgreSQL pools closed.');
      process.exit(0);
    } catch (error) {
      logServerError('server.shutdown_failed', error);
      process.exit(1);
    }
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
