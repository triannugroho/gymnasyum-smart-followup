import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';
import { seedFollowupRecommendationFixtures } from './followup-recommendation-fixtures.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';

const isLoopbackAddress = (address) => {
  const hostAddress = address?.split('/')[0];
  return (
    hostAddress === '127.0.0.1'
    || hostAddress === '::1'
    || hostAddress === '::ffff:127.0.0.1'
  );
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Local follow-up recommendation fixtures are disabled in production.');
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

    const correlationId = randomUUID();
    const batchId = randomUUID();
    const manifestSha256 = createHash('sha256')
      .update(readFileSync(fileURLToPath(import.meta.url)))
      .update(readFileSync(
        fileURLToPath(new URL('./followup-recommendation-fixtures.js', import.meta.url)),
      ))
      .digest('hex');

    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `INSERT INTO data_ingestion_batches (
         id, source_type, source_reference, manifest_sha256, actor_type,
         correlation_id, status, started_at, attempt_count
       )
       VALUES ($1, 'fixture', 'seed-followup-recommendations-local',
         $2, 'service', $3, 'queued', NULL, 1)`,
      [batchId, manifestSha256, correlationId],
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
      source_reference: 'seed-followup-recommendations-local',
    });

    const summary = await seedFollowupRecommendationFixtures(client);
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
    await client.query('COMMIT');
    transactionOpen = false;

    const pendingCounts = await client.query(
      `SELECT location.name AS location, COUNT(DISTINCT recommendation.id)::int AS pending
       FROM followup_recommendations recommendation
       JOIN customers customer ON customer.id = recommendation.customer_id
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = recommendation.gym_location_id
       JOIN gym_locations location ON location.id = recommendation.gym_location_id
       WHERE recommendation.status = 'pending'
         AND recommendation.source_snapshot ->> 'localFixtureKey' IS NOT NULL
         AND customer.email = ANY($1::text[])
       GROUP BY location.name
       ORDER BY location.name`,
      [[
        'ayu.lestari.bintaro26@gmail.com',
        'dewi.anggraini.demo@gmail.com',
        'rina.kusuma.demo@gmail.com',
        'amelia.putri96@gmail.com',
        'kevin.pratama93@gmail.com',
        'bagas.saputra91@gmail.com',
        'rendy.kurniawan90@gmail.com',
        'tiara.maharani97@gmail.com',
      ]],
    );
    console.log(JSON.stringify({
      message: 'Local pending follow-up recommendations seeded.',
      database: target.database,
      serverAddress: target.server_address,
      serverPort: target.server_port,
      ...summary,
      pendingCounts: pendingCounts.rows,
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
    message: 'Local follow-up recommendation seed failed.',
    code: error.code || 'seed_error',
  }));
  process.exitCode = 1;
});
