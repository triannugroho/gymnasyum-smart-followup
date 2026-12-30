import pool from '../../../config/database.js';
import ReminderSchedulerService from '../../reminders/services/reminder-scheduler-service.js';
import { evaluateMemberScheduleLimits } from '../policies/schedule-membership-policy.js';

const selectSchedule = `
  SELECT schedule.id,
    COALESCE(class_category.name, package_category.name, schedule.title) AS title,
    schedule.description,
    schedule.type,
    schedule.gym_location_id AS "gymLocationId",
    schedule.customer_id AS "customerId",
    training_customer.name AS "customerName",
    schedule.class_id AS "classId",
    class_category.name AS "className",
    schedule.package_id AS "packageId",
    package_category.name AS "packageName",
    package_category.usage_type AS "packageType",
    schedule.trainer_id AS "trainerId",
    COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
    trainer.gym_location_id AS "trainerLocationId",
    trainer_location.name AS "trainerLocationName",
    schedule.capacity,
    COUNT(DISTINCT schedule_member.id)::int AS "bookedCount",
    schedule.location_id AS "locationId",
    COALESCE(location.name, schedule.location) AS location,
    schedule.starts_at AS "startsAt",
    schedule.ends_at AS "endsAt",
    schedule.status,
    schedule.reminder_2h_enabled AS "reminder2hEnabled",
    schedule.created_by AS "createdBy",
    schedule.created_at AS "createdAt",
    schedule.updated_at AS "updatedAt",
    COALESCE(
      json_agg(DISTINCT jsonb_build_object('id', member.id, 'name', member.name))
        FILTER (WHERE member.id IS NOT NULL),
      '[]'::json
    ) AS members
  FROM schedules schedule
  LEFT JOIN customers training_customer
    ON training_customer.id = schedule.customer_id
  LEFT JOIN schedule_classes class_category
    ON class_category.id = schedule.class_id
  LEFT JOIN schedule_packages package_category
    ON package_category.id = schedule.package_id
  LEFT JOIN schedule_trainers trainer
    ON trainer.id = schedule.trainer_id
  LEFT JOIN gym_locations trainer_location
    ON trainer_location.id = trainer.gym_location_id
  LEFT JOIN schedule_locations location
    ON location.id = schedule.location_id
  LEFT JOIN schedule_members schedule_member
    ON schedule_member.schedule_id = schedule.id
    AND schedule_member.removed_at IS NULL
  LEFT JOIN customers member
    ON member.id = schedule_member.customer_id
`;

const groupBySchedule = `
  GROUP BY schedule.id, training_customer.name, class_category.name,
    package_category.name, package_category.usage_type, trainer.id,
    trainer.name, trainer_location.name, location.name
`;

const findAll = async ({ upcoming = false, locationId }) => {
  const conditions = [
    'schedule.gym_location_id = $1',
    'schedule.deleted_at IS NULL',
  ];
  if (upcoming) {
    conditions.push("schedule.status = 'scheduled' AND schedule.ends_at >= NOW()");
  }
  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const order = upcoming
    ? 'ORDER BY schedule.starts_at ASC'
    : 'ORDER BY schedule.starts_at DESC';
  const result = await pool.query(
    `${selectSchedule} ${whereClause} ${groupBySchedule} ${order}`,
    [locationId],
  );
  return result.rows;
};

const findById = async (id, locationId) => {
  const result = await pool.query(
    `${selectSchedule} WHERE schedule.deleted_at IS NULL AND schedule.id = $2
     AND schedule.gym_location_id = $1 ${groupBySchedule}`,
    [locationId, id],
  );
  return result.rows[0] || null;
};

const validateCustomers = async (client, ids, locationId) => {
  if (!ids.length) return true;
  const result = await client.query(
    `SELECT COUNT(customer.id)::int AS count
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
       AND membership.gym_location_id = $2
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
     WHERE customer.id = ANY($1::uuid[]) AND customer.status = 'active'`,
    [ids, locationId],
  );
  return result.rows[0].count === ids.length;
};

const validateMemberships = async (
  client,
  ids,
  type,
  classId,
  packageId,
  locationId,
  startsAt,
) => {
  if (!ids.length) return true;
  const packageType = type === 'group_class'
    ? 'group_class'
    : type === 'personal_training'
      ? 'personal_training'
      : null;
  if (!packageType) return false;

  const result = await client.query(
    `SELECT COUNT(customer.id)::int AS count
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
       AND membership.gym_location_id = $5
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= ($7::timestamptz AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= ($7::timestamptz AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         membership.session_usage_started_at IS NULL
         OR $7::timestamptz >= membership.session_usage_started_at
       )
     LEFT JOIN schedule_packages package
       ON package.id = membership.membership_package_id
     WHERE customer.id = ANY($1::uuid[])
       AND NOT (
         $3 = 'group_class'
         AND $4::uuid IS NOT NULL
         AND LOWER(COALESCE(customer.gender, '')) <> 'female'
         AND EXISTS (
           SELECT 1
           FROM schedule_classes restricted_class
           WHERE restricted_class.id = $4
             AND (
               LOWER(restricted_class.name) LIKE '%women only%'
               OR LOWER(restricted_class.name) LIKE '%woman only%'
               OR LOWER(restricted_class.name) LIKE '%women-only%'
               OR LOWER(restricted_class.name) LIKE '%woman-only%'
             )
         )
       )
       AND (
         (
           $3 = 'group_class'
           AND (
             (
               $4::uuid IS NOT NULL
               AND (
                 membership.membership_class_id = $4
                 OR (
                   membership.membership_class_id IS NULL
                   AND package.usage_type = 'group_class'
                 )
               )
             )
             OR (
               $4::uuid IS NULL
               AND membership.membership_class_id IS NULL
               AND membership.membership_package_id = $6
               AND package.usage_type = 'group_class'
             )
           )
         )
         OR (
           $3 = 'personal_training'
           AND package.usage_type IS NOT NULL
           AND package.usage_type = $2
           AND ($6::uuid IS NULL OR membership.membership_package_id = $6)
         )
       )`,
    [
      ids,
      packageType,
      type,
      classId || null,
      locationId,
      packageId || null,
      startsAt,
    ],
  );
  return result.rows[0].count === ids.length;
};

const lockCustomers = async (client, ids) => {
  const customerIds = [...new Set(ids)].sort();
  if (!customerIds.length) return customerIds;
  await client.query(
    `SELECT id
     FROM customers
     WHERE id = ANY($1::uuid[])
     ORDER BY id
     FOR UPDATE`,
    [customerIds],
  );
  await client.query(
    `SELECT id
     FROM customer_memberships
     WHERE customer_id = ANY($1::uuid[]) AND status = 'active'
     ORDER BY customer_id, id
     FOR UPDATE`,
    [customerIds],
  );
  return customerIds;
};

const getMemberScheduleStates = async (
  client,
  ids,
  type,
  classId,
  packageId,
  locationId,
  startsAt,
  excludedScheduleId,
) => {
  if (!ids.length) return new Map();
  const result = await client.query(
    `WITH eligible_memberships AS (
       SELECT        membership.id AS membership_id,
       membership.customer_id,
         membership.gym_location_id,
         membership.membership_class_id,
         membership.membership_package_id,
         membership.membership_start,
         membership.membership_end,
         membership.session_usage_started_at,
         package.usage_type,
         COALESCE(membership.session_quota, package.session_quota)
           AS session_quota
       FROM customer_memberships membership
       JOIN schedule_packages package
         ON package.id = membership.membership_package_id
       WHERE membership.customer_id = ANY($1::uuid[])
         AND membership.gym_location_id = $5
         AND membership.status = 'active'
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= ($6::timestamptz AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= ($6::timestamptz AT TIME ZONE 'Asia/Jakarta')::date
         AND (
           membership.session_usage_started_at IS NULL
           OR $6::timestamptz >= membership.session_usage_started_at
         )
         AND (
           (
             $2 = 'group_class'
             AND package.usage_type = 'group_class'
             AND (
               (
                 $3::uuid IS NOT NULL
                 AND (
                   membership.membership_class_id = $3
                   OR membership.membership_class_id IS NULL
                 )
               )
               OR (
                 $3::uuid IS NULL
                 AND membership.membership_class_id IS NULL
                 AND membership.membership_package_id = $4
               )
             )
           )
           OR (
             $2 = 'personal_training'
             AND package.usage_type = 'personal_training'
             AND ($4::uuid IS NULL OR membership.membership_package_id = $4)
           )
         )
       ORDER BY membership.customer_id,
         membership.membership_end DESC,
         membership.created_at DESC,
         membership.id DESC
     )
     SELECT membership.customer_id AS "customerId",
       membership.membership_id AS "membershipId",
       membership.session_quota AS "sessionQuota",
       membership.membership_class_id AS "membershipClassId",
     membership.membership_package_id AS "membershipPackageId",
     membership.usage_type AS "packageType",
     membership.session_usage_started_at AS "sessionUsageStartedAt",
       COALESCE((
         SELECT COUNT(DISTINCT attendance.id)::int
         FROM attendances attendance
         JOIN schedules attended_schedule
           ON attended_schedule.id = attendance.schedule_id
         WHERE attendance.customer_id = membership.customer_id
           AND attendance.status IN ('present', 'late')
           AND attended_schedule.gym_location_id = membership.gym_location_id
           AND EXISTS (
             SELECT 1
             FROM schedule_members attended_member
             WHERE attended_member.schedule_id = attended_schedule.id
               AND attended_member.customer_id = membership.customer_id
               AND attended_member.membership_id = membership.membership_id
           )
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start
               <= (attended_schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end
             >= (attended_schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
           AND (
             membership.session_usage_started_at IS NULL
             OR (
               attended_schedule.starts_at
                 >= membership.session_usage_started_at
               AND COALESCE(attendance.checked_in_at, attendance.created_at)
                 >= membership.session_usage_started_at
             )
           )
           AND (
             (
               attended_schedule.type = 'group_class'
               AND membership.usage_type = 'group_class'
               AND (
                 membership.membership_class_id IS NULL
                 OR membership.membership_class_id = attended_schedule.class_id
               )
             )
             OR (
               attended_schedule.type = 'personal_training'
               AND membership.usage_type = 'personal_training'
             )
           )
       ), 0) AS "completedSessions",
       schedule.id AS "scheduleId",
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
       schedule.gym_location_id AS "scheduleLocationId",
       schedule.type AS "scheduleType",
       schedule.class_id AS "scheduleClassId",
       schedule.package_id AS "schedulePackageId",
       schedule_package.usage_type AS "schedulePackageType"
     FROM eligible_memberships membership
     LEFT JOIN schedules schedule
       ON schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.ends_at > NOW()
       AND ($7::uuid IS NULL OR schedule.id <> $7)
       AND EXISTS (
         SELECT 1
         FROM schedule_members schedule_member
         WHERE schedule_member.schedule_id = schedule.id
           AND schedule_member.customer_id = membership.customer_id
           AND schedule_member.membership_id = membership.membership_id
           AND schedule_member.removed_at IS NULL
       )
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     ORDER BY membership.customer_id, schedule.starts_at`,
    [
      ids,
      type,
      classId || null,
      packageId || null,
      locationId,
      startsAt,
      excludedScheduleId || null,
    ],
  );
  const states = new Map(ids.map((id) => [id, { memberships: [] }]));
  const resolvedCustomers = new Set();
  for (const row of result.rows) {
    const state = states.get(row.customerId);
    resolvedCustomers.add(row.customerId);
    let membership = state.memberships.find(
      (candidate) => candidate.id === row.membershipId,
    );
    if (!membership) {
      membership = {
        id: row.membershipId,
        sessionQuota: row.sessionQuota,
        completedSessions: row.completedSessions,
        membershipClassId: row.membershipClassId,
        membershipPackageId: row.membershipPackageId,
        packageType: row.packageType,
        sessionUsageStartedAt: row.sessionUsageStartedAt,
        scheduledSessions: [],
      };
      state.memberships.push(membership);
    }
    if (row.scheduleId) {
      membership.scheduledSessions.push({
        id: row.scheduleId,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        sessionUsageStartedAt: membership.sessionUsageStartedAt,
        countsTowardQuota: row.scheduleLocationId === locationId
          && row.scheduleType === type
          && (
            membership.sessionUsageStartedAt == null
            || new Date(row.startsAt) >= new Date(membership.sessionUsageStartedAt)
          )
          && (
            row.schedulePackageId == null
            || row.schedulePackageType === membership.packageType
          )
          && (
            type !== 'group_class'
            || membership.membershipClassId == null
            || row.scheduleClassId === membership.membershipClassId
          )
          && (
            type !== 'personal_training'
            || row.schedulePackageId == null
            || row.schedulePackageId === membership.membershipPackageId
          ),
      });
    }
  }
  if (resolvedCustomers.size !== states.size) {
    throw new Error('Unable to evaluate schedule limits for every validated member.');
  }
  return states;
};

const validateMemberScheduleLimits = async (
  client,
  ids,
  data,
  locationId,
  excludedScheduleId = null,
) => {
  const states = await getMemberScheduleStates(
    client,
    ids,
    data.type,
    data.class_id,
    data.package_id,
    locationId,
    data.starts_at,
    excludedScheduleId,
  );
  const scheduleResult = await client.query(
    `SELECT schedule_member.customer_id AS "customerId",
       schedule.id,
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt"
     FROM schedule_members schedule_member
     JOIN schedules schedule
       ON schedule.id = schedule_member.schedule_id
     WHERE schedule_member.customer_id = ANY($1::uuid[])
       AND schedule_member.removed_at IS NULL
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.ends_at > NOW()
       AND ($2::uuid IS NULL OR schedule.id <> $2)
     UNION
     SELECT schedule.customer_id,
       schedule.id,
       schedule.starts_at,
       schedule.ends_at
     FROM schedules schedule
     WHERE schedule.customer_id = ANY($1::uuid[])
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.ends_at > NOW()
       AND ($2::uuid IS NULL OR schedule.id <> $2)
       AND NOT EXISTS (
         SELECT 1
         FROM schedule_members schedule_member
         WHERE schedule_member.schedule_id = schedule.id
           AND schedule_member.customer_id = schedule.customer_id
           AND schedule_member.removed_at IS NULL
       )`,
    [ids, excludedScheduleId],
  );
  const schedulesByCustomer = new Map(ids.map((id) => [id, []]));
  for (const schedule of scheduleResult.rows) {
    schedulesByCustomer.get(schedule.customerId)?.push(schedule);
  }
  const membershipIds = new Map();
  for (const [customerId, state] of states) {
    const globalLimit = evaluateMemberScheduleLimits({
      startsAt: data.starts_at,
      endsAt: data.ends_at,
      sessionQuota: null,
      completedSessions: 0,
      scheduledSessions: schedulesByCustomer.get(customerId) || [],
    });
    if (globalLimit.timeConflict) return { timeConflict: true };
    const membership = state.memberships.find((candidate) => (
      !evaluateMemberScheduleLimits({
        startsAt: data.starts_at,
        endsAt: data.ends_at,
        ...candidate,
      }).quotaExceeded
    ));
    if (!membership) return { quotaExceeded: true };
    membershipIds.set(customerId, membership.id);
  }
  return { membershipIds };
};

const addMembers = async (client, scheduleId, ids, membershipIds) => {
  for (const customerId of ids) {
    const membershipId = membershipIds.get(customerId);
    if (!membershipId) {
      throw new Error('A valid membership was not resolved for a schedule participant.');
    }
    await client.query(
      `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
       DO UPDATE SET removed_at = NULL,
         membership_id = EXCLUDED.membership_id`,
      [scheduleId, customerId, membershipId],
    );
  }
};

const getParticipantIds = (data) => (
  data.member_ids?.length
    ? data.member_ids
    : data.customer_id
      ? [data.customer_id]
      : []
);

const getMasterRecord = async (
  client,
  table,
  id,
  locationId,
  allowInactiveTrainer = false,
) => {
  if (!id) return null;
  const columns = table === 'schedule_packages'
    ? 'id, name, usage_type'
    : 'id, name';
  const config = {
    schedule_classes: ['gym_location_classes', 'class_id'],
    schedule_packages: ['gym_location_packages', 'package_id'],
    schedule_trainers: ['gym_location_trainers', 'trainer_id'],
  }[table];
  if (!config) {
    const result = await client.query(
      `SELECT ${columns} FROM ${table}
       WHERE id = $1 AND archived_at IS NULL`,
      [id],
    );
    return result.rows[0] || null;
  }
  const activeCondition = table === 'schedule_trainers' && !allowInactiveTrainer
    ? 'AND master.is_active = TRUE'
    : '';
  const branchOwnerCondition = table === 'schedule_trainers'
    ? 'AND master.gym_location_id = $2'
    : '';
  const result = await client.query(
    `SELECT master.${columns.replaceAll(', ', ', master.')}
     FROM ${table} master
     JOIN ${config[0]} mapping
       ON mapping.${config[1]} = master.id
       AND mapping.gym_location_id = $2
       AND mapping.is_available = TRUE
     WHERE master.id = $1 AND master.archived_at IS NULL ${activeCondition}
       ${branchOwnerCondition}
     FOR SHARE OF mapping, master`,
    [id, locationId],
  );
  return result.rows[0] || null;
};

const validateTrainerAvailability = async (
  client,
  trainerId,
  startsAt,
  endsAt,
  excludedScheduleId = null,
) => {
  if (!trainerId) return { trainerConflict: false };
  await client.query(
    `SELECT pg_advisory_xact_lock(
       pg_catalog.hashtextextended($1::text, 0)
     )`,
    [trainerId],
  );
  const conflict = await client.query(
    `SELECT 1
     FROM schedules occupied
     WHERE occupied.trainer_id = $1
       AND occupied.id IS DISTINCT FROM $4::uuid
       AND occupied.status = 'scheduled'
       AND occupied.deleted_at IS NULL
       AND occupied.starts_at < $3::timestamptz
       AND occupied.ends_at > $2::timestamptz
     LIMIT 1`,
    [trainerId, startsAt, endsAt, excludedScheduleId],
  );
  return { trainerConflict: conflict.rowCount > 0 };
};

const getScheduleMasterRecords = async (
  client,
  data,
  locationId,
  allowExistingInactiveTrainer = false,
) => {
  const classCategory = await getMasterRecord(
    client,
    'schedule_classes',
    data.class_id,
    locationId,
  );
  const packageCategory = await getMasterRecord(
    client,
    'schedule_packages',
    data.package_id,
    locationId,
  );
  const trainer = await getMasterRecord(
    client,
    'schedule_trainers',
    data.trainer_id,
    locationId,
    allowExistingInactiveTrainer,
  );
  const location = await getMasterRecord(
    client,
    'schedule_locations',
    data.location_id,
    locationId,
  );
  if (
    (data.class_id && !classCategory)
    || (data.package_id && !packageCategory)
    || !data.trainer_id
    || !trainer
    || (data.location_id && !location)
  ) {
    return { invalidMaster: true };
  }
  return { classCategory, packageCategory, trainer, location };
};

const validateScheduleCategories = (type, masterRecords) => {
  if (type !== 'group_class' && masterRecords.classCategory) return false;
  if (!masterRecords.packageCategory) return true;
  const expectedPackageType = type === 'group_class'
    ? 'group_class'
    : type === 'personal_training'
      ? 'personal_training'
      : null;
  return masterRecords.packageCategory.usage_type === expectedPackageType;
};

const defaultScheduleTitle = (type) => (
  type === 'group_class' ? 'Kelas Grup' : 'Personal Training'
);

const create = async (data, createdBy, locationId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const participantIds = getParticipantIds(data);
    await lockCustomers(client, participantIds);
    if (!(await validateCustomers(client, participantIds, locationId))) {
      await client.query('ROLLBACK');
      return { invalidCustomer: true };
    }
    if (!(await validateMemberships(
      client,
      participantIds,
      data.type,
      data.class_id,
      data.package_id,
      locationId,
    ))) {
      await client.query('ROLLBACK');
      return { invalidMembership: true };
    }
    const masterRecords = await getScheduleMasterRecords(
      client,
      data,
      locationId,
    );
    if (masterRecords.invalidMaster) {
      await client.query('ROLLBACK');
      return { invalidMaster: true };
    }
    if (!validateScheduleCategories(data.type, masterRecords)) {
      await client.query('ROLLBACK');
      return { invalidCategory: true };
    }
    const trainerConflict = await validateTrainerAvailability(
      client,
      data.trainer_id,
      data.starts_at,
      data.ends_at,
    );
    if (trainerConflict.trainerConflict) {
      await client.query('ROLLBACK');
      return trainerConflict;
    }
    const capacity = data.capacity
      ?? (data.type === 'group_class' ? 12 : 1);
    if (participantIds.length > capacity) {
      await client.query('ROLLBACK');
      return { capacityExceeded: true };
    }
    const scheduleLimitResult = await validateMemberScheduleLimits(
      client,
      participantIds,
      data,
      locationId,
    );
    if (scheduleLimitResult.timeConflict || scheduleLimitResult.quotaExceeded) {
      await client.query('ROLLBACK');
      return scheduleLimitResult;
    }

    const title = masterRecords.classCategory?.name
      || masterRecords.packageCategory?.name
      || data.title
      || defaultScheduleTitle(data.type);
    const trainerName = masterRecords.trainer?.name
      || data.trainer_name
      || null;
    const locationName = masterRecords.location?.name
      || data.location
      || null;

    const result = await client.query(
      `INSERT INTO schedules
         (title, description, type, customer_id, trainer_name, location,
          starts_at, ends_at, capacity, reminder_2h_enabled, created_by,
          class_id, package_id, trainer_id, location_id, gym_location_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       RETURNING id`,
      [
        title,
        data.description || null,
        data.type,
        data.type === 'personal_training' ? participantIds[0] : null,
        trainerName,
        locationName,
        data.starts_at,
        data.ends_at,
        capacity,
        data.reminder_2h_enabled || false,
        createdBy,
        data.class_id || null,
        data.package_id || null,
        data.trainer_id || null,
        data.location_id || null,
        locationId,
      ],
    );

    await addMembers(
      client,
      result.rows[0].id,
      participantIds,
      scheduleLimitResult.membershipIds,
    );
    await ReminderSchedulerService.reconcileScheduleReminders(
      client,
      result.rows[0].id,
    );
    await client.query('COMMIT');
    return {
      schedule: await findById(result.rows[0].id, locationId),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const update = async (id, data, locationId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existingResult = await client.query(
      `SELECT id, type, customer_id AS "customerId",
         title, description, trainer_name, location, starts_at, ends_at, status,
         capacity,
         reminder_2h_enabled, class_id AS "classId", package_id AS "packageId",
         trainer_id AS "trainerId", location_id AS "locationId"
       FROM schedules
       WHERE id = $1 AND gym_location_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [id, locationId],
    );
    if (!existingResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const existing = existingResult.rows[0];
    const existingParticipantsResult = await client.query(
      `SELECT customer_id AS "customerId"
       FROM schedule_members
       WHERE schedule_id = $1 AND removed_at IS NULL
       UNION
       SELECT customer_id AS "customerId"
       FROM schedules
       WHERE id = $1 AND customer_id IS NOT NULL`,
      [id],
    );
    const currentParticipantIds = existingParticipantsResult.rows
      .map(({ customerId }) => customerId);
    const participantsProvided = Object.hasOwn(data, 'member_ids')
      || Object.hasOwn(data, 'customer_id');
    const participantIds = participantsProvided
      ? [...new Set(getParticipantIds(data))]
      : currentParticipantIds;
    const masterData = {
      ...data,
      class_id: Object.hasOwn(data, 'class_id') ? data.class_id : existing.classId,
      package_id: Object.hasOwn(data, 'package_id') ? data.package_id : existing.packageId,
      trainer_id: Object.hasOwn(data, 'trainer_id') ? data.trainer_id : existing.trainerId,
      location_id: Object.hasOwn(data, 'location_id') ? data.location_id : existing.locationId,
    };
    await lockCustomers(client, [...currentParticipantIds, ...participantIds]);
    if (!(await validateCustomers(client, participantIds, locationId))) {
      await client.query('ROLLBACK');
      return { invalidCustomer: true };
    }
    const masterRecords = await getScheduleMasterRecords(
      client,
      masterData,
      locationId,
      masterData.trainer_id === existing.trainerId,
    );
    if (masterRecords.invalidMaster) {
      await client.query('ROLLBACK');
      return { invalidMaster: true };
    }
    if (!validateScheduleCategories(data.type, masterRecords)) {
      await client.query('ROLLBACK');
      return { invalidCategory: true };
    }
    const trainerConflict = await validateTrainerAvailability(
      client,
      masterData.trainer_id,
      data.starts_at,
      data.ends_at,
      id,
    );
    if (trainerConflict.trainerConflict) {
      await client.query('ROLLBACK');
      return trainerConflict;
    }
    const capacity = Object.hasOwn(data, 'capacity')
      ? data.capacity
      : existing.capacity;
    if (participantIds.length > capacity) {
      await client.query('ROLLBACK');
      return { capacityExceeded: true };
    }
    if (!(await validateMemberships(
      client,
      participantIds,
      data.type,
      masterData.class_id,
      masterData.package_id,
      locationId,
      data.starts_at,
    ))) {
      await client.query('ROLLBACK');
      return { invalidMembership: true };
    }
    let membershipIds = new Map();
    if (existing.status === 'scheduled') {
      const scheduleLimitResult = await validateMemberScheduleLimits(
        client,
        participantIds,
        {
          ...data,
          class_id: masterData.class_id,
          package_id: masterData.package_id,
        },
        locationId,
        id,
      );
      if (scheduleLimitResult.timeConflict || scheduleLimitResult.quotaExceeded) {
        await client.query('ROLLBACK');
        return scheduleLimitResult;
      }
      membershipIds = scheduleLimitResult.membershipIds;
    } else {
      const currentMemberships = await client.query(
        `SELECT customer_id AS "customerId", membership_id AS "membershipId"
         FROM schedule_members
         WHERE schedule_id = $1 AND removed_at IS NULL`,
        [id],
      );
      membershipIds = new Map(currentMemberships.rows.map(
        ({ customerId, membershipId }) => [customerId, membershipId],
      ));
    }

    const scheduleType = data.type;
    const memberIds = participantIds;

    const attendedResult = await client.query(
      `SELECT customer_id
       FROM attendances
       WHERE schedule_id = $1 AND status IN ('present', 'late')`,
      [id],
    );
    if (attendedResult.rows.some(
      (attendance) => !memberIds.includes(attendance.customer_id),
    )) {
      await client.query('ROLLBACK');
      return { attendanceConflict: true };
    }

    const title = masterRecords.classCategory?.name
      || masterRecords.packageCategory?.name
      || data.title
      || (existing.classId || existing.packageId
        ? defaultScheduleTitle(scheduleType)
        : existing.title);
    const description = Object.hasOwn(data, 'description')
      ? data.description || null
      : existing.description;
    const trainerName = Object.hasOwn(data, 'trainer_id')
      ? masterRecords.trainer?.name || null
      : (data.trainer_name || masterRecords.trainer?.name || existing.trainer_name);
    const locationName = Object.hasOwn(data, 'location_id')
      ? masterRecords.location?.name || null
      : (data.location || masterRecords.location?.name || existing.location);

    await client.query(
      `UPDATE schedules
       SET title = $1, description = $2, type = $3, customer_id = $4,
           trainer_name = $5, location = $6, starts_at = $7, ends_at = $8,
           capacity = $9, reminder_2h_enabled = $10, class_id = $11,
           package_id = $12, trainer_id = $13, location_id = $14,
           updated_at = NOW()
       WHERE id = $15 AND gym_location_id = $16`,
      [
        title,
        description,
        scheduleType,
        scheduleType === 'personal_training' ? memberIds[0] : null,
        trainerName,
        locationName,
        data.starts_at,
        data.ends_at,
        capacity,
        Object.hasOwn(data, 'reminder_2h_enabled')
          ? Boolean(data.reminder_2h_enabled)
          : existing.reminder_2h_enabled,
        masterData.class_id || null,
        masterData.package_id || null,
        masterData.trainer_id || null,
        masterData.location_id || null,
        id,
        locationId,
      ],
    );

    await client.query(
      `UPDATE schedule_members
       SET removed_at = COALESCE(removed_at, NOW())
       WHERE schedule_id = $1 AND removed_at IS NULL
         AND NOT (customer_id = ANY($2::uuid[]))`,
      [id, memberIds],
    );
    await addMembers(client, id, memberIds, membershipIds);

    const invalidateDraft = existing.title !== title
      || existing.classId !== (masterData.class_id || null)
      || existing.packageId !== (masterData.package_id || null)
      || existing.trainerId !== (masterData.trainer_id || null)
      || existing.capacity !== capacity
      || existing.locationId !== (masterData.location_id || null)
      || existing.trainer_name !== trainerName
      || existing.location !== locationName
      || new Date(existing.starts_at).getTime() !== new Date(data.starts_at).getTime()
      || new Date(existing.ends_at).getTime() !== new Date(data.ends_at).getTime()
      || existing.description !== description;
    await ReminderSchedulerService.reconcileScheduleReminders(
      client,
      id,
      { invalidateDraft },
    );
    await client.query('COMMIT');
    return { schedule: await findById(id, locationId) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const remove = async (id, locationId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const schedule = await client.query(
      `SELECT id FROM schedules
       WHERE id = $1 AND gym_location_id = $2 AND deleted_at IS NULL
       FOR UPDATE`,
      [id, locationId],
    );
    if (!schedule.rowCount) {
      await client.query('ROLLBACK');
      return { deleted: false };
    }
    const reminders = await client.query(
      `SELECT EXISTS(
         SELECT 1 FROM reminders WHERE schedule_id = $1
       ) AS has_reminders`,
      [id],
    );
    if (reminders.rows[0].has_reminders) {
      await client.query('ROLLBACK');
      return { reminderConflict: true };
    }
    const result = await client.query(
      `SELECT EXISTS(
         SELECT 1 FROM attendances WHERE schedule_id = $1
       ) AS has_attendance`,
      [id],
    );
    if (result.rows[0].has_attendance) {
      await client.query('ROLLBACK');
      return { attendanceConflict: true };
    }
    const deleted = await client.query(
      `UPDATE schedules
       SET deleted_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND gym_location_id = $2 AND deleted_at IS NULL
       RETURNING id`,
      [id, locationId],
    );
    await client.query('COMMIT');
    return { deleted: deleted.rowCount > 0 };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const ScheduleRepositories = { findAll, findById, create, update, remove };
export default ScheduleRepositories;
