import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import createAttendanceRequestHash from '../services/attendances/services/attendance-request-hash.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';
const sourceReference = 'local-attendance-fixtures';
const visitsPerBranch = 8;
const locations = [
  { name: 'Gymnasium Bintaro', key: 'bintaro' },
  { name: 'Gymnasium Kemang', key: 'kemang' },
  { name: 'Gymnasyum Galaxy', key: 'galaxy' },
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

const getSeedActor = async (client) => {
  const result = await client.query(
    `SELECT actor.id, actor.role
     FROM users actor
     JOIN gym_locations assigned_location
       ON assigned_location.id = actor.gym_location_id
       AND assigned_location.status = 'active'
     WHERE actor.is_active = TRUE
       AND actor.role IN ('admin', 'spv')
     ORDER BY CASE actor.role WHEN 'admin' THEN 0 ELSE 1 END, actor.id
     LIMIT 1`,
  );
  if (!result.rowCount) {
    throw new Error('No active Admin or SPV account is available as attendance recorder.');
  }
  return result.rows[0];
};

const getActiveMembers = async (client, locationId) => {
  const result = await client.query(
    `SELECT DISTINCT ON (customer.id)
       customer.id AS customer_id,
       customer.name AS customer_name,
       customer_account.name AS account_name,
       membership.membership_class_id AS class_id,
       class.name AS class_name,
       membership.membership_package_id AS package_id,
       package.name AS package_name,
       package.usage_type AS package_type
     FROM customer_memberships membership
     JOIN customers customer
       ON customer.id = membership.customer_id
       AND customer.status = 'active'
     LEFT JOIN users customer_account
       ON customer_account.id = customer.user_id
       AND customer_account.role = 'customer'
     LEFT JOIN schedule_classes class
       ON class.id = membership.membership_class_id
       AND class.archived_at IS NULL
     LEFT JOIN schedule_packages package
       ON package.id = membership.membership_package_id
       AND package.archived_at IS NULL
     WHERE membership.gym_location_id = $1
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         (membership.membership_class_id IS NOT NULL AND class.id IS NOT NULL)
         OR (
           membership.membership_package_id IS NOT NULL
           AND package.usage_type IN ('group_class', 'personal_training')
         )
       )
     ORDER BY customer.id,
       CASE
         WHEN customer.name ILIKE '%Local Demo Customer%'
           OR customer_account.name ILIKE '%Local Demo Customer%'
           THEN 0
         ELSE 1
       END,
       CASE WHEN membership.membership_class_id IS NOT NULL THEN 0 ELSE 1 END,
       membership.created_at DESC,
       membership.id DESC`,
    [locationId],
  );
  if (result.rowCount < visitsPerBranch) {
    throw new Error(
      `Only ${result.rowCount} active, schedule-compatible members are available in branch ${locationId}.`,
    );
  }
  const selectedMembers = result.rows.slice(0, visitsPerBranch);
  const demoMember = result.rows.find(
    (member) => member.account_name?.toLowerCase().includes('local demo customer')
      || member.customer_name?.toLowerCase().includes('local demo customer'),
  );
  if (
    demoMember
    && !selectedMembers.some((member) => member.customer_id === demoMember.customer_id)
  ) {
    selectedMembers.push(demoMember);
  }
  return selectedMembers;
};

const getAvailableTrainer = async (client, locationId) => {
  const result = await client.query(
    `SELECT trainer.id, trainer.name
     FROM gym_location_trainers mapping
     JOIN schedule_trainers trainer
       ON trainer.id = mapping.trainer_id
       AND trainer.is_active = TRUE
       AND trainer.archived_at IS NULL
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
     ORDER BY trainer.id
     LIMIT 1`,
    [locationId],
  );
  return result.rows[0] || null;
};

const ensureSchedule = async ({
  client,
  locationId,
  actorId,
  member,
  branchKey,
  runDate,
  visitNumber,
  trainer,
}) => {
  const title = `Local Demo Attendance ${runDate} - ${branchKey} - ${String(visitNumber).padStart(2, '0')}`;
  const type = member.class_id || member.package_type === 'group_class'
    ? 'group_class'
    : 'personal_training';
  const result = await client.query(
    `SELECT id, type, customer_id, class_id, package_id, starts_at,
       deleted_at
     FROM schedules
     WHERE gym_location_id = $1 AND title = $2`,
    [locationId, title],
  );

  let schedule = result.rows[0];
  if (schedule) {
    const matchesSeed = schedule.type === type
      && (
        type === 'group_class'
          ? schedule.class_id === member.class_id
            && schedule.package_id === (
              member.class_id ? null : member.package_id
            )
          : schedule.customer_id === member.customer_id
            && schedule.package_id === member.package_id
      )
      && !schedule.deleted_at
      && new Date(schedule.starts_at).getTime() <= Date.now();
    if (!matchesSeed) {
      throw new Error(`Existing local attendance fixture schedule is inconsistent: ${title}`);
    }
  } else {
    const inserted = await client.query(
      `INSERT INTO schedules (
         title, description, type, customer_id, trainer_name, starts_at, ends_at,
         status, created_by, class_id, package_id, trainer_id, gym_location_id
       )
       SELECT $1, 'Local attendance fixture', $2, $3, $4,
         (
           (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date
             - CASE
                 WHEN $5::int = 1
                   AND (NOW() AT TIME ZONE 'Asia/Jakarta')::time < TIME '08:00'
                   THEN 1
                 ELSE $5::int - 1
               END
           )
           + CASE
               WHEN $5::int = 1
                 THEN GREATEST(
                   TIME '06:00',
                   (NOW() AT TIME ZONE 'Asia/Jakarta')::time - INTERVAL '1 hour'
                 )
               ELSE TIME '08:00'
                 + (($5::int - 2) % 7) * INTERVAL '1 hour'
             END
         ) AT TIME ZONE 'Asia/Jakarta',
         (
           (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date
             - CASE
                 WHEN $5::int = 1
                   AND (NOW() AT TIME ZONE 'Asia/Jakarta')::time < TIME '08:00'
                   THEN 1
                 ELSE $5::int - 1
               END
           )
           + CASE
               WHEN $5::int = 1
                 THEN GREATEST(
                   TIME '06:00',
                   (NOW() AT TIME ZONE 'Asia/Jakarta')::time - INTERVAL '1 hour'
                 )
               ELSE TIME '08:00'
                 + (($5::int - 2) % 7) * INTERVAL '1 hour'
             END
           + INTERVAL '1 hour'
         ) AT TIME ZONE 'Asia/Jakarta',
         'completed', $6, $7, $8, $9, $10
       RETURNING id, type, customer_id, class_id, package_id, starts_at,
         deleted_at`,
      [
        title,
        type,
        type === 'personal_training' ? member.customer_id : null,
        trainer?.name || null,
        visitNumber,
        actorId,
        type === 'group_class' && member.class_id ? member.class_id : null,
        member.class_id ? null : member.package_id,
        trainer?.id || null,
        locationId,
      ],
    );
    schedule = inserted.rows[0];
    if (!schedule || new Date(schedule.starts_at).getTime() > Date.now()) {
      throw new Error(`Fixture schedule must not be in the future: ${title}`);
    }
  }

  await client.query(
    `INSERT INTO schedule_members (schedule_id, customer_id)
     VALUES ($1, $2)
     ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
     DO NOTHING`,
    [schedule.id, member.customer_id],
  );
  return schedule;
};

const recordVisit = async ({
  client,
  actorId,
  locationId,
  scheduleId,
  customerId,
}) => {
  const alreadyRecorded = await client.query(
    `SELECT 1 FROM attendances
     WHERE schedule_id = $1 AND customer_id = $2`,
    [scheduleId, customerId],
  );
  if (alreadyRecorded.rowCount) return false;

  const operationId = randomUUID();
  const requestHash = createAttendanceRequestHash({
    scheduleId,
    customerId,
    actorId,
    locationId,
  });
  await client.query(
    `SELECT attendance_id
     FROM public.record_attendance_checkin($1, $2, $3, $4, $5, $6)`,
    [operationId, requestHash, scheduleId, customerId, actorId, locationId],
  );
  return true;
};

const verifySeed = async (client, branchIds) => {
  const result = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT attendance.id)::int AS visits,
       COUNT(DISTINCT attendance.customer_id)::int AS members,
       COUNT(DISTINCT attendance.recorded_by)::int AS recorders,
       COUNT(DISTINCT event.event_id)::int AS trusted_events
     FROM gym_locations location
     JOIN schedules schedule
       ON schedule.gym_location_id = location.id
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at <= NOW()
       AND schedule.starts_at
         >= NOW() - INTERVAL '8 days'
     JOIN attendances attendance
       ON attendance.schedule_id = schedule.id
       AND attendance.status IN ('present', 'late')
     JOIN customer_memberships membership
       ON membership.customer_id = attendance.customer_id
       AND membership.gym_location_id = location.id
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
     JOIN users actor
       ON actor.id = attendance.recorded_by
       AND actor.is_active = TRUE
       AND actor.role IN ('admin', 'spv')
     LEFT JOIN attendance_events event
       ON event.attendance_id = attendance.id
       AND event.event_type = 'attendance.checked_in'
     WHERE location.id = ANY($1::uuid[])
       AND location.status = 'active'
       AND (
         (
           schedule.type = 'group_class'
           AND (
             membership.membership_class_id = schedule.class_id
             OR (
               schedule.class_id IS NULL
               AND membership.membership_package_id = schedule.package_id
               AND EXISTS (
                 SELECT 1
                 FROM schedule_packages package
                 WHERE package.id = membership.membership_package_id
                   AND package.usage_type = 'group_class'
               )
             )
           )
         )
         OR (
           schedule.type = 'personal_training'
           AND membership.membership_package_id = schedule.package_id
           AND EXISTS (
             SELECT 1
             FROM schedule_packages package
             WHERE package.id = membership.membership_package_id
               AND package.usage_type = 'personal_training'
           )
         )
       )
     GROUP BY location.name`,
    [branchIds],
  );

  for (const location of locations) {
    const branch = result.rows.find((row) => row.name === location.name);
    if (!branch || branch.visits < visitsPerBranch || branch.trusted_events < visitsPerBranch) {
      throw new Error(`Attendance fixture verification failed for ${location.name}.`);
    }
  }
  return Object.fromEntries(
    result.rows.map((row) => [
      row.name,
      {
        visits: row.visits,
        members: row.members,
        activeRecorders: row.recorders,
        trustedEvents: row.trusted_events,
      },
    ]),
  );
};

const run = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Local attendance fixtures are disabled in production.');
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
      throw new Error('Could not establish gymnasium_owner for attendance fixtures.');
    }

    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(
      `SELECT pg_advisory_xact_lock(
         hashtext('gymnasium-local-attendance-fixtures')
       )`,
    );
    const batchId = await beginFixtureBatch(client);
    const actor = await getSeedActor(client);
    const runDate = (await client.query(
      `SELECT (NOW() AT TIME ZONE 'Asia/Jakarta')::date::text AS run_date`,
    )).rows[0].run_date;
    const branchIds = [];
    const insertedCounts = {};

    for (const location of locations) {
      const branchResult = await client.query(
        `SELECT id FROM gym_locations
         WHERE name = $1 AND status = 'active'`,
        [location.name],
      );
      if (branchResult.rowCount !== 1) {
        throw new Error(`Expected one active branch for ${location.name}.`);
      }
      const locationId = branchResult.rows[0].id;
      branchIds.push(locationId);
      const members = await getActiveMembers(client, locationId);
      const trainer = await getAvailableTrainer(client, locationId);
      let inserted = 0;

      for (const [index, member] of members.entries()) {
        const visitNumber = index + 1;
        const schedule = await ensureSchedule({
          client,
          locationId,
          actorId: actor.id,
          member,
          branchKey: location.key,
          runDate,
          visitNumber,
          trainer,
        });
        if (await recordVisit({
          client,
          actorId: actor.id,
          locationId,
          scheduleId: schedule.id,
          customerId: member.customer_id,
        })) {
          inserted += 1;
        }
      }
      insertedCounts[location.name] = inserted;
    }

    const counts = await verifySeed(client, branchIds);
    await finishFixtureBatch(client, batchId);
    await client.query('COMMIT');
    transactionOpen = false;

    console.log(JSON.stringify({
      message: 'Local attendance fixtures completed.',
      database: target.database,
      serverPort: target.server_port,
      runDate,
      recorderRole: actor.role,
      insertedVisits: insertedCounts,
      verified: counts,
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
    message: 'Local attendance fixtures failed.',
    code: error.code || 'fixture_error',
    detail: error.message,
  }));
  process.exitCode = 1;
});
