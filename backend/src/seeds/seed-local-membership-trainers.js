import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';
const locations = [
  {
    name: 'Gymnasyum Bintaro',
    trainers: [
      ['Andi Wibowo', 'Strength training', 'Senior Coach'],
      ['Rafi Mahendra', 'Functional fitness', 'Master Trainer'],
      ['Dimas Pratama', 'Weight management', 'Senior Coach'],
      ['Fajar Nugraha', 'Mobility and flexibility', 'Junior Coach'],
      ['Bayu Saputra', 'Sports conditioning', 'Senior Coach'],
      ['Reza Firmansyah', 'Strength training', 'Junior Coach'],
      ['Arif Setiawan', 'Beginner fitness', 'Senior Coach'],
      ['Yoga Prakoso', 'Functional fitness', 'Master Trainer'],
      ['Ilham Ramadhan', 'Weight management', 'Junior Coach'],
      ['Kevin Santoso', 'Sports conditioning', 'Senior Coach'],
    ],
  },
  {
    name: 'Gymnasyum Kemang',
    trainers: [
      ['Rangga Putra', 'Strength training', 'Senior Coach'],
      ['Aditya Kurniawan', 'Functional fitness', 'Master Trainer'],
      ['Niko Wijaya', 'Weight management', 'Junior Coach'],
      ['Daffa Prasetyo', 'Mobility and flexibility', 'Senior Coach'],
      ['Bima Arya', 'Sports conditioning', 'Senior Coach'],
      ['Galih Permana', 'Beginner fitness', 'Junior Coach'],
      ['Rizky Hidayat', 'Strength training', 'Master Trainer'],
      ['Hendra Kusuma', 'Functional fitness', 'Senior Coach'],
      ['Tio Mahardika', 'Weight management', 'Junior Coach'],
      ['Farhan Akbar', 'Sports conditioning', 'Senior Coach'],
    ],
  },
  {
    name: 'Gymnasyum Galaxy',
    trainers: [
      ['Andika Pratama', 'Strength training', 'Senior Coach'],
      ['Dion Mahendra', 'Functional fitness', 'Master Trainer'],
      ['Bagas Ramadhan', 'Weight management', 'Junior Coach'],
      ['Raka Saputra', 'Mobility and flexibility', 'Senior Coach'],
      ['Yusuf Maulana', 'Sports conditioning', 'Senior Coach'],
      ['Rendy Firmansyah', 'Beginner fitness', 'Junior Coach'],
      ['Fikri Setiawan', 'Strength training', 'Master Trainer'],
      ['Wahyu Nugroho', 'Functional fitness', 'Senior Coach'],
      ['Alvin Kurnia', 'Weight management', 'Junior Coach'],
      ['Deni Prakoso', 'Sports conditioning', 'Senior Coach'],
    ],
  },
];

const isLoopbackAddress = (address) => {
  const hostAddress = address?.split('/')[0];
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(hostAddress);
};

const beginFixtureBatch = async (client) => {
  const correlationId = randomUUID();
  const batchId = randomUUID();
  const manifestSha256 = createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest('hex');
  const sourceReference = 'local-membership-trainer-fixtures';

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

const seedTrainers = async (client) => {
  for (const location of locations) {
    const locationResult = await client.query(
      `SELECT id
       FROM gym_locations
       WHERE name = $1 AND status = 'active'`,
      [location.name],
    );
    if (locationResult.rowCount !== 1) {
      throw new Error(`Expected one active branch for ${location.name}.`);
    }
    const locationId = locationResult.rows[0].id;
    for (const [trainerName, specialization, tier] of location.trainers) {
      const name = `Local Demo Trainer - ${location.name.replace('Gymnasium ', '')} - ${trainerName}`;
      const trainerResult = await client.query(
        `INSERT INTO schedule_trainers
           (name, tier, specialization, is_active)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (name) WHERE archived_at IS NULL
         DO UPDATE SET
           tier = EXCLUDED.tier,
           specialization = EXCLUDED.specialization,
           is_active = TRUE,
           updated_at = NOW()
         WHERE schedule_trainers.tier IS DISTINCT FROM EXCLUDED.tier
           OR schedule_trainers.specialization
             IS DISTINCT FROM EXCLUDED.specialization
           OR schedule_trainers.is_active IS DISTINCT FROM TRUE
         RETURNING id`,
        [name, tier, specialization],
      );
      let trainerId = trainerResult.rows[0]?.id;
      if (!trainerId) {
        const existing = await client.query(
          `SELECT id
           FROM schedule_trainers
           WHERE name = $1 AND archived_at IS NULL AND is_active = TRUE`,
          [name],
        );
        trainerId = existing.rows[0]?.id;
      }
      if (!trainerId) {
        throw new Error('Trainer fixture could not be resolved after upsert.');
      }
      await client.query(
        `INSERT INTO gym_location_trainers
           (gym_location_id, trainer_id, is_available)
         VALUES ($1, $2, TRUE)
         ON CONFLICT (gym_location_id, trainer_id)
         DO UPDATE SET is_available = TRUE, updated_at = NOW()
         WHERE gym_location_trainers.is_available IS DISTINCT FROM TRUE`,
        [locationId, trainerId],
      );
    }
  }

  const verification = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT trainer.id)::int AS active_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE mapping.is_available = TRUE
       )::int AS available_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE trainer.name LIKE ANY($2::text[])
       )::int AS fixture_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE mapping.is_available = TRUE
           AND trainer.name LIKE ANY($2::text[])
       )::int AS available_fixture_trainer_count
     FROM gym_locations location
     LEFT JOIN gym_location_trainers mapping
       ON mapping.gym_location_id = location.id
     LEFT JOIN schedule_trainers trainer
       ON trainer.id = mapping.trainer_id
       AND trainer.is_active = TRUE
       AND trainer.archived_at IS NULL
     WHERE location.status = 'active'
       AND location.name = ANY($1::text[])
     GROUP BY location.name`,
    [
      locations.map(({ name }) => name),
      locations.map(
        ({ name }) => `Local Demo Trainer - ${name.replace('Gymnasium ', '')} - %`,
      ),
    ],
  );
  for (const location of locations) {
    const branch = verification.rows.find((row) => row.name === location.name);
    if (
      !branch
      || branch.active_trainer_count < 10
      || branch.available_trainer_count < 10
      || branch.fixture_trainer_count < 10
      || branch.available_fixture_trainer_count < 10
    ) {
      throw new Error(`Trainer fixture validation failed for ${location.name}.`);
    }
  }
  return Object.fromEntries(
    verification.rows.map((row) => [
      row.name,
      {
        active: row.active_trainer_count,
        available: row.available_trainer_count,
        demoFixtures: row.fixture_trainer_count,
        availableDemoFixtures: row.available_fixture_trainer_count,
      },
    ]),
  );
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Local trainer fixtures are disabled in production.');
  }
  if (!process.argv.includes(confirmationFlag)) {
    throw new Error(`Explicit local database confirmation is required: ${confirmationFlag}`);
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
         session_user::text AS session_user,
         current_setting('server_version') AS server_version`,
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
      throw new Error('Could not establish gymnasium_owner for trainer fixtures.');
    }

    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext('gymnasium-local-membership-trainer-fixtures')
       )`,
    );
    const batchId = await beginFixtureBatch(client);
    const counts = await seedTrainers(client);
    await finishFixtureBatch(client, batchId);
    await client.query('COMMIT');
    transactionOpen = false;

    console.log(JSON.stringify({
      message: 'Local membership trainer fixtures completed.',
      database: target.database,
      serverPort: target.server_port,
      serverVersion: target.server_version,
      activeMappedTrainers: counts,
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
    message: 'Local membership trainer fixtures failed.',
    code: error.code || 'fixture_error',
  }));
  process.exitCode = 1;
});
