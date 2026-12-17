import { getProvenanceContext } from './provenance-context.js';

const safeEventPattern = /^[a-z][a-z0-9_.-]{0,79}$/;
const safeNamePattern = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const safeCodePattern = /^(?:[A-Z0-9]{5}|E[A-Z0-9_]{2,15})$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

const safeToken = (value, pattern) => (
  typeof value === 'string' && pattern.test(value) ? value : undefined
);

export const logServerError = (event, error) => {
  const correlationId = getProvenanceContext().correlation_id;
  const statusCode = Number.isInteger(error?.statusCode)
    && error.statusCode >= 400
    && error.statusCode <= 599
    ? error.statusCode
    : undefined;

  console.error(JSON.stringify({
    level: 'error',
    event: safeToken(event, safeEventPattern) || 'server.error',
    correlation_id: safeToken(correlationId, uuidPattern),
    error: {
      name: safeToken(error?.name, safeNamePattern) || 'Error',
      code: safeToken(error?.code, safeCodePattern),
      status_code: statusCode,
    },
  }));
};
