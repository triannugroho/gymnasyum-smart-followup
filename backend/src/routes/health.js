import { logServerError } from '../utils/server-error-logger.js';

export const livenessHandler = (_req, res) => (
  res
    .set('Cache-Control', 'no-store')
    .status(200)
    .json({
      status: 'success',
      message: 'Gymnasyum API is running',
      timestamp: new Date().toISOString(),
    })
);

export const createReadinessHandler = (databasePool) => async (_req, res) => {
  try {
    await databasePool.query({
      text: 'SELECT 1',
      query_timeout: 2000,
    });

    return res
      .set('Cache-Control', 'no-store')
      .status(200)
      .json({
        status: 'success',
        message: 'Gymnasyum API is ready',
        timestamp: new Date().toISOString(),
        dependencies: { database: 'ok' },
      });
  } catch (error) {
    logServerError('health.readiness_failed', {
      name: error.name,
      code: error.code,
      statusCode: 503,
    });

    return res
      .set('Cache-Control', 'no-store')
      .status(503)
      .json({
        status: 'error',
        message: 'Service unavailable',
        timestamp: new Date().toISOString(),
        dependencies: { database: 'unavailable' },
      });
  }
};
