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
         AND EXISTS (
           SELECT 1
           FROM schedule_members schedule_member
           WHERE schedule_member.schedule_id = schedule.id
             AND schedule_member.customer_id = membership.customer_id
             AND schedule_member.membership_id = membership.id
         )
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
    membershipId,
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
         schedule_member.membership_id,
         schedule.class_id,
         schedule.package_id,
         schedule_package.usage_type AS package_type,
         class.name AS class_name
       FROM schedules schedule
       JOIN schedule_members schedule_member
         ON schedule_member.schedule_id = schedule.id
         AND schedule_member.customer_id = $1
         AND schedule_member.membership_id = $11
         AND schedule_member.removed_at IS NULL
       LEFT JOIN schedule_packages schedule_package
         ON schedule_package.id = schedule.package_id
       LEFT JOIN schedule_classes class
         ON class.id = schedule.class_id
       WHERE schedule.gym_location_id = $2
         AND schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.starts_at > NOW()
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
      membershipId,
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

const allocateFutureBookingsForMembership = async (
  client,
  {
    customerId,
    locationId,
    membershipId,
    packageType,
    membershipClassId,
    membershipStart,
    membershipEnd,
    sessionUsageStartedAt,
    gender,
    remainingSessions,
  },
) => {
  const maximumAutomaticBookings = remainingSessions == null
    ? 12
    : Math.max(0, Number(remainingSessions));
  if (!maximumAutomaticBookings) return 0;

  const candidateResult = await client.query(
    `SELECT schedule.id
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
     LEFT JOIN schedule_packages scheduled_package
       ON scheduled_package.id = schedule.package_id
     LEFT JOIN schedule_classes class
       ON class.id = schedule.class_id
     WHERE schedule.gym_location_id = $2
       AND schedule.type = $3
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND (
         $4::date IS NULL
         OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $4
       )
       AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $5
       AND (
         $6::timestamptz IS NULL
         OR schedule.starts_at >= $6
       )
       AND (
         schedule.package_id IS NULL
         OR (
           scheduled_package.usage_type = $3
           AND scheduled_package.archived_at IS NULL
           AND EXISTS (
             SELECT 1
             FROM gym_location_packages package_mapping
             WHERE package_mapping.gym_location_id = schedule.gym_location_id
               AND package_mapping.package_id = schedule.package_id
               AND package_mapping.is_available = TRUE
           )
         )
       )
       AND (
         $3 <> 'group_class'
         OR EXISTS (
           SELECT 1
           FROM gym_location_classes class_mapping
           WHERE class_mapping.gym_location_id = schedule.gym_location_id
             AND class_mapping.class_id = schedule.class_id
             AND class_mapping.is_available = TRUE
         )
       )
       AND (
         $3 <> 'group_class'
         OR (
           ($7::uuid IS NOT NULL AND schedule.class_id = $7)
           OR ($7::uuid IS NULL AND schedule.class_id IS NOT NULL)
         )
       )
       AND (
         $3 <> 'group_class'
         OR LOWER(COALESCE($8, '')) = 'female'
         OR (
           LOWER(COALESCE(class.name, '')) NOT LIKE '%women only%'
           AND LOWER(COALESCE(class.name, '')) NOT LIKE '%woman only%'
           AND LOWER(COALESCE(class.name, '')) NOT LIKE '%women-only%'
           AND LOWER(COALESCE(class.name, '')) NOT LIKE '%woman-only%'
         )
       )
       AND schedule.capacity > (
         SELECT COUNT(DISTINCT participant.customer_id)
         FROM (
           SELECT schedule_member.customer_id
           FROM schedule_members schedule_member
           WHERE schedule_member.schedule_id = schedule.id
             AND schedule_member.removed_at IS NULL
           UNION
           SELECT assigned_schedule.customer_id
           FROM schedules assigned_schedule
           WHERE assigned_schedule.id = schedule.id
             AND assigned_schedule.customer_id IS NOT NULL
         ) participant
       )
       AND schedule.customer_id IS DISTINCT FROM $1
       AND NOT EXISTS (
           SELECT 1
           FROM schedule_members own_booking
           WHERE own_booking.schedule_id = schedule.id
             AND own_booking.customer_id = $1
             AND own_booking.removed_at IS NULL
       )
       AND NOT EXISTS (
         SELECT 1
         FROM schedules booked_schedule
         WHERE booked_schedule.status = 'scheduled'
           AND booked_schedule.deleted_at IS NULL
           AND booked_schedule.starts_at > NOW()
           AND booked_schedule.starts_at < schedule.ends_at
           AND booked_schedule.ends_at > schedule.starts_at
           AND (
             booked_schedule.customer_id = $1
             OR EXISTS (
               SELECT 1
               FROM schedule_members own_booking
               WHERE own_booking.schedule_id = booked_schedule.id
                 AND own_booking.customer_id = $1
                 AND own_booking.removed_at IS NULL
             )
           )
       )
       AND NOT EXISTS (
         SELECT 1
         FROM schedules same_day_schedule
         WHERE same_day_schedule.status = 'scheduled'
           AND same_day_schedule.deleted_at IS NULL
           AND (same_day_schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
             = (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
           AND (
             same_day_schedule.customer_id = $1
             OR EXISTS (
               SELECT 1
               FROM schedule_members own_booking
               WHERE own_booking.schedule_id = same_day_schedule.id
                 AND own_booking.customer_id = $1
                 AND own_booking.removed_at IS NULL
             )
           )
       )
       AND NOT EXISTS (
         SELECT 1
         FROM schedules trainer_conflict
         WHERE trainer_conflict.trainer_id = schedule.trainer_id
           AND trainer_conflict.id <> schedule.id
           AND trainer_conflict.status = 'scheduled'
           AND trainer_conflict.deleted_at IS NULL
           AND trainer_conflict.starts_at < schedule.ends_at
           AND trainer_conflict.ends_at > schedule.starts_at
       )
     ORDER BY schedule.starts_at, schedule.id
     FOR UPDATE OF schedule`,
    [
      customerId,
      locationId,
      packageType,
      membershipStart,
      membershipEnd,
      sessionUsageStartedAt,
      membershipClassId,
      gender,
    ],
  );
  const existingResult = await client.query(
    `SELECT COUNT(DISTINCT schedule.id)::int AS count
     FROM schedules schedule
    JOIN schedule_members schedule_member
      ON schedule_member.schedule_id = schedule.id
      AND schedule_member.customer_id = $1
      AND schedule_member.membership_id = $4
      AND schedule_member.removed_at IS NULL
     WHERE schedule.gym_location_id = $2
       AND schedule.status = 'scheduled'
       AND schedule.deleted_at IS NULL
       AND schedule.starts_at > NOW()
       AND schedule.type = $3
       AND (
         schedule.package_id IS NULL
         OR EXISTS (
           SELECT 1
           FROM schedule_packages scheduled_package
           WHERE scheduled_package.id = schedule.package_id
             AND scheduled_package.usage_type = $3
         )
       )`,
    [customerId, locationId, packageType, membershipId],
  );
  let allocated = 0;
  const existingCount = Number(existingResult.rows[0].count);
  for (const candidate of candidateResult.rows) {
    if (existingCount + allocated >= maximumAutomaticBookings) break;
    const insertResult = await client.query(
      `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
       DO UPDATE SET membership_id = EXCLUDED.membership_id
       WHERE schedule_members.membership_id IS DISTINCT FROM EXCLUDED.membership_id
       RETURNING schedule_id`,
      [candidate.id, customerId, membershipId],
    );
    if (!insertResult.rowCount) continue;
    await ReminderSchedulerService.reconcileScheduleReminders(
      client,
      candidate.id,
    );
    allocated += 1;
  }

  if (existingCount + allocated < maximumAutomaticBookings) {
    throw new Error(
      `Only ${existingCount + allocated} of ${maximumAutomaticBookings} membership sessions could be allocated from SPV schedules.`,
    );
  }
  return allocated;
};

export {
  allocateFutureBookingsForMembership,
  getRemainingSessionsForMembership,
  reconcileFutureBookingsForMembership,
};
