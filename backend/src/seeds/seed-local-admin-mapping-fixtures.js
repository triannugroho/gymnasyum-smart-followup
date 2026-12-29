import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';
import {
  adminMappingFixtureCustomers,
  adminMappingFixtureMarker,
  adminMappingFixtureSchedules,
} from './admin-mapping-fixtures.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';
const mode = process.argv.includes('--reset') ? 'reset' : 'seed';

const isLoopbackAddress = (address) => {
  const hostAddress = address?.split('/')[0];
  return [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
  ].includes(hostAddress);
};

const beginFixtureBatch = async (client) => {
  const correlationId = randomUUID();
  const batchId = randomUUID();
  const manifestSha256 = createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .update(readFileSync(
      fileURLToPath(new URL('./admin-mapping-fixtures.js', import.meta.url)),
    ))
    .digest('hex');
  const sourceReference = `local-admin-mapping-fixtures-${mode}`;

  await client.query(
    `INSERT INTO data_ingestion_batches (
       id, source_type, source_reference, manifest_sha256, actor_type,
       correlation_id, status, started_at, attempt_count
     )
     VALUES ($1, 'fixture', $2, $3, 'service', $4, 'queued', NULL, 1)`,
    [batchId, sourceReference, manifestSha256, correlationId],
  );
  await client.query(
    `INSERT INTO data_ingestion_batch_attempts (batch_id, attempt_no, status)
     VALUES ($1, 1, 'running')`,
    [batchId],
  );
  await client.query(
    `UPDATE data_ingestion_batches
     SET status = 'running', started_at = clock_timestamp()
     WHERE id = $1`,
    [batchId],
  );
  await setLocalProvenanceContext(client, {
    source_type: 'fixture',
    actor_type: 'service',
    ingestion_batch_id: batchId,
    correlation_id: correlationId,
    provenance_contract_version: 2,
    source_reference: sourceReference,
  });
  return batchId;
};

const finishFixtureBatch = async (client, batchId) => {
  const effects = await client.query(
    `SELECT COUNT(*)::bigint AS processed_count,
       COUNT(*) FILTER (WHERE status IN ('applied', 'no_change'))::bigint
         AS success_count
     FROM data_ingestion_batch_effects
     WHERE batch_id = $1`,
    [batchId],
  );
  const processedCount = Number(effects.rows[0].processed_count);
  const successCount = Number(effects.rows[0].success_count);
  await client.query(
    `UPDATE data_ingestion_batch_attempts
     SET status = 'succeeded', completed_at = clock_timestamp(),
         processed_count = $2, success_count = $3, failed_count = 0
     WHERE batch_id = $1 AND attempt_no = 1`,
    [batchId, processedCount, successCount],
  );
  await client.query(
    `UPDATE data_ingestion_batches
     SET status = 'succeeded', completed_at = clock_timestamp(),
         processed_count = $2, success_count = $3, failed_count = 0
     WHERE id = $1`,
    [batchId, processedCount, successCount],
  );
};

const seedCustomersAndMemberships = async (client) => {
  let customersCreated = 0;
  let membershipsCreated = 0;
  const marker = `${adminMappingFixtureMarker}:`;

  for (const fixture of adminMappingFixtureCustomers) {
    const existingCustomer = await client.query(
      `SELECT id, notes
       FROM customers
       WHERE email = $1`,
      [fixture.email],
    );
    let customerId;
    if (existingCustomer.rowCount) {
      if (existingCustomer.rows[0].notes !== `${marker}${fixture.key}`) {
        throw new Error('A fixture email is already owned by a non-fixture customer.');
      }
      customerId = existingCustomer.rows[0].id;
    } else {
      const customerResult = await client.query(
        `INSERT INTO customers (
           name, email, phone, notes, membership_package, membership_end,
           contact_permission, status
         )
         VALUES ($1, $2, $3, $4, $5, CURRENT_DATE + 30, FALSE, 'inactive')
         RETURNING id`,
        [
          fixture.name,
          fixture.email,
          fixture.phone,
          `${marker}${fixture.key}`,
          fixture.legacyPackageLabel,
        ],
      );
      customerId = customerResult.rows[0].id;
      customersCreated += 1;
    }

    const existingMembership = await client.query(
      `SELECT id
       FROM customer_memberships
       WHERE customer_id = $1
         AND package_name_snapshot = $2
       LIMIT 1`,
      [customerId, fixture.legacyPackageLabel],
    );
    if (existingMembership.rowCount) continue;

    await client.query(
      `INSERT INTO customer_memberships (
         customer_id, package_name_snapshot, membership_end,
         contact_permission, status, notes
       )
       VALUES ($1, $2, CURRENT_DATE + 30, FALSE, 'inactive', $3)`,
      [
        customerId,
        fixture.legacyPackageLabel,
        `${marker}${fixture.key}`,
      ],
    );
    membershipsCreated += 1;
  }

  return { customersCreated, membershipsCreated };
};

const seedSchedules = async (client) => {
  let schedulesCreated = 0;
  for (const fixture of adminMappingFixtureSchedules) {
    const key = `${adminMappingFixtureMarker}:${fixture.key}`;
    const existing = await client.query(
      `SELECT id
       FROM schedules
       WHERE description = $1
       LIMIT 1`,
      [key],
    );
    if (existing.rowCount) continue;

    await client.query(
      `INSERT INTO schedules (
         title, description, type, starts_at, ends_at, status
       )
       VALUES ($1, $2, 'group_class',
         NOW() + INTERVAL '90 days', NOW() + INTERVAL '90 days 1 hour',
         'cancelled')`,
      [fixture.title, key],
    );
    schedulesCreated += 1;
  }
  return schedulesCreated;
};

const resetFixtures = async (client) => {
  const marker = `${adminMappingFixtureMarker}:`;
  const memberships = await client.query(
    `UPDATE customer_memberships membership
     SET gym_location_id = NULL,
         membership_package_id = NULL,
         updated_at = NOW()
     FROM customers customer
     WHERE membership.customer_id = customer.id
       AND customer.notes LIKE $1
       AND membership.notes LIKE $1
       AND (
         membership.gym_location_id IS NOT NULL
         OR membership.membership_package_id IS NOT NULL
       )`,
    [`${marker}%`],
  );
  const schedules = await client.query(
    `UPDATE schedules
     SET gym_location_id = NULL, updated_at = NOW()
     WHERE description LIKE $1 AND gym_location_id IS NOT NULL`,
    [`${marker}schedule-%`],
  );
  return {
    membershipsReset: memberships.rowCount,
    schedulesReset: schedules.rowCount,
  };
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Local Admin mapping fixtures are disabled in production.');
  }
  if (!process.argv.includes(confirmationFlag)) {
    throw new Error(
      `Explicit local database confirmation is required: ${confirmationFlag}`,
    );
  }
  const config = resolveDatabaseProvisioningConfig(process.env);
  const connectionUrl = new URL(config.provisionerUrl);
  if (
    config.database !== expectedDatabase
    || connectionUrl.hostname !== expectedHost
    || Number(connectionUrl.port) !== expectedPort
    || process.env.PGHOST !== expectedHost
    || Number(process.env.PGPORT) !== expectedPort
    || process.env.PGDATABASE !== expectedDatabase
  ) {
    throw new Error('Configured database target is not the confirmed local target.');
  }

  connectionUrl.pathname = `/${expectedDatabase}`;
  connectionUrl.username = 'gymnasium_migrator';
  connectionUrl.password = config.rolePasswords.migrator;
  const client = new pg.Client({
    connectionString: connectionUrl.toString(),
    connectionTimeoutMillis: 10000,
  });
  let transactionOpen = false;

  try {
    await client.connect();
    const identity = await client.query(
      `SELECT current_database() AS database,
         inet_server_addr()::text AS server_address,
         inet_server_port() AS server_port,
         session_user::text AS session_user`,
    );
    const target = identity.rows[0];
    if (
      target.database !== expectedDatabase
      || Number(target.server_port) !== expectedPort
      || !isLoopbackAddress(target.server_address)
      || target.session_user !== 'gymnasium_migrator'
    ) {
      throw new Error('Connected database identity did not match the local target.');
    }

    await client.query('SET ROLE gymnasium_owner');
    const role = await client.query('SELECT current_user::text AS current_user');
    if (role.rows[0].current_user !== 'gymnasium_owner') {
      throw new Error('Could not establish gymnasium_owner for the fixture transaction.');
    }

    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext('gymnasium-local-admin-mapping-fixtures')
       )`,
    );
    const batchId = await beginFixtureBatch(client);
    const result = mode === 'reset'
      ? await resetFixtures(client)
      : {
        ...await seedCustomersAndMemberships(client),
        schedulesCreated: await seedSchedules(client),
      };
    await finishFixtureBatch(client, batchId);
    await client.query('COMMIT');
    transactionOpen = false;

    console.log(JSON.stringify({
      message: `Local Admin mapping fixture ${mode} completed.`,
      database: target.database,
      serverAddress: target.server_address,
      serverPort: target.server_port,
      ...result,
    }, null, 2));
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    throw error;
  } finally {
    await client.end();
  }
};

run().catch((error) => {
  console.error(JSON.stringify({
    message: `Local Admin mapping fixture ${mode} failed.`,
    code: error.code || 'fixture_error',
  }));
  process.exitCode = 1;
});
