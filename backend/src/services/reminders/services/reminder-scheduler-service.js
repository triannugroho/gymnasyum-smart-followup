import { randomUUID } from 'node:crypto';
import { getSchedulerPool } from '../../../config/database.js';
import RecommendationService from '../../followups/services/recommendation-service.js';
import { logServerError } from '../../../utils/server-error-logger.js';
import {
  getProvenanceContext,
  runWithProvenanceContext,
  setLocalProvenanceContext,
} from '../../../utils/provenance-context.js';

const appendScheduleEvent = async (
  client,
  reminder,
  eventType,
  newStatus,
  note,
) => {
  await client.query(
    `INSERT INTO reminder_events
       (reminder_id, customer_id, pic_id, event_type, previous_status,
         new_status, approval_status, message_snapshot, note, gym_location_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      reminder.id,
      reminder.customer_id,
      reminder.pic_id,
      eventType,
      reminder.status,
      newStatus,
      reminder.approval_status,
      reminder.message,
      note,
      reminder.gym_location_id,
    ],
  );
};

const reconcileScheduleReminders = async (
  client,
  scheduleId,
  { invalidateDraft = false } = {},
) => {
  const scheduleResult = await client.query(
    `SELECT id, title, type, customer_id, starts_at, status,
       gym_location_id,
       reminder_2h_enabled, created_by
     FROM schedules
     WHERE id = $1 AND deleted_at IS NULL`,
    [scheduleId],
  );
  if (!scheduleResult.rowCount) return;
  const schedule = scheduleResult.rows[0];
  const existingResult = await client.query(
    `SELECT reminder.id, reminder.customer_id, membership.pic_id,
       reminder.status, reminder.approval_status, reminder.message,
       reminder.scheduled_at, reminder.lead_minutes,
       reminder.gym_location_id
     FROM reminders reminder
     JOIN schedules schedule ON schedule.id = reminder.schedule_id
     LEFT JOIN LATERAL (
       SELECT customer_membership.pic_id
       FROM customer_memberships customer_membership
       WHERE customer_membership.customer_id = reminder.customer_id
         AND customer_membership.gym_location_id = schedule.gym_location_id
       ORDER BY
         CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
         customer_membership.created_at DESC,
         customer_membership.id DESC
       LIMIT 1
     ) membership ON TRUE
     WHERE reminder.schedule_id = $1 AND reminder.status = 'scheduled'
     FOR UPDATE OF reminder`,
    [scheduleId],
  );
  const participantsResult = await client.query(
    `SELECT customer.id, membership.pic_id
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
       AND membership.gym_location_id = $4
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
     WHERE customer.status = 'active'
       AND (
         EXISTS (
           SELECT 1 FROM schedule_members member
           WHERE member.schedule_id = $1
             AND member.customer_id = customer.id
             AND member.removed_at IS NULL
         )
         OR ($2 = 'personal_training' AND customer.id = $3)
       )`,
    [scheduleId, schedule.type, schedule.customer_id, schedule.gym_location_id],
  );
  const participants = new Map(
    participantsResult.rows.map((row) => [row.id, row]),
  );

  for (const reminder of existingResult.rows) {
    const participant = participants.get(reminder.customer_id);
    const leadDisabled = reminder.lead_minutes === 120
      && !schedule.reminder_2h_enabled;
    if (schedule.status !== 'scheduled' || !participant || leadDisabled) {
      await client.query(
        `UPDATE reminders
         SET status = 'cancelled', updated_at = NOW()
         WHERE id = $1`,
        [reminder.id],
      );
      await appendScheduleEvent(
        client,
        reminder,
        'cancelled',
        'cancelled',
        schedule.status === 'cancelled'
          ? 'Schedule was cancelled.'
          : 'Schedule membership or reminder option changed.',
      );
      continue;
    }

    const nextScheduledAt = new Date(
      new Date(schedule.starts_at).getTime() - reminder.lead_minutes * 60_000,
    );
    const currentScheduledAt = reminder.scheduled_at
      ? new Date(reminder.scheduled_at)
      : null;
    const dateChanged = !currentScheduledAt
      || currentScheduledAt.getTime() !== nextScheduledAt.getTime();
    if (dateChanged || invalidateDraft) {
      await client.query(
        `UPDATE reminders
         SET scheduled_at = $1,
             message = NULL,
             approval_status = 'pending',
             approved_by = NULL,
             approved_at = NULL,
             updated_at = NOW()
         WHERE id = $2`,
        [nextScheduledAt, reminder.id],
      );
      await appendScheduleEvent(
        client,
        reminder,
        'rescheduled',
        'scheduled',
        'Schedule details changed; reminder requires a new review.',
      );
    }
  }
};

const createUpcomingReminders = async (client) => {
  const result = await client.query(
    `WITH due_candidates AS (
       SELECT schedule.id AS schedule_id,
         schedule.gym_location_id,
         participant.customer_id,
         participant.pic_id,
         schedule.created_by,
         schedule.starts_at,
         1440::integer AS lead_minutes
       FROM schedules schedule
       JOIN LATERAL (
         SELECT member.customer_id, membership.pic_id
         FROM schedule_members member
         JOIN customers customer ON customer.id = member.customer_id
         JOIN customer_memberships membership
           ON membership.customer_id = customer.id
           AND membership.gym_location_id = schedule.gym_location_id
           AND membership.status = 'active'
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         WHERE member.schedule_id = schedule.id
           AND member.removed_at IS NULL
           AND customer.status = 'active'
         UNION ALL
         SELECT customer.id, membership.pic_id
         FROM customers customer
         JOIN customer_memberships membership
           ON membership.customer_id = customer.id
           AND membership.gym_location_id = schedule.gym_location_id
           AND membership.status = 'active'
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         WHERE schedule.type = 'personal_training'
           AND customer.id = schedule.customer_id
           AND NOT EXISTS (
             SELECT 1
             FROM schedule_members member
             WHERE member.schedule_id = schedule.id
               AND member.removed_at IS NULL
           )
           AND customer.status = 'active'
       ) participant ON TRUE
       WHERE schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.gym_location_id IS NOT NULL
         AND schedule.starts_at > NOW()
         AND schedule.starts_at <= NOW() + INTERVAL '24 hours'
       UNION ALL
       SELECT schedule.id,
         schedule.gym_location_id,
         participant.customer_id,
         participant.pic_id,
         schedule.created_by,
         schedule.starts_at,
         120::integer
       FROM schedules schedule
       JOIN LATERAL (
         SELECT member.customer_id, membership.pic_id
         FROM schedule_members member
         JOIN customers customer ON customer.id = member.customer_id
         JOIN customer_memberships membership
           ON membership.customer_id = customer.id
           AND membership.gym_location_id = schedule.gym_location_id
           AND membership.status = 'active'
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         WHERE member.schedule_id = schedule.id
           AND member.removed_at IS NULL
           AND customer.status = 'active'
         UNION ALL
         SELECT customer.id, membership.pic_id
         FROM customers customer
         JOIN customer_memberships membership
           ON membership.customer_id = customer.id
           AND membership.gym_location_id = schedule.gym_location_id
           AND membership.status = 'active'
           AND (
             membership.membership_start IS NULL
             OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
           )
           AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
         WHERE schedule.type = 'personal_training'
           AND customer.id = schedule.customer_id
           AND NOT EXISTS (
             SELECT 1
             FROM schedule_members member
             WHERE member.schedule_id = schedule.id
               AND member.removed_at IS NULL
           )
           AND customer.status = 'active'
       ) participant ON TRUE
       WHERE schedule.status = 'scheduled'
         AND schedule.deleted_at IS NULL
         AND schedule.gym_location_id IS NOT NULL
         AND schedule.reminder_2h_enabled = TRUE
         AND schedule.starts_at > NOW()
         AND schedule.starts_at <= NOW() + INTERVAL '2 hours'
     ),
     eligible_candidates AS (
       SELECT due_candidates.*,
         CASE
           WHEN pic.is_active = TRUE AND pic.role = 'staff'
           THEN pic.id
           ELSE NULL
         END AS eligible_pic_id
       FROM due_candidates
       LEFT JOIN users pic ON pic.id = due_candidates.pic_id
     )
     INSERT INTO reminders
       (customer_id, schedule_id, gym_location_id, type, channel, message, status, scheduled_at,
        lead_minutes, approval_status, assigned_to, created_by)
     SELECT customer_id, schedule_id, gym_location_id, 'schedule', 'whatsapp', NULL,
       'scheduled',
       starts_at - make_interval(mins => lead_minutes),
       lead_minutes, 'pending', eligible_pic_id, created_by
     FROM eligible_candidates
     WHERE NOT EXISTS (
       SELECT 1
       FROM reminders existing
       WHERE existing.schedule_id = eligible_candidates.schedule_id
         AND existing.customer_id = eligible_candidates.customer_id
         AND existing.lead_minutes = eligible_candidates.lead_minutes
         AND existing.status <> 'cancelled'
     )
     ON CONFLICT (schedule_id, customer_id, lead_minutes)
       WHERE schedule_id IS NOT NULL AND status = 'scheduled'
     DO NOTHING
     RETURNING id, customer_id, schedule_id, gym_location_id, assigned_to`,
  );

  for (const reminder of result.rows) {
    const customer = await client.query(
      `SELECT pic_id FROM customer_memberships
       WHERE customer_id = $1 AND gym_location_id = $2 AND status = 'active'
       ORDER BY created_at DESC LIMIT 1`,
      [reminder.customer_id, reminder.gym_location_id],
    );
    await client.query(
      `INSERT INTO reminder_events
         (reminder_id, customer_id, pic_id, event_type, new_status,
          approval_status, note, gym_location_id)
       VALUES ($1, $2, $3, 'created', 'scheduled', 'pending', $4, $5)`,
      [
        reminder.id,
        reminder.customer_id,
        customer.rows[0]?.pic_id || null,
        'Automatically generated schedule reminder; approval is required.',
        reminder.gym_location_id,
      ],
    );
  }
  return result.rowCount;
};

const moveSentRemindersToNoResponse = async (client) => {
  const result = await client.query(
    `UPDATE reminders
     SET status = 'no_response', updated_at = NOW()
     WHERE status = 'sent'
       AND sent_at <= NOW() - INTERVAL '24 hours'
     RETURNING id, customer_id, assigned_to, message, gym_location_id`,
  );
  for (const reminder of result.rows) {
    await client.query(
      `INSERT INTO reminder_events
         (reminder_id, customer_id, pic_id, event_type, previous_status,
          new_status, approval_status, message_snapshot, note, performed_by,
          gym_location_id)
       SELECT $1, $2, membership.pic_id, 'no_response', 'sent', 'no_response',
         'approved', $3, 'No customer response recorded within 24 hours.', NULL, $4
       FROM (SELECT $4::uuid AS gym_location_id) branch
       LEFT JOIN customer_memberships membership
         ON membership.customer_id = $2
         AND membership.gym_location_id = branch.gym_location_id
         AND membership.status = 'active'`,
      [
        reminder.id,
        reminder.customer_id,
        reminder.message,
        reminder.gym_location_id,
      ],
    );
  }
  return result.rowCount;
};

const createDailyStaffDigests = async (client) => {
  const localTime = await client.query(
    `SELECT (NOW() AT TIME ZONE 'Asia/Jakarta')::date AS local_date,
       (NOW() AT TIME ZONE 'Asia/Jakarta')::time AS local_time`,
  );
  if (localTime.rows[0].local_time < '08:00:00') return;

  await client.query(
    `INSERT INTO staff_notifications
       (user_id, gym_location_id, notification_type, notification_date, title, payload)
     SELECT staff.id,
       staff.gym_location_id,
       'daily_digest',
       (NOW() AT TIME ZONE 'Asia/Jakarta')::date,
       'Ringkasan pekerjaan harian',
       jsonb_build_object(
         'pendingApproval', (
           SELECT COUNT(*)::int
           FROM reminders reminder
           WHERE reminder.assigned_to = staff.id
             AND reminder.gym_location_id = staff.gym_location_id
             AND reminder.approval_status = 'pending'
             AND reminder.status = 'scheduled'
         ),
         'notSent', (
           SELECT COUNT(*)::int
           FROM reminders reminder
           WHERE reminder.assigned_to = staff.id
             AND reminder.gym_location_id = staff.gym_location_id
             AND reminder.status = 'scheduled'
             AND reminder.approval_status = 'approved'
         ),
         'noResponse', (
           SELECT COUNT(*)::int
           FROM reminders reminder
           WHERE reminder.assigned_to = staff.id
             AND reminder.gym_location_id = staff.gym_location_id
             AND reminder.status = 'no_response'
         ),
         'postponedFollowups', (
           SELECT COUNT(*)::int
           FROM followups followup
           WHERE followup.assigned_to = staff.id
             AND followup.gym_location_id = staff.gym_location_id
             AND followup.status = 'postponed'
         )
       )
     FROM users staff
     WHERE staff.role = 'staff' AND staff.is_active = TRUE
       AND staff.gym_location_id IS NOT NULL
     ON CONFLICT (user_id, notification_type, notification_date)
     DO NOTHING`,
  );
};

let isRunning = false;
let intervalHandle;

const claimSchedulerBatch = async (client) => {
  const context = getProvenanceContext();
  const slot = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  const leaseToken = randomUUID();
  const leaseUntil = new Date(Date.now() + 15 * 60_000);

  await client.query('BEGIN');
  const retryResult = await client.query(
    `SELECT id, source_reference, correlation_id, attempt_count, status
     FROM data_ingestion_batches
     WHERE job_name = 'reminder_scheduler'
       AND (
         status = 'retryable'
         OR (status = 'running' AND lease_until <= clock_timestamp())
       )
     ORDER BY scheduled_for DESC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
  );

  let batch;
  if (retryResult.rowCount) {
    batch = retryResult.rows[0];
    if (batch.attempt_count >= 5) {
      await client.query(
        `UPDATE data_ingestion_batch_attempts
         SET status = 'abandoned', completed_at = clock_timestamp()
         WHERE batch_id = $1 AND attempt_no = $2 AND status = 'running'`,
        [batch.id, batch.attempt_count],
      );
      await client.query(
        `UPDATE data_ingestion_batches
         SET status = 'failed',
             completed_at = clock_timestamp(),
             processed_count = 0,
             success_count = 0,
             failed_count = 0,
             active_attempt_no = NULL,
             lease_token = NULL,
             lease_until = NULL
         WHERE id = $1`,
        [batch.id],
      );
      await client.query('COMMIT');
      return null;
    }

    if (batch.status === 'running') {
      await client.query(
        `UPDATE data_ingestion_batch_attempts
         SET status = 'abandoned', completed_at = clock_timestamp()
         WHERE batch_id = $1 AND attempt_no = $2 AND status = 'running'`,
        [batch.id, batch.attempt_count],
      );
    }
    const attemptNo = batch.attempt_count + 1;
    await client.query(
      `UPDATE data_ingestion_batches
       SET status = 'running',
           started_at = clock_timestamp(),
           completed_at = NULL,
           processed_count = 0,
           success_count = 0,
           failed_count = 0,
           attempt_count = $2,
           active_attempt_no = $2,
           lease_token = $3,
           lease_until = $4
       WHERE id = $1`,
      [batch.id, attemptNo, leaseToken, leaseUntil],
    );
    await client.query(
      `INSERT INTO data_ingestion_batch_attempts
         (batch_id, attempt_no, lease_token, lease_until, status)
       VALUES ($1, $2, $3, $4, 'running')`,
      [batch.id, attemptNo, leaseToken, leaseUntil],
    );
    batch = {
      ...batch,
      attempt_count: attemptNo,
      correlation_id: batch.correlation_id || context.correlation_id,
    };
  } else {
    const created = await client.query(
      `INSERT INTO data_ingestion_batches (
         source_type, source_reference, actor_type, correlation_id,
         job_name, scheduled_for, status, started_at, attempt_count,
         active_attempt_no, lease_token, lease_until
       )
       VALUES (
         'scheduler', 'reminder_scheduler', 'system', $1,
         'reminder_scheduler', $2, 'running', clock_timestamp(), 1,
         1, $3, $4
       )
       ON CONFLICT (job_name, scheduled_for)
         WHERE source_type = 'scheduler'
       DO NOTHING
       RETURNING id, source_reference, correlation_id, attempt_count, status`,
      [context.correlation_id, slot, leaseToken, leaseUntil],
    );

    if (!created.rowCount) {
      await client.query('COMMIT');
      return null;
    }

    batch = created.rows[0];
    await client.query(
      `INSERT INTO data_ingestion_batch_attempts
         (batch_id, attempt_no, lease_token, lease_until, status)
       VALUES ($1, 1, $2, $3, 'running')`,
      [batch.id, leaseToken, leaseUntil],
    );
  }

  await client.query('COMMIT');
  return { ...batch, lease_token: leaseToken, lease_until: leaseUntil };
};

const recordSchedulerFailure = async (client, batch, error) => {
  const attemptStatus = batch.attempt_count >= 5 ? 'failed' : 'retryable';
  await client.query('BEGIN');
  await setLocalProvenanceContext(client, {
    source_type: 'scheduler',
    actor_type: 'system',
    ingestion_batch_id: batch.id,
    lease_token: batch.lease_token,
    correlation_id: batch.correlation_id,
  });
  await client.query(
    `UPDATE data_ingestion_batch_attempts
     SET status = 'failed',
         completed_at = clock_timestamp(),
         failure_reason_code = $3,
         processed_count = 0,
         success_count = 0,
         failed_count = 0
     WHERE batch_id = $1 AND attempt_no = $2 AND lease_token = $4`,
    [
      batch.id,
      batch.attempt_count,
      typeof error.code === 'string' ? error.code.slice(0, 64) : 'scheduler_error',
      batch.lease_token,
    ],
  );
  await client.query(
    `UPDATE data_ingestion_batches
     SET status = $2,
         completed_at = CASE WHEN $2 = 'failed' THEN clock_timestamp() ELSE NULL END,
         processed_count = 0,
         success_count = 0,
         failed_count = 0,
         active_attempt_no = NULL,
         lease_token = NULL,
         lease_until = NULL
     WHERE id = $1`,
    [batch.id, attemptStatus],
  );
  await client.query('COMMIT');
};

const runReminderScheduler = async () => {
  if (isRunning) return;
  isRunning = true;
  try {
    await runWithProvenanceContext(
      {
        source_type: 'scheduler',
        actor_type: 'system',
        provenance_contract_version: 2,
      },
      async () => {
        let client;
        let hasLock = false;
        let batch;
        try {
          client = await getSchedulerPool().connect();
          const lockResult = await client.query(
            'SELECT pg_try_advisory_lock(1794055029660) AS locked',
          );
          hasLock = lockResult.rows[0].locked;
          if (!hasLock) return;

          batch = await claimSchedulerBatch(client);
          if (!batch) return;

          await client.query('BEGIN');
          await setLocalProvenanceContext(client, {
            source_type: 'scheduler',
            actor_type: 'system',
            ingestion_batch_id: batch.id,
            lease_token: batch.lease_token,
            correlation_id: batch.correlation_id,
          });
          await createUpcomingReminders(client);
          await moveSentRemindersToNoResponse(client);
          await RecommendationService.generateRecommendations(client);
          await createDailyStaffDigests(client);

          const effectCounts = await client.query(
            `SELECT COUNT(*)::bigint AS processed_count,
               COUNT(*) FILTER (WHERE status = 'applied')::bigint AS success_count,
               COUNT(*) FILTER (WHERE status = 'no_change')::bigint AS no_change_count
             FROM data_ingestion_batch_effects
             WHERE batch_id = $1`,
            [batch.id],
          );
          const counts = effectCounts.rows[0];
          const processedCount = Number(counts.processed_count);
          const successCount = Number(counts.success_count) + Number(counts.no_change_count);

          await client.query(
            `UPDATE data_ingestion_batch_attempts
             SET status = 'succeeded',
                 completed_at = clock_timestamp(),
                 processed_count = $3,
                 success_count = $4,
                 failed_count = 0
             WHERE batch_id = $1 AND attempt_no = $2 AND lease_token = $5`,
            [batch.id, batch.attempt_count, processedCount, successCount, batch.lease_token],
          );
          await client.query(
            `UPDATE data_ingestion_batches
             SET status = 'succeeded',
                 completed_at = clock_timestamp(),
                 processed_count = $2,
                 success_count = $3,
                 failed_count = 0,
                 active_attempt_no = NULL,
                 lease_token = NULL,
                 lease_until = NULL
             WHERE id = $1`,
            [batch.id, processedCount, successCount],
          );
          await client.query('COMMIT');
        } catch (error) {
          if (client) {
            try {
              await client.query('ROLLBACK');
            } catch (rollbackError) {
              logServerError('scheduler.transaction_rollback_failed', rollbackError);
            }
            if (batch) {
              try {
                await recordSchedulerFailure(client, batch, error);
              } catch (recordError) {
                logServerError('scheduler.failure_record_failed', recordError);
              }
            }
          }
          throw error;
        } finally {
          try {
            if (client && hasLock) {
              await client.query('SELECT pg_advisory_unlock(1794055029660)');
            }
          } finally {
            if (client) client.release();
          }
        }
      },
    );
  } finally {
    isRunning = false;
  }
};

let activeRun = Promise.resolve();

const startReminderScheduler = () => {
  if (intervalHandle) return;
  const run = () => {
    if (isRunning) return;
    activeRun = runReminderScheduler().catch((error) => {
      logServerError('scheduler.run_failed', error);
    });
  };
  run();
  intervalHandle = setInterval(run, 60_000);
};

const stopReminderScheduler = async () => {
  if (intervalHandle) clearInterval(intervalHandle);
  intervalHandle = null;
  await activeRun;
};

const ReminderSchedulerService = {
  reconcileScheduleReminders,
  runReminderScheduler,
  startReminderScheduler,
  stopReminderScheduler,
};

export default ReminderSchedulerService;
