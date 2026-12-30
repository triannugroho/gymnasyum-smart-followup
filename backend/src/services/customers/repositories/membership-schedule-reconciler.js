import ReminderSchedulerService from '../../reminders/services/reminder-scheduler-service.js';

const getRemainingSessionsForMembership = async (client, membershipId) => {
  const result = await client.query(
    `SELECT CASE
       WHEN COALESCE(
         membership.session_quota,
         membership_package.session_quota
       ) IS NULL THEN NULL
       ELSE GREATEST(
         COALESCE(
           membership.session_quota,
           membership_package.session_quota
         ) - usage.used_sessions,
         0
       )
     END AS remaining_sessions
     FROM customer_memberships membership
     JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     CROSS JOIN LATERAL (
       SELECT COUNT(DISTINCT attendance.id)::int AS used_sessions
       FROM attendances attendance
       JOIN schedules schedule
         ON schedule.id = attendance.schedule_id
       WHERE attendance.customer_id = membership.customer_id
         AND attendance.status IN ('present', 'late')
         AND schedule.gym_location_id = membership.gym_location_id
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
         AND (
           (
             schedule.type = 'group_class'
             AND membership_package.usage_type = 'group_class'
             AND (
               membership.membership_class_id IS NULL
               OR membership.membership_class_id = schedule.class_id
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
             FROM schedule_packages attended_package
             WHERE attended_package.id = schedule.package_id
               AND attended_package.usage_type = membership_package.usage_type
           )
         )
     ) usage
     WHERE membership.id = $1`,
    [membershipId],
  );
  if (!result.rowCount) {
    throw new Error('Could not resolve the activated membership quota.');
  }
  return result.rows[0].remaining_sessions == null
    ? null
    : Number(result.rows[0].remaining_sessions);
};

const reconcileFutureBookingsForMembership = async (
  client,
  {
    customerId,
    locationId,
    packageId,
    packageType,
    membershipClassId,
    membershipStart,
    membershipEnd,
    sessionUsageStartedAt,
    gender,
    remainingSessions,
  },
) => {
  const bookingsResult = await client.query(
    `WITH existing_bookings AS (
       SELECT DISTINCT schedule.id,
         schedule.starts_at,
         schedule.type,
         schedule.customer_id,
         schedule.class_id,
         schedule.package_id,
         schedule_package.usage_type AS package_type,
         class.name AS class_name
       FROM schedules schedule
       LEFT JOIN schedule_members schedule_member
         ON schedule_member.schedule_id = schedule.id
         AND schedule_member.customer_id = $1
         AND schedule_member.removed_at IS NULL
       LEFT JOIN schedule_packages schedule_package
         ON schedule_package.id = schedule.package_id
       LEFT JOIN schedule_classes class
         ON class.id = schedule.class_id
       WHERE schedule.gym_location_id = $2
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
         AND (
           schedule.customer_id = $1
           OR schedule_member.customer_id = $1
         )
     ),
     eligible_bookings AS (
       SELECT id, starts_at
       FROM existing_bookings booking
       WHERE booking.type = $3
         AND (
           booking.package_id IS NULL
           OR booking.package_type = $3
         )
         AND (
           $3 <> 'personal_training'
           OR booking.package_id IS NULL
           OR booking.package_id = $4
         )
         AND (
           $3 <> 'group_class'
           OR (
             ($9::uuid IS NOT NULL AND booking.class_id = $9)
             OR (
               $9::uuid IS NULL
               AND (
                 booking.class_id IS NOT NULL
                 OR booking.package_id = $4
               )
             )
           )
         )
         AND (
           $3 <> 'group_class'
           OR LOWER(COALESCE($7, '')) = 'female'
           OR (
             LOWER(COALESCE(booking.class_name, '')) NOT LIKE '%women only%'
             AND LOWER(COALESCE(booking.class_name, '')) NOT LIKE '%woman only%'
             AND LOWER(COALESCE(booking.class_name, '')) NOT LIKE '%women-only%'
             AND LOWER(COALESCE(booking.class_name, '')) NOT LIKE '%woman-only%'
           )
         )
         AND (
           $5::date IS NULL
           OR (booking.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $5
         )
         AND (booking.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $6
         AND (
           $10::timestamptz IS NULL
           OR booking.starts_at >= $10
         )
     ),
     ranked_eligible_bookings AS (
       SELECT id,
         ROW_NUMBER() OVER (ORDER BY starts_at, id) AS booking_rank
       FROM eligible_bookings
     )
     SELECT booking.id, booking.type
     FROM existing_bookings booking
     LEFT JOIN ranked_eligible_bookings eligible
       ON eligible.id = booking.id
     WHERE eligible.id IS NULL
       OR (
         $8::integer IS NOT NULL
         AND eligible.booking_rank > $8
       )
     ORDER BY booking.starts_at, booking.id`,
    [
      customerId,
      locationId,
      packageType,
      packageId,
      membershipStart,
      membershipEnd,
      gender,
      remainingSessions,
      membershipClassId,
      sessionUsageStartedAt,
    ],
  );
  const bookingIds = bookingsResult.rows.map(({ id }) => id);
  if (!bookingIds.length) return 0;

  await client.query(
    `UPDATE schedule_members
     SET removed_at = NOW()
     WHERE customer_id = $1
       AND schedule_id = ANY($2::uuid[])
       AND removed_at IS NULL`,
    [customerId, bookingIds],
  );
  const detachedSchedules = await client.query(
    `UPDATE schedules schedule
     SET customer_id = NULL,
         status = CASE
           WHEN schedule.type = 'personal_training'
             AND NOT EXISTS (
               SELECT 1
               FROM schedule_members member
               WHERE member.schedule_id = schedule.id
                 AND member.removed_at IS NULL
             )
           THEN 'cancelled'
           ELSE schedule.status
         END,
         updated_at = NOW()
     WHERE schedule.id = ANY($2::uuid[])
       AND schedule.customer_id = $1
     RETURNING schedule.id, schedule.status`,
    [customerId, bookingIds],
  );
  for (const schedule of detachedSchedules.rows) {
    if (schedule.status === 'cancelled') {
      await ReminderSchedulerService.reconcileScheduleReminders(
        client,
        schedule.id,
      );
    }
  }
  return bookingIds.length;
};

export {
  getRemainingSessionsForMembership,
  reconcileFutureBookingsForMembership,
};
