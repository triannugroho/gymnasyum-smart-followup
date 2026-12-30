import pool from '../../../config/database.js';
import {
  getRemainingSessionsForMembership,
  reconcileFutureBookingsForMembership,
} from './membership-schedule-reconciler.js';

const activeMembershipConditions = `
  membership.status = 'active'
  AND (
    membership.membership_start IS NULL
    OR membership.membership_start
      <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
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
      membership.membership_start,
      membership.membership_end,
      membership.created_at,
      membership_package.usage_type,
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
    JOIN schedule_packages membership_package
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
        schedule.customer_id = customer.id
        OR EXISTS (
          SELECT 1
          FROM schedule_members schedule_member
          WHERE schedule_member.schedule_id = schedule.id
            AND schedule_member.customer_id = customer.id
            AND schedule_member.removed_at IS NULL
        )
        OR EXISTS (
          SELECT 1
          FROM attendances attendance
          WHERE attendance.schedule_id = schedule.id
            AND attendance.customer_id = customer.id
        )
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
    SELECT id, starts_at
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

const findMembershipOptionsByLocationId = async (locationId) => {
  const locationResult = await pool.query(
    `SELECT id AS "locationId", name AS "locationName"
     FROM gym_locations
     WHERE id = $1 AND status = 'active'`,
    [locationId],
  );
  if (!locationResult.rowCount) return null;

  const [packageResult, trainerResult] = await Promise.all([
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
      `SELECT trainer.id, trainer.name, trainer.specialization
       FROM gym_location_trainers mapping
       JOIN schedule_trainers trainer
         ON trainer.id = mapping.trainer_id
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       WHERE mapping.gym_location_id = $1
         AND mapping.is_available = TRUE
       ORDER BY trainer.name, trainer.id`,
      [locationId],
    ),
  ]);
  return {
    ...locationResult.rows[0],
    packages: packageResult.rows.map((row) => ({
      id: row.packageId,
      name: row.packageName,
      usageType: row.usageType,
      sessionQuota: row.sessionQuota,
    })),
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
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT id
       FROM customers
       WHERE user_id = $1 AND status = 'active'`,
      [userId],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { customerNotFound: true };
    }

    const optionResult = await client.query(
      `SELECT location.id, package.id AS package_id,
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
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       WHERE location.id = $1
         AND location.status = 'active'
         AND package.id = $2
         AND trainer.id = $3`,
      [locationId, packageId, trainerId],
    );
    if (!optionResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidOption: true };
    }

    const pendingResult = await client.query(
      `SELECT id
       FROM customer_membership_requests
       WHERE customer_id = $1 AND status = 'pending'
       LIMIT 1`,
      [customerResult.rows[0].id],
    );
    if (pendingResult.rowCount) {
      await client.query('ROLLBACK');
      return { pendingRequestExists: true };
    }

    const requestResult = await client.query(
      `INSERT INTO customer_membership_requests
         (customer_id, gym_location_id, package_id, trainer_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, customer_id AS "customerId",
         gym_location_id AS "locationId", package_id AS "packageId",
         trainer_id AS "trainerId", status, created_at AS "createdAt"`,
      [customerResult.rows[0].id, locationId, packageId, trainerId],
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
    if (error.code === '23505') return { pendingRequestExists: true };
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
       package.name AS "packageName",
       package.usage_type AS "usageType",
       trainer.name AS "trainerName",
       trainer.specialization AS "trainerSpecialization",
       location.name AS "locationName",
       request.created_at AS "createdAt"
     FROM customer_membership_requests request
     JOIN customers customer ON customer.id = request.customer_id
     JOIN schedule_packages package ON package.id = request.package_id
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
         request.status,
         customer.status AS "customerStatus",
         customer.gender
       FROM customer_membership_requests request
       JOIN customers customer ON customer.id = request.customer_id
       WHERE request.id = $1 AND request.gym_location_id = $2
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
         WHERE id = $1 AND gym_location_id = $2 AND status = 'pending'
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
      `SELECT package.session_quota, package.usage_type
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
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       WHERE location.id = $1
         AND location.status = 'active'
         AND package.id = $2
         AND trainer.id = $3
       FOR SHARE OF location, package_mapping, package,
         trainer_mapping, trainer`,
      [request.locationId, request.packageId, request.trainerId],
    );
    if (!optionResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidOption: true };
    }

    await client.query(
      `UPDATE customer_memberships
       SET status = 'inactive', updated_at = NOW()
       WHERE customer_id = $1
         AND gym_location_id = $2
         AND status = 'active'`,
      [request.customerId, request.locationId],
    );

    const membershipResult = await client.query(
      `WITH approval_date AS (
         SELECT (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
           AS start_date
       )
       INSERT INTO customer_memberships (
         customer_id, gym_location_id, membership_package_id,
         membership_class_id, trainer_id, membership_start,
         membership_end, session_quota, contact_permission, status,
         created_by
       )
       SELECT $1, $2, $3, NULL, $4, approval_date.start_date,
         (approval_date.start_date + INTERVAL '1 year')::date,
         $5, FALSE, 'active', $6
       FROM approval_date
       RETURNING id,
         membership_start::text AS "membershipStart",
         membership_end::text AS "membershipEnd"`,
      [
        request.customerId,
        request.locationId,
        request.packageId,
        request.trainerId,
        optionResult.rows[0].session_quota,
        supervisorId,
      ],
    );

    const membership = membershipResult.rows[0];
    const remainingSessions = await getRemainingSessionsForMembership(
      client,
      membership.id,
    );
    await reconcileFutureBookingsForMembership(client, {
      customerId: request.customerId,
      locationId: request.locationId,
      packageId: request.packageId,
      packageType: optionResult.rows[0].usage_type,
      membershipClassId: null,
      membershipStart: membership.membershipStart,
      membershipEnd: membership.membershipEnd,
      gender: request.gender,
      remainingSessions,
    });

    const approved = await client.query(
      `UPDATE customer_membership_requests
       SET status = 'approved', updated_at = NOW()
       WHERE id = $1 AND gym_location_id = $2 AND status = 'pending'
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
       COALESCE(
         membership_package.name,
         membership.package_name_snapshot
       ) AS "packageName",
       membership_package.usage_type AS "usageType",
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
       (${activeMembershipConditions}) AS "isCurrent"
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
         FROM customer_memberships membership
         JOIN linked_customer customer
           ON customer.id = membership.customer_id
         WHERE ${activeMembershipConditions}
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
         SELECT jsonb_build_object(
           'id', request.id,
           'status', request.status,
           'createdAt', request.created_at,
           'locationId', location.id,
           'locationName', location.name,
           'packageId', package.id,
           'packageName', package.name,
           'usageType', package.usage_type,
           'trainerId', trainer.id,
           'trainerName', trainer.name,
           'trainerSpecialization', trainer.specialization
         )
         FROM customer_membership_requests request
         JOIN gym_locations location ON location.id = request.gym_location_id
         JOIN schedule_packages package ON package.id = request.package_id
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
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
       COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
       COALESCE(schedule_location.name, schedule.location, gym_location.name) AS location
     FROM capped_schedules capped_schedule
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
  findPortalAttendancesByUserId,
  findPortalRemindersByUserId,
};

export default CustomerPortalRepositories;
