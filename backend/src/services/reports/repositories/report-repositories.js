import pool from '../../../config/database.js';

const confirmedWhatsAppResult = 'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.';
const confirmedWhatsAppResults = [
  confirmedWhatsAppResult,
  `${confirmedWhatsAppResult} [Promo]`,
  `${confirmedWhatsAppResult} [Reminder]`,
  `${confirmedWhatsAppResult} [purpose=promo]`,
  `${confirmedWhatsAppResult} [purpose=return_visit]`,
];
const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';

const getAdminDashboard = async ({ locationId }) => {
  const result = await pool.query(
    `SELECT
       CASE
         WHEN $1::uuid IS NULL THEN (
           SELECT COUNT(customer.id)::int
           FROM customers customer
         )
         ELSE (
           SELECT COUNT(DISTINCT customer_id)::int
           FROM customer_memberships
           WHERE gym_location_id = $1
         )
       END AS "customerCount",
       (SELECT COUNT(id)::int
        FROM customer_memberships
        WHERE status = 'active'
          AND (
            membership_start IS NULL
            OR membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
          )
          AND membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
          AND ($1::uuid IS NULL OR gym_location_id = $1))
         AS "activeMemberships",
       (SELECT COUNT(id)::int
        FROM schedules
        WHERE status = 'scheduled'
          AND deleted_at IS NULL
          AND starts_at >= NOW()
          AND ($1::uuid IS NULL OR gym_location_id = $1))
         AS "scheduledSchedules",
       (SELECT COUNT(id)::int
        FROM followups
        WHERE status IN ('pending', 'in_progress', 'no_response', 'postponed', 'blocked')
          AND ($1::uuid IS NULL OR gym_location_id = $1))
         AS "openFollowups",
       (SELECT COUNT(id)::int
        FROM reminders
        WHERE status = 'scheduled'
          AND scheduled_at >= NOW()
          AND ($1::uuid IS NULL OR gym_location_id = $1))
         AS "scheduledReminders"`,
    [locationId],
  );
  return result.rows[0];
};

const getSummary = async ({ from, to, locationId }) => {
  const result = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int
        FROM reminders
        WHERE scheduled_at >= $1 AND scheduled_at < $2
          AND gym_location_id = $9
          AND status = 'scheduled') AS "scheduledReminders",
       (SELECT COUNT(*)::int
        FROM reminders
        WHERE sent_at >= $1 AND sent_at < $2
          AND gym_location_id = $9) AS "sentReminders",
       (SELECT COUNT(*)::int
        FROM reminders
        WHERE responded_at >= $1 AND responded_at < $2
          AND gym_location_id = $9) AS "responsesReceived",
       (SELECT COUNT(*)::int
        FROM reminders
        WHERE status = 'no_response'
          AND updated_at >= $1 AND updated_at < $2
          AND gym_location_id = $9) AS "noResponse",
       (SELECT COUNT(DISTINCT reply.followup_id)::int
        FROM followup_events reply
        WHERE reply.gym_location_id = $9
          AND reply.event_type = 'status'
          AND reply.new_status = 'completed'
          AND reply.note = $8
          AND reply.created_at >= $1 AND reply.created_at < $2
          AND reply.created_at >= (
            SELECT MAX(sent.created_at)
            FROM followup_events sent
            WHERE sent.gym_location_id = $9
              AND sent.followup_id = reply.followup_id
              AND sent.event_type = 'activity'
              AND sent.channel = 'WhatsApp'
              AND sent.result IN ($3, $4, $5, $6, $7)
              AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
          )) AS "completedFollowups",
       (SELECT COUNT(*)::int
        FROM followups
        WHERE status = 'postponed'
          AND gym_location_id = $9
          AND updated_at >= $1 AND updated_at < $2) AS "postponedFollowups",
       (SELECT COUNT(DISTINCT customer_id)::int
        FROM (
          SELECT customer_id
          FROM followup_recommendations
          WHERE priority = 'high'
            AND gym_location_id = $9
            AND status IN ('pending', 'approved')
            AND created_at >= $1 AND created_at < $2
          UNION
          SELECT customer_id
          FROM followups
          WHERE priority = 'high'
            AND gym_location_id = $9
            AND status IN ('pending', 'in_progress', 'no_response', 'postponed')
            AND created_at >= $1 AND created_at < $2
        ) high_priority) AS "highPriorityMembers",
       (SELECT COUNT(*)::int
        FROM followup_events event
        WHERE event.gym_location_id = $9
          AND event.event_type = 'activity'
          AND event.channel = 'WhatsApp'
          AND event.result IN ($3, $4, $5, $6, $7)
          AND NULLIF(BTRIM(event.note), '') IS NOT NULL
          AND event.created_at >= $1
          AND event.created_at < $2
       ) AS "followupMessagesSent",
       NULL::int AS "messagesRead",
       NULL::int AS "messagesReplied"`,
    [from, to, ...confirmedWhatsAppResults, confirmedReplyNote, locationId],
  );
  return result.rows[0];
};

const getFollowupFunnel = async ({ from, to, locationId }) => {
  const result = await pool.query(
    `WITH sent_in_period AS (
       SELECT followup_id, MAX(created_at) AS sent_at
       FROM followup_events
       WHERE gym_location_id = $9
         AND event_type = 'activity'
         AND channel = 'WhatsApp'
         AND result IN ($3, $4, $5, $6, $7)
         AND followup_id IS NOT NULL
         AND NULLIF(BTRIM(note), '') IS NOT NULL
         AND created_at >= $1 AND created_at < $2
       GROUP BY followup_id
     ),
     confirmed_replies AS (
       SELECT followup_id, MAX(created_at) AS replied_at
       FROM followup_events
       WHERE gym_location_id = $9
         AND event_type = 'status'
         AND new_status = 'completed'
         AND note = $8
       GROUP BY followup_id
     )
     SELECT
       COUNT(*)::int AS sent,
       COUNT(*) FILTER (
         WHERE confirmed_replies.replied_at IS NULL
            OR confirmed_replies.replied_at < sent_in_period.sent_at
       )::int AS waiting,
       COUNT(*) FILTER (
         WHERE confirmed_replies.replied_at >= sent_in_period.sent_at
       )::int AS completed
     FROM sent_in_period
     LEFT JOIN confirmed_replies
       ON confirmed_replies.followup_id = sent_in_period.followup_id`,
    [from, to, ...confirmedWhatsAppResults, confirmedReplyNote, locationId],
  );
  return result.rows[0];
};

const getDailySent = async ({ from, to, locationId }) => {
  const result = await pool.query(
    `WITH period AS (
       SELECT
         ($1::timestamptz AT TIME ZONE 'Asia/Jakarta')::date AS first_day,
         ($2::timestamptz AT TIME ZONE 'Asia/Jakarta')::date AS end_day
     ),
     days AS (
       SELECT series.day::date AS date
       FROM period
       CROSS JOIN LATERAL generate_series(
         period.first_day::timestamp,
         (period.end_day - 1)::timestamp,
         INTERVAL '1 day'
       ) AS series(day)
     ),
     sent AS (
       SELECT
         (event.created_at AT TIME ZONE 'Asia/Jakarta')::date AS date,
         COUNT(*)::int AS total
       FROM followup_events event
       WHERE event.gym_location_id = $8
         AND event.event_type = 'activity'
         AND event.channel = 'WhatsApp'
         AND event.result IN ($3, $4, $5, $6, $7)
         AND NULLIF(BTRIM(event.note), '') IS NOT NULL
         AND event.created_at >= $1 AND event.created_at < $2
       GROUP BY 1
     )
     SELECT days.date::text AS date, COALESCE(sent.total, 0)::int AS count
     FROM days
     LEFT JOIN sent USING (date)
     ORDER BY days.date`,
    [from, to, ...confirmedWhatsAppResults, locationId],
  );
  return result.rows;
};

const getStaffActivity = async ({ from, to, locationId }) => {
  const result = await pool.query(
    `WITH activity AS (
       SELECT event.performed_by AS user_id,
         COUNT(*) FILTER (WHERE event.event_type = 'activity')::int AS contacts,
         COUNT(*) FILTER (WHERE event.event_type = 'status')::int AS status_changes,
         0::int AS reminders_sent
       FROM followup_events event
       WHERE event.gym_location_id = $3
         AND event.channel IS DISTINCT FROM 'Internal'
         AND event.created_at >= $1 AND event.created_at < $2
         AND event.performed_by IS NOT NULL
       GROUP BY event.performed_by
       UNION ALL
       SELECT reminder.sent_by AS user_id,
         0::int, 0::int, COUNT(*)::int
       FROM reminders reminder
       WHERE reminder.gym_location_id = $3
         AND reminder.sent_at >= $1 AND reminder.sent_at < $2
         AND reminder.sent_by IS NOT NULL
       GROUP BY reminder.sent_by
     )
     SELECT staff_user.id AS "userId", staff_user.name, staff_user.role,
       SUM(activity.contacts)::int AS contacts,
       SUM(activity.status_changes)::int AS "statusChanges",
       SUM(activity.reminders_sent)::int AS "remindersSent",
       SUM(activity.contacts + activity.status_changes
         + activity.reminders_sent)::int AS total
     FROM activity
     JOIN users staff_user ON staff_user.id = activity.user_id
     GROUP BY staff_user.id
     ORDER BY total DESC, staff_user.name`,
    [from, to, locationId],
  );
  return result.rows;
};

const getActivities = async ({ from, to, locationId }) => {
  const result = await pool.query(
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
     LEFT JOIN customers customer ON customer.id = event.customer_id
     LEFT JOIN users actor ON actor.id = event.performed_by
     WHERE event.gym_location_id = $3
       AND event.event_type IN ('activity', 'status', 'approved', 'assigned')
       AND event.created_at >= $1 AND event.created_at < $2
     ORDER BY event.created_at DESC, event.id DESC`,
    [from, to, locationId],
  );
  return result.rows;
};

const getTrends = async ({ from, to, locationId }) => {
  const result = await pool.query(
    `WITH daily AS (
       SELECT
         (event.created_at AT TIME ZONE 'Asia/Jakarta')::date AS date,
         COUNT(*) FILTER (WHERE event.event_type = 'activity')::int AS contacts,
         COUNT(*) FILTER (WHERE event.event_type = 'status')::int AS followup_status_changes,
         0::int AS reminders_sent,
         0::int AS responses_received
       FROM followup_events event
       WHERE event.gym_location_id = $3
         AND event.channel IS DISTINCT FROM 'Internal'
         AND event.created_at >= $1 AND event.created_at < $2
       GROUP BY 1
       UNION ALL
       SELECT
         (reminder.sent_at AT TIME ZONE 'Asia/Jakarta')::date,
         0, 0, COUNT(*)::int, 0
       FROM reminders reminder
       WHERE reminder.gym_location_id = $3
         AND reminder.sent_at >= $1 AND reminder.sent_at < $2
       GROUP BY 1
       UNION ALL
       SELECT
         (reminder.responded_at AT TIME ZONE 'Asia/Jakarta')::date,
         0, 0, 0, COUNT(*)::int
       FROM reminders reminder
       WHERE reminder.gym_location_id = $3
         AND reminder.responded_at >= $1 AND reminder.responded_at < $2
       GROUP BY 1
     )
     SELECT date::text AS date,
       SUM(contacts)::int AS contacts,
       SUM(followup_status_changes)::int AS "followupStatusChanges",
       SUM(reminders_sent)::int AS "remindersSent",
       SUM(responses_received)::int AS "responsesReceived"
     FROM daily
     GROUP BY date
     ORDER BY date`,
    [from, to, locationId],
  );
  return result.rows;
};

const getReport = async ({ from, to, locationId }) => {
  const [summary, followupFunnel, dailySent, staffActivity, activities, trends] = await Promise.all([
    getSummary({ from, to, locationId }),
    getFollowupFunnel({ from, to, locationId }),
    getDailySent({ from, to, locationId }),
    getStaffActivity({ from, to, locationId }),
    getActivities({ from, to, locationId }),
    getTrends({ from, to, locationId }),
  ]);
  return {
    summary,
    followupFunnel,
    dailySent,
    staffActivity,
    activities,
    trends,
    from,
    to,
  };
};

const ReportRepositories = { getAdminDashboard, getReport };

export default ReportRepositories;
