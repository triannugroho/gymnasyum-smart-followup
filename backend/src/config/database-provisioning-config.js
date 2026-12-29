import {
  assertVerifiedPostgresConnectionString,
} from './database-ssl.js';

const isLoopbackHost = (host) => (
  host === 'localhost'
  || host === '127.0.0.1'
  || host === '::1'
  || host === '[::1]'
);

const buildLocalProvisionerUrl = (environment) => {
  if (
    !isLoopbackHost(environment.PGHOST)
    || !environment.PGUSER
    || !environment.PGPASSWORD
  ) {
    return null;
  }

  const url = new URL('postgresql://localhost/postgres');
  url.hostname = environment.PGHOST;
  url.port = environment.PGPORT || '5432';
  url.username = environment.PGUSER;
  url.password = environment.PGPASSWORD;
  return url.toString();
};

export const resolveDatabaseProvisioningConfig = (environment = process.env) => {
  const production = environment.NODE_ENV === 'production';
  const localTarget = !production
    && isLoopbackHost(environment.PGHOST);
  const useLocalAliases = localTarget
    && !environment.DATABASE_PROVISIONER_URL;
  const adoptExistingDatabaseOwner = environment.GYMNASIUM_ADOPT_DATABASE_OWNER === 'true';
  const database = environment.DATABASE_NAME
    || (localTarget ? environment.PGDATABASE : '');
  const provisionerUrl = environment.DATABASE_PROVISIONER_URL
    || (localTarget
      ? buildLocalProvisionerUrl(environment)
      : null);
  const rolePasswords = {
    migrator: environment.GYMNASIUM_MIGRATOR_PASSWORD,
    app: environment.GYMNASIUM_APP_PASSWORD
      || (useLocalAliases ? environment.PGPASSWORD_APP : ''),
    scheduler: environment.GYMNASIUM_SCHEDULER_PASSWORD
      || (useLocalAliases ? environment.PGPASSWORD_SCHEDULER : ''),
    userAdmin: environment.GYMNASIUM_USER_ADMIN_PASSWORD
      || (useLocalAliases ? environment.PGPASSWORD_ADMIN : ''),
  };

  if (
    !database
    || !/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(database)
  ) {
    throw new Error('DATABASE_NAME or a valid local PGDATABASE is required');
  }
  if (!provisionerUrl) {
    throw new Error('DATABASE_PROVISIONER_URL or local PostgreSQL credentials are required');
  }
  if (
    adoptExistingDatabaseOwner
    && (!localTarget || environment.DATABASE_PROVISIONER_URL)
  ) {
    throw new Error(
      'GYMNASIUM_ADOPT_DATABASE_OWNER is restricted to derived loopback provisioning connections',
    );
  }
  for (const [role, password] of Object.entries(rolePasswords)) {
    if (!password) {
      throw new Error(`A provisioning password is required for ${role}`);
    }
  }
  assertVerifiedPostgresConnectionString(provisionerUrl, environment);

  return {
    database,
    provisionerUrl,
    rolePasswords,
    adoptExistingDatabaseOwner,
  };
};
