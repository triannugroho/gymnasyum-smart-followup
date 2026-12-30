import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import createAttendanceRequestHash from '../services/attendances/services/attendance-request-hash.js';
import createAttendanceStatusRequestHash from '../services/attendances/services/attendance-status-request-hash.js';
import { setLocalProvenanceContext } from '../utils/provenance-context.js';

const expectedDatabase = 'gymnasyum_db';
const expectedHost = 'localhost';
const expectedPort = 5432;
const confirmationFlag = '--confirm-local-gymnasyum-db';
const sourceReference = 'local-integration-fixtures';
const membersPerBranch = 8;
const attendanceHistoryDays = 14;
const minimumHistoryVisits = membersPerBranch * attendanceHistoryDays;
const locations = [
  { name: 'Gymnasyum Bintaro' },
  { name: 'Gymnasyum Kemang' },
  { name: 'Gymnasyum Galaxy' },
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
       membership.id AS membership_id,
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
     LEFT JOIN gym_location_classes class_mapping
       ON class_mapping.gym_location_id = membership.gym_location_id
       AND class_mapping.class_id = membership.membership_class_id
       AND class_mapping.is_available = TRUE
     LEFT JOIN schedule_classes class
       ON class.id = membership.membership_class_id
       AND class.archived_at IS NULL
       AND class_mapping.class_id IS NOT NULL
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
  if (result.rowCount < membersPerBranch) {
    throw new Error(
      `Only ${result.rowCount} active, schedule-compatible members are available in branch ${locationId}; ${membersPerBranch} are required.`,
    );
  }
  const selectedMembers = result.rows.slice(0, membersPerBranch);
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

const getStatusActor = async (client, locationId) => {
  const result = await client.query(
    `SELECT id
     FROM users
     WHERE gym_location_id = $1
       AND role = 'spv'
       AND is_active = TRUE
     ORDER BY id
     LIMIT 1`,
    [locationId],
  );
  return result.rows[0] || null;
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

const getAvailableClass = async (client, locationId) => {
  const result = await client.query(
    `SELECT class.id, class.name
     FROM gym_location_classes mapping
     JOIN schedule_classes class
       ON class.id = mapping.class_id
       AND class.archived_at IS NULL
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
     ORDER BY class.name, class.id
     LIMIT 1`,
    [locationId],
  );
  if (!result.rowCount) {
    throw new Error(`No active class is mapped to branch ${locationId}.`);
  }
  return result.rows[0];
};

const normalizeLegacyAttendanceFixtures = async (client, branchIds) => {
  const result = await client.query(
    `WITH legacy_schedules AS (
       SELECT DISTINCT ON (schedule.id)
         schedule.id,
         class.id AS class_id,
         class.name AS class_name
       FROM schedules schedule
       LEFT JOIN LATERAL (
         SELECT membership.membership_class_id
         FROM attendances attendance
         JOIN customer_memberships membership
           ON membership.customer_id = attendance.customer_id
           AND membership.gym_location_id = schedule.gym_location_id
         WHERE attendance.schedule_id = schedule.id
         ORDER BY
           CASE WHEN membership.status = 'active' THEN 0 ELSE 1 END,
           membership.created_at DESC,
           membership.id DESC
         LIMIT 1
       ) member_membership ON TRUE
       JOIN LATERAL (
         SELECT class_master.id, class_master.name
         FROM gym_location_classes mapping
         JOIN schedule_classes class_master
           ON class_master.id = mapping.class_id
           AND class_master.archived_at IS NULL
         WHERE mapping.gym_location_id = schedule.gym_location_id
           AND mapping.is_available = TRUE
         ORDER BY
           CASE
             WHEN class_master.id = member_membership.membership_class_id
               THEN 0
             WHEN class_master.id = schedule.class_id THEN 1
             ELSE 2
           END,
           class_master.name,
           class_master.id
         LIMIT 1
       ) class ON TRUE
       WHERE schedule.title LIKE 'Local Demo Attendance %'
         AND schedule.description = 'Local attendance fixture'
         AND schedule.type = 'group_class'
         AND schedule.gym_location_id = ANY($1::uuid[])
       ORDER BY schedule.id
     )
     UPDATE schedules schedule
     SET title = legacy_schedules.class_name,
         description = 'Local integration attendance history',
         class_id = legacy_schedules.class_id,
         package_id = NULL,
         updated_at = NOW()
     FROM legacy_schedules
     WHERE schedule.id = legacy_schedules.id
     RETURNING schedule.id`,
    [branchIds],
  );
  const remaining = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM schedules
     WHERE title LIKE 'Local Demo Attendance %'
       AND description = 'Local attendance fixture'
       AND gym_location_id = ANY($1::uuid[])`,
    [branchIds],
  );
  if (remaining.rows[0].count) {
    throw new Error(
      `Could not map ${remaining.rows[0].count} legacy attendance fixture schedules to active classes.`,
    );
  }
  return result.rowCount;
};

const ensureSchedule = async ({
  client,
  locationId,
  actorId,
  member,
  defaultClass,
  visitNumber,
  trainer,
}) => {
  const type = member.class_id || member.package_type === 'group_class'
    ? 'group_class'
    : 'personal_training';
  const classId = type === 'group_class'
    ? member.class_id || defaultClass.id
    : null;
  const packageId = type === 'personal_training' ? member.package_id : null;
  const title = type === 'group_class'
    ? member.class_name || defaultClass.name
    : member.package_name;

  const existing = await client.query(
    `SELECT schedule.id, schedule.type, schedule.customer_id,
       schedule.class_id, schedule.package_id, schedule.starts_at,
       schedule.deleted_at
     FROM schedules schedule
     WHERE schedule.gym_location_id = $1
       AND schedule.description = 'Local integration attendance history'
       AND schedule.title = $2
       AND ($4::text <> 'personal_training' OR schedule.customer_id = $5)
       AND schedule.starts_at = (
         (
           (NOW() AT TIME ZONE 'Asia/Jakarta')::date - $3::int
           + TIME '08:00'
           + (($3::int - 1) % 8) * INTERVAL '1 hour'
         ) AT TIME ZONE 'Asia/Jakarta'
       )
     LIMIT 1`,
    [locationId, title, visitNumber, type, member.customer_id],
  );

  let schedule = existing.rows[0];
  if (!schedule) {
    const linkedHistory = await client.query(
      `SELECT schedule.id, schedule.type, schedule.customer_id,
         schedule.class_id, schedule.package_id, schedule.starts_at,
         schedule.deleted_at
       FROM schedules schedule
       JOIN attendances attendance
         ON attendance.schedule_id = schedule.id
         AND attendance.customer_id = $2
       WHERE schedule.gym_location_id = $1
         AND schedule.description = 'Local integration attendance history'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at = (
           (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date - $3::int
             + TIME '08:00'
             + (($3::int - 1) % 8) * INTERVAL '1 hour'
           ) AT TIME ZONE 'Asia/Jakarta'
         )
       ORDER BY COALESCE(attendance.checked_in_at, attendance.created_at) DESC
       LIMIT 1`,
      [locationId, member.customer_id, visitNumber],
    );
    schedule = linkedHistory.rows[0];
  }

  if (schedule) {
    const matchesSeed = schedule.type === type
      && (
        type === 'group_class'
          ? member.class_id
            ? schedule.class_id === member.class_id
            : schedule.class_id !== null
          : schedule.customer_id === member.customer_id
            && schedule.package_id === packageId
      )
      && !schedule.deleted_at
      && new Date(schedule.starts_at).getTime() <= Date.now();
    if (!matchesSeed) {
      throw new Error(`Existing integration schedule is inconsistent for ${member.customer_name}.`);
    }
    if (schedule.title !== title && (type !== 'group_class' || schedule.class_id === classId)) {
      await client.query(
        `UPDATE schedules
         SET title = $1, updated_at = NOW()
         WHERE id = $2`,
        [title, schedule.id],
      );
    }
  } else {
    const inserted = await client.query(
      `INSERT INTO schedules (
         title, description, type, customer_id, trainer_name, starts_at, ends_at,
         status, created_by, class_id, package_id, trainer_id, gym_location_id
       )
       SELECT $1, 'Local integration attendance history', $2, $3, $4,
         (
           (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date - $5::int
             + TIME '08:00'
             + (($5::int - 1) % 8) * INTERVAL '1 hour'
           ) AT TIME ZONE 'Asia/Jakarta'
         ),
         (
           (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date - $5::int
             + TIME '09:00'
             + (($5::int - 1) % 8) * INTERVAL '1 hour'
           ) AT TIME ZONE 'Asia/Jakarta'
         ),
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
        classId,
        packageId,
        trainer?.id || null,
        locationId,
      ],
    );
    schedule = inserted.rows[0];
    if (!schedule || new Date(schedule.starts_at).getTime() > Date.now()) {
      throw new Error(`Integration history schedule must not be in the future: ${title}`);
    }
  }

  await client.query(
    `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
     DO UPDATE SET membership_id = EXCLUDED.membership_id`,
    [schedule.id, member.customer_id, member.membership_id],
  );
  return schedule;
};

const ensureUpcomingSchedules = async ({
  client,
  locationId,
  actorId,
  trainer,
  classMaster,
  members,
}) => {
  const eligibleMembers = members.filter(
    (member) => member.package_type === 'group_class'
      && (!member.class_id || member.class_id === classMaster.id),
  );
  if (!eligibleMembers.length) {
    throw new Error(`No active group-class members are available in branch ${locationId}.`);
  }

  for (const slot of [0, 1]) {
    const startResult = await client.query(
      `SELECT CASE
         WHEN $1::int = 0
           AND (NOW() AT TIME ZONE 'Asia/Jakarta')::time < TIME '20:00'
           THEN (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date + TIME '20:00'
           ) AT TIME ZONE 'Asia/Jakarta'
         WHEN $1::int = 0
           THEN (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date + 1 + TIME '08:00'
           ) AT TIME ZONE 'Asia/Jakarta'
         WHEN (NOW() AT TIME ZONE 'Asia/Jakarta')::time < TIME '20:00'
           THEN (
             (NOW() AT TIME ZONE 'Asia/Jakarta')::date + 1 + TIME '08:00'
           ) AT TIME ZONE 'Asia/Jakarta'
         ELSE (
           (NOW() AT TIME ZONE 'Asia/Jakarta')::date + 2 + TIME '08:00'
         ) AT TIME ZONE 'Asia/Jakarta'
       END AS starts_at`,
      [slot],
    );
    const startsAt = startResult.rows[0].starts_at;
    const existing = await client.query(
      `SELECT id, class_id, status
       FROM schedules
       WHERE gym_location_id = $1
         AND description = 'Local integration upcoming schedule'
         AND starts_at = $2`,
      [locationId, startsAt],
    );
    let scheduleId;
    if (existing.rowCount) {
      if (
        existing.rows[0].class_id !== classMaster.id
        || existing.rows[0].status !== 'scheduled'
      ) {
        throw new Error('Existing integration upcoming schedule is inconsistent.');
      }
      scheduleId = existing.rows[0].id;
    } else {
      const inserted = await client.query(
        `INSERT INTO schedules (
           title, description, type, trainer_name, starts_at, ends_at,
           status, created_by, class_id, trainer_id, gym_location_id
         )
         VALUES (
           $1, 'Local integration upcoming schedule', 'group_class',
           $2, $3::timestamptz, $3::timestamptz + INTERVAL '1 hour',
           'scheduled', $4, $5, $6, $7
         )
         RETURNING id`,
        [
          classMaster.name,
          trainer?.name || null,
          startsAt,
          actorId,
          classMaster.id,
          trainer?.id || null,
          locationId,
        ],
      );
      scheduleId = inserted.rows[0].id;
    }

    await client.query(
      `UPDATE schedule_members
       SET removed_at = NOW()
       WHERE schedule_id = $1
         AND removed_at IS NULL
         AND NOT (customer_id = ANY($2::uuid[]))`,
      [scheduleId, eligibleMembers.map((member) => member.customer_id)],
    );

    for (const member of eligibleMembers) {
      await client.query(
        `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
         DO UPDATE SET membership_id = EXCLUDED.membership_id`,
        [scheduleId, member.customer_id, member.membership_id],
      );
    }
  }
};

const recordVisit = async ({
  client,
  actorId,
  locationId,
  scheduleId,
  customerId,
  status,
  statusActor,
}) => {
  const alreadyRecorded = await client.query(
    `SELECT id, status FROM attendances
     WHERE schedule_id = $1 AND customer_id = $2`,
    [scheduleId, customerId],
  );
  let attendanceId = alreadyRecorded.rows[0]?.id;
  const inserted = !attendanceId;

  if (inserted) {
    const operationId = randomUUID();
    const requestHash = createAttendanceRequestHash({
      scheduleId,
      customerId,
      actorId,
      locationId,
    });
    const result = await client.query(
      `SELECT attendance_id
       FROM public.record_attendance_checkin($1, $2, $3, $4, $5, $6)`,
      [operationId, requestHash, scheduleId, customerId, actorId, locationId],
    );
    attendanceId = result.rows[0].attendance_id;
  }

  if (
    status === 'late'
    && statusActor
    && alreadyRecorded.rows[0]?.status !== 'late'
  ) {
    const eventType = 'attendance.status_changed';
    const operationId = randomUUID();
    const requestHash = createAttendanceStatusRequestHash({
      attendanceId,
      eventType,
      newStatus: status,
      actorId: statusActor.id,
      locationId,
    });
    await client.query(
      `SELECT attendance_id
       FROM public.record_attendance_status_operation(
         $1, $2, $3, $4, $5, NULL, NULL, $6, $7
       )`,
      [
        operationId,
        requestHash,
        attendanceId,
        eventType,
        status,
        statusActor.id,
        locationId,
      ],
    );
  }
  return inserted;
};

const verifySeed = async (client, branchIds) => {
  const result = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT attendance.id)::int AS visits,
       COUNT(DISTINCT attendance.id)
         FILTER (WHERE attendance.status = 'present')::int AS present,
       COUNT(DISTINCT attendance.id)
         FILTER (WHERE attendance.status = 'late')::int AS late,
       COUNT(DISTINCT attendance.id)
         FILTER (WHERE attendance.status = 'absent')::int AS absent,
       COUNT(DISTINCT attendance.customer_id)::int AS members,
       COUNT(DISTINCT attendance.recorded_by)::int AS recorders,
       COUNT(DISTINCT event.event_id)::int AS trusted_events
     FROM gym_locations location
     JOIN schedules schedule
       ON schedule.gym_location_id = location.id
       AND schedule.deleted_at IS NULL
       AND schedule.description = 'Local integration attendance history'
       AND schedule.starts_at <= NOW()
       AND schedule.starts_at
         >= NOW() - INTERVAL '15 days'
     JOIN attendances attendance
       ON attendance.schedule_id = schedule.id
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
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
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
               membership.membership_class_id IS NULL
               AND EXISTS (
                 SELECT 1
                 FROM schedule_packages package
                 WHERE package.id = membership.membership_package_id
                   AND package.usage_type = 'group_class'
               )
             )
             OR (
               schedule.class_id IS NULL
               AND membership.membership_class_id IS NULL
               AND membership.membership_package_id = schedule.package_id
               AND membership_package.usage_type = 'group_class'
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
    if (
      !branch
      || branch.visits < minimumHistoryVisits
      || branch.present + branch.late <= branch.absent
      || branch.trusted_events < minimumHistoryVisits
    ) {
      throw new Error(
        `Attendance fixture verification failed for ${location.name}: `
        + JSON.stringify(branch || { missing: true }),
      );
    }
  }
  return Object.fromEntries(
    result.rows.map((row) => [
      row.name,
      {
        visits: row.visits,
        present: row.present,
        late: row.late,
        absent: row.absent,
        members: row.members,
        activeRecorders: row.recorders,
        trustedEvents: row.trusted_events,
      },
    ]),
  );
};

const verifyUpcomingSchedules = async (client, branchIds) => {
  const result = await client.query(
    `SELECT location.name,
       COUNT(DISTINCT schedule.id)::int AS schedules,
       COUNT(DISTINCT member.id)::int AS eligible_members
     FROM gym_locations location
     JOIN schedules schedule
       ON schedule.gym_location_id = location.id
       AND schedule.description = 'Local integration upcoming schedule'
       AND schedule.type = 'group_class'
       AND schedule.class_id IS NOT NULL
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at >= NOW()
     JOIN schedule_classes class
       ON class.id = schedule.class_id
       AND class.archived_at IS NULL
     JOIN gym_location_classes class_mapping
       ON class_mapping.class_id = class.id
       AND class_mapping.gym_location_id = location.id
       AND class_mapping.is_available = TRUE
     JOIN schedule_members schedule_member
       ON schedule_member.schedule_id = schedule.id
       AND schedule_member.removed_at IS NULL
     JOIN customers member
       ON member.id = schedule_member.customer_id
       AND member.status = 'active'
     JOIN customer_memberships membership
       ON membership.customer_id = member.id
       AND membership.gym_location_id = location.id
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         membership.membership_class_id = schedule.class_id
         OR (
           membership.membership_class_id IS NULL
           AND EXISTS (
             SELECT 1
             FROM schedule_packages package
             WHERE package.id = membership.membership_package_id
               AND package.usage_type = 'group_class'
           )
         )
       )
     WHERE location.id = ANY($1::uuid[])
       AND location.status = 'active'
     GROUP BY location.name`,
    [branchIds],
  );

  for (const location of locations) {
    const branch = result.rows.find((row) => row.name === location.name);
    if (!branch || branch.schedules < 2 || branch.eligible_members < 1) {
      throw new Error(`Upcoming schedule fixture verification failed for ${location.name}.`);
    }
  }
  return Object.fromEntries(
    result.rows.map((row) => [
      row.name,
      {
        upcomingSchedules: row.schedules,
        eligibleMembers: row.eligible_members,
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
    const branchResult = await client.query(
      `SELECT id, name
       FROM gym_locations
       WHERE status = 'active' AND name = ANY($1::text[])`,
      [locations.map((location) => location.name)],
    );
    if (branchResult.rowCount !== locations.length) {
      throw new Error('Expected all three configured integration branches to be active.');
    }
    const branchIds = branchResult.rows.map((location) => location.id);
    const branchIdByName = Object.fromEntries(
      branchResult.rows.map((location) => [location.name, location.id]),
    );
    const normalizedLegacySchedules = await normalizeLegacyAttendanceFixtures(
      client,
      branchIds,
    );
    const insertedCounts = {};

    for (const location of locations) {
      const locationId = branchIdByName[location.name];
      const members = await getActiveMembers(client, locationId);
      const statusActor = await getStatusActor(client, locationId);
      const trainer = await getAvailableTrainer(client, locationId);
      const defaultClass = await getAvailableClass(client, locationId);
      let inserted = 0;

      for (const member of members) {
        for (let visitNumber = 1; visitNumber <= attendanceHistoryDays; visitNumber += 1) {
          const schedule = await ensureSchedule({
            client,
            locationId,
            actorId: actor.id,
            member,
            defaultClass,
            visitNumber,
            trainer,
          });
          const status = statusActor && visitNumber % 5 === 0 ? 'late' : 'present';
          if (await recordVisit({
            client,
            actorId: actor.id,
            locationId,
            scheduleId: schedule.id,
            customerId: member.customer_id,
            status,
            statusActor,
          })) {
            inserted += 1;
          }
        }
      }
      await ensureUpcomingSchedules({
        client,
        locationId,
        actorId: actor.id,
        trainer,
        classMaster: defaultClass,
        members,
      });
      insertedCounts[location.name] = inserted;
    }

    const counts = await verifySeed(client, branchIds);
    const upcomingSchedules = await verifyUpcomingSchedules(client, branchIds);
    await finishFixtureBatch(client, batchId);
    await client.query('COMMIT');
    transactionOpen = false;

    console.log(JSON.stringify({
      message: 'Local attendance fixtures completed.',
      database: target.database,
      serverPort: target.server_port,
      runDate,
      recorderRole: actor.role,
      normalizedLegacySchedules,
      insertedVisits: insertedCounts,
      verified: counts,
      upcomingSchedules,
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
