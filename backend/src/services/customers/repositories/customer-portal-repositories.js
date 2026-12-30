import pool from '../../../config/database.js';
import {
  allocateFutureBookingsForMembership,
  getRemainingSessionsForMembership,
  reconcileFutureBookingsForMembership,
} from './membership-schedule-reconciler.js';

const activeMembershipConditions = `
  membership.status = 'active'
  AND (
    membership.membership_start IS NULL
    OR membership.membership_start
      <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
    OR membership.membership_class_id IS NOT NULL
  )
  AND membership.membership_end
    >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
`;

const historicalMembershipScheduleConditions = `
  membership.gym_location_id = schedule.gym_location_id
  AND (
    membership.membership_start IS NULL
    OR membership.membership_start
      <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
  )
  AND membership.membership_end
    >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
  AND (
    membership.session_usage_started_at IS NULL
    OR (
      schedule.starts_at >= membership.session_usage_started_at
      AND COALESCE(attendance.checked_in_at, attendance.created_at)
        >= membership.session_usage_started_at
    )
  )
  AND EXISTS (
    SELECT 1
    FROM schedule_members used_member
    WHERE used_member.schedule_id = schedule.id
      AND used_member.customer_id = membership.customer_id
      AND used_member.membership_id = membership.id
  )
  AND (
    (
      schedule.type = 'group_class'
      AND (
        membership.membership_class_id = schedule.class_id
        OR (
          membership.membership_class_id IS NULL
          AND membership_package.usage_type = 'group_class'
        )
      )
    )
    OR (
      schedule.type = 'personal_training'
      AND membership_package.usage_type = 'personal_training'
    )
  )
  AND (
    schedule.package_id IS NULL
    OR EXISTS (
      SELECT 1
      FROM schedule_packages scheduled_package
      WHERE scheduled_package.id = schedule.package_id
        AND scheduled_package.usage_type = membership_package.usage_type
    )
  )
`;

const customerUpcomingScheduleCtes = `
  WITH linked_customer AS (
    SELECT customer.id, customer.gender
    FROM customers customer
    WHERE customer.user_id = $1
      AND customer.status = 'active'
  ),
  active_memberships AS (
    SELECT membership.id AS membership_id,
      membership.customer_id,
      membership.gym_location_id,
      membership.membership_class_id,
      membership.membership_package_id,
      membership_package.name AS package_name,
      membership.membership_start,
      membership.membership_end,
      membership.created_at,
      membership.session_usage_started_at,
      COALESCE(membership_package.usage_type, 'group_class') AS usage_type,
      COALESCE(
        membership.session_quota,
        membership_package.session_quota
      ) AS session_quota,
      COALESCE((
        SELECT COUNT(DISTINCT attendance.id)::int
        FROM attendances attendance
        JOIN schedules schedule
          ON schedule.id = attendance.schedule_id
        WHERE attendance.customer_id = membership.customer_id
          AND attendance.status IN ('present', 'late')
          AND ${historicalMembershipScheduleConditions}
      ), 0) AS used_sessions,
      customer.gender
    FROM customer_memberships membership
    JOIN linked_customer customer
      ON customer.id = membership.customer_id
    LEFT JOIN schedule_packages membership_package
      ON membership_package.id = membership.membership_package_id
    WHERE ${activeMembershipConditions}
  ),
  membership_capacity AS (
    SELECT membership.*,
      CASE
        WHEN membership.session_quota IS NULL THEN NULL
        ELSE GREATEST(
          membership.session_quota - membership.used_sessions,
          0
        )
      END AS remaining_sessions
    FROM active_memberships membership
  ),
  matching_schedules AS (
    SELECT schedule.id,
      schedule.starts_at,
      membership.membership_id,
      membership.remaining_sessions,
      ROW_NUMBER() OVER (
        PARTITION BY schedule.id
        ORDER BY membership.membership_end DESC,
          membership.created_at DESC,
          membership.membership_id DESC
      ) AS membership_rank
    FROM membership_capacity membership
    JOIN schedules schedule
      ON schedule.gym_location_id = membership.gym_location_id
    JOIN linked_customer customer
      ON customer.id = membership.customer_id
    WHERE schedule.status = 'scheduled'
      AND schedule.deleted_at IS NULL
      AND schedule.starts_at >= NOW()
      AND (
        membership.membership_start IS NULL
        OR membership.membership_start
          <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
      )
      AND membership.membership_end
        >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
      AND (
        membership.session_usage_started_at IS NULL
        OR schedule.starts_at >= membership.session_usage_started_at
      )
      AND EXISTS (
        SELECT 1
        FROM schedule_members schedule_member
        WHERE schedule_member.schedule_id = schedule.id
          AND schedule_member.customer_id = customer.id
          AND (
            schedule_member.membership_id = membership.membership_id
            OR schedule_member.membership_id IS NULL
          )
          AND schedule_member.removed_at IS NULL
      )
      AND (
        schedule.package_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM schedule_packages scheduled_package
          WHERE scheduled_package.id = schedule.package_id
            AND scheduled_package.usage_type = membership.usage_type
        )
      )
      AND (
        (
          schedule.type = 'group_class'
          AND membership.usage_type = 'group_class'
          AND (
            membership.membership_class_id = schedule.class_id
            OR membership.membership_class_id IS NULL
          )
        )
        OR (
          schedule.type = 'personal_training'
          AND membership.usage_type = 'personal_training'
        )
      )
      AND NOT (
        membership.usage_type = 'group_class'
        AND LOWER(COALESCE(customer.gender, '')) <> 'female'
        AND EXISTS (
          SELECT 1
          FROM schedule_classes restricted_class
          WHERE restricted_class.id = schedule.class_id
            AND (
              LOWER(restricted_class.name) LIKE '%women only%'
              OR LOWER(restricted_class.name) LIKE '%woman only%'
              OR LOWER(restricted_class.name) LIKE '%women-only%'
              OR LOWER(restricted_class.name) LIKE '%woman-only%'
            )
        )
      )
  ),
  ranked_schedules AS (
    SELECT schedule.id,
      schedule.starts_at,
      schedule.membership_id,
      schedule.remaining_sessions,
      ROW_NUMBER() OVER (
        PARTITION BY schedule.membership_id
        ORDER BY schedule.starts_at, schedule.id
      ) AS schedule_rank
    FROM matching_schedules schedule
    WHERE schedule.membership_rank = 1
  ),
  capped_schedules AS (
    SELECT id, starts_at, membership_id
    FROM ranked_schedules
    WHERE remaining_sessions IS NULL
      OR schedule_rank <= remaining_sessions
  )
`;

const getHmacKeyPolicy = async () => {
  const result = await pool.query(
    `SELECT key_version, can_issue, can_verify
     FROM public.get_customer_portal_link_hmac_key_policy()
     ORDER BY key_version`,
  );
  return result.rows;
};

const issuePortalLinkCode = async ({
  customerId,
  issuerUserId,
  keyVersions,
  codeHmacs,
}) => {
  const result = await pool.query(
    `SELECT *
     FROM public.issue_customer_portal_link_code(
       $1::uuid, $2::uuid, $3::smallint[], $4::bytea[]
     )`,
    [
      customerId,
      issuerUserId,
      keyVersions,
      codeHmacs.map((digest) => `\\x${digest.toString('hex')}`),
    ],
  );
  return result.rows[0] || null;
};

const claimPortalLinkCode = async ({
  claimantUserId,
  keyVersions,
  codeHmacs,
}) => {
  const result = await pool.query(
    `SELECT *
     FROM public.claim_customer_portal_link_code(
       $1::uuid, $2::smallint[], $3::bytea[]
     )`,
    [
      claimantUserId,
      keyVersions,
      codeHmacs.map((digest) => `\\x${digest.toString('hex')}`),
    ],
  );
  return result.rows[0] || null;
};

const findPortalCustomerByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT customer.id, customer.name, customer.email, customer.phone
     FROM customers customer
     WHERE customer.user_id = $1
       AND customer.status = 'active'`,
    [userId],
  );
  return result.rows[0] || null;
};

const findMembershipOptionsByLocationId = async (locationId, userId) => {
  const locationResult = await pool.query(
    `SELECT id AS "locationId", name AS "locationName"
     FROM gym_locations
     WHERE id = $1 AND status = 'active'`,
    [locationId],
  );
  if (!locationResult.rowCount) return null;

  const [packageResult, classResult, trainerResult] = await Promise.all([
    pool.query(
      `SELECT package.id AS "packageId",
         package.name AS "packageName",
         package.usage_type AS "usageType",
         package.session_quota AS "sessionQuota"
       FROM gym_location_packages mapping
       JOIN schedule_packages package
        ON package.id = mapping.package_id
        AND package.archived_at IS NULL
       WHERE mapping.gym_location_id = $1
        AND mapping.is_available = TRUE
       ORDER BY package.name`,
      [locationId],
    ),
    pool.query(
      `SELECT class.id, class.name
       FROM gym_location_classes mapping
       JOIN schedule_classes class
         ON class.id = mapping.class_id
         AND class.archived_at IS NULL
       WHERE mapping.gym_location_id = $1
         AND mapping.is_available = TRUE
       ORDER BY class.name, class.id`,
      [locationId],
    ),
    pool.query(
      `SELECT trainer.id, trainer.name, trainer.specialization
       FROM gym_location_trainers mapping
       JOIN schedule_trainers trainer
         ON trainer.id = mapping.trainer_id
         AND trainer.gym_location_id = $1
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       WHERE mapping.gym_location_id = $1
         AND mapping.is_available = TRUE
       ORDER BY trainer.name, trainer.id`,
      [locationId],
    ),
  ]);
  const customerResult = await pool.query(
    `SELECT customer.gender
     FROM customers customer
     JOIN users account ON account.id = customer.user_id
     WHERE account.id = $1 AND customer.status = 'active'`,
    [userId],
  );
  const gender = customerResult.rows[0]?.gender;
  return {
    ...locationResult.rows[0],
    packages: packageResult.rows.map((row) => ({
      id: row.packageId,
      name: row.packageName,
      usageType: row.usageType,
      sessionQuota: row.sessionQuota,
    })),
    classes: classResult.rows.filter((classItem) => (
      String(gender || '').toLowerCase() === 'female'
      || !/\bwom[ae]n[-\s]+only\b/i.test(classItem.name)
    )),
    trainers: trainerResult.rows.map((row) => ({
      id: row.id,
      name: row.name,
      specialization: row.specialization,
    })),
  };
};

const createMembershipRequest = async ({
  userId,
  locationId,
  packageId,
  trainerId,
  requestMode = 'add',
  membershipId = null,
  targetClassId = null,
  targetScheduleId = null,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT id
       FROM customers
       WHERE user_id = $1 AND status = 'active'
       FOR UPDATE`,
      [userId],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { customerNotFound: true };
    }

    const optionResult = await client.query(
      targetClassId
        ? `SELECT location.id, schedule.class_id AS package_id,
             'group_class' AS usage_type, trainer.id AS trainer_id
           FROM gym_locations location
           JOIN schedules schedule
             ON schedule.gym_location_id = location.id
             AND schedule.id = $2
             AND schedule.class_id = $3
             AND schedule.status = 'scheduled'
             AND schedule.deleted_at IS NULL
           JOIN schedule_trainers trainer
             ON trainer.id = $4
             AND trainer.gym_location_id = location.id
             AND trainer.is_active = TRUE
             AND trainer.archived_at IS NULL
           WHERE location.id = $1
             AND location.status = 'active'`
        : `SELECT location.id, package.id AS package_id,
             package.usage_type, trainer.id AS trainer_id
           FROM gym_locations location
           JOIN gym_location_packages package_mapping
             ON package_mapping.gym_location_id = location.id
             AND package_mapping.is_available = TRUE
           JOIN schedule_packages package
             ON package.id = package_mapping.package_id
             AND package.archived_at IS NULL
           JOIN gym_location_trainers trainer_mapping
             ON trainer_mapping.gym_location_id = location.id
             AND trainer_mapping.is_available = TRUE
           JOIN schedule_trainers trainer
             ON trainer.id = trainer_mapping.trainer_id
             AND trainer.gym_location_id = location.id
             AND trainer.is_active = TRUE
             AND trainer.archived_at IS NULL
           WHERE location.id = $1
             AND location.status = 'active'
             AND package.id = $2
             AND trainer.id = $3`,
      targetClassId
        ? [locationId, targetScheduleId, targetClassId, trainerId]
        : [locationId, packageId, trainerId],
    );
    if (!optionResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidOption: true };
    }

    if (requestMode === 'replace') {
      const targetMembership = await client.query(
        `SELECT id, membership_package_id AS "packageId"
         FROM customer_memberships
         WHERE id = $1
           AND customer_id = $2
           AND status = 'active'
           AND membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         FOR UPDATE`,
        [membershipId, customerResult.rows[0].id],
      );
      if (!targetMembership.rowCount) {
        await client.query('ROLLBACK');
        return { invalidOption: true };
      }
      if (!targetClassId && targetMembership.rows[0].packageId === packageId) {
        await client.query('ROLLBACK');
        return { duplicateActivePackage: true };
      }
    } else if (!targetClassId) {
      const duplicateMemberships = await client.query(
        `SELECT membership.id
         FROM customer_memberships membership
         WHERE membership.customer_id = $1
           AND membership.gym_location_id = $2
           AND membership.membership_package_id = $3
           AND membership.status = 'active'
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start
               <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end
             >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         FOR UPDATE`,
        [customerResult.rows[0].id, locationId, packageId],
      );
      for (const duplicate of duplicateMemberships.rows) {
        const remainingSessions = await getRemainingSessionsForMembership(
          client,
          duplicate.id,
        );
        if (remainingSessions === null || remainingSessions > 0) {
          await client.query('ROLLBACK');
          return { duplicateActivePackage: true };
        }
      }
    }

    const requestResult = await client.query(
      `INSERT INTO customer_membership_requests
         (customer_id, gym_location_id, package_id, trainer_id,
          request_mode, target_membership_id, target_class_id,
          target_schedule_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, customer_id AS "customerId",
         gym_location_id AS "locationId", package_id AS "packageId",
         trainer_id AS "trainerId", request_mode AS "requestMode",
         target_membership_id AS "targetMembershipId",
         target_class_id AS "targetClassId",
         target_schedule_id AS "targetScheduleId",
         status, created_at AS "createdAt"`,
      [
        customerResult.rows[0].id,
        locationId,
        packageId,
        trainerId,
        requestMode,
        requestMode === 'replace' ? membershipId : null,
        targetClassId,
        targetScheduleId,
      ],
    );
    await client.query('COMMIT');
    return {
      request: {
        ...requestResult.rows[0],
        usageType: optionResult.rows[0].usage_type,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return { duplicatePendingRequest: true };
    throw error;
  } finally {
    client.release();
  }
};

const findPendingMembershipRequestsByLocationId = async (locationId) => {
  const result = await pool.query(
    `SELECT request.id,
       customer.name AS "customerName",
       customer.phone,
       COALESCE(package.name, class.name) AS "packageName",
       COALESCE(package.usage_type, 'group_class') AS "usageType",
       trainer.name AS "trainerName",
       trainer.specialization AS "trainerSpecialization",
       location.name AS "locationName",
       request.request_mode AS "requestMode",
       request.target_membership_id AS "targetMembershipId",
       request.target_class_id AS "targetClassId",
       request.target_schedule_id AS "targetScheduleId",
       request.created_at AS "createdAt"
     FROM customer_membership_requests request
     JOIN customers customer ON customer.id = request.customer_id
     LEFT JOIN schedule_packages package ON package.id = request.package_id
     LEFT JOIN schedule_classes class ON class.id = request.target_class_id
     LEFT JOIN schedule_trainers trainer ON trainer.id = request.trainer_id
     JOIN gym_locations location ON location.id = request.gym_location_id
     WHERE request.gym_location_id = $1
       AND request.status = 'pending'
       AND customer.status = 'active'
     ORDER BY request.created_at, request.id`,
    [locationId],
  );
  return result.rows;
};

const processMembershipRequest = async (
  id,
  locationId,
  supervisorId,
  decision,
) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const requestResult = await client.query(
      `SELECT request.id, request.customer_id AS "customerId",
         request.gym_location_id AS "locationId",
         request.package_id AS "packageId",
         request.trainer_id AS "trainerId",
         request.request_mode AS "requestMode",
         request.target_membership_id AS "targetMembershipId",
         request.target_class_id AS "targetClassId",
         request.target_schedule_id AS "targetScheduleId",
         request.status,
         customer.status AS "customerStatus",
         customer.gender
       FROM customer_membership_requests request
       JOIN customers customer ON customer.id = request.customer_id
       WHERE request.id = $1::uuid
         AND request.gym_location_id = $2::uuid
       FOR UPDATE OF request, customer`,
      [id, locationId],
    );
    if (!requestResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const request = requestResult.rows[0];
    if (request.status !== 'pending') {
      await client.query('ROLLBACK');
      return { alreadyProcessed: true };
    }

    if (decision === 'reject') {
      const rejected = await client.query(
        `UPDATE customer_membership_requests
         SET status = 'rejected', updated_at = NOW()
         WHERE id = $1::uuid
           AND gym_location_id = $2::uuid
           AND status = 'pending'
         RETURNING id, status, updated_at AS "updatedAt"`,
        [id, locationId],
      );
      await client.query('COMMIT');
      return { request: rejected.rows[0] };
    }

    if (request.customerStatus !== 'active') {
      await client.query('ROLLBACK');
      return { invalidOption: true };
    }

    const optionResult = await client.query(
      request.targetClassId
        ? `SELECT schedule.class_id AS "classId",
             schedule.id AS "scheduleId",
             schedule.trainer_id AS "trainerId",
             schedule.starts_at AS "startsAt",
             schedule.ends_at AS "endsAt",
             schedule_class.name AS "className",
             'group_class' AS usage_type,
             1 AS session_quota
           FROM schedules schedule
           JOIN schedule_classes schedule_class
             ON schedule_class.id = schedule.class_id
           WHERE schedule.gym_location_id = $1::uuid
             AND schedule.id = $2::uuid
             AND schedule.class_id = $3::uuid
             AND schedule.trainer_id = $4::uuid
             AND schedule.status = 'scheduled'
             AND schedule.deleted_at IS NULL
             AND schedule.starts_at > NOW()`
        : `SELECT package.session_quota, package.usage_type
       FROM gym_locations location
       JOIN gym_location_packages package_mapping
         ON package_mapping.gym_location_id = location.id
         AND package_mapping.is_available = TRUE
       JOIN schedule_packages package
         ON package.id = package_mapping.package_id
         AND package.archived_at IS NULL
       JOIN gym_location_trainers trainer_mapping
         ON trainer_mapping.gym_location_id = location.id
         AND trainer_mapping.is_available = TRUE
       JOIN schedule_trainers trainer
         ON trainer.id = trainer_mapping.trainer_id
         AND trainer.gym_location_id = location.id
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       WHERE location.id = $1::uuid
         AND location.status = 'active'
         AND package.id = $2::uuid
         AND trainer.id = $3::uuid
       FOR SHARE OF location, package_mapping, package,
         trainer_mapping, trainer`,
      request.targetClassId
        ? [
          request.locationId,
          request.targetScheduleId,
          request.targetClassId,
          request.trainerId,
        ]
        : [request.locationId, request.packageId, request.trainerId],
    );
    if (!optionResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidOption: true };
    }

    if (request.targetClassId) {
      const scheduleConflict = await client.query(
        `SELECT 1
         FROM schedule_members schedule_member
         JOIN schedules existing_schedule
           ON existing_schedule.id = schedule_member.schedule_id
         WHERE schedule_member.customer_id = $1::uuid
           AND schedule_member.removed_at IS NULL
           AND existing_schedule.status = 'scheduled'
           AND existing_schedule.deleted_at IS NULL
           AND existing_schedule.id <> $2::uuid
           AND existing_schedule.starts_at =
             (SELECT starts_at
              FROM schedules
              WHERE id = $2::uuid
                AND deleted_at IS NULL)
         LIMIT 1`,
        [request.customerId, request.targetScheduleId],
      );
      if (scheduleConflict.rowCount) {
        await client.query('ROLLBACK');
        return { timeConflict: true };
      }
    }

    let replacedMembership;
    if (request.requestMode === 'replace') {
      const membershipResult = await client.query(
        `SELECT membership.id,
           membership.gym_location_id AS "locationId",
           membership.membership_package_id AS "packageId",
           membership.membership_class_id AS "classId",
           membership.membership_start AS "membershipStart",
           membership.membership_end AS "membershipEnd",
           membership.session_usage_started_at AS "sessionUsageStartedAt",
           package.usage_type AS "packageType"
         FROM customer_memberships membership
         LEFT JOIN schedule_packages package
           ON package.id = membership.membership_package_id
         WHERE membership.customer_id = $1::uuid
           AND membership.status = 'active'
           AND membership.id = $2::uuid
         FOR UPDATE OF membership`,
        [
          request.customerId,
          request.targetMembershipId,
        ],
      );
      if (!request.targetMembershipId || !membershipResult.rowCount) {
        await client.query('ROLLBACK');
        return { invalidOption: true };
      }
      [replacedMembership] = membershipResult.rows;
      await reconcileFutureBookingsForMembership(client, {
        customerId: request.customerId,
        locationId: replacedMembership.locationId,
        membershipId: replacedMembership.id,
        packageId: replacedMembership.packageId,
        packageType: replacedMembership.packageType,
        membershipClassId: replacedMembership.classId,
        membershipStart: replacedMembership.membershipStart,
        membershipEnd: replacedMembership.membershipEnd,
        sessionUsageStartedAt: replacedMembership.sessionUsageStartedAt,
        gender: request.gender,
        remainingSessions: 0,
      });
    }

    const isClassRequest = Boolean(request.targetClassId);
    const selectedSchedule = optionResult.rows[0];
    const membershipResult = isClassRequest
      ? await client.query(
        replacedMembership
          ? `UPDATE customer_memberships
             SET gym_location_id = $2::uuid,
               membership_package_id = NULL,
               membership_class_id = $3::uuid,
               trainer_id = $4::uuid,
               membership_start = (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date,
               membership_end = (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date,
               session_quota = 1,
               created_by = $5::uuid,
               status = 'active',
               updated_at = NOW(),
               session_usage_started_at = schedule.starts_at,
               package_name_snapshot = NULL
             FROM schedules schedule
             WHERE schedule.id = $6::uuid
               AND customer_memberships.id = $7::uuid
               AND customer_memberships.customer_id = $1::uuid
             RETURNING customer_memberships.id,
               customer_memberships.membership_start::text AS "membershipStart",
               customer_memberships.membership_end::text AS "membershipEnd",
               customer_memberships.session_usage_started_at AS "sessionUsageStartedAt"`
          : `INSERT INTO customer_memberships (
               customer_id, gym_location_id, membership_package_id,
               membership_class_id, trainer_id, membership_start,
               membership_end, session_quota, contact_permission, status,
               created_by, session_usage_started_at
             )
             SELECT $1::uuid, $2::uuid, NULL, $3::uuid, $4::uuid,
               (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date,
               (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date,
               1, FALSE, 'active', $5::uuid, schedule.starts_at
             FROM schedules schedule
             WHERE schedule.id = $6::uuid
             RETURNING id,
               membership_start::text AS "membershipStart",
               membership_end::text AS "membershipEnd",
               session_usage_started_at AS "sessionUsageStartedAt"`,
        replacedMembership
          ? [
            request.customerId,
            request.locationId,
            request.targetClassId,
            request.trainerId,
            supervisorId,
            request.targetScheduleId,
            replacedMembership.id,
          ]
          : [
            request.customerId,
            request.locationId,
            request.targetClassId,
            request.trainerId,
            supervisorId,
            request.targetScheduleId,
          ],
      )
      : await client.query(
        replacedMembership
          ? `UPDATE customer_memberships
             SET gym_location_id = $2::uuid,
               membership_package_id = $3::uuid,
               membership_class_id = NULL,
               trainer_id = $4::uuid,
               membership_start = approval_date.start_date,
               membership_end = (approval_date.start_date + INTERVAL '1 year')::date,
               session_quota = $5::integer,
               created_by = $6::uuid,
               status = 'active',
               updated_at = NOW(),
               session_usage_started_at = approval_date.started_at,
               package_name_snapshot = NULL
             FROM (
               SELECT clock_timestamp() AS started_at,
                 (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date AS start_date
             ) approval_date
             WHERE id = $8::uuid
               AND customer_id = $1::uuid
             RETURNING id,
               membership_start::text AS "membershipStart",
               membership_end::text AS "membershipEnd",
               session_usage_started_at AS "sessionUsageStartedAt"`
          : `WITH approval_date AS (
             SELECT activation.started_at,
               (activation.started_at AT TIME ZONE 'Asia/Jakarta')::date
                 AS start_date
             FROM (SELECT clock_timestamp() AS started_at) activation
           )
           INSERT INTO customer_memberships (
             customer_id, gym_location_id, membership_package_id,
             membership_class_id, trainer_id, membership_start,
             membership_end, session_quota, contact_permission, status,
             created_by, session_usage_started_at
           )
           SELECT $1::uuid, $2::uuid, $3::uuid, NULL, $4::uuid,
             approval_date.start_date,
             (approval_date.start_date + INTERVAL '1 year')::date,
             $5::integer, FALSE, 'active', $6::uuid, approval_date.started_at
           FROM approval_date
           RETURNING id,
             membership_start::text AS "membershipStart",
             membership_end::text AS "membershipEnd",
             session_usage_started_at AS "sessionUsageStartedAt"`,
        replacedMembership
          ? [
            request.customerId,
            request.locationId,
            selectedSchedule.packageId || request.packageId,
            request.trainerId,
            selectedSchedule.session_quota,
            supervisorId,
            request.targetClassId,
            replacedMembership.id,
          ]
          : [
            request.customerId,
            request.locationId,
            selectedSchedule.packageId || request.packageId,
            request.trainerId,
            selectedSchedule.session_quota,
            supervisorId,
            request.targetClassId,
          ],
      );

    const membership = membershipResult.rows[0];
    if (isClassRequest) {
      await client.query(
        `INSERT INTO schedule_members (
           schedule_id, customer_id, membership_id
         )
         VALUES ($1::uuid, $2::uuid, $3::uuid)
         ON CONFLICT (schedule_id, customer_id)
         WHERE removed_at IS NULL
         DO UPDATE SET
           membership_id = EXCLUDED.membership_id,
           removed_at = NULL`,
        [request.targetScheduleId, request.customerId, membership.id],
      );
    }
    const remainingSessions = await getRemainingSessionsForMembership(
      client,
      membership.id,
    );
    if (!isClassRequest) {
      await allocateFutureBookingsForMembership(client, {
        customerId: request.customerId,
        locationId: request.locationId,
        membershipId: membership.id,
        packageType: optionResult.rows[0].usage_type,
        membershipClassId: request.targetClassId,
        membershipStart: membership.membershipStart,
        membershipEnd: membership.membershipEnd,
        sessionUsageStartedAt: membership.sessionUsageStartedAt,
        gender: request.gender,
        remainingSessions,
      });
    }

    const approved = await client.query(
      `UPDATE customer_membership_requests
       SET status = 'approved', updated_at = NOW()
       WHERE id = $1::uuid
         AND gym_location_id = $2::uuid
         AND status = 'pending'
       RETURNING id, status, updated_at AS "updatedAt"`,
      [id, locationId],
    );
    if (!approved.rowCount) {
      throw new Error('Membership request changed during approval.');
    }

    await client.query('COMMIT');
    return {
      request: {
        ...approved.rows[0],
        membershipId: membershipResult.rows[0].id,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const cancelMembershipRequest = async (customerId, id) => {
  const result = await pool.query(
    `UPDATE customer_membership_requests request
     SET status = 'cancelled', updated_at = NOW()
     WHERE request.id = $1
       AND request.customer_id = $2
       AND request.status = 'pending'
     RETURNING request.id, request.status,
       request.updated_at AS "updatedAt"`,
    [id, customerId],
  );
  return result.rowCount
    ? { request: result.rows[0] }
    : { notFound: true };
};

const findPortalMembershipsByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT membership.id,
       membership.membership_package_id AS "packageId",
       membership.gym_location_id AS "locationId",
       COALESCE(
         membership_package.name,
         membership.package_name_snapshot
       ) AS "packageName",
       COALESCE(membership_package.usage_type, 'group_class') AS "usageType",
       membership_class.name AS "className",
       location.name AS "locationName",
       membership.membership_start::text AS "membershipStart",
       membership.membership_end::text AS "membershipEnd",
       COALESCE(
         membership.session_quota,
         membership_package.session_quota
       ) AS "sessionQuota",
       COALESCE(session_usage.used_sessions, 0) AS "usedSessions",
       membership.contact_permission AS "contactPermission",
       membership.status,
       (
         (${activeMembershipConditions})
         AND (
           COALESCE(
             membership.session_quota,
             membership_package.session_quota
           ) IS NULL
           OR COALESCE(session_usage.used_sessions, 0) < COALESCE(
             membership.session_quota,
             membership_package.session_quota
           )
         )
       ) AS "isCurrent"
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     LEFT JOIN schedule_classes membership_class
       ON membership_class.id = membership.membership_class_id
     LEFT JOIN gym_locations location
       ON location.id = membership.gym_location_id
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS used_sessions
       FROM attendances attendance
       JOIN schedules schedule
         ON schedule.id = attendance.schedule_id
       WHERE attendance.customer_id = membership.customer_id
         AND attendance.status IN ('present', 'late')
         AND schedule.gym_location_id = membership.gym_location_id
         AND ${historicalMembershipScheduleConditions}
     ) session_usage ON TRUE
     WHERE customer.user_id = $1
       AND customer.status = 'active'
     ORDER BY membership.membership_end DESC, membership.created_at DESC`,
    [userId],
  );
  return result.rows;
};

const updatePortalMembershipContactPermission = async ({
  userId,
  membershipId,
  contactPermission,
}) => {
  const result = await pool.query(
    `UPDATE customer_memberships membership
     SET contact_permission = $3,
         updated_at = NOW()
     FROM customers customer
     WHERE membership.id = $1
       AND customer.id = membership.customer_id
       AND customer.user_id = $2
       AND customer.status = 'active'
       AND ${activeMembershipConditions}
     RETURNING membership.id,
       membership.contact_permission AS "contactPermission"`,
    [membershipId, userId, contactPermission],
  );
  return result.rows[0] || null;
};

const findPortalDashboardByUserId = async (userId) => {
  const result = await pool.query(
    `${customerUpcomingScheduleCtes}
     SELECT
       (
         SELECT COUNT(*)::int
         FROM membership_capacity membership
         WHERE membership.session_quota IS NULL
           OR membership.remaining_sessions > 0
       ) AS "activeMembershipCount",
       (
         SELECT COUNT(DISTINCT schedule.id)::int
         FROM capped_schedules schedule
       ) AS "upcomingScheduleCount",
       (
         SELECT COUNT(DISTINCT attendance.id)::int
         FROM attendances attendance
         JOIN linked_customer customer
           ON customer.id = attendance.customer_id
         JOIN schedules schedule
           ON schedule.id = attendance.schedule_id
         WHERE attendance.status IN ('present', 'late')
           AND EXISTS (
             SELECT 1
             FROM customer_memberships membership
             LEFT JOIN schedule_packages membership_package
               ON membership_package.id = membership.membership_package_id
             WHERE membership.customer_id = customer.id
               AND ${historicalMembershipScheduleConditions}
           )
       ) AS "totalVisits",
       (
         SELECT MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
         FROM attendances attendance
         JOIN linked_customer customer
           ON customer.id = attendance.customer_id
         JOIN schedules schedule
           ON schedule.id = attendance.schedule_id
         WHERE attendance.status IN ('present', 'late')
           AND EXISTS (
             SELECT 1
             FROM customer_memberships membership
             LEFT JOIN schedule_packages membership_package
               ON membership_package.id = membership.membership_package_id
             WHERE membership.customer_id = customer.id
               AND ${historicalMembershipScheduleConditions}
           )
       ) AS "lastVisitAt",
       (
         SELECT COALESCE(
           jsonb_agg(
             jsonb_build_object(
           'id', request.id,
           'status', request.status,
           'createdAt', request.created_at,
           'locationId', location.id,
           'locationName', location.name,
           'packageId', package.id,
           'packageName', COALESCE(package.name, class.name),
           'usageType', COALESCE(package.usage_type, 'group_class'),
           'requestMode', request.request_mode,
           'targetMembershipId', request.target_membership_id,
           'targetClassId', request.target_class_id,
           'targetScheduleId', request.target_schedule_id,
           'trainerId', trainer.id,
           'trainerName', trainer.name,
           'trainerSpecialization', trainer.specialization
             )
             ORDER BY request.created_at DESC, request.id DESC
           ),
           '[]'::jsonb
         )
         FROM customer_membership_requests request
         JOIN gym_locations location ON location.id = request.gym_location_id
         LEFT JOIN schedule_packages package ON package.id = request.package_id
         LEFT JOIN schedule_classes class ON class.id = request.target_class_id
         LEFT JOIN schedule_trainers trainer ON trainer.id = request.trainer_id
         WHERE request.customer_id = linked_customer.id
           AND request.status IN ('pending', 'cancelled', 'approved', 'rejected')
       ) AS "membershipRequests",
       (
         SELECT jsonb_build_object(
           'id', request.id,
           'status', request.status,
           'createdAt', request.created_at,
           'locationId', location.id,
           'locationName', location.name,
           'packageId', package.id,
           'packageName', COALESCE(package.name, class.name),
           'usageType', COALESCE(package.usage_type, 'group_class'),
           'requestMode', request.request_mode,
           'targetMembershipId', request.target_membership_id,
           'targetClassId', request.target_class_id,
           'targetScheduleId', request.target_schedule_id,
           'trainerId', trainer.id,
           'trainerName', trainer.name,
           'trainerSpecialization', trainer.specialization
         )
         FROM customer_membership_requests request
         JOIN gym_locations location ON location.id = request.gym_location_id
         LEFT JOIN schedule_packages package ON package.id = request.package_id
         LEFT JOIN schedule_classes class ON class.id = request.target_class_id
         LEFT JOIN schedule_trainers trainer ON trainer.id = request.trainer_id
         WHERE request.customer_id = linked_customer.id
         ORDER BY request.created_at DESC, request.id DESC
         LIMIT 1
       ) AS "membershipRequest"
     FROM linked_customer
     LIMIT 1`,
    [userId],
  );
  return result.rows[0] || null;
};

const findPortalSchedulesByUserId = async (userId) => {
  const result = await pool.query(
    `${customerUpcomingScheduleCtes}
     SELECT schedule.id,
       CASE
         WHEN schedule.type = 'group_class'
           THEN COALESCE(schedule_class.name, 'Group class')
         ELSE COALESCE(schedule_package.name, 'Personal training')
       END AS title,
       schedule.type,
       membership.membership_id AS "membershipId",
       membership.package_name AS "membershipPackageName",
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
       COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
       COALESCE(schedule_location.name, schedule.location, gym_location.name) AS location
     FROM capped_schedules capped_schedule
     JOIN membership_capacity membership
       ON membership.membership_id = capped_schedule.membership_id
     JOIN schedules schedule
       ON schedule.id = capped_schedule.id
     JOIN customers customer
       ON customer.user_id = $1
       AND customer.status = 'active'
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     LEFT JOIN schedule_trainers trainer
       ON trainer.id = schedule.trainer_id
     LEFT JOIN schedule_locations schedule_location
       ON schedule_location.id = schedule.location_id
     LEFT JOIN gym_locations gym_location
       ON gym_location.id = schedule.gym_location_id
       AND gym_location.status = 'active'
     WHERE customer.user_id = $1
       AND customer.status = 'active'
     ORDER BY capped_schedule.starts_at ASC, schedule.id`,
    [userId],
  );
  return result.rows;
};

const findAvailablePortalSchedulesByUserId = async (userId) => {
  const result = await pool.query(
    `${customerUpcomingScheduleCtes},
     booked_session_counts AS (
       SELECT membership_id, COUNT(DISTINCT id)::int AS booked_sessions
       FROM ranked_schedules
       GROUP BY membership_id
     ),
     candidate_schedules AS (
       SELECT schedule.id,
         membership.membership_id,
         membership.package_name,
         membership.remaining_sessions,
         COALESCE(booked.booked_sessions, 0) AS booked_sessions
       FROM membership_capacity membership
       JOIN schedules schedule
         ON schedule.gym_location_id = membership.gym_location_id
       JOIN users slot_creator
         ON slot_creator.id = schedule.created_by
         AND slot_creator.role = 'spv'
         AND slot_creator.gym_location_id = schedule.gym_location_id
         AND slot_creator.is_active = TRUE
       JOIN schedule_trainers slot_trainer
         ON slot_trainer.id = schedule.trainer_id
         AND slot_trainer.gym_location_id = schedule.gym_location_id
         AND slot_trainer.is_active = TRUE
         AND slot_trainer.archived_at IS NULL
       JOIN linked_customer customer
         ON customer.id = membership.customer_id
       LEFT JOIN booked_session_counts booked
         ON booked.membership_id = membership.membership_id
       WHERE schedule.type IN ('group_class', 'personal_training')
         AND (
           schedule.type <> 'group_class'
           OR EXISTS (
             SELECT 1
             FROM gym_location_classes class_mapping
             JOIN schedule_classes class
               ON class.id = class_mapping.class_id
               AND class.archived_at IS NULL
             WHERE class_mapping.gym_location_id = schedule.gym_location_id
               AND class_mapping.class_id = schedule.class_id
               AND class_mapping.is_available = TRUE
           )
         )
         AND (
           schedule.package_id IS NULL
           OR EXISTS (
             SELECT 1
             FROM gym_location_packages package_mapping
             JOIN schedule_packages package
               ON package.id = package_mapping.package_id
               AND package.archived_at IS NULL
             WHERE package_mapping.gym_location_id = schedule.gym_location_id
               AND package_mapping.package_id = schedule.package_id
               AND package_mapping.is_available = TRUE
           )
         )
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
         AND (
           membership.session_usage_started_at IS NULL
           OR schedule.starts_at >= membership.session_usage_started_at
         )
         AND membership.usage_type = CASE
           WHEN schedule.type = 'group_class' THEN 'group_class'
           ELSE 'personal_training'
         END
         AND (
           schedule.package_id IS NULL
           OR EXISTS (
             SELECT 1
             FROM schedule_packages scheduled_package
             WHERE scheduled_package.id = schedule.package_id
               AND scheduled_package.usage_type = membership.usage_type
           )
         )
         AND (
           schedule.type = 'personal_training'
           OR (
             membership.membership_class_id IS NOT NULL
             AND membership.membership_class_id = schedule.class_id
           )
           OR (
             membership.membership_class_id IS NULL
             AND (
               schedule.class_id IS NOT NULL
               OR schedule.package_id = membership.membership_package_id
             )
           )
         )
         AND NOT (
           schedule.type = 'group_class'
           AND LOWER(COALESCE(customer.gender, '')) <> 'female'
           AND EXISTS (
             SELECT 1
             FROM schedule_classes restricted_class
             WHERE restricted_class.id = schedule.class_id
               AND (
                 LOWER(restricted_class.name) LIKE '%women only%'
                 OR LOWER(restricted_class.name) LIKE '%woman only%'
                 OR LOWER(restricted_class.name) LIKE '%women-only%'
                 OR LOWER(restricted_class.name) LIKE '%woman-only%'
               )
           )
         )
         AND (
           membership.remaining_sessions IS NULL
           OR COALESCE(booked.booked_sessions, 0)
             < membership.remaining_sessions
         )
         AND schedule.capacity > (
           SELECT COUNT(DISTINCT participant.customer_id)
           FROM (
             SELECT booked_member.customer_id
             FROM schedule_members booked_member
             WHERE booked_member.schedule_id = schedule.id
               AND booked_member.removed_at IS NULL
             UNION
             SELECT booked_schedule.customer_id
             FROM schedules booked_schedule
             WHERE booked_schedule.id = schedule.id
               AND booked_schedule.customer_id IS NOT NULL
           ) participant
         )
         AND NOT (
           (
             schedule.type = 'personal_training'
             AND schedule.customer_id IS NOT DISTINCT FROM customer.id
           )
           OR EXISTS (
             SELECT 1
             FROM schedule_members schedule_member
             WHERE schedule_member.schedule_id = schedule.id
               AND schedule_member.customer_id = customer.id
               AND schedule_member.removed_at IS NULL
           )
         )
         AND NOT EXISTS (
           SELECT 1
           FROM schedules booked_schedule
           WHERE booked_schedule.status = 'scheduled'
             AND booked_schedule.deleted_at IS NULL
             AND booked_schedule.starts_at < schedule.ends_at
             AND booked_schedule.ends_at > schedule.starts_at
             AND (
               (
                 booked_schedule.type = 'personal_training'
                 AND booked_schedule.customer_id = customer.id
               )
               OR EXISTS (
                 SELECT 1
                 FROM schedule_members schedule_member
                 WHERE schedule_member.schedule_id = booked_schedule.id
                   AND schedule_member.customer_id = customer.id
                   AND schedule_member.removed_at IS NULL
               )
             )
         )
     )
     SELECT schedule.id,
     CASE
       WHEN schedule.type = 'group_class'
         THEN COALESCE(schedule_class.name, 'Group class')
       ELSE COALESCE(schedule_package.name, 'Personal training')
     END AS title,
       schedule.type,
       candidate.membership_id AS "eligibleMembershipId",
       candidate.package_name AS "eligibleMembershipPackageName",
       CASE
         WHEN candidate.remaining_sessions IS NULL THEN NULL
         ELSE GREATEST(
           candidate.remaining_sessions - candidate.booked_sessions,
           0
         )
       END AS "eligibleMembershipRemainingSessions",
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
     schedule.capacity,
     schedule.capacity - (
       SELECT COUNT(DISTINCT participant.customer_id)
       FROM (
         SELECT booked_member.customer_id
         FROM schedule_members booked_member
         WHERE booked_member.schedule_id = schedule.id
           AND booked_member.removed_at IS NULL
         UNION
         SELECT booked_schedule.customer_id
         FROM schedules booked_schedule
         WHERE booked_schedule.id = schedule.id
           AND booked_schedule.customer_id IS NOT NULL
       ) participant
     )::int AS "availableSlots",
     COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
       COALESCE(schedule_location.name, schedule.location, gym_location.name) AS location
     FROM candidate_schedules candidate
     JOIN schedules schedule ON schedule.id = candidate.id
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     LEFT JOIN schedule_trainers trainer
       ON trainer.id = schedule.trainer_id
     LEFT JOIN schedule_locations schedule_location
       ON schedule_location.id = schedule.location_id
     LEFT JOIN gym_locations gym_location
       ON gym_location.id = schedule.gym_location_id
       AND gym_location.status = 'active'
     ORDER BY schedule.starts_at, schedule.id
     LIMIT 200`,
    [userId],
  );
  const groupedSchedules = new Map();
  for (const row of result.rows) {
    let schedule = groupedSchedules.get(row.id);
    if (!schedule) {
      schedule = {
        id: row.id,
        title: row.title,
        type: row.type,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        capacity: row.capacity,
        availableSlots: row.availableSlots,
        trainerName: row.trainerName,
        location: row.location,
        eligibleMemberships: [],
      };
      groupedSchedules.set(row.id, schedule);
    }
    schedule.eligibleMemberships.push({
      id: row.eligibleMembershipId,
      packageName: row.eligibleMembershipPackageName,
      remainingSessions: row.eligibleMembershipRemainingSessions,
    });
  }
  return [...groupedSchedules.values()].slice(0, 50);
};

const findPortalSchedulePreviewByUserId = async ({
  userId,
  locationId,
  targetType,
  targetId,
}) => {
  const [scheduleResult, customerResult, membershipResult] = await Promise.all([
    pool.query(
      `SELECT schedule.id,
         schedule.title,
         schedule.type,
         schedule.starts_at AS "startsAt",
         schedule.ends_at AS "endsAt",
         schedule.capacity,
         COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
         trainer.id AS "trainerId",
         COALESCE(schedule_location.name, schedule.location, location.name)
           AS location,
         schedule.class_id AS "classId",
         schedule.package_id AS "packageId",
         schedule_package.usage_type AS "packageType",
         schedule_class.name AS "className",
         schedule.capacity - (
           SELECT COUNT(DISTINCT participant.customer_id)::int
           FROM (
             SELECT member.customer_id
             FROM schedule_members member
             WHERE member.schedule_id = schedule.id
               AND member.removed_at IS NULL
             UNION
             SELECT direct.customer_id
             FROM schedules direct
             WHERE direct.id = schedule.id
               AND direct.customer_id IS NOT NULL
           ) participant
         ) AS "availableSlots"
       FROM schedules schedule
       JOIN users creator
         ON creator.id = schedule.created_by
         AND creator.role = 'spv'
         AND creator.gym_location_id = schedule.gym_location_id
         AND creator.is_active = TRUE
       JOIN schedule_trainers trainer
         ON trainer.id = schedule.trainer_id
         AND trainer.gym_location_id = schedule.gym_location_id
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       JOIN gym_locations location
         ON location.id = schedule.gym_location_id
         AND location.status = 'active'
       LEFT JOIN schedule_locations schedule_location
         ON schedule_location.id = schedule.location_id
       LEFT JOIN schedule_packages schedule_package
         ON schedule_package.id = schedule.package_id
       LEFT JOIN schedule_classes schedule_class
         ON schedule_class.id = schedule.class_id
       WHERE schedule.gym_location_id = $1
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
         AND (
           $2 = 'class'
           AND schedule.class_id = $3
           OR $2 = 'package'
           AND schedule.package_id = $3
         )
       ORDER BY schedule.starts_at, schedule.id
       LIMIT 100`,
      [locationId, targetType, targetId],
    ),
    pool.query(
      `SELECT customer.id, customer.gender
       FROM customers customer
       JOIN users account ON account.id = customer.user_id
       WHERE account.id = $1 AND customer.status = 'active'`,
      [userId],
    ),
    findPortalMembershipsByUserId(userId),
  ]);

  if (!customerResult.rowCount) return [];
  const customer = customerResult.rows[0];
  const isWomenOnly = (name) => /\bwom[ae]n[-\s]+only\b/i.test(name || '');
  const eligibleMemberships = membershipResult.filter((membership) => (
    membership.isCurrent
    && membership.locationId === locationId
  ));
  const schedules = scheduleResult.rows
    .filter((schedule) => (
      schedule.availableSlots > 0
      && !(
        schedule.type === 'group_class'
        && String(customer.gender || '').toLowerCase() !== 'female'
        && isWomenOnly(schedule.className)
      )
    ))
    .map((schedule) => ({
      ...schedule,
      eligibleMemberships: eligibleMemberships
        .filter((membership) => (
          schedule.type === membership.usageType
        ))
        .map((membership) => ({
          id: membership.id,
          packageName: membership.packageName,
          remainingSessions: membership.remainingSessions,
        })),
    }));
  return schedules;
};

const bookPortalSchedule = async (userId, scheduleId, membershipId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT customer.id, customer.gender
       FROM customers customer
       WHERE customer.user_id = $1 AND customer.status = 'active'
       FOR UPDATE`,
      [userId],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const customer = customerResult.rows[0];
    const membershipResult = await client.query(
      `SELECT membership.id AS "membershipId",
         membership.gym_location_id AS "locationId",
         membership.membership_class_id AS "classId",
         membership.membership_package_id AS "packageId",
         membership.membership_start AS "membershipStart",
         membership.membership_end AS "membershipEnd",
         membership.session_usage_started_at AS "sessionUsageStartedAt",
         COALESCE(
           membership.session_quota,
           membership_package.session_quota
         ) AS "sessionQuota",
         membership_package.usage_type AS "usageType"
       FROM customer_memberships membership
       JOIN schedule_packages membership_package
         ON membership_package.id = membership.membership_package_id
       WHERE membership.customer_id = $1
         AND (
           $2::uuid IS NULL
           OR membership.id = $2
         )
         AND membership.status = 'active'
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       ORDER BY membership.membership_end DESC,
         membership.created_at DESC,
         membership.id DESC`,
      [customer.id, membershipId],
    );

    const scheduleResult = await client.query(
      `SELECT schedule.id,
         schedule.type,
         schedule.status,
         schedule.deleted_at AS "deletedAt",
         schedule.gym_location_id AS "locationId",
         schedule.class_id AS "classId",
         schedule.package_id AS "packageId",
         schedule.capacity,
         EXISTS (
           SELECT 1
           FROM gym_location_classes class_mapping
           WHERE class_mapping.gym_location_id = schedule.gym_location_id
             AND class_mapping.class_id = schedule.class_id
             AND class_mapping.is_available = TRUE
         ) AS "classAvailable",
         EXISTS (
           SELECT 1
           FROM gym_location_packages package_mapping
           WHERE package_mapping.gym_location_id = schedule.gym_location_id
             AND package_mapping.package_id = schedule.package_id
             AND package_mapping.is_available = TRUE
         ) AS "packageAvailable",
         schedule.starts_at AS "startsAt",
         schedule.ends_at AS "endsAt",
         schedule_class.name AS "className",
         schedule_package.usage_type AS "packageType"
       FROM schedules schedule
       JOIN users slot_creator
         ON slot_creator.id = schedule.created_by
         AND slot_creator.role = 'spv'
         AND slot_creator.gym_location_id = schedule.gym_location_id
         AND slot_creator.is_active = TRUE
       JOIN schedule_trainers slot_trainer
         ON slot_trainer.id = schedule.trainer_id
         AND slot_trainer.gym_location_id = schedule.gym_location_id
         AND slot_trainer.is_active = TRUE
         AND slot_trainer.archived_at IS NULL
       LEFT JOIN schedule_classes schedule_class
         ON schedule_class.id = schedule.class_id
       LEFT JOIN schedule_packages schedule_package
         ON schedule_package.id = schedule.package_id
       WHERE schedule.id = $1
       FOR UPDATE OF schedule`,
      [scheduleId],
    );
    if (!scheduleResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const schedule = scheduleResult.rows[0];
    if (
      !['group_class', 'personal_training'].includes(schedule.type)
      || schedule.status !== 'scheduled'
      || schedule.deletedAt
      || new Date(schedule.startsAt) <= new Date()
      || (schedule.type === 'group_class' && !schedule.classAvailable)
      || (schedule.packageId != null && !schedule.packageAvailable)
    ) {
      await client.query('ROLLBACK');
      return { unavailable: true };
    }

    const scheduleDateResult = await client.query(
      `SELECT ($1::timestamptz AT TIME ZONE 'Asia/Jakarta')::date AS schedule_date`,
      [schedule.startsAt],
    );
    const scheduleDate = scheduleDateResult.rows[0].schedule_date;
    const genderEligible = !(
      schedule.type === 'group_class'
      && String(customer.gender || '').toLowerCase() !== 'female'
      && /\bwom[ae]n[-\s]+only\b/i.test(schedule.className || '')
    );
    const compatibleMemberships = membershipResult.rows.filter((candidate) => (
      candidate.locationId === schedule.locationId
      && candidate.usageType === schedule.type
      && (
        candidate.membershipStart == null
        || candidate.membershipStart <= scheduleDate
      )
      && candidate.membershipEnd >= scheduleDate
      && (
        candidate.sessionUsageStartedAt == null
        || new Date(schedule.startsAt)
          >= new Date(candidate.sessionUsageStartedAt)
      )
    ));
    if (!genderEligible) {
      await client.query('ROLLBACK');
      return { invalidMembership: true };
    }

    const alreadyBooked = await client.query(
      `SELECT 1
       FROM schedules schedule
       WHERE schedule.id = $1 AND schedule.customer_id = $2
       UNION ALL
       SELECT 1
       FROM schedule_members schedule_member
       WHERE schedule_member.schedule_id = $1
         AND schedule_member.customer_id = $2
         AND schedule_member.removed_at IS NULL
       LIMIT 1`,
      [scheduleId, customer.id],
    );
    if (alreadyBooked.rowCount) {
      await client.query('ROLLBACK');
      return { alreadyBooked: true };
    }

    const conflictResult = await client.query(
      `SELECT 1
       FROM schedules booked_schedule
       WHERE booked_schedule.status = 'scheduled'
         AND booked_schedule.deleted_at IS NULL
         AND booked_schedule.starts_at < $2
         AND booked_schedule.ends_at > $3
         AND (
           (
             booked_schedule.type = 'personal_training'
             AND booked_schedule.customer_id = $1
           )
           OR EXISTS (
             SELECT 1
             FROM schedule_members schedule_member
             WHERE schedule_member.schedule_id = booked_schedule.id
               AND schedule_member.customer_id = $1
               AND schedule_member.removed_at IS NULL
           )
         )
       LIMIT 1`,
      [customer.id, schedule.endsAt, schedule.startsAt],
    );
    if (conflictResult.rowCount) {
      await client.query('ROLLBACK');
      return { timeConflict: true };
    }

    const capacityResult = await client.query(
      `SELECT COUNT(DISTINCT participant.customer_id)::int AS count
       FROM (
         SELECT schedule_member.customer_id
         FROM schedule_members schedule_member
         WHERE schedule_member.schedule_id = $1
           AND schedule_member.removed_at IS NULL
         UNION
         SELECT schedule.customer_id
         FROM schedules schedule
         WHERE schedule.id = $1
           AND schedule.customer_id IS NOT NULL
       ) participant`,
      [scheduleId],
    );
    if (capacityResult.rows[0].count >= schedule.capacity) {
      await client.query('ROLLBACK');
      return { capacityExceeded: true };
    }

    let membership = null;
    for (const candidate of compatibleMemberships) {
      const remainingSessions = await getRemainingSessionsForMembership(
        client,
        candidate.membershipId,
      );
      if (remainingSessions === null) {
        membership = candidate;
        break;
      }
      const bookedResult = await client.query(
        `SELECT COUNT(DISTINCT schedule.id)::int AS count
         FROM schedules schedule
         JOIN schedule_members own_booking
           ON own_booking.schedule_id = schedule.id
           AND own_booking.customer_id = $2
           AND own_booking.membership_id = $3
           AND own_booking.removed_at IS NULL
         JOIN customer_memberships membership_start
           ON membership_start.id = $3
         JOIN schedule_packages membership_package
           ON membership_package.id = membership_start.membership_package_id
         WHERE schedule.status = 'scheduled'
           AND schedule.deleted_at IS NULL
           AND schedule.starts_at > NOW()
           AND schedule.id <> $4
           AND schedule.gym_location_id = $1
           AND schedule.type = membership_package.usage_type
           AND (
             membership_start.membership_start IS NULL
             OR membership_start.membership_start
               <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership_start.membership_end
             >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
           AND (
             membership_start.session_usage_started_at IS NULL
             OR schedule.starts_at
               >= membership_start.session_usage_started_at
           )
           AND (
             schedule.type = 'personal_training'
             OR membership_start.membership_class_id IS NULL
             OR membership_start.membership_class_id = schedule.class_id
           )
           AND (
             schedule.package_id IS NULL
             OR EXISTS (
               SELECT 1
               FROM schedule_packages scheduled_package
               WHERE scheduled_package.id = schedule.package_id
                 AND scheduled_package.usage_type = membership_package.usage_type
             )
           )`,
        [
          candidate.locationId,
          customer.id,
          candidate.membershipId,
          scheduleId,
        ],
      );
      if (bookedResult.rows[0].count < remainingSessions) {
        membership = candidate;
        break;
      }
    }

    let createdNewMembership = false;
    if (!membership) {
      const packageResult = await client.query(
        `SELECT package.id, package.usage_type
         FROM gym_location_packages mapping
         JOIN schedule_packages package
           ON package.id = mapping.package_id
           AND package.archived_at IS NULL
         WHERE mapping.gym_location_id = $1
           AND mapping.is_available = TRUE
           AND package.usage_type = $2
           AND COALESCE(package.session_quota, 0) = 1
         ORDER BY package.name, package.id
         LIMIT 1`,
        [schedule.locationId, schedule.type],
      );
      const selectedPackageId = packageResult.rows[0]?.id
        || schedule.packageId;
      if (!selectedPackageId) {
        await client.query('ROLLBACK');
        return { invalidMembership: true };
      }
      const newMembership = await client.query(
        `INSERT INTO customer_memberships (
           customer_id, gym_location_id, membership_package_id,
           membership_class_id, membership_start, membership_end,
           session_quota, status, created_by, session_usage_started_at
         )
         VALUES ($1, $2, $3, $4, (NOW() AT TIME ZONE 'Asia/Jakarta')::date,
           ((NOW() AT TIME ZONE 'Asia/Jakarta')::date + INTERVAL '1 year')::date,
           1, 'active', $5, NOW())
         RETURNING id`,
        [
          customer.id,
          schedule.locationId,
          selectedPackageId,
          schedule.classId,
          userId,
        ],
      );
      membership = {
        membershipId: newMembership.rows[0].id,
        locationId: schedule.locationId,
      };
      createdNewMembership = true;
    }

    const insertResult = await client.query(
      `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
       DO NOTHING`,
      [scheduleId, customer.id, membership.membershipId],
    );
    if (!insertResult.rowCount) {
      await client.query('ROLLBACK');
      return { alreadyBooked: true };
    }
    await client.query('COMMIT');
    return { booked: true, createdNewMembership };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const cancelPortalSchedule = async (userId, scheduleId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT customer.id
       FROM customers customer
       WHERE customer.user_id = $1 AND customer.status = 'active'
       FOR UPDATE`,
      [userId],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const result = await client.query(
      `UPDATE schedule_members schedule_member
       SET removed_at = NOW()
       FROM schedules schedule
       WHERE schedule_member.schedule_id = schedule.id
         AND schedule_member.schedule_id = $1
         AND schedule_member.customer_id = $2
         AND schedule_member.removed_at IS NULL
         AND schedule.type IN ('group_class', 'personal_training')
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
       RETURNING schedule_member.schedule_id`,
      [scheduleId, customerResult.rows[0].id],
    );
    const assignedScheduleResult = await client.query(
      `UPDATE schedules
       SET customer_id = NULL, updated_at = NOW()
       WHERE id = $1
         AND customer_id = $2
         AND type IN ('group_class', 'personal_training')
         AND status = 'scheduled'
         AND deleted_at IS NULL
         AND starts_at > NOW()
       RETURNING id`,
      [scheduleId, customerResult.rows[0].id],
    );
    if (!result.rowCount && !assignedScheduleResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    await client.query('COMMIT');
    return { cancelled: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const findPortalAttendancesByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT attendance.id,
       attendance.status,
       COALESCE(attendance.checked_in_at, attendance.created_at) AS "visitAt",
       CASE
         WHEN schedule.id IS NULL THEN NULL
         WHEN schedule.type = 'group_class'
           THEN COALESCE(schedule_class.name, 'Group class')
         ELSE COALESCE(schedule_package.name, 'Personal training')
       END AS "scheduleTitle",
       schedule.starts_at AS "scheduleStartsAt",
       schedule.ends_at AS "scheduleEndsAt"
     FROM attendances attendance
     JOIN customers customer
       ON customer.id = attendance.customer_id
       AND customer.user_id = $1
       AND customer.status = 'active'
     JOIN schedules schedule ON schedule.id = attendance.schedule_id
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     ORDER BY COALESCE(attendance.checked_in_at, attendance.created_at) DESC
     LIMIT 100`,
    [userId],
  );
  return result.rows;
};

const findPortalRemindersByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT reminder.id,
       reminder.type,
       reminder.channel,
       reminder.message,
       reminder.status,
       reminder.sent_at AS "sentAt",
       reminder.responded_at AS "respondedAt",
       CASE
         WHEN schedule.id IS NULL THEN NULL
         WHEN schedule.type = 'group_class'
           THEN COALESCE(schedule_class.name, 'Group class')
         ELSE COALESCE(schedule_package.name, 'Personal training')
       END AS "scheduleTitle",
       schedule.starts_at AS "scheduleStartsAt"
     FROM reminders reminder
     JOIN customers customer
       ON customer.id = reminder.customer_id
       AND customer.user_id = $1
       AND customer.status = 'active'
     LEFT JOIN schedules schedule ON schedule.id = reminder.schedule_id
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     LEFT JOIN schedule_packages schedule_package
       ON schedule_package.id = schedule.package_id
     WHERE reminder.sent_at IS NOT NULL
       AND reminder.status IN ('sent', 'responded', 'no_response')
     ORDER BY reminder.sent_at DESC, reminder.created_at DESC
     LIMIT 100`,
    [userId],
  );
  return result.rows;
};

const CustomerPortalRepositories = {
  getHmacKeyPolicy,
  issuePortalLinkCode,
  claimPortalLinkCode,
  findPortalCustomerByUserId,
  findMembershipOptionsByLocationId,
  updatePortalMembershipContactPermission,
  createMembershipRequest,
  findPendingMembershipRequestsByLocationId,
  processMembershipRequest,
  cancelMembershipRequest,
  findPortalMembershipsByUserId,
  findPortalDashboardByUserId,
  findPortalSchedulesByUserId,
  findAvailablePortalSchedulesByUserId,
  findPortalSchedulePreviewByUserId,
  bookPortalSchedule,
  cancelPortalSchedule,
  findPortalAttendancesByUserId,
  findPortalRemindersByUserId,
};

export default CustomerPortalRepositories;
