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
    ],
  },
  {
    name: 'Gymnasyum Kemang',
    trainers: [
      ['Rangga Putra', 'Strength training', 'Senior Coach'],
      ['Aditya Kurniawan', 'Functional fitness', 'Master Trainer'],
      ['Niko Wijaya', 'Weight management', 'Junior Coach'],
      ['Daffa Prasetyo', 'Mobility and flexibility', 'Senior Coach'],
    ],
  },
  {
    name: 'Gymnasyum Galaxy',
    trainers: [
      ['Andika Pratama', 'Strength training', 'Senior Coach'],
      ['Dion Mahendra', 'Functional fitness', 'Master Trainer'],
      ['Bagas Ramadhan', 'Weight management', 'Junior Coach'],
      ['Raka Saputra', 'Mobility and flexibility', 'Senior Coach'],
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
    const activeNonFixtureResult = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM schedule_trainers trainer
       WHERE trainer.gym_location_id = $1
         AND trainer.archived_at IS NULL
         AND trainer.is_active = TRUE
         AND trainer.name <> ALL($2::text[])
         AND trainer.name NOT LIKE 'Local Demo Trainer - %'`,
      [locationId, location.trainers.map(([name]) => name)],
    );
    const activeFixtureCount = 4 - activeNonFixtureResult.rows[0].count;
    if (activeFixtureCount < 0 || activeFixtureCount > 4) {
      throw new Error(
        `Expected at most four active real trainers for ${location.name}.`,
      );
    }

    const fixtureTrainers = await client.query(
      `SELECT id
       FROM schedule_trainers
       WHERE gym_location_id = $1
         AND archived_at IS NULL
         AND name LIKE 'Local Demo Trainer - %'
       ORDER BY id
       FOR UPDATE`,
      [locationId],
    );
    for (let index = 0; index < location.trainers.length; index += 1) {
      const [name, specialization, tier] = location.trainers[index];
      const isActive = index < activeFixtureCount;
      const existingName = await client.query(
        `SELECT id, gym_location_id AS "gymLocationId"
         FROM schedule_trainers
         WHERE name = $1 AND archived_at IS NULL`,
        [name],
      );
      if (
        existingName.rowCount
        && existingName.rows[0].gymLocationId !== locationId
      ) {
        throw new Error(`Trainer ${name} is already assigned to another branch.`);
      }

      const fixtureId = fixtureTrainers.rows[index]?.id;
      let trainerId = existingName.rows[0]?.id || fixtureId;
      if (trainerId) {
        await client.query(
          `UPDATE schedule_trainers
           SET name = $1, tier = $2, specialization = $3,
             is_active = $4, updated_at = NOW()
           WHERE id = $5 AND gym_location_id = $6`,
          [name, tier, specialization, isActive, trainerId, locationId],
        );
      } else {
        const inserted = await client.query(
          `INSERT INTO schedule_trainers
             (name, tier, specialization, is_active, gym_location_id)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [name, tier, specialization, isActive, locationId],
        );
        trainerId = inserted.rows[0].id;
      }

      await client.query(
        `INSERT INTO gym_location_trainers
           (gym_location_id, trainer_id, is_available)
         VALUES ($1, $2, $3)
         ON CONFLICT (gym_location_id, trainer_id)
         DO UPDATE SET is_available = EXCLUDED.is_available,
           updated_at = NOW()
         WHERE gym_location_trainers.is_available
           IS DISTINCT FROM EXCLUDED.is_available`,
        [locationId, trainerId, isActive],
      );
    }

    const usedFixtureIds = fixtureTrainers.rows
      .slice(location.trainers.length)
      .map(({ id }) => id);
    if (usedFixtureIds.length) {
      await client.query(
        `UPDATE schedule_trainers
         SET is_active = FALSE, updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [usedFixtureIds],
      );
      await client.query(
        `UPDATE gym_location_trainers
         SET is_available = FALSE, updated_at = NOW()
         WHERE gym_location_id = $1 AND trainer_id = ANY($2::uuid[])`,
        [locationId, usedFixtureIds],
      );
    }

    const remainingFixtures = await client.query(
      `SELECT id
       FROM schedule_trainers
       WHERE gym_location_id = $1
         AND archived_at IS NULL
         AND name LIKE 'Local Demo Trainer - %'
       ORDER BY id
       FOR UPDATE`,
      [locationId],
    );
    for (const [index, trainer] of remainingFixtures.rows.entries()) {
      await client.query(
        `UPDATE schedule_trainers
         SET name = $1, is_active = FALSE, updated_at = NOW()
         WHERE id = $2`,
        [
          `Pelatih ${location.name.replace('Gymnasyum ', '')} Cadangan ${index + 1}`,
          trainer.id,
        ],
      );
      await client.query(
        `UPDATE gym_location_trainers
         SET is_available = FALSE, updated_at = NOW()
         WHERE trainer_id = $1 AND is_available = TRUE`,
        [trainer.id],
      );
    }

    await client.query(
      `INSERT INTO gym_location_trainers
         (gym_location_id, trainer_id, is_available)
       SELECT $1, trainer.id, TRUE
       FROM schedule_trainers trainer
       WHERE trainer.gym_location_id = $1
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       ON CONFLICT (gym_location_id, trainer_id)
       DO UPDATE SET is_available = TRUE, updated_at = NOW()
       WHERE gym_location_trainers.is_available IS DISTINCT FROM TRUE`,
      [locationId],
    );
  }

  const verification = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE trainer.is_active = TRUE
       )::int AS active_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE trainer.is_active = TRUE AND mapping.is_available = TRUE
       )::int AS available_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE trainer.is_active = TRUE AND trainer.name = ANY($2::text[])
       )::int AS fixture_trainer_count,
       COUNT(DISTINCT trainer.id) FILTER (
         WHERE trainer.is_active = TRUE
           AND mapping.is_available = TRUE
           AND trainer.name = ANY($2::text[])
       )::int AS available_fixture_trainer_count
     FROM gym_locations location
     LEFT JOIN gym_location_trainers mapping
       ON mapping.gym_location_id = location.id
       AND mapping.trainer_id IN (
         SELECT trainer.id
         FROM schedule_trainers trainer
         WHERE trainer.gym_location_id = location.id
       )
     LEFT JOIN schedule_trainers trainer
       ON trainer.gym_location_id = location.id
       AND trainer.archived_at IS NULL
     WHERE location.status = 'active'
       AND location.name = ANY($1::text[])
     GROUP BY location.name`,
    [
      locations.map(({ name }) => name),
      locations.flatMap(({ trainers }) => trainers.map(([name]) => name)),
    ],
  );
  for (const location of locations) {
    const branch = verification.rows.find((row) => row.name === location.name);
    if (
      !branch
      || branch.active_trainer_count < 3
      || branch.active_trainer_count > 4
      || branch.available_trainer_count !== branch.active_trainer_count
      || branch.fixture_trainer_count > 4
      || branch.available_fixture_trainer_count !== branch.fixture_trainer_count
    ) {
      throw new Error(
        `Trainer fixture validation failed for ${location.name}: ${JSON.stringify(branch)}`,
      );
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
    reason: error.message,
  }));
  process.exitCode = 1;
});
