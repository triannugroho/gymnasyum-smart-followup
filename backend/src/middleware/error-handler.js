import { logServerError } from '../utils/server-error-logger.js';

// Express identifies error handlers by their four-argument signature.
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err.isJoi) {
    return res.status(400).json({
      status: 'error',
      message: err.details[0].message,
    });
  }

  if (err.code === '23505') {
    return res.status(409).json({
      status: 'error',
      message: 'Data already exists',
    });
  }

  if (err.code === '23503' || err.code === '23514') {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid related data or constraint violation',
    });
  }

  const statusCode = err.statusCode || 500;
  const isClientError = statusCode >= 400 && statusCode < 500;

  if (!isClientError) {
    logServerError('http.request_failed', {
      name: err.name,
      code: err.code,
      statusCode,
    });
  }

  return res.status(statusCode).json({
    status: 'error',
    message: isClientError ? err.message : 'Internal server error',
  });
};

export default errorHandler;