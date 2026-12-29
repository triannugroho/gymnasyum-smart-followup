import pool from '../../../config/database.js';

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

const eligibleScheduleConditions = `
  schedule.status = 'scheduled'
  AND schedule.deleted_at IS NULL
  AND schedule.ends_at >= NOW()
  AND (
    (
      schedule.type = 'personal_training'
      AND (
        schedule.customer_id = customer.id
        OR EXISTS (
          SELECT 1
          FROM schedule_members schedule_member
          WHERE schedule_member.schedule_id = schedule.id
            AND schedule_member.customer_id = customer.id
            AND schedule_member.removed_at IS NULL
        )
      )
    )
    OR (
      schedule.type = 'group_class'
      AND EXISTS (
        SELECT 1
        FROM schedule_members schedule_member
        WHERE schedule_member.schedule_id = schedule.id
          AND schedule_member.customer_id = customer.id
          AND schedule_member.removed_at IS NULL
      )
    )
  )
  AND EXISTS (
    SELECT 1
    FROM customer_memberships membership
    LEFT JOIN schedule_packages membership_package
      ON membership_package.id = membership.membership_package_id
    WHERE membership.customer_id = customer.id
      AND ${activeMembershipConditions}
      AND (
        (
          schedule.type = 'group_class'
          AND membership.membership_class_id = schedule.class_id
        )
        OR (
          schedule.type = 'personal_training'
          AND membership_package.usage_type = 'personal_training'
        )
      )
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

const findPortalMembershipsByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT membership.id,
       COALESCE(
         membership_package.name,
         membership.package_name_snapshot
       ) AS "packageName",
       membership_class.name AS "className",
       membership.membership_start::text AS "membershipStart",
       membership.membership_end::text AS "membershipEnd",
       membership.status,
       (${activeMembershipConditions}) AS "isCurrent"
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     LEFT JOIN schedule_classes membership_class
       ON membership_class.id = membership.membership_class_id
     WHERE customer.user_id = $1
       AND customer.status = 'active'
     ORDER BY membership.membership_end DESC, membership.created_at DESC`,
    [userId],
  );
  return result.rows;
};

const findPortalDashboardByUserId = async (userId) => {
  const result = await pool.query(
    `WITH linked_customer AS (
       SELECT customer.id
       FROM customers customer
       WHERE customer.user_id = $1
         AND customer.status = 'active'
     )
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
         FROM schedules schedule
         JOIN linked_customer customer ON TRUE
         WHERE ${eligibleScheduleConditions}
       ) AS "upcomingScheduleCount",
       (
         SELECT COUNT(attendance.id)::int
         FROM attendances attendance
         JOIN linked_customer customer
           ON customer.id = attendance.customer_id
         WHERE attendance.status IN ('present', 'late')
       ) AS "totalVisits",
       (
         SELECT MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
         FROM attendances attendance
         JOIN linked_customer customer
           ON customer.id = attendance.customer_id
         WHERE attendance.status IN ('present', 'late')
       ) AS "lastVisitAt"
     FROM linked_customer
     LIMIT 1`,
    [userId],
  );
  return result.rows[0] || null;
};

const findPortalSchedulesByUserId = async (userId) => {
  const result = await pool.query(
    `SELECT schedule.id,
       CASE
         WHEN schedule.type = 'group_class'
           THEN COALESCE(schedule_class.name, 'Group class')
         ELSE COALESCE(schedule_package.name, 'Personal training')
       END AS title,
       schedule.type,
       schedule.starts_at AS "startsAt",
       schedule.ends_at AS "endsAt",
       COALESCE(trainer.name, schedule.trainer_name) AS "trainerName",
       COALESCE(schedule_location.name, schedule.location) AS location
     FROM schedules schedule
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
     WHERE ${eligibleScheduleConditions}
     ORDER BY schedule.starts_at ASC`,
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
  findPortalMembershipsByUserId,
  findPortalDashboardByUserId,
  findPortalSchedulesByUserId,
  findPortalAttendancesByUserId,
  findPortalRemindersByUserId,
};

export default CustomerPortalRepositories;
