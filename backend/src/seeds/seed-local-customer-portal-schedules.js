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
const localDemoCustomerEmail = 'gymnasyum.demo.customer@example.com';
const confirmationFlag = '--confirm-local-gymnasyum-db';
const sourceReference = 'local-customer-portal-schedule-fixtures';
const locations = [
  { name: 'Gymnasyum Bintaro', slug: 'bintaro' },
  { name: 'Gymnasyum Kemang', slug: 'kemang' },
  { name: 'Gymnasyum Galaxy', slug: 'galaxy' },
];
const scheduleSlots = [
  { daysAhead: 1, startsAt: '09:00' },
  { daysAhead: 3, startsAt: '17:30' },
  { daysAhead: 5, startsAt: '11:00' },
  { daysAhead: 7, startsAt: '18:30' },
  { daysAhead: 9, startsAt: '13:00' },
  { daysAhead: 11, startsAt: '10:00' },
  { daysAhead: 13, startsAt: '17:00' },
  { daysAhead: 15, startsAt: '19:00' },
  { daysAhead: 17, startsAt: '08:00' },
  { daysAhead: 19, startsAt: '12:00' },
  { daysAhead: 20, startsAt: '18:00' },
  { daysAhead: 21, startsAt: '10:00' },
];
const scheduleReconciliationTimes = [
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '16:00',
  '17:00',
  '17:30',
  '18:00',
  '18:30',
  '19:00',
  '20:00',
];

const isWomenOnlyClass = (className) => (
  typeof className === 'string'
  && /\bwom[ae]n[-\s]+only\b/i.test(className)
);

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
    `SELECT package.id, package.name, package.usage_type
     FROM gym_location_packages mapping
     JOIN schedule_packages package
       ON package.id = mapping.package_id
       AND package.archived_at IS NULL
       AND package.usage_type IN ('group_class', 'personal_training')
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
       AND trainer.gym_location_id = $1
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
     WHERE name = $1 AND archived_at IS NULL
     ORDER BY id
     LIMIT 1`,
    [location.name],
  );
  const memberResult = await client.query(
    `SELECT customer.id,
       customer.id AS "customerId",
       membership.id AS "membershipId",
       customer.name,
       customer.gender,
       membership.membership_package_id AS "packageId",
       membership.membership_class_id AS "classId",
       membership.trainer_id AS "trainerId",
       package.name AS "packageName",
       package.usage_type AS "packageType",
       COALESCE(membership.session_quota, package.session_quota) AS "sessionQuota",
       membership.membership_start::text AS "membershipStart",
       membership.membership_end::text AS "membershipEnd",
       membership.session_usage_started_at AS "sessionUsageStartedAt"
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
     JOIN schedule_packages package
       ON package.id = membership.membership_package_id
       AND package.archived_at IS NULL
       AND package.usage_type IN ('group_class', 'personal_training')
     JOIN gym_location_packages package_mapping
       ON package_mapping.gym_location_id = membership.gym_location_id
       AND package_mapping.package_id = package.id
       AND package_mapping.is_available = TRUE
     WHERE customer.status = 'active'
       AND membership.gym_location_id = $1
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         membership.membership_class_id IS NULL
         OR EXISTS (
           SELECT 1
           FROM gym_location_classes class_mapping
           JOIN schedule_classes class
             ON class.id = class_mapping.class_id
             AND class.archived_at IS NULL
           WHERE class_mapping.gym_location_id = membership.gym_location_id
             AND class_mapping.class_id = membership.membership_class_id
             AND class_mapping.is_available = TRUE
         )
       )
     ORDER BY customer.id, membership.membership_end DESC,
       membership.created_at DESC, membership.id DESC`,
    [gymLocationId],
  );

  const hasGroupClassMembers = memberResult.rows.some(
    (member) => member.packageType === 'group_class',
  );
  if (
    (hasGroupClassMembers && !classResult.rowCount)
    || !packageResult.rowCount
    || !trainerResult.rowCount
    || !venueResult.rowCount
    || !memberResult.rowCount
  ) {
    throw new Error(`Active classes, packages, trainers, venue, and eligible memberships are required for ${location.name}.`);
  }

  return {
    gymLocationId,
    classes: classResult.rows,
    packages: packageResult.rows,
    trainers: trainerResult.rows,
    venue: venueResult.rows[0],
    members: memberResult.rows,
  };
};

const getStartTime = async (client, daysAhead, startsAt) => {
  const result = await client.query(
    `SELECT (
       ((NOW() AT TIME ZONE 'Asia/Jakarta')::date + $1::integer)
       + $2::time
     ) AT TIME ZONE 'Asia/Jakarta' AS starts_at,
       ((NOW() AT TIME ZONE 'Asia/Jakarta')::date + $1::integer)::text
         AS starts_on`,
    [daysAhead, startsAt],
  );
  return result.rows[0];
};

const countsTowardQuota = (branch, member, schedule) => (
  schedule.membershipId === member.membershipId
  && schedule.gymLocationId === branch.gymLocationId
  && schedule.type === member.packageType
  && (
    member.packageType !== 'group_class'
    || member.classId == null
    || schedule.classId === member.classId
  )
);

const isFixtureBooking = (schedule) => (
  schedule.sourceType === 'fixture'
  && schedule.participantSourceType === 'fixture'
);

const matchesMemberMembership = (branch, member, schedule) => (
  schedule.membershipId === member.membershipId
  && schedule.gymLocationId === branch.gymLocationId
  && schedule.type === member.packageType
  && (
    schedule.packageType == null
    || schedule.packageType === member.packageType
  )
  && (
    member.packageType !== 'group_class'
    || !isWomenOnlyClass(schedule.className)
    || member.gender === 'female'
  )
  && (
    member.membershipStart == null
    || member.membershipStart <= schedule.startsOn
  )
  && member.membershipEnd >= schedule.startsOn
  && (
    member.packageType !== 'group_class'
    || (
      schedule.classId != null
        ? member.classId == null || schedule.classId === member.classId
        : schedule.packageId === member.packageId
    )
  )
  && (
    member.packageType !== 'personal_training'
    || schedule.packageId == null
    || schedule.packageId === member.packageId
  )
);

const getMemberScheduleUsage = async (client, branch, member) => {
  const bookings = await client.query(
    `SELECT DISTINCT schedule.id,
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
       (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date::text AS "startsOn",
       schedule.gym_location_id AS "gymLocationId",
       schedule.type,
       schedule.class_id AS "classId",
       schedule_class.name AS "className",
       schedule.package_id AS "packageId",
       schedule.customer_id AS "customerId",
       schedule_member.membership_id AS "membershipId",
       schedule.source_type AS "sourceType",
       CASE
         WHEN schedule.customer_id = $1 THEN schedule.source_type
         ELSE schedule_member.source_type
       END AS "participantSourceType",
       schedule_package.usage_type AS "packageType"
     FROM schedules schedule
     LEFT JOIN schedule_members schedule_member
       ON schedule_member.schedule_id = schedule.id
       AND schedule_member.customer_id = $1
       AND schedule_member.removed_at IS NULL
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     WHERE schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.ends_at > NOW()
       AND (
         schedule.customer_id = $1
         OR schedule_member.customer_id = $1
       )
     ORDER BY schedule.starts_at, schedule.id`,
    [member.id],
  );
  const attendance = await client.query(
    `SELECT COUNT(DISTINCT attendance.id)::int AS count
     FROM attendances attendance
     JOIN schedules schedule ON schedule.id = attendance.schedule_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     WHERE attendance.customer_id = $1
       AND attendance.status IN ('present', 'late')
       AND schedule.gym_location_id = $2
       AND schedule.type = $3
       AND EXISTS (
       SELECT 1
       FROM schedule_members attended_member
       WHERE attended_member.schedule_id = schedule.id
         AND attended_member.customer_id = attendance.customer_id
         AND attended_member.membership_id = $8
       )
       AND (
         schedule.package_id IS NULL
         OR schedule_package.usage_type = $3
       )
       AND (
         $3 <> 'group_class'
         OR $4::uuid IS NULL
         OR schedule.class_id = $4
       )
       AND (
         $5::date IS NULL
         OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $5
       )
       AND (
         $7::timestamptz IS NULL
         OR (
           schedule.starts_at >= $7
           AND COALESCE(attendance.checked_in_at, attendance.created_at) >= $7
         )
       )
       AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $6`,
    [
      member.id,
      branch.gymLocationId,
      member.packageType,
      member.classId,
      member.membershipStart,
      member.membershipEnd,
      member.sessionUsageStartedAt,
      member.membershipId,
    ],
  );
  return {
    bookings: bookings.rows,
    quotaBookings: bookings.rows.filter(
      (schedule) => countsTowardQuota(branch, member, schedule),
    ),
    completedSessions: attendance.rows[0].count,
  };
};

const scheduleOverlaps = (startsAt, endsAt, existing) => (
  new Date(startsAt) < new Date(existing.endsAt)
  && new Date(endsAt) > new Date(existing.startsAt)
);

const removeFixtureBooking = async (client, memberId, schedule) => {
  const memberLink = await client.query(
    `UPDATE schedule_members
     SET removed_at = NOW()
     WHERE schedule_id = $1
       AND customer_id = $2
       AND membership_id = $3
       AND removed_at IS NULL
       AND source_type = 'fixture'`,
    [schedule.id, memberId, schedule.membershipId],
  );
  let scheduleLink = null;
  if (schedule.customerId === memberId) {
    scheduleLink = await client.query(
      `UPDATE schedules
       SET customer_id = NULL,
           status = CASE
             WHEN type = 'personal_training'
               AND NOT EXISTS (
                 SELECT 1
                 FROM schedule_members member
                 WHERE member.schedule_id = schedules.id
                   AND member.removed_at IS NULL
               )
             THEN 'cancelled'
             ELSE status
           END,
           updated_at = NOW()
       WHERE id = $1
         AND customer_id = $2
         AND source_type = 'fixture'
       RETURNING id`,
      [schedule.id, memberId],
    );
  }
  if (!memberLink.rowCount && !scheduleLink?.rowCount) {
    throw new Error(`Could not remove stale fixture booking ${schedule.id}.`);
  }
};

const reconcileFixtureBookings = async (
  client,
  branch,
  member,
  usage,
  setOperation,
) => {
  const remainingQuota = member.sessionQuota === null
    ? Number.POSITIVE_INFINITY
    : Math.max(0, member.sessionQuota - usage.completedSessions);
  const orderedBookings = [...usage.bookings].sort((left, right) => (
    Number(isFixtureBooking(left)) - Number(isFixtureBooking(right))
    || new Date(left.startsAt) - new Date(right.startsAt)
  ));
  const retained = [];
  const removals = [];
  let retainedQuotaBookings = 0;

  for (const schedule of orderedBookings) {
    const fixtureBooking = isFixtureBooking(schedule);
    const quotaBooking = countsTowardQuota(branch, member, schedule);
    const invalidMembership = schedule.membershipId === member.membershipId
      && !matchesMemberMembership(branch, member, schedule);
    const overlapsExisting = retained.some((other) => (
      scheduleOverlaps(schedule.startsAt, schedule.endsAt, other)
    ));
    const exceedsQuota = quotaBooking
      && retainedQuotaBookings >= remainingQuota;
    if (invalidMembership || overlapsExisting || exceedsQuota) {
      if (!fixtureBooking) {
        throw new Error(
          `A non-fixture booking violates membership, overlap, or quota rules for member ${member.id}.`,
        );
      }
      removals.push(schedule);
      continue;
    }

    retained.push(schedule);
    if (quotaBooking) retainedQuotaBookings += 1;
  }

  for (const schedule of removals) {
    setOperation(`reconcile_${schedule.id}`);
    await removeFixtureBooking(client, member.id, schedule);
  }
};

const upsertSchedule = async (
  client,
  location,
  branch,
  spvId,
  member,
  classFixture,
  slot,
  index,
  setOperation,
) => {
  const packageFixture = branch.packages.find(
    (item) => item.id === member.packageId,
  );
  const type = member.packageType;
  const classId = type === 'group_class' ? classFixture.id : null;
  const title = type === 'group_class'
    ? classFixture.name
    : packageFixture.name;
  const description = type === 'group_class'
    ? 'Kelas terjadwal bersama trainer cabang.'
    : `Sesi personal training untuk ${member.name}.`;
  const capacity = type === 'group_class'
    ? Math.max(20, branch.members.length)
    : 1;
  const { starts_at: startsAt } = await getStartTime(
    client,
    slot.daysAhead,
    slot.startsAt,
  );
  const endsAt = new Date(new Date(startsAt).getTime() + 60 * 60 * 1000);
  setOperation(`find_${location.slug}_${type}_slot_${index + 1}`);
  const existing = await client.query(
    `SELECT id
     FROM schedules
     WHERE gym_location_id = $1
       AND source_type = 'fixture'
       AND starts_at = $2::timestamptz
       AND type = $3
       AND class_id IS NOT DISTINCT FROM $4
       AND package_id = $5
       AND customer_id IS NOT DISTINCT FROM $6
     ORDER BY created_at, id
     LIMIT 1
     FOR UPDATE`,
    [
      branch.gymLocationId,
      startsAt,
      type,
      classId,
      member.packageId,
      type === 'personal_training' ? member.id : null,
    ],
  );
  const trainerResult = await client.query(
    `SELECT trainer.id, trainer.name
     FROM gym_location_trainers mapping
     JOIN schedule_trainers trainer
       ON trainer.id = mapping.trainer_id
       AND trainer.gym_location_id = $1
       AND trainer.is_active = TRUE
       AND trainer.archived_at IS NULL
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
       AND NOT EXISTS (
         SELECT 1
         FROM schedules occupied
         WHERE occupied.trainer_id = trainer.id
           AND occupied.id IS DISTINCT FROM $2
           AND occupied.status = 'scheduled'
           AND occupied.deleted_at IS NULL
           AND occupied.starts_at < $4::timestamptz
           AND occupied.ends_at > $3::timestamptz
       )
     ORDER BY (trainer.id = $5) DESC, trainer.name, trainer.id
     LIMIT 1`,
    [
      branch.gymLocationId,
      existing.rows[0]?.id || null,
      startsAt,
      endsAt,
      member.trainerId,
    ],
  );
  if (!trainerResult.rowCount) {
    throw new Error(
      `No available trainer for ${location.name} at ${startsAt}.`,
    );
  }
  const trainerFixture = trainerResult.rows[0];
  const values = [
    title,
    description,
    type,
    type === 'personal_training' ? member.id : null,
    trainerFixture.name,
    branch.venue.name,
    startsAt,
    capacity,
    classId,
    member.packageId,
    trainerFixture.id,
    branch.venue.id,
    branch.gymLocationId,
  ];

  if (existing.rowCount) {
    setOperation(`update_${location.slug}_${type}_slot_${index + 1}`);
    const result = await client.query(
      `UPDATE schedules
       SET title = $1, description = $2, type = $3, customer_id = $4,
           trainer_name = $5, location = $6, starts_at = $7::timestamptz,
           ends_at = $7::timestamptz + INTERVAL '60 minutes',
           capacity = $8, status = 'scheduled', reminder_2h_enabled = FALSE,
           class_id = $9, package_id = $10, trainer_id = $11,
           location_id = $12, gym_location_id = $13, created_by = $14,
           deleted_at = NULL, updated_at = NOW()
       WHERE id = $15
       RETURNING id`,
      [...values, spvId, existing.rows[0].id],
    );
    return {
      id: result.rows[0].id,
      startsAt,
      endsAt: new Date(new Date(startsAt).getTime() + 60 * 60 * 1000),
    };
  }

  setOperation(`insert_${location.slug}_${type}_slot_${index + 1}`);
  const result = await client.query(
    `INSERT INTO schedules (
       title, description, type, customer_id, trainer_name, location,
       starts_at, ends_at, capacity, status, reminder_2h_enabled, created_by,
       class_id, package_id, trainer_id, location_id, gym_location_id
     )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7::timestamptz,
       $7::timestamptz + INTERVAL '60 minutes',
       $8, 'scheduled', FALSE, $14, $9, $10, $11, $12, $13
     )
     RETURNING id`,
    [...values, spvId],
  );
  if (!result.rows[0]?.id) {
    throw new Error('Schedule insert did not return an ID.');
  }
  return {
    id: result.rows[0].id,
    startsAt,
    endsAt: new Date(new Date(startsAt).getTime() + 60 * 60 * 1000),
  };
};

const reconcileFixtureTrainerConflicts = async (client, setOperation) => {
  const locationsResult = await client.query(
    `SELECT id
     FROM gym_locations
     WHERE name = ANY($1::text[]) AND status = 'active'`,
    [locations.map((location) => location.name)],
  );
  if (locationsResult.rowCount !== locations.length) {
    throw new Error('Expected all local schedule fixture branches to be active.');
  }
  const locationIds = locationsResult.rows.map((location) => location.id);
  const conflicts = await client.query(
    `SELECT schedule.id, schedule.gym_location_id, schedule.trainer_id,
       schedule.starts_at, schedule.ends_at,
       (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date::text AS starts_on
     FROM schedules schedule
     WHERE schedule.gym_location_id = ANY($1::uuid[])
       AND schedule.source_type = 'fixture'
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND (
         NOT EXISTS (
           SELECT 1
           FROM schedule_trainers assigned_trainer
           JOIN gym_location_trainers trainer_mapping
             ON trainer_mapping.trainer_id = assigned_trainer.id
             AND trainer_mapping.gym_location_id = schedule.gym_location_id
             AND trainer_mapping.is_available = TRUE
           WHERE assigned_trainer.id = schedule.trainer_id
             AND assigned_trainer.gym_location_id = schedule.gym_location_id
             AND assigned_trainer.is_active = TRUE
             AND assigned_trainer.archived_at IS NULL
         )
         OR EXISTS (
           SELECT 1
           FROM schedules occupied
           WHERE occupied.id <> schedule.id
             AND occupied.trainer_id = schedule.trainer_id
             AND occupied.status = 'scheduled'
             AND occupied.deleted_at IS NULL
             AND occupied.starts_at < schedule.ends_at
             AND occupied.ends_at > schedule.starts_at
         )
       )
     ORDER BY schedule.starts_at, schedule.id
     FOR UPDATE OF schedule`,
    [locationIds],
  );
  let reconciled = 0;
  for (const schedule of conflicts.rows) {
    setOperation(`reconcile_trainer_assignment_${schedule.id}`);
    const participantsResult = await client.query(
      `SELECT customer_id
       FROM schedule_members
       WHERE schedule_id = $1 AND removed_at IS NULL
       UNION
       SELECT customer_id
       FROM schedules
       WHERE id = $1 AND customer_id IS NOT NULL`,
      [schedule.id],
    );
    const participantIds = participantsResult.rows.map(
      ({ customer_id: customerId }) => customerId,
    );
    const findAvailableTrainer = async (startsAt, endsAt) => (
      client.query(
        `SELECT trainer.id, trainer.name
         FROM gym_location_trainers mapping
         JOIN schedule_trainers trainer
           ON trainer.id = mapping.trainer_id
           AND trainer.gym_location_id = $1
           AND trainer.is_active = TRUE
           AND trainer.archived_at IS NULL
         WHERE mapping.gym_location_id = $1
           AND mapping.is_available = TRUE
           AND NOT EXISTS (
             SELECT 1
             FROM schedules occupied
             WHERE occupied.trainer_id = trainer.id
               AND occupied.id <> $2
               AND occupied.status = 'scheduled'
               AND occupied.deleted_at IS NULL
               AND occupied.starts_at < $4::timestamptz
               AND occupied.ends_at > $3::timestamptz
           )
           AND NOT EXISTS (
             SELECT 1
             FROM schedules occupied
             WHERE occupied.id <> $2
               AND occupied.status = 'scheduled'
               AND occupied.deleted_at IS NULL
               AND occupied.starts_at < $4::timestamptz
               AND occupied.ends_at > $3::timestamptz
               AND (
                 occupied.customer_id = ANY($6::uuid[])
                 OR EXISTS (
                   SELECT 1
                   FROM schedule_members occupied_member
                   WHERE occupied_member.schedule_id = occupied.id
                     AND occupied_member.removed_at IS NULL
                     AND occupied_member.customer_id = ANY($6::uuid[])
                 )
               )
           )
         ORDER BY (trainer.id = $5) DESC, trainer.name, trainer.id
         LIMIT 1`,
        [
          schedule.gym_location_id,
          schedule.id,
          startsAt,
          endsAt,
          schedule.trainer_id,
          participantIds,
        ],
      )
    );
    let startsAt = schedule.starts_at;
    let endsAt = schedule.ends_at;
    let trainerResult = await findAvailableTrainer(startsAt, endsAt);
    if (!trainerResult.rowCount) {
      for (const startsTime of scheduleReconciliationTimes) {
        const timeResult = await client.query(
          `SELECT ($1::date + $2::time) AT TIME ZONE 'Asia/Jakarta' AS starts_at`,
          [schedule.starts_on, startsTime],
        );
        const candidateStartsAt = timeResult.rows[0].starts_at;
        if (new Date(candidateStartsAt) <= new Date()) continue;
        const candidateEndsAt = new Date(
          new Date(candidateStartsAt).getTime() + 60 * 60 * 1000,
        );
        const candidateTrainer = await findAvailableTrainer(
          candidateStartsAt,
          candidateEndsAt,
        );
        if (candidateTrainer.rowCount) {
          startsAt = candidateStartsAt;
          endsAt = candidateEndsAt;
          trainerResult = candidateTrainer;
          break;
        }
      }
    }
    if (!trainerResult.rowCount) {
      throw new Error(
        `No available trainer for fixture schedule ${schedule.id}.`,
      );
    }
    const trainer = trainerResult.rows[0];
    if (
      trainer.id === schedule.trainer_id
      && new Date(startsAt).getTime() === new Date(schedule.starts_at).getTime()
    ) continue;
    await client.query(
      `UPDATE schedules
       SET trainer_id = $1, trainer_name = $2,
         starts_at = $3, ends_at = $4, updated_at = NOW()
       WHERE id = $5`,
      [trainer.id, trainer.name, startsAt, endsAt, schedule.id],
    );
    reconciled += 1;
  }
  const remainingConflicts = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM schedules schedule
     WHERE schedule.gym_location_id = ANY($1::uuid[])
       AND schedule.source_type = 'fixture'
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND EXISTS (
         SELECT 1
         FROM schedules occupied
         WHERE occupied.id <> schedule.id
           AND occupied.trainer_id = schedule.trainer_id
           AND occupied.status = 'scheduled'
           AND occupied.deleted_at IS NULL
           AND occupied.starts_at < schedule.ends_at
           AND occupied.ends_at > schedule.starts_at
       )`,
    [locationIds],
  );
  if (Number(remainingConflicts.rows[0].count) > 0) {
    throw new Error('Overlapping fixture trainer assignments remain.');
  }
  const invalidAssignments = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM schedules schedule
     WHERE schedule.gym_location_id = ANY($1::uuid[])
       AND schedule.source_type = 'fixture'
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND NOT EXISTS (
         SELECT 1
         FROM schedule_trainers trainer
         JOIN gym_location_trainers mapping
           ON mapping.trainer_id = trainer.id
           AND mapping.gym_location_id = schedule.gym_location_id
           AND mapping.is_available = TRUE
         WHERE trainer.id = schedule.trainer_id
           AND trainer.gym_location_id = schedule.gym_location_id
           AND trainer.is_active = TRUE
           AND trainer.archived_at IS NULL
       )`,
    [locationIds],
  );
  if (Number(invalidAssignments.rows[0].count) > 0) {
    throw new Error('Active fixture schedules remain assigned to unavailable trainers.');
  }
  return reconciled;
};

const seedSchedules = async (client, setOperation) => {
  const seeded = new Set();
  const branchSummaries = [];
  const locationIds = [];
  let scheduledMembers = 0;
  let reconciledTrainerAssignments;
  let reconciledSpvAssignments = 0;
  for (const location of locations) {
    setOperation(`load_${location.slug}_fixtures`);
    const branch = await getBranchFixture(client, location);
    locationIds.push(branch.gymLocationId);
    const spvResult = await client.query(
      `SELECT id
       FROM users
       WHERE role = 'spv'
         AND is_active = TRUE
         AND gym_location_id = $1
       ORDER BY id
       LIMIT 1`,
      [branch.gymLocationId],
    );
    if (!spvResult.rowCount) {
      throw new Error(`Local schedule fixtures require an active SPV for ${location.name}.`);
    }
    const spvId = spvResult.rows[0].id;
    setOperation(`reconcile_${location.slug}_spv_slot_ownership`);
    const spvAssignments = await client.query(
      `UPDATE schedules schedule
       SET created_by = $1, updated_at = NOW()
       WHERE schedule.gym_location_id = $2
         AND schedule.source_type = 'fixture'
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
         AND NOT EXISTS (
           SELECT 1
           FROM users creator
           WHERE creator.id = schedule.created_by
             AND creator.role = 'spv'
             AND creator.is_active = TRUE
             AND creator.gym_location_id = schedule.gym_location_id
         )
       RETURNING id`,
      [spvId, branch.gymLocationId],
    );
    reconciledSpvAssignments += spvAssignments.rowCount;
    for (const member of branch.members) {
      const membership = {
        ...member,
        sessionQuota: member.sessionQuota === null
          ? null
          : Number(member.sessionQuota),
      };
      let classFixtures = [null];
      if (membership.packageType === 'group_class') {
        const memberClasses = branch.classes.filter((classFixture) => (
          !isWomenOnlyClass(classFixture.name)
          || membership.gender === 'female'
        ));
        if (membership.classId) {
          const membershipClass = branch.classes.find(
            (classFixture) => classFixture.id === membership.classId,
          );
          if (!membershipClass) {
            throw new Error(
              `Active group membership references an unavailable class for ${membership.id}.`,
            );
          }
          if (!memberClasses.some((classFixture) => (
            classFixture.id === membershipClass.id
          ))) {
            throw new Error(
              `Active group membership class is incompatible with member gender for ${membership.id}.`,
            );
          }
          classFixtures = [membershipClass];
        } else {
          classFixtures = memberClasses;
        }
        if (!classFixtures.length) {
          throw new Error(
            `No gender-compatible group class is available for ${membership.id}.`,
          );
        }
      }
      let usage = await getMemberScheduleUsage(client, branch, membership);
      await reconcileFixtureBookings(
        client,
        branch,
        membership,
        usage,
        (step) => setOperation(`${location.slug}_${step}`),
      );
      usage = await getMemberScheduleUsage(client, branch, membership);
      const targetUpcomingCount = membership.sessionQuota === null
        ? scheduleSlots.length
        : Math.min(
          scheduleSlots.length,
          Math.max(0, membership.sessionQuota - usage.completedSessions),
        );
      let additionalSlots = Math.max(
        0,
        targetUpcomingCount - usage.quotaBookings.length,
      );
      let memberScheduleCount = usage.bookings.length;
      for (const [index, slot] of scheduleSlots.entries()) {
        if (additionalSlots === 0) break;
        const classFixture = classFixtures[index % classFixtures.length];
        const { starts_at: startsAt, starts_on: startsOn } = await getStartTime(
          client,
          slot.daysAhead,
          slot.startsAt,
        );
        if (
          (membership.membershipStart
            && membership.membershipStart > startsOn)
          || membership.membershipEnd < startsOn
        ) continue;
        const endsAt = new Date(new Date(startsAt).getTime() + 60 * 60 * 1000);
        const existingAtCandidate = usage.bookings.find((schedule) => (
          schedule.gymLocationId === branch.gymLocationId
          && schedule.membershipId === membership.membershipId
          && schedule.type === membership.packageType
          && schedule.packageId === membership.packageId
          && (
            membership.packageType !== 'group_class'
            || schedule.classId === classFixture.id
          )
          && new Date(schedule.startsAt).getTime() === new Date(startsAt).getTime()
        ));
        if (existingAtCandidate) continue;
        if (usage.bookings.some((schedule) => (
          scheduleOverlaps(startsAt, endsAt, schedule)
        ))) continue;
        setOperation(`upsert_${location.slug}_${membership.packageType}_slot_${index + 1}`);
        const schedule = await upsertSchedule(
          client,
          location,
          branch,
          spvId,
          membership,
          classFixture,
          slot,
          index,
          setOperation,
        );
        await client.query(
          `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
           DO UPDATE SET removed_at = NULL,
             membership_id = EXCLUDED.membership_id`,
          [schedule.id, membership.id, membership.membershipId],
        );
        seeded.add(schedule.id);
        usage.bookings.push(schedule);
        usage.quotaBookings.push({
          ...schedule,
          gymLocationId: branch.gymLocationId,
          type: membership.packageType,
          classId: membership.packageType === 'group_class'
            ? classFixture.id
            : null,
          packageId: membership.packageId,
          packageType: membership.packageType,
        });
        memberScheduleCount += 1;
        scheduledMembers += 1;
        additionalSlots -= 1;
      }
      member.scheduleCount = memberScheduleCount;
    }
    branchSummaries.push({
      name: location.name,
      eligibleMembers: branch.members.length,
      membersWithSchedules: branch.members.filter(
        (member) => member.scheduleCount > 0,
      ).length,
    });
  }

  reconciledTrainerAssignments = await reconcileFixtureTrainerConflicts(
    client,
    setOperation,
  );

  for (const location of locations) {
    const branch = await getBranchFixture(client, location);
    for (const member of branch.members) {
      setOperation(`verify_${location.slug}_member_schedules`);
      const usage = await getMemberScheduleUsage(client, branch, member);
      const remainingQuota = member.sessionQuota == null
        ? Number.POSITIVE_INFINITY
        : Math.max(
          0,
          Number(member.sessionQuota) - usage.completedSessions,
        );
      if (usage.quotaBookings.length > remainingQuota) {
        throw new Error(
          `Future schedule quota exceeded for member ${member.id}: `
          + `${usage.quotaBookings.length} upcoming > `
          + `${remainingQuota} remaining sessions.`,
        );
      }
      const overlappingPair = usage.bookings.flatMap((schedule, index) => (
        usage.bookings.slice(index + 1).map((other) => [schedule, other])
      )).find(([schedule, other]) => (
        scheduleOverlaps(schedule.startsAt, schedule.endsAt, other)
      ));
      if (overlappingPair) {
        const [first, second] = overlappingPair;
        throw new Error(
          `Overlapping schedules for member ${member.id}: `
          + `${first.id} (${new Date(first.startsAt).toISOString()} - `
          + `${new Date(first.endsAt).toISOString()}) and `
          + `${second.id} (${new Date(second.startsAt).toISOString()} - `
          + `${new Date(second.endsAt).toISOString()}).`,
        );
      }
      const remaining = member.sessionQuota == null
        ? 1
        : Number(member.sessionQuota) - usage.completedSessions;
      const { starts_on: firstFixtureDate } = await getStartTime(
        client,
        scheduleSlots[0].daysAhead,
        scheduleSlots[0].startsAt,
      );
      const hasFutureFixtureWindow = member.membershipEnd >= firstFixtureDate;
      if (
        remaining > 0
        && hasFutureFixtureWindow
        && usage.quotaBookings.length === 0
      ) {
        throw new Error(`No upcoming schedule was created for eligible member ${member.id}.`);
      }
    }
  }

  setOperation('verify_schedule_fixtures');
  const verification = await client.query(
    `WITH participants AS (
       SELECT schedule.id, member.customer_id, schedule.type,
         schedule.class_id, schedule.package_id, schedule.gym_location_id,
         schedule.starts_at
       FROM schedules schedule
       JOIN schedule_members member
         ON member.schedule_id = schedule.id
         AND member.removed_at IS NULL
       WHERE schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
       UNION
       SELECT schedule.id, schedule.customer_id, schedule.type,
         schedule.class_id, schedule.package_id, schedule.gym_location_id,
         schedule.starts_at
       FROM schedules schedule
       WHERE schedule.customer_id IS NOT NULL
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
     )
     SELECT COUNT(*)::int AS invalid_booking_count
     FROM participants booking
     LEFT JOIN LATERAL (
       SELECT membership.*
       FROM customer_memberships membership
       WHERE membership.customer_id = booking.customer_id
         AND membership.status = 'active'
         AND membership.gym_location_id = booking.gym_location_id
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= (booking.starts_at AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= (booking.starts_at AT TIME ZONE 'Asia/Jakarta')::date
       ORDER BY membership.membership_end DESC,
         membership.created_at DESC, membership.id DESC
       LIMIT 1
     ) membership ON TRUE
     LEFT JOIN schedule_packages package
       ON package.id = membership.membership_package_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = booking.package_id
     WHERE membership.id IS NULL
       OR (
         schedule_package.usage_type IS NOT NULL
         AND schedule_package.usage_type IS DISTINCT FROM booking.type
       )
       OR (booking.type = 'group_class'
         AND (
           package.usage_type <> 'group_class'
           OR (
             membership.membership_class_id IS NOT NULL
             AND booking.class_id
               IS DISTINCT FROM membership.membership_class_id
           )
         ))
       OR (booking.type = 'personal_training'
         AND package.usage_type <> 'personal_training')`,
  );
  if (Number(verification.rows[0].invalid_booking_count) !== 0) {
    throw new Error('Branch or package schedule fixture verification failed.');
  }

  const genderVerification = await client.query(
    `WITH participants AS (
       SELECT schedule.id, member.customer_id
       FROM schedules schedule
       JOIN schedule_members member
         ON member.schedule_id = schedule.id
         AND member.removed_at IS NULL
       WHERE schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
       UNION
       SELECT schedule.id, schedule.customer_id
       FROM schedules schedule
       WHERE schedule.customer_id IS NOT NULL
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
     )
     SELECT COUNT(*)::int AS mismatches
     FROM participants
     JOIN schedules schedule ON schedule.id = participants.id
     JOIN schedule_classes class ON class.id = schedule.class_id
     JOIN customers customer ON customer.id = participants.customer_id
     WHERE (
       LOWER(class.name) LIKE '%women only%'
       OR LOWER(class.name) LIKE '%woman only%'
     )
       AND LOWER(COALESCE(customer.gender, '')) <> 'female'`,
  );
  if (Number(genderVerification.rows[0].mismatches) !== 0) {
    throw new Error('Gender-incompatible future fixture bookings remain.');
  }

  const trainerBranchAudit = await client.query(
    `SELECT COUNT(*)::int AS mismatches
     FROM schedules schedule
     JOIN schedule_trainers trainer ON trainer.id = schedule.trainer_id
     WHERE schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND schedule.gym_location_id <> trainer.gym_location_id`,
  );
  const trainerOverlapAudit = await client.query(
    `SELECT COUNT(*)::int AS conflicts
     FROM schedules first_schedule
     JOIN schedules second_schedule
       ON second_schedule.id > first_schedule.id
       AND second_schedule.trainer_id = first_schedule.trainer_id
       AND second_schedule.status = 'scheduled'
       AND second_schedule.deleted_at IS NULL
       AND second_schedule.starts_at > NOW()
       AND second_schedule.starts_at < first_schedule.ends_at
       AND second_schedule.ends_at > first_schedule.starts_at
     WHERE first_schedule.trainer_id IS NOT NULL
       AND first_schedule.status = 'scheduled'
       AND first_schedule.deleted_at IS NULL
       AND first_schedule.starts_at > NOW()`,
  );
  const spvCreatorAudit = await client.query(
       `SELECT COUNT(*)::int AS mismatches
        FROM schedules schedule
        WHERE schedule.gym_location_id = ANY($1::uuid[])
          AND schedule.source_type = 'fixture'
          AND schedule.status = 'scheduled'
          AND schedule.deleted_at IS NULL
          AND schedule.starts_at > NOW()
          AND NOT EXISTS (
            SELECT 1
            FROM users creator
            WHERE creator.id = schedule.created_by
              AND creator.role = 'spv'
              AND creator.is_active = TRUE
              AND creator.gym_location_id = schedule.gym_location_id
          )`,
       [locationIds],
  );
  const memberOverlapAudit = await client.query(
    `WITH participants AS (
       SELECT schedule.id, member.customer_id,
         schedule.starts_at, schedule.ends_at
       FROM schedules schedule
       JOIN schedule_members member
         ON member.schedule_id = schedule.id
         AND member.removed_at IS NULL
       WHERE schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
       UNION
       SELECT schedule.id, schedule.customer_id,
         schedule.starts_at, schedule.ends_at
       FROM schedules schedule
       WHERE schedule.customer_id IS NOT NULL
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
     )
     SELECT COUNT(*)::int AS conflicts
     FROM participants first_booking
     JOIN participants second_booking
       ON second_booking.customer_id = first_booking.customer_id
       AND second_booking.id > first_booking.id
       AND second_booking.starts_at < first_booking.ends_at
       AND second_booking.ends_at > first_booking.starts_at`,
  );
  const demoCustomerAudit = await client.query(
    `SELECT COUNT(DISTINCT schedule.id)::int AS bookings,
       COUNT(DISTINCT (
         schedule.starts_at AT TIME ZONE 'Asia/Jakarta'
       )::date)::int AS distinct_dates,
       MAX(COALESCE(membership.session_quota, package.session_quota))::int
         AS session_quota
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
     JOIN schedule_packages package
       ON package.id = membership.membership_package_id
       AND package.name = 'Group Class Regular 12 sesi'
     JOIN schedules schedule
       ON schedule.gym_location_id = membership.gym_location_id
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND schedule.type = 'group_class'
       AND (
         schedule.customer_id = customer.id
         OR EXISTS (
           SELECT 1
           FROM schedule_members member
           WHERE member.schedule_id = schedule.id
             AND member.customer_id = customer.id
             AND member.removed_at IS NULL
         )
       )
     WHERE customer.email = $1`,
    [localDemoCustomerEmail],
  );
  const integrityCounts = {
    trainerBranchMismatches: Number(trainerBranchAudit.rows[0].mismatches),
    trainerOverlaps: Number(trainerOverlapAudit.rows[0].conflicts),
    memberOverlaps: Number(memberOverlapAudit.rows[0].conflicts),
    spvCreatorMismatches: Number(spvCreatorAudit.rows[0].mismatches),
  };
  if (
    integrityCounts.trainerBranchMismatches
    || integrityCounts.trainerOverlaps
    || integrityCounts.memberOverlaps
    || integrityCounts.spvCreatorMismatches
  ) {
    throw new Error(
      `Schedule integrity audit failed: ${JSON.stringify(integrityCounts)}.`,
    );
  }
  const demoBooking = demoCustomerAudit.rows[0];
  if (
    Number(demoBooking.session_quota) !== 12
    || Number(demoBooking.bookings) !== 12
    || Number(demoBooking.distinct_dates) !== 12
  ) {
    throw new Error(
      'The demo 12-session Group Class membership must have 12 bookings on 12 dates.',
    );
  }

  return {
    schedules: seeded.size,
    scheduledMembers,
    reconciledTrainerAssignments,
    reconciledSpvAssignments,
    futureGenderMismatches: Number(genderVerification.rows[0].mismatches),
    integrity: integrityCounts,
    demoCustomer: {
      bookings: Number(demoBooking.bookings),
      distinctDates: Number(demoBooking.distinct_dates),
    },
    branches: branchSummaries,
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
    operation = 'initialize_demo_customer_gender';
    await client.query(
      `UPDATE customers customer
       SET gender = 'male', updated_at = NOW()
       FROM users account
       WHERE account.id = customer.user_id
         AND LOWER(account.email) = $1
         AND account.role = 'customer'
         AND customer.name = 'Local Demo Customer'
         AND customer.status = 'active'
         AND customer.gender IS NULL`,
      [localDemoCustomerEmail],
    );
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
      reconciledTrainerAssignments: result.reconciledTrainerAssignments,
      reconciledSpvAssignments: result.reconciledSpvAssignments,
      futureGenderMismatches: result.futureGenderMismatches,
      integrity: result.integrity,
      demoCustomer: result.demoCustomer,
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
    ...(!error.code
      ? { errorName: error.name, reason: error.message }
      : {}),
    ...(['42P08', '42P18'].includes(error.code)
      ? { reason: error.message, position: error.position }
      : {}),
    ...(error.code === '23502'
      ? {
        reason: error.message,
        schema: error.schema,
        table: error.table,
        column: error.column,
      }
      : {}),
  }));
  process.exitCode = 1;
});
