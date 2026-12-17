import pg from 'pg';
import { getProvenanceContext } from '../utils/provenance-context.js';
import { logServerError } from '../utils/server-error-logger.js';
import getPostgresSslConfig from './database-ssl.js';

const { Pool } = pg;
const ssl = getPostgresSslConfig();

let schedulerPool;
let userAdminPool;

const getRequiredPassword = (environmentVariable) => {
  const password = process.env[environmentVariable];
  if (!password) {
    throw new Error(`${environmentVariable} is required for its database pool`);
  }
  return password;
};

const createPool = (user, password, max) => new Pool({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT) || 5432,
  user,
  password,
  database: process.env.PGDATABASE,
  max,
  ssl,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

const contextSettingQuery = `SELECT set_config('app.provenance_context', $1, TRUE)`;

const queryText = (query) => (
  typeof query === 'string' ? query : query?.text || ''
);

const bindProvenanceContext = (client) => {
  if (client.provenanceContextBound) return;
  client.provenanceContextBound = true;

  const nativeQuery = client.query.bind(client);
  let transactionOpen = false;

  client.query = (...queryArguments) => {
    const callback = typeof queryArguments[queryArguments.length - 1] === 'function'
      ? queryArguments.pop()
      : null;
    const sql = queryText(queryArguments[0]).trim();
    const isBegin = /^(BEGIN|START\s+TRANSACTION)\b/i.test(sql);
    const isCommit = /^(COMMIT|END)\b/i.test(sql);
    const isRollbackToSavepoint = /^ROLLBACK\s+TO\b/i.test(sql);
    const isRollback = /^(ROLLBACK|ABORT)\b/i.test(sql);

    const execute = async () => {
      if (isBegin) {
        const result = await nativeQuery(...queryArguments);
        transactionOpen = true;
        try {
          await nativeQuery(contextSettingQuery, [JSON.stringify(getProvenanceContext())]);
        } catch (error) {
          try {
            await nativeQuery('ROLLBACK');
          } catch (rollbackError) {
            logServerError('database.provenance_rollback_failed', rollbackError);
          }
          transactionOpen = false;
          throw error;
        }
        return result;
      }

      if (isCommit || isRollback) {
        const result = await nativeQuery(...queryArguments);
        if (!isRollbackToSavepoint) transactionOpen = false;
        return result;
      }

      if (transactionOpen) return nativeQuery(...queryArguments);

      let transactionStarted = false;
      try {
        await nativeQuery('BEGIN');
        transactionStarted = true;
        await nativeQuery(contextSettingQuery, [JSON.stringify(getProvenanceContext())]);
        const result = await nativeQuery(...queryArguments);
        await nativeQuery('COMMIT');
        return result;
      } catch (error) {
        if (transactionStarted) {
          try {
            await nativeQuery('ROLLBACK');
          } catch (rollbackError) {
            logServerError('database.query_rollback_failed', rollbackError);
          }
        }
        throw error;
      }
    };

    const promise = execute();
    if (callback) {
      promise.then(
        (result) => callback(null, result),
        (error) => callback(error),
      );
    }
    return promise;
  };
};

const pool = createPool(
  'gymnasium_app',
  getRequiredPassword('PGPASSWORD_APP'),
  10,
);

pool.on('connect', bindProvenanceContext);

pool.on('error', (error) => {
  logServerError('database.app_pool_error', error);
});

export const getSchedulerPool = () => {
  if (!schedulerPool) {
    schedulerPool = createPool(
      'gymnasium_scheduler',
      getRequiredPassword('PGPASSWORD_SCHEDULER'),
      3,
    );
    schedulerPool.on('connect', bindProvenanceContext);
    schedulerPool.on('error', (error) => {
      logServerError('database.scheduler_pool_error', error);
    });
  }

  return schedulerPool;
};

export const getUserAdminPool = () => {
  if (!userAdminPool) {
    userAdminPool = createPool(
      'gymnasium_user_admin',
      getRequiredPassword('PGPASSWORD_ADMIN'),
      2,
    );

    userAdminPool.on('error', (error) => {
      logServerError('database.user_admin_pool_error', error);
    });
  }

  return userAdminPool;
};

export const closeSchedulerPool = async () => {
  if (!schedulerPool) return;

  const activePool = schedulerPool;
  schedulerPool = undefined;
  await activePool.end();
};

export const closeUserAdminPool = async () => {
  if (!userAdminPool) return;

  const activePool = userAdminPool;
  userAdminPool = undefined;
  await activePool.end();
};

export default pool;
