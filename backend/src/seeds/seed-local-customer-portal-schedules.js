import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';
import { demoMembers } from './demo-members.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';
const sourceReference = 'local-customer-portal-schedule-fixtures';
const locations = [
  { name: 'Gymnasium Bintaro', fixtureLocation: 'Bintaro', slug: 'bintaro' },
  { name: 'Gymnasium Kemang', fixtureLocation: 'Kemang', slug: 'kemang' },
  { name: 'Gymnasyum Galaxy', fixtureLocation: 'Galaxy', slug: 'galaxy' },
];
const scheduleSlots = [
  { daysAhead: 2, startsAt: '09:00' },
  { daysAhead: 4, startsAt: '17:30' },
  { daysAhead: 6, startsAt: '11:00' },
];

const isLoopbackAddress = (address) => (
  ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address?.split('/')[0])
);

const beginFixtureBatch = async (client) => {
  const correlationId = randomUUID();
  const batchId = randomUUID();
  const manifestSha256 = createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest('hex');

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

const getBranchFixture = async (client, location) => {
  const branchResult = await client.query(
    `SELECT id
     FROM gym_locations
     WHERE name = $1 AND status = 'active'`,
    [location.name],
  );
  if (branchResult.rowCount !== 1) {
    throw new Error(`Expected one active branch for ${location.name}.`);
  }
  const gymLocationId = branchResult.rows[0].id;
  const fixtureEmails = demoMembers
    .filter((member) => member.location === location.fixtureLocation)
    .map((member) => member.email.toLowerCase());
  const classResult = await client.query(
    `SELECT class.id, class.name
     FROM gym_location_classes mapping
     JOIN schedule_classes class
       ON class.id = mapping.class_id
       AND class.archived_at IS NULL
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
     ORDER BY class.name, class.id`,
    [gymLocationId],
  );
  const packageResult = await client.query(
    `SELECT package.id, package.name
     FROM gym_location_packages mapping
     JOIN schedule_packages package
       ON package.id = mapping.package_id
       AND package.archived_at IS NULL
       AND package.usage_type = 'group_class'
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
     ORDER BY package.name, package.id`,
    [gymLocationId],
  );
  const trainerResult = await client.query(
    `SELECT trainer.id, trainer.name
     FROM gym_location_trainers mapping
     JOIN schedule_trainers trainer
       ON trainer.id = mapping.trainer_id
       AND trainer.is_active = TRUE
       AND trainer.archived_at IS NULL
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
     ORDER BY trainer.name, trainer.id`,
    [gymLocationId],
  );
  const venueResult = await client.query(
    `SELECT id, name
     FROM schedule_locations
     WHERE archived_at IS NULL
     ORDER BY CASE WHEN name = $1 THEN 0 ELSE 1 END, name, id
     LIMIT 1`,
    [`Demo Studio ${location.fixtureLocation}`],
  );
  const customerResult = await client.query(
    `SELECT DISTINCT customer.id
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
     JOIN schedule_packages package
       ON package.id = membership.membership_package_id
       AND package.archived_at IS NULL
       AND package.usage_type = 'group_class'
     WHERE customer.status = 'active'
       AND pg_catalog.lower(customer.email) = ANY($2::text[])
       AND membership.gym_location_id = $1
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
     ORDER BY customer.id`,
    [gymLocationId, fixtureEmails],
  );

  if (
    !classResult.rowCount
    || !packageResult.rowCount
    || !trainerResult.rowCount
    || !customerResult.rowCount
  ) {
    throw new Error(`Active class, package, trainer, and demo member fixtures are required for ${location.name}.`);
  }

  return {
    gymLocationId,
    classes: classResult.rows,
    packages: packageResult.rows,
    trainers: trainerResult.rows,
    venue: venueResult.rows[0] || null,
    customerIds: customerResult.rows.map((row) => row.id),
  };
};

const getStartTime = async (client, daysAhead, startsAt) => {
  const result = await client.query(
    `SELECT (
       ((NOW() AT TIME ZONE 'Asia/Jakarta')::date + $1::integer)
       + $2::time
     ) AT TIME ZONE 'Asia/Jakarta' AS starts_at`,
    [daysAhead, startsAt],
  );
  return result.rows[0].starts_at;
};

const upsertSchedule = async (
  client,
  location,
  branch,
  slot,
  index,
  setOperation,
) => {
  const classFixture = branch.classes[index % branch.classes.length];
  const packageFixture = branch.packages[index % branch.packages.length];
  const trainerFixture = branch.trainers[index % branch.trainers.length];
  const marker = `[LOCAL-CUSTOMER-PORTAL] ${location.slug}-class-${index + 1}`;
  setOperation(`timestamp_${location.slug}_${index + 1}`);
  const startsAt = await getStartTime(client, slot.daysAhead, slot.startsAt);
  const values = [
    classFixture.name,
    marker,
    trainerFixture.name,
    branch.venue?.name || location.name,
    startsAt,
    classFixture.id,
    packageFixture.id,
    trainerFixture.id,
    branch.venue?.id || null,
    branch.gymLocationId,
  ];
  setOperation(`find_${location.slug}_schedule_${index + 1}`);
  const existing = await client.query(
    `SELECT id
     FROM schedules
     WHERE gym_location_id = $1
       AND description = $2
     ORDER BY created_at, id
     LIMIT 1
     FOR UPDATE`,
    [branch.gymLocationId, marker],
  );

  if (existing.rowCount) {
    setOperation(`update_${location.slug}_schedule_${index + 1}`);
    const result = await client.query(
      `UPDATE schedules
       SET title = $1, description = $2, type = 'group_class',
           trainer_name = $3, location = $4, starts_at = $5::timestamptz,
           ends_at = $5::timestamptz + INTERVAL '60 minutes', status = 'scheduled',
           reminder_2h_enabled = FALSE, class_id = $6, package_id = $7,
           trainer_id = $8, location_id = $9, gym_location_id = $10,
           deleted_at = NULL, updated_at = NOW()
       WHERE id = $11
       RETURNING id`,
      [...values, existing.rows[0].id],
    );
    return result.rows[0].id;
  }

  setOperation(`insert_${location.slug}_schedule_${index + 1}`);
  const result = await client.query(
    `INSERT INTO schedules (
       title, description, type, trainer_name, location, starts_at, ends_at,
       status, reminder_2h_enabled, created_by, class_id, package_id,
       trainer_id, location_id, gym_location_id
     )
     VALUES (
       $1, $2, 'group_class', $3, $4, $5::timestamptz,
       $5::timestamptz + INTERVAL '60 minutes',
       'scheduled', FALSE, NULL, $6, $7, $8, $9, $10
     )
     RETURNING id`,
    values,
  );
  return result.rows[0].id;
};

const seedSchedules = async (client, setOperation) => {
  const seeded = [];
  for (const location of locations) {
    setOperation(`load_${location.slug}_fixtures`);
    const branch = await getBranchFixture(client, location);
    for (const [index, slot] of scheduleSlots.entries()) {
      setOperation(`upsert_${location.slug}_schedule_${index + 1}`);
      const scheduleId = await upsertSchedule(
        client,
        location,
        branch,
        slot,
        index,
        setOperation,
      );
      setOperation(`link_${location.slug}_members_${index + 1}`);
      await client.query(
        `INSERT INTO schedule_members (schedule_id, customer_id)
         SELECT $1, member.customer_id
         FROM unnest($2::uuid[]) AS member(customer_id)
         ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
         DO NOTHING`,
        [scheduleId, branch.customerIds],
      );
      seeded.push(scheduleId);
    }
  }

  setOperation('verify_schedule_fixtures');
  const verification = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT schedule.id)::int AS schedule_count,
       COUNT(DISTINCT schedule_member.customer_id)::int AS linked_customer_count
     FROM gym_locations location
     LEFT JOIN schedules schedule
       ON schedule.gym_location_id = location.id
       AND schedule.description LIKE '[LOCAL-CUSTOMER-PORTAL]%'
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
     LEFT JOIN schedule_members schedule_member
       ON schedule_member.schedule_id = schedule.id
       AND schedule_member.removed_at IS NULL
     WHERE location.name = ANY($1::text[])
       AND location.status = 'active'
     GROUP BY location.name
     ORDER BY location.name`,
    [locations.map(({ name }) => name)],
  );
  if (
    verification.rowCount !== locations.length
    || verification.rows.some(
      (branch) => branch.schedule_count < scheduleSlots.length
        || branch.linked_customer_count < 1,
    )
  ) {
    throw new Error('Upcoming Customer Portal schedule fixture verification failed.');
  }

  return {
    schedules: seeded.length,
    branches: verification.rows.map((branch) => ({
      name: branch.name,
      schedules: branch.schedule_count,
      linkedCustomers: branch.linked_customer_count,
    })),
  };
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Local Customer Portal schedules are disabled in production.');
  }
  if (
    !process.argv.includes(confirmationFlag)
    || process.env.GYMNASIUM_PRIMARY_DATABASE_CONFIRM !== expectedDatabase
  ) {
    throw new Error('Explicit confirmation for the local primary database is required.');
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
    throw new Error('Configured database target is not the confirmed local primary database.');
  }

  connectionUrl.pathname = `/${expectedDatabase}`;
  connectionUrl.username = 'gymnasium_migrator';
  connectionUrl.password = config.rolePasswords.migrator;
  const client = new pg.Client({
    connectionString: connectionUrl.toString(),
    connectionTimeoutMillis: 10000,
  });
  let transactionOpen = false;
  let operation = 'connect';
  try {
    await client.connect();
    const identity = await client.query(
      `SELECT current_database() AS database,
         inet_server_addr()::text AS server_address,
         inet_server_port() AS server_port,
         session_user::text AS session_user,
         current_setting('server_version') AS server_version,
         pg_catalog.pg_get_userbyid(
           (SELECT relowner FROM pg_catalog.pg_class
            WHERE oid = 'public.schedules'::regclass)
         ) AS schedules_owner`,
    );
    const target = identity.rows[0];
    if (
      target.database !== expectedDatabase
      || Number(target.server_port) !== expectedPort
      || !isLoopbackAddress(target.server_address)
      || target.session_user !== 'gymnasium_migrator'
      || target.schedules_owner !== 'gymnasium_owner'
    ) {
      throw new Error('Connected database identity or schedule ownership did not match the local target.');
    }
    operation = 'set_owner_role';
    await client.query('SET ROLE gymnasium_owner');
    const role = await client.query('SELECT current_user::text AS current_user');
    if (role.rows[0].current_user !== 'gymnasium_owner') {
      throw new Error('Could not establish gymnasium_owner for local schedule fixtures.');
    }

    operation = 'begin_fixture_transaction';
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext('gymnasium-local-customer-portal-schedule-fixtures')
       )`,
    );
    operation = 'create_provenance_batch';
    const batchId = await beginFixtureBatch(client);
    const result = await seedSchedules(client, (step) => {
      operation = step;
    });
    operation = 'finish_provenance_batch';
    await finishFixtureBatch(client, batchId);
    await client.query('COMMIT');
    transactionOpen = false;

    console.log(JSON.stringify({
      message: 'Local Customer Portal schedule fixtures completed.',
      database: target.database,
      serverPort: target.server_port,
      serverVersion: target.server_version,
      seededSchedules: result.schedules,
      branchCounts: result.branches,
    }, null, 2));
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    error.fixtureOperation = operation;
    throw error;
  } finally {
    await client.end();
  }
};

run().catch((error) => {
  console.error(JSON.stringify({
    message: 'Local Customer Portal schedule fixtures failed.',
    operation: error.fixtureOperation || 'target_validation',
    code: error.code || 'fixture_error',
    ...(['42P08', '42P18'].includes(error.code)
      ? { reason: error.message, position: error.position }
      : {}),
  }));
  process.exitCode = 1;
});
