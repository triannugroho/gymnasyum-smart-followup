import pool from '../../../config/database.js';
import { getFollowupSendPolicyError } from '../policies/followup-send-policy.js';

const confirmedWhatsAppResult = 'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.';
const confirmedWhatsAppResults = [
  confirmedWhatsAppResult,
  `${confirmedWhatsAppResult} [Promo]`,
  `${confirmedWhatsAppResult} [Reminder]`,
  `${confirmedWhatsAppResult} [purpose=promo]`,
  `${confirmedWhatsAppResult} [purpose=return_visit]`,
  `${confirmedWhatsAppResult} [purpose=membership_reminder]`,
  `${confirmedWhatsAppResult} [purpose=session_followup]`,
  `${confirmedWhatsAppResult} [purpose=reactivation]`,
];
const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';
const assignableTaskStatuses = new Set([
  'pending',
  'in_progress',
  'no_response',
  'postponed',
]);
const messagePurposeSelect = `CASE
  WHEN event.result IN (
    '${confirmedWhatsAppResult} [Promo]',
    '${confirmedWhatsAppResult} [purpose=promo]'
  ) THEN 'promo'
  WHEN event.result IN (
    '${confirmedWhatsAppResult} [Reminder]',
    '${confirmedWhatsAppResult} [purpose=return_visit]'
  ) THEN 'return_visit'
  WHEN event.result = '${confirmedWhatsAppResult} [purpose=membership_reminder]'
    THEN 'membership_reminder'
  WHEN event.result = '${confirmedWhatsAppResult} [purpose=session_followup]'
    THEN 'session_followup'
  WHEN event.result = '${confirmedWhatsAppResult} [purpose=reactivation]'
    THEN 'reactivation'
  WHEN event.result = '${confirmedWhatsAppResult}'
    AND event.note ILIKE '%kami ingin berbagi informasi promo, opsi perpanjangan%'
    THEN 'promo'
  WHEN event.result = '${confirmedWhatsAppResult}'
    AND event.note ILIKE '%sudah beberapa waktu sejak kunjungan terakhir Anda, jadi saya ingin menyapa%'
    THEN 'return_visit'
  ELSE NULL
END AS "messagePurpose"`;

const getDraftGenerationContext = async ({ followupId, locationId }) => {
  const result = await pool.query(
    `SELECT followup.status AS "followupStatus",
       followup.priority,
       customer.status AS "customerStatus",
       customer.name AS "customerName",
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       membership.membership_end::text AS "membershipEnd",
       visit.last_visit AS "lastVisit",
       location.name AS "locationName"
     FROM followups followup
     JOIN customers customer ON customer.id = followup.customer_id
     JOIN gym_locations location ON location.id = followup.gym_location_id
     LEFT JOIN LATERAL (
       SELECT customer_membership.status,
         customer_membership.membership_package_id,
         customer_membership.membership_class_id,
         customer_membership.package_name_snapshot,
         customer_membership.membership_end
       FROM customer_memberships customer_membership
       WHERE customer_membership.customer_id = customer.id
         AND customer_membership.gym_location_id = $2
       ORDER BY
         CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
         customer_membership.created_at DESC,
         customer_membership.id DESC
       LIMIT 1
     ) membership ON TRUE
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     LEFT JOIN schedule_classes membership_class
       ON membership_class.id = membership.membership_class_id
     LEFT JOIN LATERAL (
       SELECT MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
         FILTER (WHERE attendance.status IN ('present', 'late')) AS last_visit
       FROM attendances attendance
       JOIN schedules schedule ON schedule.id = attendance.schedule_id
       WHERE attendance.customer_id = customer.id
         AND schedule.gym_location_id = $2
     ) visit ON TRUE
     WHERE followup.id = $1
       AND followup.gym_location_id = $2`,
    [followupId, locationId],
  );
  if (!result.rowCount) return { notFound: true };
  const context = result.rows[0];
  if (context.customerStatus !== 'active') return { inactiveCustomer: true };
  if (!['pending', 'in_progress', 'no_response', 'postponed'].includes(
    context.followupStatus,
  )) return { invalidStatus: true };
  return context;
};

const findAll = async ({ search = '', user }) => {
  const values = [user.gym_location_id];
  const conditions = [
    "c.status = 'active'",
    'membership.gym_location_id = $1',
    "membership.status = 'active'",
  ];

  if (search.trim()) {
    values.push(`%${search.trim()}%`);
    const searchParameter = `$${values.length}`;
    conditions.push(`(
      c.name ILIKE ${searchParameter} OR c.phone ILIKE ${searchParameter} OR
      membership_package.name ILIKE ${searchParameter}
      OR membership_class.name ILIKE ${searchParameter}
      OR pic.name ILIKE ${searchParameter}
    )`);
  }
  if (user?.role === 'staff') {
    values.push(user.id);
    conditions.push(`latest_followups.assigned_to = $${values.length}`);
    conditions.push('latest_followups.id IS NOT NULL');
    conditions.push(`NOT EXISTS (
      SELECT 1
      FROM followup_recommendations pending_recommendation
      WHERE pending_recommendation.followup_id = latest_followups.id
        AND pending_recommendation.status <> 'approved'
    )`);
  }
  values.push(confirmedWhatsAppResults);
  const confirmedResultsParameter = values.length;
  values.push(confirmedReplyNote);
  const confirmedReplyParameter = values.length;
  const recommendationVisibility = user?.role === 'spv'
    ? `((
         status = 'pending'
         AND (
           latest_followups.id IS NULL
           OR followup_id = latest_followups.id
         )
       ) OR id = (
         SELECT followup_recommendation.id
         FROM followups followup
         JOIN followup_recommendations followup_recommendation
           ON followup_recommendation.followup_id = followup.id
         WHERE followup.id = latest_followups.id
         LIMIT 1
       ))`
    : `id = (
         SELECT followup_recommendation.id
         FROM followups followup
         JOIN followup_recommendations followup_recommendation
           ON followup_recommendation.followup_id = followup.id
         WHERE followup.id = latest_followups.id
           AND followup_recommendation.status = 'approved'
         LIMIT 1
       )`;

  const result = await pool.query(
    `WITH latest_followups AS (
       SELECT DISTINCT ON (customer_id)
         id, customer_id, gym_location_id, status, priority, assigned_to,
         draft_message, due_at
       FROM followups
      WHERE gym_location_id = $1
       ORDER BY customer_id,
         CASE WHEN status IN ('pending', 'in_progress', 'no_response', 'postponed')
           THEN 0 ELSE 1 END,
         updated_at DESC, created_at DESC
     ),
     visit_summary AS (
       SELECT attendance.customer_id,
         MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
           FILTER (WHERE attendance.status IN ('present', 'late')) AS last_visit,
         COUNT(attendance.id) FILTER (
           WHERE attendance.status IN ('present', 'late')
             AND COALESCE(attendance.checked_in_at, attendance.created_at)
               >= NOW() - INTERVAL '30 days'
         )::int AS visits_last_30_days,
         COUNT(*) FILTER (
           WHERE attendance.status = 'absent'
             AND COALESCE(attendance.checked_in_at, attendance.created_at)
               >= NOW() - INTERVAL '30 days'
         )::int AS absences_last_30_days
       FROM attendances attendance
       JOIN schedules schedule ON schedule.id = attendance.schedule_id
       WHERE schedule.gym_location_id = $1
       GROUP BY attendance.customer_id
     )
     SELECT
       c.id,
       c.name,
       c.phone,
       c.status AS "customerStatus",
       location.name AS "gymLocationName",
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       (membership.membership_package_id IS NULL
         AND membership.package_name_snapshot IS NOT NULL)
         AS "membershipPackageMappingRequired",
       membership.membership_end::text AS "membershipEnd",
       membership.status AS "membershipStatus",
       membership.contact_permission AS "contactPermission",
       membership.pic_id AS "picId",
       pic.name AS "picName",
       pic.role AS "picRole",
       latest_followups.id AS "followupId",
       COALESCE(
         latest_followups.gym_location_id,
         recommendation.gym_location_id
       ) AS "gymLocationId",
       latest_followups.status AS "taskStatus",
       latest_followups.assigned_to AS "assignedTo",
       assignee.name AS "assignedToName",
       assignee.is_active AS "assigneeIsActive",
       assignee.role AS "assigneeRole",
       assignee.gym_location_id AS "assigneeLocationId",
       latest_followups.draft_message AS "draftMessage",
       latest_followups.due_at AS "dueAt",
       CASE
         WHEN confirmed_reply.id IS NOT NULL THEN 'completed'
         WHEN confirmed_sent.id IS NOT NULL THEN 'no_response'
         ELSE 'pending'
       END AS status,
       (confirmed_reply.id IS NOT NULL) AS "hasConfirmedReply",
       CASE
         WHEN recommendation.status = 'pending'
           AND (latest_followups.id IS NULL OR confirmed_reply.id IS NOT NULL)
           THEN recommendation.priority
         WHEN latest_followups.id IS NOT NULL
           THEN latest_followups.priority
         ELSE recommendation.priority
       END AS priority,
       recommendation.reason AS "priorityReason",
       recommendation.recommended_action AS "recommendedAction",
       recommendation.id AS "recommendationId",
       recommendation.status AS "recommendationStatus",
       recommendation.followup_id AS "recommendationFollowupId",
       recommendation.assigned_to AS "recommendationAssignedTo",
       CASE
         WHEN recommendation.id IS NOT NULL OR latest_followups.priority IS NOT NULL
           THEN 'Rule-based scoring'
         ELSE 'Belum ada rekomendasi aktif'
       END AS "classificationMethod",
       visit_summary.last_visit AS "lastVisit",
       COALESCE(visit_summary.visits_last_30_days, 0) AS "visitsLast30Days",
       COALESCE(visit_summary.absences_last_30_days, 0) AS "absencesLast30Days",
       COALESCE(no_response_summary.count, 0) AS "noResponseCount",
       latest_reminder.status AS "lastReminderStatus",
       latest_reminder.responded_at AS "lastReminderRespondedAt",
       latest_activity.created_at AS "lastContactAt",
       last_confirmed_send.created_at AS "lastConfirmedSendAt",
       latest_activity.channel AS "lastContactChannel"
     FROM customers c
     JOIN LATERAL (
       SELECT customer_membership.id,
        customer_membership.customer_id,
        customer_membership.gym_location_id,
        customer_membership.membership_package_id,
        customer_membership.membership_class_id,
        customer_membership.package_name_snapshot,
        customer_membership.membership_end,
        customer_membership.status,
        customer_membership.contact_permission,
        customer_membership.pic_id,
        customer_membership.created_at
       FROM customer_memberships customer_membership
       WHERE customer_membership.customer_id = c.id
         AND customer_membership.gym_location_id = $1
       ORDER BY
         CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
         customer_membership.created_at DESC,
         customer_membership.id DESC
       LIMIT 1
     ) membership ON TRUE
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     LEFT JOIN schedule_classes membership_class
       ON membership_class.id = membership.membership_class_id
     LEFT JOIN gym_locations location
       ON location.id = membership.gym_location_id
     LEFT JOIN users pic
       ON pic.id = membership.pic_id
       AND pic.is_active = TRUE
       AND pic.role IN ('spv', 'staff')
     LEFT JOIN latest_followups ON latest_followups.customer_id = c.id
     LEFT JOIN LATERAL (
       SELECT event.id, event.created_at
       FROM followup_events event
       WHERE event.followup_id = latest_followups.id
         AND event.gym_location_id = $1
         AND event.event_type = 'activity'
         AND event.channel = 'WhatsApp'
         AND event.result = ANY($${confirmedResultsParameter}::text[])
         AND NULLIF(BTRIM(event.note), '') IS NOT NULL
       ORDER BY event.created_at DESC, event.id DESC
       LIMIT 1
     ) confirmed_sent ON TRUE
     LEFT JOIN LATERAL (
       SELECT event.id, event.created_at
       FROM followup_events event
       WHERE event.followup_id = latest_followups.id
         AND event.gym_location_id = $1
         AND event.event_type = 'status'
         AND event.new_status = 'completed'
         AND event.note = $${confirmedReplyParameter}
         AND confirmed_sent.id IS NOT NULL
         AND event.created_at >= confirmed_sent.created_at
       ORDER BY event.created_at DESC, event.id DESC
       LIMIT 1
     ) confirmed_reply ON TRUE
     LEFT JOIN users assignee ON assignee.id = latest_followups.assigned_to
     LEFT JOIN LATERAL (
       SELECT id, priority, reason, recommended_action, status,
         followup_id, assigned_to, gym_location_id
       FROM followup_recommendations
       WHERE customer_id = c.id
         AND gym_location_id = $1
       AND (${recommendationVisibility})
       ORDER BY CASE WHEN followup_id = latest_followups.id THEN 0 ELSE 1 END,
         created_at DESC
       LIMIT 1
     ) recommendation ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS count
       FROM reminders
       WHERE customer_id = c.id
         AND gym_location_id = $1
         AND status = 'no_response'
     ) no_response_summary ON TRUE
     LEFT JOIN LATERAL (
       SELECT status, responded_at
       FROM reminders
       WHERE customer_id = c.id AND gym_location_id = $1
       ORDER BY updated_at DESC, created_at DESC
       LIMIT 1
     ) latest_reminder ON TRUE
     LEFT JOIN LATERAL (
       SELECT created_at, channel
       FROM followup_events event
       WHERE event.customer_id = c.id
         AND event.gym_location_id = $1
         AND event.event_type = 'activity'
         AND event.channel IS DISTINCT FROM 'Internal'
         AND COALESCE(event.result, '') NOT LIKE 'Draft manual%'
       ORDER BY event.created_at DESC
       LIMIT 1
     ) latest_activity ON TRUE
     LEFT JOIN LATERAL (
       SELECT created_at
       FROM followup_events
       WHERE customer_id = c.id
         AND gym_location_id = $1
         AND event_type = 'activity'
         AND channel = 'WhatsApp'
         AND result = ANY($${confirmedResultsParameter}::text[])
         AND NULLIF(BTRIM(note), '') IS NOT NULL
       ORDER BY created_at DESC, id DESC
       LIMIT 1
     ) last_confirmed_send ON TRUE
     LEFT JOIN visit_summary ON visit_summary.customer_id = c.id
     WHERE ${conditions.join(' AND ')}
       AND (
         latest_followups.id IS NOT NULL
         OR recommendation.id IS NOT NULL
         OR membership.contact_permission = FALSE
       )
     ORDER BY c.created_at DESC`,
    values,
  );

  return result.rows;
};

const findDashboard = async (user) => {
  const staffId = user?.role === 'staff' ? user.id : null;
  const [followUps, summaryResult, activityResult] = await Promise.all([
    findAll({ user }),
    pool.query(
      `WITH jakarta_day AS (
         SELECT (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Jakarta')::date AS local_date
       )
       SELECT
         (SELECT COUNT(DISTINCT customer_id)::int
          FROM customer_memberships
          WHERE gym_location_id = $4) AS "totalMembers",
         (SELECT COUNT(DISTINCT attendance.customer_id)::int
          FROM attendances attendance
          JOIN schedules schedule ON schedule.id = attendance.schedule_id
          CROSS JOIN jakarta_day
          WHERE attendance.status IN ('present', 'late')
            AND schedule.gym_location_id = $4
            AND COALESCE(attendance.checked_in_at, attendance.created_at)
              >= (jakarta_day.local_date::timestamp AT TIME ZONE 'Asia/Jakarta')
            AND COALESCE(attendance.checked_in_at, attendance.created_at)
              < ((jakarta_day.local_date + 1)::timestamp AT TIME ZONE 'Asia/Jakarta'))
           AS "membersVisitedToday",
         (
           SELECT COUNT(DISTINCT followup.customer_id)::int
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE customer.status = 'active'
             AND followup.gym_location_id = $4
             AND ($1::uuid IS NULL OR followup.assigned_to = $1)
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
         ) + CASE WHEN $1::uuid IS NULL THEN (
           SELECT COUNT(DISTINCT recommendation.customer_id)::int
           FROM followup_recommendations recommendation
           JOIN customers customer ON customer.id = recommendation.customer_id
           WHERE recommendation.status = 'pending'
             AND recommendation.gym_location_id = $4
             AND customer.status = 'active'
             AND NOT EXISTS (
               SELECT 1 FROM followups active_followup
               WHERE active_followup.customer_id = recommendation.customer_id
                 AND active_followup.gym_location_id = $4
                 AND NOT EXISTS (
                   SELECT 1
                   FROM followup_events reply
                   WHERE reply.followup_id = active_followup.id
                     AND reply.gym_location_id = $4
                     AND reply.event_type = 'status'
                     AND reply.new_status = 'completed'
                     AND reply.note = $2
                     AND reply.created_at >= (
                       SELECT MAX(sent.created_at)
                       FROM followup_events sent
                       WHERE sent.followup_id = active_followup.id
                         AND sent.gym_location_id = $4
                         AND sent.event_type = 'activity'
                         AND sent.channel = 'WhatsApp'
                         AND sent.result = ANY($3::text[])
                         AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
                     )
                 )
             )
         ) ELSE 0 END AS "needsFollowup",
         (SELECT COUNT(*)::int
          FROM followups
          WHERE gym_location_id = $4
            AND status = 'completed'
            AND EXISTS (
              SELECT 1
              FROM followup_events reply
              WHERE reply.followup_id = followups.id
                AND reply.gym_location_id = $4
                AND reply.event_type = 'status'
                AND reply.new_status = 'completed'
                AND reply.note = $2
                AND reply.created_at >= (
                  SELECT MAX(sent.created_at)
                  FROM followup_events sent
                  WHERE sent.followup_id = followups.id
                    AND sent.gym_location_id = $4
                    AND sent.event_type = 'activity'
                    AND sent.channel = 'WhatsApp'
                    AND sent.result = ANY($3::text[])
                    AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
                )
            )) AS "completedFollowups"`,
      [
        staffId,
        confirmedReplyNote,
        confirmedWhatsAppResults,
        user.gym_location_id,
      ],
    ),
    pool.query(
      `SELECT event.id,
         event.event_type AS "eventType",
         event.channel,
         event.result,
         event.note,
         event.new_status AS "newStatus",
         event.created_at AS "createdAt",
         actor.name AS "performedBy",
         customer.name AS "customerName"
       FROM followup_events event
       JOIN customers customer ON customer.id = event.customer_id
       LEFT JOIN users actor ON actor.id = event.performed_by
       LEFT JOIN followups followup ON followup.id = event.followup_id
       WHERE event.event_type IN ('activity', 'status', 'approved', 'assigned')
         AND event.gym_location_id = $2
         AND ($1::uuid IS NULL OR followup.assigned_to = $1)
       ORDER BY event.created_at DESC, event.id DESC
       LIMIT 10`,
      [staffId, user.gym_location_id],
    ),
  ]);

  return {
    summary: summaryResult.rows[0],
    followUps,
    activities: activityResult.rows,
  };
};

const findHistory = async (customerId, user) => {
  const values = [customerId, user.gym_location_id];
  const staffFilter = user?.role === 'staff'
    ? 'AND followup.assigned_to = $3'
    : '';
  if (user?.role === 'staff') values.push(user.id);
  const result = await pool.query(
    `SELECT
       event.id,
       event.event_type AS "eventType",
       event.previous_status AS "previousStatus",
       event.new_status AS "newStatus",
       event.channel,
       event.note,
       event.result,
       event.genai_provider AS "genaiProvider",
       event.genai_model AS "genaiModel",
       event.genai_prompt_version AS "genaiPromptVersion",
       event.recommendation_id AS "recommendationId",
       ${messagePurposeSelect},
       event.created_at AS "createdAt",
       event.performed_by AS "performedById",
       actor.name AS "performedBy",
       pic.name AS "picName",
       event.followup_id AS "followupId"
     FROM followup_events event
     LEFT JOIN followups followup ON followup.id = event.followup_id
     LEFT JOIN users actor ON actor.id = event.performed_by
     LEFT JOIN users pic ON pic.id = event.pic_id
     WHERE event.customer_id = $1
       AND event.gym_location_id = $2 ${staffFilter}
     ORDER BY event.created_at DESC, event.id DESC`,
    values,
  );

  return result.rows;
};

const findSentMessages = async (user) => {
  const result = await pool.query(
    `SELECT
       event.id,
       event.customer_id AS "customerId",
       customer.name AS "customerName",
       ${messagePurposeSelect},
       event.note AS message,
       event.created_at AS "createdAt",
       event.performed_by AS "performedById",
       actor.name AS "performedBy",
       event.pic_id AS "picId",
       pic.name AS "picName"
     FROM followup_events event
     JOIN customers customer ON customer.id = event.customer_id
     LEFT JOIN users actor ON actor.id = event.performed_by
     LEFT JOIN users pic ON pic.id = event.pic_id
     WHERE event.gym_location_id = $1
       AND event.event_type = 'activity'
       AND event.channel = 'WhatsApp'
       AND event.result = ANY($2::text[])
       AND NULLIF(BTRIM(event.note), '') IS NOT NULL
     ORDER BY event.created_at DESC, event.id DESC`,
    [user.gym_location_id, confirmedWhatsAppResults],
  );

  return result.rows;
};

const confirmReply = async ({ customerId, confirmed, actor }) => {
  if (confirmed !== true) return { invalidConfirmation: true };

  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT c.id
       FROM customers c
       JOIN customer_memberships membership
         ON membership.customer_id = c.id
         AND membership.gym_location_id = $2
         AND membership.status = 'active'
       WHERE c.id = $1 AND c.status = 'active'
       FOR UPDATE OF c`,
      [customerId, actor.gym_location_id],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const currentResult = await client.query(
      `SELECT followup.id, followup.status, followup.assigned_to
       FROM followups followup
       WHERE followup.customer_id = $1
         AND followup.gym_location_id = $4
         AND EXISTS (
           SELECT 1
           FROM followup_events sent
           WHERE sent.followup_id = followup.id
             AND sent.gym_location_id = $4
             AND sent.event_type = 'activity'
             AND sent.channel = 'WhatsApp'
             AND sent.result = ANY($2::text[])
             AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
         )
         AND NOT EXISTS (
           SELECT 1
           FROM followup_events reply
           WHERE reply.followup_id = followup.id
             AND reply.gym_location_id = $4
             AND reply.event_type = 'status'
             AND reply.new_status = 'completed'
             AND reply.note = $3
             AND reply.created_at >= (
               SELECT MAX(sent.created_at)
               FROM followup_events sent
               WHERE sent.followup_id = followup.id
                 AND sent.gym_location_id = $4
                 AND sent.event_type = 'activity'
                 AND sent.channel = 'WhatsApp'
                 AND sent.result = ANY($2::text[])
                 AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
             )
         )
       ORDER BY followup.updated_at DESC, followup.created_at DESC
       LIMIT 1`,
      [
        customerId,
        confirmedWhatsAppResults,
        confirmedReplyNote,
        actor.gym_location_id,
      ],
    );
    if (!currentResult.rowCount) {
      await client.query('ROLLBACK');
      return { noWaitingFollowup: true };
    }
    const currentFollowup = currentResult.rows[0];
    if (actor.role === 'staff' && currentFollowup.assigned_to !== actor.id) {
      await client.query('ROLLBACK');
      return { forbidden: true };
    }

    await client.query(
      `UPDATE followups
       SET status = 'completed', completed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND gym_location_id = $2`,
      [currentFollowup.id, actor.gym_location_id],
    );

    const eventResult = await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, previous_status,
          new_status, note, performed_by, gym_location_id)
       VALUES ($1, $2, $3, 'status', 'no_response', 'completed', $4, $5, $6)
       RETURNING id`,
      [
        customerId,
        currentFollowup.id,
        currentFollowup.assigned_to,
        confirmedReplyNote,
        actor.id,
        actor.gym_location_id,
      ],
    );

    await client.query('COMMIT');
    return {
      status: 'completed',
      eventId: eventResult.rows[0]?.id,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const assignStaffToFollowup = async ({ followupId, assignedTo, actor }) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const staffResult = await client.query(
      `SELECT id, name
       FROM users
       WHERE id = $1 AND role = 'staff' AND is_active = TRUE
         AND gym_location_id = $2`,
      [assignedTo, actor.gym_location_id],
    );
    if (!staffResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidAssignee: true };
    }

    const followupResult = await client.query(
      `SELECT followup.id, followup.customer_id, followup.status,
         followup.assigned_to, followup.gym_location_id,
         customer.status AS customer_status
       FROM followups followup
       JOIN customers customer ON customer.id = followup.customer_id
       WHERE followup.id = $1
         AND followup.gym_location_id = $2
       FOR UPDATE OF followup, customer`,
      [followupId, actor.gym_location_id],
    );
    if (!followupResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const followup = followupResult.rows[0];
    if (followup.customer_status !== 'active') {
      await client.query('ROLLBACK');
      return { inactiveCustomer: true };
    }
    if (!assignableTaskStatuses.has(followup.status)) {
      await client.query('ROLLBACK');
      return { invalidStatus: true };
    }

    const recommendationResult = await client.query(
      `SELECT id, status, customer_id, gym_location_id, followup_id, assigned_to
       FROM followup_recommendations
       WHERE followup_id = $1
       FOR UPDATE`,
      [followupId],
    );
    if (
      recommendationResult.rowCount > 1
      || (
        recommendationResult.rowCount === 1
        && (
          recommendationResult.rows[0].status !== 'approved'
          || recommendationResult.rows[0].customer_id !== followup.customer_id
          || recommendationResult.rows[0].gym_location_id !== followup.gym_location_id
          || recommendationResult.rows[0].followup_id !== followup.id
        )
      )
    ) {
      await client.query('ROLLBACK');
      return { invalidRecommendation: true };
    }

    const staff = staffResult.rows[0];
    if (followup.assigned_to === staff.id) {
      await client.query('COMMIT');
      return {
        unchanged: true,
        followupId,
        assignedTo: staff.id,
        assignedToName: staff.name,
        recommendationId: recommendationResult.rows[0]?.id || null,
      };
    }

    const updateResult = await client.query(
      `UPDATE followups
       SET assigned_to = $1, updated_at = NOW()
       WHERE id = $2 AND gym_location_id = $3`,
      [staff.id, followupId, actor.gym_location_id],
    );
    if (!updateResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const recommendation = recommendationResult.rows[0];
    if (recommendation) {
      const recommendationUpdate = await client.query(
        `UPDATE followup_recommendations
         SET assigned_to = $1, updated_at = NOW()
         WHERE id = $2 AND followup_id = $3 AND status = 'approved'`,
        [staff.id, recommendation.id, followupId],
      );
      if (!recommendationUpdate.rowCount) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }
    }

    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, previous_status,
          new_status, note, performed_by, gym_location_id)
       VALUES ($1, $2, $3, 'assigned', $4, $4, $5, $6, $7)`,
      [
        followup.customer_id,
        followupId,
        staff.id,
        followup.status,
        'PIC follow-up diperbarui.',
        actor.id,
        actor.gym_location_id,
      ],
    );

    await client.query('COMMIT');
    return {
      followupId,
      assignedTo: staff.id,
      assignedToName: staff.name,
      recommendationId: recommendation?.id || null,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const confirmSentAndWait = async ({
  followupId,
  recommendationId,
  message,
  messagePurpose,
  actor,
  now = new Date(),
}) => {
  const client = await pool.connect();
  const purposeTag = {
    promo: 'purpose=promo',
    return_visit: 'purpose=return_visit',
    membership_reminder: 'purpose=membership_reminder',
    session_followup: 'purpose=session_followup',
    reactivation: 'purpose=reactivation',
  }[messagePurpose];
  const confirmedResult = purposeTag
    ? `${confirmedWhatsAppResult} [${purposeTag}]`
    : confirmedWhatsAppResult;

  try {
    await client.query('BEGIN');
    const findLastConfirmedSendAt = async (customerId, locationId) => {
      const result = await client.query(
        `SELECT MAX(created_at) AS last_confirmed_send_at
         FROM followup_events
         WHERE customer_id = $1
           AND gym_location_id = $3
           AND event_type = 'activity'
           AND channel = 'WhatsApp'
           AND result = ANY($2::text[])
           AND NULLIF(BTRIM(note), '') IS NOT NULL`,
        [customerId, confirmedWhatsAppResults, locationId],
      );
      return result.rows[0].last_confirmed_send_at;
    };

    let followup;
    let membership;
    let recommendationRows;
    let lastConfirmedSendAt;

    if (recommendationId) {
      if (actor.role !== 'spv') {
        await client.query('ROLLBACK');
        return { forbidden: true };
      }

      const recommendationResult = await client.query(
        `SELECT recommendation.id, recommendation.customer_id,
           recommendation.status, recommendation.priority,
           recommendation.followup_id, recommendation.assigned_to,
           recommendation.gym_location_id, customer.name AS customer_name,
           customer.status AS customer_status
         FROM followup_recommendations recommendation
         JOIN customers customer ON customer.id = recommendation.customer_id
         WHERE recommendation.id = $1
           AND recommendation.gym_location_id = $2
         FOR UPDATE OF recommendation, customer`,
        [recommendationId, actor.gym_location_id],
      );
      if (!recommendationResult.rowCount) {
        await client.query('ROLLBACK');
        return { noActiveFollowup: true };
      }
      const recommendation = recommendationResult.rows[0];
      if (!['pending', 'approved'].includes(recommendation.status)) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }
      if (recommendation.customer_status !== 'active') {
        await client.query('ROLLBACK');
        return { inactiveCustomer: true };
      }

      const membershipResult = await client.query(
        `SELECT id, status
         FROM customer_memberships
         WHERE customer_id = $1
           AND gym_location_id = $2
           AND status = 'active'
         ORDER BY created_at DESC, id DESC
         LIMIT 1`,
        [recommendation.customer_id, recommendation.gym_location_id],
      );
      if (!membershipResult.rowCount) {
        await client.query('ROLLBACK');
        return { noActiveMembership: true };
      }
      membership = membershipResult.rows[0];
      lastConfirmedSendAt = await findLastConfirmedSendAt(
        recommendation.customer_id,
        recommendation.gym_location_id,
      );

      if (recommendation.followup_id) {
        const taskResult = await client.query(
          `SELECT followup.id, followup.customer_id, followup.subject,
             followup.priority, followup.status,
             followup.assigned_to, followup.gym_location_id,
             customer.status AS customer_status,
             EXISTS (
               SELECT 1
               FROM followup_events reply
               WHERE reply.followup_id = followup.id
                 AND reply.gym_location_id = $3
                 AND reply.event_type = 'status'
                 AND reply.new_status = 'completed'
                 AND reply.note = $4
                 AND reply.created_at >= (
                   SELECT MAX(sent.created_at)
                   FROM followup_events sent
                   WHERE sent.followup_id = followup.id
                     AND sent.gym_location_id = $3
                     AND sent.event_type = 'activity'
                     AND sent.channel = 'WhatsApp'
                     AND sent.result = ANY($5::text[])
                     AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
                 )
             ) AS has_confirmed_reply
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE followup.id = $1
             AND followup.customer_id = $2
             AND followup.gym_location_id = $3
           FOR UPDATE OF followup, customer`,
          [
            recommendation.followup_id,
            recommendation.customer_id,
            recommendation.gym_location_id,
            confirmedReplyNote,
            confirmedWhatsAppResults,
          ],
        );
        if (!taskResult.rowCount) {
          await client.query('ROLLBACK');
          return { invalidRecommendation: true };
        }
        followup = taskResult.rows[0];
      } else {
        const existingTaskResult = await client.query(
          `SELECT followup.id, followup.customer_id, followup.status,
             followup.assigned_to, followup.gym_location_id,
             customer.status AS customer_status
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE followup.customer_id = $1
             AND followup.gym_location_id = $2
             AND followup.status IN ('pending', 'in_progress')
             AND NOT EXISTS (
               SELECT 1
               FROM followup_recommendations linked_recommendation
               WHERE linked_recommendation.followup_id = followup.id
                 AND linked_recommendation.id <> $3
             )
           ORDER BY followup.updated_at DESC, followup.created_at DESC
           LIMIT 1
           FOR UPDATE OF followup, customer`,
          [
            recommendation.customer_id,
            recommendation.gym_location_id,
            recommendation.id,
          ],
        );
        if (existingTaskResult.rowCount) {
          followup = existingTaskResult.rows[0];
        } else {
          const createdTaskResult = await client.query(
            `INSERT INTO followups
               (customer_id, subject, status, priority, assigned_to,
                created_by, draft_message, gym_location_id)
             VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7)
             RETURNING id, customer_id, status, assigned_to, gym_location_id`,
            [
              recommendation.customer_id,
              `Follow-up ${recommendation.customer_name}`,
              recommendation.priority === 'medium'
                ? 'normal'
                : recommendation.priority,
              recommendation.assigned_to,
              actor.id,
              message.trim(),
              recommendation.gym_location_id,
            ],
          );
          followup = {
            ...createdTaskResult.rows[0],
            customer_status: recommendation.customer_status,
          };
        }

        const linkResult = await client.query(
          `UPDATE followup_recommendations
           SET followup_id = $1, updated_at = NOW()
           WHERE id = $2 AND status = $3 AND followup_id IS NULL`,
          [followup.id, recommendation.id, recommendation.status],
        );
        if (!linkResult.rowCount) {
          await client.query('ROLLBACK');
          return { invalidRecommendation: true };
        }
        recommendation.followup_id = followup.id;
      }
      recommendationRows = [recommendation];
    } else {
      const taskResult = await client.query(
        `SELECT followup.id, followup.customer_id, followup.subject,
           followup.priority, followup.status,
           followup.assigned_to, followup.gym_location_id,
           customer.status AS customer_status,
           EXISTS (
             SELECT 1
             FROM followup_events reply
             WHERE reply.followup_id = followup.id
               AND reply.gym_location_id = $2
               AND reply.event_type = 'status'
               AND reply.new_status = 'completed'
               AND reply.note = $4
               AND reply.created_at >= (
                 SELECT MAX(sent.created_at)
                 FROM followup_events sent
                 WHERE sent.followup_id = followup.id
                   AND sent.gym_location_id = $2
                   AND sent.event_type = 'activity'
                   AND sent.channel = 'WhatsApp'
                   AND sent.result = ANY($5::text[])
                   AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
               )
           ) AS has_confirmed_reply
         FROM followups followup
         JOIN customers customer ON customer.id = followup.customer_id
         WHERE followup.id = $1
           AND (
             followup.gym_location_id = $2
             OR (
               followup.gym_location_id IS NULL
               AND followup.assigned_to = $3
             )
           )
         FOR UPDATE OF followup, customer`,
        [
          followupId,
          actor.gym_location_id,
          actor.id,
          confirmedReplyNote,
          confirmedWhatsAppResults,
        ],
      );
      if (!taskResult.rowCount) {
        await client.query('ROLLBACK');
        return { noActiveFollowup: true };
      }
      followup = taskResult.rows[0];
      if (!followup.gym_location_id) {
        await client.query('ROLLBACK');
        return { unverifiedLocation: true };
      }
      if (followup.customer_status !== 'active') {
        await client.query('ROLLBACK');
        return { inactiveCustomer: true };
      }

      const membershipResult = await client.query(
        `SELECT id, status
         FROM customer_memberships
         WHERE customer_id = $1
           AND gym_location_id = $2
           AND status = 'active'
         ORDER BY created_at DESC, id DESC
         LIMIT 1
         FOR UPDATE`,
        [followup.customer_id, followup.gym_location_id],
      );
      membership = membershipResult.rows[0] || null;
      lastConfirmedSendAt = await findLastConfirmedSendAt(
        followup.customer_id,
        followup.gym_location_id,
      );
      const recommendationResult = await client.query(
        `SELECT id, status, customer_id, gym_location_id, followup_id, assigned_to
         FROM followup_recommendations
         WHERE followup_id = $1
         FOR UPDATE`,
        [followup.id],
      );
      recommendationRows = recommendationResult.rows;
    }

    const picResult = actor.role === 'staff' && followup.assigned_to
      ? await client.query(
        `SELECT id, role, is_active, gym_location_id
         FROM users
         WHERE id = $1`,
        [followup.assigned_to],
      )
      : { rows: [] };
    const policyError = getFollowupSendPolicyError({
      followup,
      actorId: actor.id,
      actorRole: actor.role,
      actorLocationId: actor.gym_location_id,
      pic: picResult.rows[0] || null,
      membership,
      recommendations: recommendationRows,
      lastConfirmedSendAt,
      hasConfirmedReply: followup.has_confirmed_reply === true,
      now,
    });
    if (policyError) {
      await client.query('ROLLBACK');
      return { [policyError]: true };
    }

    const manualFollowupAfterReply = (
      followup.status === 'completed'
      && followup.has_confirmed_reply === true
    );
    if (manualFollowupAfterReply) {
      const manualTaskResult = await client.query(
        `INSERT INTO followups
           (customer_id, subject, status, priority, assigned_to,
            created_by, draft_message, gym_location_id)
         VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7)
         RETURNING id, customer_id, subject, priority, status,
           assigned_to, gym_location_id`,
        [
          followup.customer_id,
          followup.subject || 'Tindak Lanjut Manual',
          followup.priority || 'normal',
          followup.assigned_to,
          actor.id,
          message.trim(),
          actor.gym_location_id,
        ],
      );
      if (!manualTaskResult.rowCount) {
        await client.query('ROLLBACK');
        return { noActiveFollowup: true };
      }
      followup = {
        ...manualTaskResult.rows[0],
        customer_status: followup.customer_status,
        has_confirmed_reply: false,
      };
    }

    const updateResult = await client.query(
      `UPDATE followups
       SET status = 'no_response', draft_message = $2,
           completed_at = NULL, updated_at = NOW()
       WHERE id = $1 AND gym_location_id = $3`,
      [followup.id, message.trim(), actor.gym_location_id],
    );
    if (!updateResult.rowCount) {
      await client.query('ROLLBACK');
      return { noActiveFollowup: true };
    }
    if (
      recommendationId
      && !manualFollowupAfterReply
      && recommendationRows[0]?.draft_message !== message.trim()
    ) {
      await client.query(
        `UPDATE followup_recommendations
         SET draft_message = $1, updated_at = NOW()
         WHERE id = $2 AND followup_id = $3`,
        [message.trim(), recommendationId, followup.id],
      );
    }
    const activityResult = await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, channel, note,
          result, performed_by, gym_location_id, created_at)
       VALUES (
         $1, $2, $3, 'activity', 'WhatsApp', $4, $5, $6, $7,
         pg_catalog.clock_timestamp()
       )
       RETURNING id, created_at AS "createdAt"`,
      [
        followup.customer_id,
        followup.id,
        followup.assigned_to,
        message.trim(),
        confirmedResult,
        actor.id,
        actor.gym_location_id,
      ],
    );
    if (followup.status !== 'no_response') {
      await client.query(
        `INSERT INTO followup_events
           (customer_id, followup_id, pic_id, event_type, previous_status,
            new_status, performed_by, gym_location_id)
         VALUES ($1, $2, $3, 'status', $4, 'no_response', $5, $6)`,
        [
          followup.customer_id,
          followup.id,
          followup.assigned_to,
          followup.status,
          actor.id,
          actor.gym_location_id,
        ],
      );
    }

    await client.query('COMMIT');
    return {
      status: 'no_response',
      eventId: activityResult.rows[0].id,
      completedAt: activityResult.rows[0].createdAt,
      legacy: manualFollowupAfterReply || recommendationRows.length === 0,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const saveDraft = async ({
  customerId,
  message,
  recommendationId,
  actor,
}) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT membership.id
       FROM customers customer
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = $2
         AND membership.status = 'active'
       WHERE customer.id = $1 AND customer.status = 'active'
       FOR UPDATE OF customer`,
      [customerId, actor.gym_location_id],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (recommendationId) {
      if (actor.role !== 'spv') {
        await client.query('ROLLBACK');
        return { forbidden: true };
      }
      const recommendationResult = await client.query(
        `SELECT id, customer_id, status, followup_id, assigned_to,
           draft_message, gym_location_id
         FROM followup_recommendations
         WHERE id = $1 AND customer_id = $2 AND gym_location_id = $3
         FOR UPDATE`,
        [recommendationId, customerId, actor.gym_location_id],
      );
      if (!recommendationResult.rowCount) {
        await client.query('ROLLBACK');
        return { noActiveFollowup: true };
      }
      const recommendation = recommendationResult.rows[0];
      if (!['pending', 'approved'].includes(recommendation.status)) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }

      let followup = null;
      if (recommendation.followup_id) {
        const linkedTaskResult = await client.query(
          `SELECT id, assigned_to, draft_message, status
           FROM followups
           WHERE id = $1 AND customer_id = $2 AND gym_location_id = $3
               AND (
                 status IN ('pending', 'in_progress', 'no_response')
                 OR (
                   status = 'completed'
                   AND EXISTS (
                     SELECT 1
                     FROM followup_events reply
                     WHERE reply.followup_id = followups.id
                       AND reply.gym_location_id = $3
                       AND reply.event_type = 'status'
                       AND reply.new_status = 'completed'
                       AND reply.note = $4
                       AND reply.created_at >= (
                         SELECT MAX(sent.created_at)
                         FROM followup_events sent
                         WHERE sent.followup_id = followups.id
                           AND sent.gym_location_id = $3
                           AND sent.event_type = 'activity'
                           AND sent.channel = 'WhatsApp'
                           AND sent.result = ANY($5::text[])
                           AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
                       )
                   )
                 )
               )
           FOR UPDATE`,
          [
            recommendation.followup_id,
            customerId,
            actor.gym_location_id,
              confirmedReplyNote,
              confirmedWhatsAppResults,
          ],
        );
        if (!linkedTaskResult.rowCount) {
          await client.query('ROLLBACK');
          return { invalidRecommendation: true };
        }
        followup = linkedTaskResult.rows[0];
      }

      if (
        recommendation.draft_message === message
        && (!followup || followup.draft_message === message)
      ) {
        await client.query('COMMIT');
        return { unchanged: true, draftMessage: message };
      }

      if (followup) {
        await client.query(
          `UPDATE followups
           SET draft_message = $1, updated_at = NOW()
           WHERE id = $2 AND gym_location_id = $3`,
          [message, followup.id, actor.gym_location_id],
        );
      }
      const recommendationUpdate = await client.query(
        `UPDATE followup_recommendations
         SET draft_message = $1, updated_at = NOW()
         WHERE id = $2 AND status IN ('pending', 'approved')`,
        [message, recommendationId],
      );
      if (!recommendationUpdate.rowCount) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }
      const eventResult = await client.query(
        `INSERT INTO followup_events
           (customer_id, followup_id, pic_id, event_type, channel, note,
            result, performed_by, gym_location_id)
         VALUES ($1, $2, $3, 'activity', 'WhatsApp', $4, $5, $6, $7)
         RETURNING id, created_at AS "createdAt"`,
        [
          customerId,
          followup?.id || null,
          followup?.assigned_to || recommendation.assigned_to,
          message || 'Draft pesan dikosongkan.',
          recommendation.draft_message
            ? 'Draft manual diperbarui.'
            : 'Draft manual dibuat.',
          actor.id,
          actor.gym_location_id,
        ],
      );
      await client.query('COMMIT');
      return {
        draftMessage: message,
        eventId: eventResult.rows[0].id,
        createdAt: eventResult.rows[0].createdAt,
      };
    }

    const followupResult = await client.query(
      `SELECT id, assigned_to, draft_message
       FROM followups
       WHERE customer_id = $1
         AND gym_location_id = $3
         AND (
           status IN ('pending', 'in_progress', 'no_response', 'postponed')
           OR (
             status = 'completed'
             AND (
               NOT EXISTS (
                 SELECT 1
                 FROM followup_events reply
                 WHERE reply.followup_id = followups.id
                   AND reply.gym_location_id = $3
                   AND reply.event_type = 'status'
                   AND reply.new_status = 'completed'
                   AND reply.note = $2
               )
               OR EXISTS (
               SELECT 1
                 FROM followup_events reply
                 WHERE reply.followup_id = followups.id
                   AND reply.gym_location_id = $3
                   AND reply.event_type = 'status'
                   AND reply.new_status = 'completed'
                   AND reply.note = $2
                   AND reply.created_at >= (
                     SELECT MAX(sent.created_at)
                     FROM followup_events sent
                     WHERE sent.followup_id = followups.id
                       AND sent.gym_location_id = $3
                       AND sent.event_type = 'activity'
                       AND sent.channel = 'WhatsApp'
                       AND sent.result = ANY($4::text[])
                       AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
                   )
               )
             )
           )
         )
       ORDER BY updated_at DESC, created_at DESC
       LIMIT 1
       FOR UPDATE`,
      [
        customerId,
        confirmedReplyNote,
        actor.gym_location_id,
        confirmedWhatsAppResults,
      ],
    );
    if (!followupResult.rowCount) {
      await client.query('ROLLBACK');
      return { noActiveFollowup: true };
    }
    const followup = followupResult.rows[0];
    if (actor.role === 'staff' && followup.assigned_to !== actor.id) {
      await client.query('ROLLBACK');
      return { forbidden: true };
    }
    if (followup.draft_message === message) {
      await client.query('COMMIT');
      return { unchanged: true, draftMessage: message };
    }

    await client.query(
      `UPDATE followups
       SET draft_message = $1, updated_at = NOW()
       WHERE id = $2 AND gym_location_id = $3`,
      [message, followup.id, actor.gym_location_id],
    );
    const eventResult = await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, channel, note,
          result, performed_by, gym_location_id)
       VALUES ($1, $2, $3, 'activity', 'WhatsApp', $4, $5, $6, $7)
       RETURNING id, created_at AS "createdAt"`,
      [
        customerId,
        followup.id,
        followup.assigned_to || actor.id,
        message || 'Draft pesan dikosongkan.',
        followup.draft_message ? 'Draft manual diperbarui.' : 'Draft manual dibuat.',
        actor.id,
        actor.gym_location_id,
      ],
    );
    await client.query('COMMIT');
    return {
      draftMessage: message,
      eventId: eventResult.rows[0].id,
      createdAt: eventResult.rows[0].createdAt,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const createActivity = async ({
  customerId,
  channel,
  note,
  result,
  actor,
}) => {
  const client = await pool.connect();
  let event;
  try {
    await client.query('BEGIN');
    const customerResult = await client.query(
      `SELECT followup.id AS followup_id,
         followup.assigned_to
       FROM customers customer
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = $3
         AND membership.status = 'active'
       LEFT JOIN LATERAL (
         SELECT id, assigned_to
         FROM followups
         WHERE customer_id = customer.id
           AND gym_location_id = $3
           AND (
             status IN ('pending', 'in_progress', 'no_response', 'postponed')
             OR (
               status = 'completed'
               AND NOT EXISTS (
                 SELECT 1
                 FROM followup_events reply
                 WHERE reply.followup_id = followups.id
                   AND reply.gym_location_id = $3
                   AND reply.event_type = 'status'
                   AND reply.new_status = 'completed'
                   AND reply.note = $2
               )
             )
           )
         ORDER BY updated_at DESC, created_at DESC
         LIMIT 1
       ) followup ON TRUE
       WHERE customer.id = $1 AND customer.status = 'active'
       FOR UPDATE OF customer`,
      [customerId, confirmedReplyNote, actor.gym_location_id],
    );
    if (!customerResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const followup = customerResult.rows[0];
    if (!followup.followup_id) {
      await client.query('ROLLBACK');
      return { noActiveFollowup: true };
    }
    if (actor.role === 'staff' && followup.assigned_to !== actor.id) {
      await client.query('ROLLBACK');
      return { forbidden: true };
    }

    const resultRow = await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, channel, note,
          result, performed_by, gym_location_id)
       VALUES ($1, $2, $3, 'activity', $4, $5, $6, $7, $8)
       RETURNING id, event_type AS "eventType", channel, note, result,
         created_at AS "createdAt", performed_by AS "performedById",
         pic_id AS "picId"`,
      [
        customerId,
        followup.followup_id,
        followup.assigned_to,
        channel,
        note,
        result,
        actor.id,
        actor.gym_location_id,
      ],
    );
    event = resultRow.rows[0];
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const actorResult = await pool.query(
    'SELECT name FROM users WHERE id = $1',
    [actor.id],
  );
  const customer = await pool.query(
    'SELECT name AS "picName" FROM users WHERE id = $1',
    [event.picId],
  );

  return {
    ...event,
    performedBy: actorResult.rows[0]?.name || null,
    picName: customer.rows[0]?.picName || null,
  };
};

const createProgressNote = async ({
  customerId,
  locationId,
  status,
  note,
  actor,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const customer = await client.query(
      `SELECT customer.id, membership.pic_id
       FROM customers customer
       LEFT JOIN users customer_account
         ON customer_account.id = customer.user_id
         AND customer_account.role = 'customer'
       LEFT JOIN LATERAL (
         SELECT membership.id, membership.created_at, membership.pic_id
         FROM customer_memberships membership
         WHERE membership.customer_id = customer.id
           AND membership.gym_location_id = $2
           AND membership.status = 'active'
         ORDER BY membership.created_at DESC, membership.id DESC
         LIMIT 1
       ) membership ON TRUE
       WHERE customer.id = $1
         AND customer.status = 'active'
         AND (
           membership.id IS NOT NULL
           OR customer_account.gym_location_id = $2
         )
       ORDER BY membership.created_at DESC, membership.id DESC
       LIMIT 1
       FOR UPDATE OF customer`,
      [customerId, locationId],
    );
    if (!customer.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const eventResult = await client.query(
      `INSERT INTO followup_events
         (customer_id, pic_id, event_type, channel, note, result,
          performed_by, gym_location_id)
         VALUES ($1, $2, 'activity', 'Internal', $3, $4, $6, $5)
       RETURNING id, result AS status, note,
         created_at AS "createdAt", performed_by AS "performedById"`,
      [
        customerId,
        customer.rows[0].pic_id,
        note,
        status,
        locationId,
        actor.id,
      ],
    );
    await client.query('COMMIT');

    return {
      event: {
        ...eventResult.rows[0],
        performedBy: actor.name || null,
      },
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const FollowupRepositories = {
  findAll,
  findDashboard,
  findHistory,
  findSentMessages,
  getDraftGenerationContext,
  assignStaffToFollowup,
  confirmReply,
  confirmSentAndWait,
  saveDraft,
  createActivity,
  createProgressNote,
};

export default FollowupRepositories;
