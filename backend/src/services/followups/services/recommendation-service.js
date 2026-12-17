const confirmedWhatsAppResults = [
  'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.',
  'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [Promo]',
  'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [Reminder]',
  'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [purpose=promo]',
  'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [purpose=return_visit]',
];
const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';

const generateRecommendationsForLocation = async (
  client,
  customerIds,
  locationId,
) => {
  await client.query(
    `WITH visit_summary AS (
       SELECT attendance.customer_id,
         MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
           FILTER (WHERE attendance.status IN ('present', 'late')) AS last_visit,
         COUNT(attendance.id) FILTER (
           WHERE attendance.status IN ('present', 'late')
             AND COALESCE(attendance.checked_in_at, attendance.created_at)
               >= NOW() - INTERVAL '30 days'
         )::int AS visits_last_30_days
       FROM attendances attendance
       JOIN schedules attendance_schedule
         ON attendance_schedule.id = attendance.schedule_id
         AND attendance_schedule.gym_location_id = $4
       GROUP BY attendance.customer_id
     ),
     no_response_summary AS (
       SELECT reminder.customer_id, COUNT(*)::int AS no_response_count
       FROM reminders reminder
       WHERE reminder.gym_location_id = $4
         AND reminder.status = 'no_response'
       GROUP BY reminder.customer_id
     ),
     customer_activity AS (
       SELECT customer.id AS customer_id,
         membership.gym_location_id,
         membership.pic_id,
         membership.membership_end,
         visit_summary.last_visit,
         COALESCE(visit_summary.visits_last_30_days, 0) AS visits_last_30_days,
         COALESCE(no_response_summary.no_response_count, 0) AS no_response_count,
         (
           SELECT MIN(schedule.starts_at)
           FROM schedules schedule
           LEFT JOIN schedule_members member
             ON member.schedule_id = schedule.id
             AND member.removed_at IS NULL
           WHERE schedule.gym_location_id = $4
             AND schedule.deleted_at IS NULL
             AND schedule.status = 'scheduled'
             AND schedule.starts_at > NOW()
             AND (
               member.customer_id = customer.id
               OR (
                 schedule.type = 'personal_training'
                 AND schedule.customer_id = customer.id
               )
             )
         ) AS next_schedule_at
       FROM customers customer
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = $4
         AND membership.status = 'active'
       LEFT JOIN visit_summary ON visit_summary.customer_id = customer.id
       LEFT JOIN no_response_summary
         ON no_response_summary.customer_id = customer.id
       WHERE customer.status = 'active'
         AND ($1::uuid[] IS NULL OR customer.id = ANY($1::uuid[]))
     ),
     signals AS (
       SELECT customer_activity.*,
         CASE
           WHEN membership_end < CURRENT_DATE
             OR membership_end <= CURRENT_DATE + 3
             OR last_visit <= NOW() - INTERVAL '30 days'
             OR no_response_count >= 2
             THEN 'high'
           WHEN membership_end <= CURRENT_DATE + 14
             OR last_visit <= NOW() - INTERVAL '14 days'
             OR no_response_count = 1
             OR COALESCE(visits_last_30_days, 0) <= 1
             THEN 'medium'
           ELSE 'low'
         END AS priority
       FROM customer_activity
     ),
     candidates AS (
       SELECT signals.*,
         CONCAT_WS(' ',
           CASE
             WHEN membership_end < CURRENT_DATE
               THEN 'Membership sudah berakhir.'
             WHEN membership_end <= CURRENT_DATE + 14
               THEN 'Membership berakhir pada '
                 || TO_CHAR(membership_end, 'DD Mon YYYY') || '.'
           END,
           CASE
             WHEN last_visit IS NULL
               THEN 'Belum ada riwayat kunjungan.'
             WHEN last_visit <= NOW() - INTERVAL '14 days'
               THEN 'Kunjungan terakhir '
                 || TO_CHAR(last_visit, 'DD Mon YYYY') || '.'
           END,
           CASE
             WHEN no_response_count > 0
               THEN no_response_count::text
                 || ' reminder sebelumnya belum mendapat respons.'
           END,
           CASE
             WHEN COALESCE(visits_last_30_days, 0) <= 1
               THEN COALESCE(visits_last_30_days, 0)::text
                 || ' kunjungan dalam 30 hari terakhir.'
             WHEN visits_last_30_days <= 3
               THEN visits_last_30_days::text
                 || ' kunjungan dalam 30 hari terakhir.'
           END
         ) AS reason,
         CASE
           WHEN membership_end <= CURRENT_DATE + 14
             THEN 'Hubungi untuk perpanjangan'
           WHEN no_response_count > 0
             THEN 'Tindak lanjuti reminder yang belum mendapat respons'
           WHEN last_visit IS NULL OR last_visit <= NOW() - INTERVAL '14 days'
             THEN 'Evaluasi pelanggan yang tidak aktif'
           ELSE 'Pantau aktivitas kunjungan'
         END AS recommended_action,
         jsonb_build_object(
           'membershipEnd', membership_end,
           'lastVisit', last_visit,
           'visitsLast30Days', COALESCE(visits_last_30_days, 0),
           'noResponseCount', no_response_count,
           'nextScheduleAt', next_schedule_at,
           'classificationMethod', 'rule-based'
         ) AS source_snapshot
       FROM signals
       WHERE membership_end <= CURRENT_DATE + 30
         OR last_visit IS NULL
         OR last_visit <= NOW() - INTERVAL '7 days'
         OR no_response_count > 0
         OR COALESCE(visits_last_30_days, 0) <= 3
     ),
     eligible AS (
       SELECT candidates.customer_id,
         candidates.priority,
         COALESCE(NULLIF(candidates.reason, ''), 'Aktivitas pelanggan perlu ditinjau.')
           AS reason,
         candidates.recommended_action,
         candidates.source_snapshot,
         CASE
           WHEN pic.is_active = TRUE AND pic.role = 'staff'
             AND pic.gym_location_id = candidates.gym_location_id THEN pic.id
           ELSE NULL
         END AS assigned_to,
         candidates.gym_location_id
       FROM candidates
       JOIN customers customer ON customer.id = candidates.customer_id
       LEFT JOIN users pic ON pic.id = candidates.pic_id
       WHERE NOT EXISTS (
         SELECT 1
         FROM followups followup
         WHERE followup.customer_id = candidates.customer_id
           AND followup.gym_location_id = $4
         AND NOT EXISTS (
           SELECT 1
           FROM followup_events reply
           WHERE reply.followup_id = followup.id
             AND reply.gym_location_id = $4
             AND reply.event_type = 'status'
             AND reply.new_status = 'completed'
             AND reply.note = $2
             AND reply.created_at >= (
               SELECT MAX(sent.created_at)
               FROM followup_events sent
               WHERE sent.followup_id = followup.id
                 AND sent.gym_location_id = $4
                 AND sent.event_type = 'activity'
                 AND sent.channel = 'WhatsApp'
                 AND sent.result = ANY($3::text[])
                 AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
             )
         )
       )
         AND NOT EXISTS (
           SELECT 1
           FROM followups followup
           WHERE followup.customer_id = candidates.customer_id
             AND followup.gym_location_id = $4
             AND followup.status = 'completed'
           AND EXISTS (
             SELECT 1
             FROM followup_events reply
             WHERE reply.followup_id = followup.id
               AND reply.gym_location_id = $4
               AND reply.event_type = 'status'
               AND reply.new_status = 'completed'
               AND reply.note = $2
               AND reply.created_at >= NOW() - INTERVAL '30 days'
               AND reply.created_at >= (
                 SELECT MAX(sent.created_at)
                 FROM followup_events sent
                 WHERE sent.followup_id = followup.id
                   AND sent.gym_location_id = $4
                   AND sent.event_type = 'activity'
                   AND sent.channel = 'WhatsApp'
                   AND sent.result = ANY($3::text[])
                   AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
               )
           )
         )
         AND NOT EXISTS (
           SELECT 1
           FROM followup_recommendations recommendation
           WHERE recommendation.customer_id = candidates.customer_id
             AND recommendation.gym_location_id = $4
             AND recommendation.created_at >= NOW() - INTERVAL '30 days'
             AND recommendation.status <> 'pending'
         )
     ),
     updated AS (
       UPDATE followup_recommendations recommendation
       SET priority = eligible.priority,
           reason = eligible.reason,
           recommended_action = eligible.recommended_action,
           source_snapshot = eligible.source_snapshot,
           draft_message = NULL,
           updated_at = NOW()
       FROM eligible
       WHERE recommendation.customer_id = eligible.customer_id
         AND recommendation.gym_location_id = eligible.gym_location_id
         AND recommendation.status = 'pending'
         AND recommendation.source_snapshot
           IS DISTINCT FROM eligible.source_snapshot
       RETURNING recommendation.customer_id
     )
     INSERT INTO followup_recommendations
       (customer_id, status, priority, reason, recommended_action,
        source_snapshot, assigned_to, gym_location_id)
     SELECT eligible.customer_id, 'pending', eligible.priority,
       eligible.reason, eligible.recommended_action,
       eligible.source_snapshot, eligible.assigned_to, eligible.gym_location_id
     FROM eligible
     WHERE NOT EXISTS (
       SELECT 1
       FROM followup_recommendations recommendation
       WHERE recommendation.customer_id = eligible.customer_id
         AND recommendation.gym_location_id = eligible.gym_location_id
         AND recommendation.status = 'pending'
     )`,
    [customerIds, confirmedReplyNote, confirmedWhatsAppResults, locationId],
  );
};

const generateRecommendations = async (client, customerIds = null) => {
  const locations = await client.query(
    `SELECT id FROM gym_locations WHERE status = 'active'`,
  );
  for (const location of locations.rows) {
    await generateRecommendationsForLocation(
      client,
      customerIds,
      location.id,
    );
  }
};

const RecommendationService = { generateRecommendations };

export default RecommendationService;
