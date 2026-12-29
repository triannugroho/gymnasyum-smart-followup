import { readFileSync } from 'node:fs';

const getPostgresSslConfig = (environment = process.env) => {
  const sslMode = environment.PGSSLMODE;

  if (environment.NODE_ENV === 'production' && sslMode !== 'verify-full') {
    throw new Error('PGSSLMODE=verify-full is required in production');
  }

  if (!sslMode || sslMode === 'disable') return undefined;
  if (sslMode !== 'verify-full') {
    throw new Error('Only PGSSLMODE=verify-full is supported');
  }

  const rootCertificatePath = environment.PGSSLROOTCERT;
  if (!rootCertificatePath) {
    throw new Error('PGSSLROOTCERT is required when PostgreSQL TLS is enabled');
  }

  return {
    rejectUnauthorized: true,
    ca: readFileSync(rootCertificatePath, 'utf8'),
  };
};

export const assertVerifiedPostgresConnectionString = (
  connectionString,
  environment = process.env,
) => {
  if (environment.NODE_ENV !== 'production') return;

  let connectionUrl;
  try {
    connectionUrl = new URL(connectionString);
  } catch {
    throw new Error('Production DATABASE_PROVISIONER_URL must be a PostgreSQL URL');
  }

  if (
    !['postgres:', 'postgresql:'].includes(connectionUrl.protocol)
    || connectionUrl.searchParams.get('sslmode') !== 'verify-full'
    || !connectionUrl.searchParams.get('sslrootcert')
  ) {
    throw new Error(
      'Production DATABASE_PROVISIONER_URL must configure sslmode=verify-full and sslrootcert',
    );
  }
};

export default getPostgresSslConfig;
