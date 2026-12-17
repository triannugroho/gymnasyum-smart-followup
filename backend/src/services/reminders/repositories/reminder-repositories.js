import pool from '../../../config/database.js';

const findAll = async ({ status, approval_status, search = '', user }) => {
  const values = [user.gym_location_id];
  const conditions = [];

  conditions.push('reminder.gym_location_id = $1');
  if (user.role === 'staff') {
    values.push(user.id);
    conditions.push(`reminder.assigned_to = $${values.length}`);
  }
  if (status) {
    values.push(status);
    conditions.push(`reminder.status = $${values.length}`);
  }
  if (approval_status) {
    values.push(approval_status);
    conditions.push(`reminder.approval_status = $${values.length}`);
  }
  if (search.trim()) {
    values.push(`%${search.trim()}%`);
    conditions.push(
      `(customer.name ILIKE $${values.length} OR customer.phone ILIKE $${values.length} OR schedule.title ILIKE $${values.length})`,
    );
  }

  const result = await pool.query(
    `WITH latest_followups AS (
       SELECT DISTINCT ON (customer_id)
         id, customer_id, status, priority
       FROM followups
       WHERE gym_location_id = $1
       ORDER BY customer_id,
         CASE WHEN status IN ('pending', 'in_progress', 'no_response', 'postponed')
           THEN 0 ELSE 1 END,
         updated_at DESC, created_at DESC
     )
     SELECT reminder.id,
       reminder.customer_id AS "customerId",
       customer.name AS "customerName",
       customer.phone,
       location.name AS "gymLocationName",
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       (membership.membership_package_id IS NULL
         AND membership.package_name_snapshot IS NOT NULL)
         AS "membershipPackageMappingRequired",
       COALESCE(recommendation.priority, latest_followups.priority) AS priority,
       reminder.schedule_id AS "scheduleId",
       schedule.title AS "scheduleTitle",
       schedule.starts_at AS "scheduleStartsAt",
       reminder.type,
       reminder.channel,
       reminder.message,
       reminder.status,
       reminder.lead_minutes AS "leadMinutes",
       reminder.approval_status AS "approvalStatus",
       reminder.scheduled_at AS "scheduledAt",
       reminder.sent_at AS "sentAt",
       reminder.responded_at AS "respondedAt",
       reminder.assigned_to AS "assignedTo",
       assignee.name AS "assignedToName",
       assignee.role AS "assignedToRole",
       reminder.approved_by AS "approvedBy",
       approver.name AS "approvedByName",
       reminder.approved_at AS "approvedAt",
       reminder.sent_by AS "sentBy",
       sender.name AS "sentByName",
       membership.pic_id AS "picId",
       pic.name AS "picName",
       pic.role AS "picRole",
       reminder.created_at AS "createdAt",
       reminder.updated_at AS "updatedAt"
     FROM reminders reminder
     JOIN customers customer ON customer.id = reminder.customer_id
     JOIN gym_locations location
       ON location.id = reminder.gym_location_id
     JOIN LATERAL (
       SELECT customer_membership.membership_package_id,
         customer_membership.membership_class_id,
         customer_membership.package_name_snapshot,
         customer_membership.pic_id
       FROM customer_memberships customer_membership
       WHERE customer_membership.customer_id = customer.id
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
     LEFT JOIN latest_followups ON latest_followups.customer_id = customer.id
     LEFT JOIN LATERAL (
       SELECT id, priority
       FROM followup_recommendations
       WHERE customer_id = customer.id
         AND gym_location_id = $1
         AND (
           status = 'pending'
           OR id = (
             SELECT followup_recommendation.id
             FROM followups followup
             JOIN followup_recommendations followup_recommendation
               ON followup_recommendation.followup_id = followup.id
             WHERE followup.id = latest_followups.id
             LIMIT 1
           )
         )
       ORDER BY created_at DESC
       LIMIT 1
     ) recommendation ON TRUE
     LEFT JOIN schedules schedule ON schedule.id = reminder.schedule_id
     LEFT JOIN users assignee ON assignee.id = reminder.assigned_to
     LEFT JOIN users approver ON approver.id = reminder.approved_by
     LEFT JOIN users sender ON sender.id = reminder.sent_by
     LEFT JOIN users pic
       ON pic.id = membership.pic_id
       AND pic.is_active = TRUE
       AND pic.role IN ('spv', 'staff')
     ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
     ORDER BY reminder.scheduled_at NULLS LAST, reminder.created_at DESC`,
    values,
  );
  return result.rows;
};

const findForAction = async (client, id, locationId) => {
  const result = await client.query(
    `SELECT reminder.id,
       reminder.customer_id,
       reminder.schedule_id,
       reminder.status,
       reminder.approval_status,
       reminder.message,
       reminder.scheduled_at,
       reminder.gym_location_id,
       reminder.assigned_to,
       customer.name AS customer_name,
       customer.status AS customer_status,
       membership.pic_id,
       membership.status AS membership_status,
       schedule.title AS schedule_title,
       schedule.starts_at AS schedule_starts_at
     FROM reminders reminder
     JOIN customers customer ON customer.id = reminder.customer_id
     JOIN LATERAL (
       SELECT customer_membership.pic_id,
         customer_membership.status
       FROM customer_memberships customer_membership
       WHERE customer_membership.customer_id = customer.id
         AND customer_membership.gym_location_id = $2
       ORDER BY
         CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
         customer_membership.created_at DESC
       LIMIT 1
     ) membership ON TRUE
     LEFT JOIN schedules schedule ON schedule.id = reminder.schedule_id
     WHERE reminder.id = $1
       AND reminder.gym_location_id = $2`,
    [id, locationId],
  );
  return result.rows[0] || null;
};

const getDraftGenerationContext = async ({ id, locationId }) => {
  const result = await pool.query(
    `SELECT reminder.status, reminder.approval_status,
       customer.status AS customer_status,
       customer.name AS "customerName",
       membership.status AS membership_status,
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       schedule.title AS "scheduleTitle",
       schedule.starts_at AS "scheduleStartsAt",
       location.name AS "locationName",
       COALESCE(recommendation.priority, latest_followup.priority, 'medium')
         AS priority
     FROM reminders reminder
     JOIN customers customer ON customer.id = reminder.customer_id
     JOIN LATERAL (
       SELECT customer_membership.status,
         customer_membership.membership_package_id,
         customer_membership.membership_class_id,
         customer_membership.package_name_snapshot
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
     LEFT JOIN schedules schedule
       ON schedule.id = reminder.schedule_id
       AND schedule.gym_location_id = $2
     JOIN gym_locations location ON location.id = $2
     LEFT JOIN LATERAL (
       SELECT recommendation_row.priority
       FROM followup_recommendations recommendation_row
       WHERE recommendation_row.customer_id = customer.id
         AND recommendation_row.gym_location_id = $2
         AND recommendation_row.status IN ('pending', 'approved')
       ORDER BY recommendation_row.created_at DESC
       LIMIT 1
     ) recommendation ON TRUE
     LEFT JOIN LATERAL (
       SELECT followup.priority
       FROM followups followup
       WHERE followup.customer_id = customer.id
         AND followup.gym_location_id = $2
       ORDER BY
         CASE WHEN followup.status IN ('pending', 'in_progress', 'no_response')
           THEN 0 ELSE 1 END,
         followup.updated_at DESC, followup.created_at DESC
       LIMIT 1
     ) latest_followup ON TRUE
     WHERE reminder.id = $1 AND reminder.gym_location_id = $2`,
    [id, locationId],
  );
  if (!result.rowCount) return { notFound: true };
  const reminder = result.rows[0];
  if (reminder.status !== 'scheduled') return { notSchedulable: true };
  if (reminder.customer_status !== 'active') return { inactiveCustomer: true };
  if (reminder.membership_status !== 'active') return { noActiveMembership: true };
  if (reminder.approval_status === 'approved') return { alreadyApproved: true };
  return {
    intent: 'upcoming_schedule_reminder',
    priority: reminder.priority,
    customerName: reminder.customerName,
    membershipPackage: reminder.membershipPackage,
    membershipClass: reminder.membershipClass,
    scheduleTitle: reminder.scheduleTitle,
    scheduleStartsAt: reminder.scheduleStartsAt,
    locationName: reminder.locationName,
  };
};

const saveGeneratedDraft = async ({
  id,
  locationId,
  actorId,
  draft,
  provider,
  model,
  promptVersion,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reminder = await findForAction(client, id, locationId);
    if (!reminder) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (reminder.status !== 'scheduled') {
      await client.query('ROLLBACK');
      return { notSchedulable: true };
    }
    if (reminder.approval_status === 'approved') {
      await client.query('ROLLBACK');
      return { alreadyApproved: true };
    }
    if (reminder.customer_status !== 'active') {
      await client.query('ROLLBACK');
      return { inactiveCustomer: true };
    }

    const membershipResult = await client.query(
      `SELECT status
       FROM customer_memberships
       WHERE customer_id = $1 AND gym_location_id = $2
         AND status = 'active'
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [reminder.customer_id, locationId],
    );
    if (!membershipResult.rowCount) {
      await client.query('ROLLBACK');
      return { noActiveMembership: true };
    }
    const update = await client.query(
      `UPDATE reminders
       SET message = $1, approval_status = 'pending',
           approved_by = NULL, approved_at = NULL, updated_at = NOW()
       WHERE id = $2 AND gym_location_id = $3
         AND status = 'scheduled'
         AND approval_status IS NOT DISTINCT FROM $4
       RETURNING id`,
      [draft, id, locationId, reminder.approval_status],
    );
    if (!update.rowCount) {
      await client.query('ROLLBACK');
      return { notSchedulable: true };
    }
    await appendEvent(client, reminder, {
      eventType: 'draft_generated',
      previousStatus: reminder.status,
      newStatus: reminder.status,
      approvalStatus: 'pending',
      message: draft,
      note: provider === 'local_template'
        ? 'Draft template lokal berbasis konteks dibuat dan menunggu tinjauan SPV.'
        : 'Draft GenAI dibuat dan menunggu tinjauan SPV.',
      actorId,
      genaiProvider: provider,
      genaiModel: model,
      genaiPromptVersion: promptVersion,
    });
    await client.query('COMMIT');
    return { status: 'generated', approvalStatus: 'pending' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const appendEvent = async (
  client,
  reminder,
  {
    eventType,
    previousStatus,
    newStatus,
    approvalStatus,
    message,
    note,
    actorId,
    genaiProvider = null,
    genaiModel = null,
    genaiPromptVersion = null,
  },
) => {
  await client.query(
    `INSERT INTO reminder_events
       (reminder_id, customer_id, pic_id, event_type, previous_status,
        new_status, approval_status, message_snapshot, note, performed_by,
        gym_location_id, genai_provider, genai_model, genai_prompt_version,
        created_at)
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
       pg_catalog.clock_timestamp()
     )`,
    [
      reminder.id,
      reminder.customer_id,
      reminder.pic_id,
      eventType,
      previousStatus || null,
      newStatus || null,
      approvalStatus || null,
      message ?? null,
      note || null,
      actorId || null,
      reminder.gym_location_id,
      genaiProvider,
      genaiModel,
      genaiPromptVersion,
    ],
  );
};

const review = async ({
  id,
  message,
  decision,
  assignedTo,
  note,
  actorId,
  locationId,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reminder = await findForAction(client, id, locationId);
    if (!reminder) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (reminder.status === 'cancelled') {
      await client.query('ROLLBACK');
      return { cancelled: true };
    }
    if (reminder.status !== 'scheduled') {
      await client.query('ROLLBACK');
      return { notSchedulable: true };
    }
    if (decision === 'approve') {
      const assignee = await client.query(
        `SELECT id FROM users
         WHERE id = $1 AND role = 'spv' AND is_active = TRUE
           AND gym_location_id = $2`,
        [assignedTo, locationId],
      );
      if (!assignee.rowCount) {
        await client.query('ROLLBACK');
        return { invalidAssignee: true };
      }
    }

    const approvalStatus = decision === 'approve' ? 'approved' : 'rejected';
    let update;
    if (decision === 'approve') {
      update = await client.query(
        `UPDATE reminders
         SET message = $1, approval_status = 'approved',
             assigned_to = $2, approved_by = $3, approved_at = NOW(),
             updated_at = NOW()
         WHERE id = $4 AND gym_location_id = $5
           AND status = 'scheduled'
           AND approval_status IS NOT DISTINCT FROM $6
         RETURNING id`,
        [message, assignedTo, actorId, id, locationId, reminder.approval_status],
      );
    } else {
      update = await client.query(
        `UPDATE reminders
         SET message = $1, approval_status = 'rejected',
             approved_by = NULL, approved_at = NULL, updated_at = NOW()
         WHERE id = $2 AND gym_location_id = $3
           AND status = 'scheduled'
           AND approval_status IS NOT DISTINCT FROM $4
         RETURNING id`,
        [message, id, locationId, reminder.approval_status],
      );
    }
    if (!update.rowCount) {
      await client.query('ROLLBACK');
      return { notSchedulable: true };
    }
    await appendEvent(client, reminder, {
      eventType: decision === 'approve' ? 'approved' : 'rejected',
      previousStatus: reminder.status,
      newStatus: reminder.status,
      approvalStatus,
      message,
      note,
      actorId,
    });
    if (decision === 'approve' && reminder.assigned_to !== assignedTo) {
      await client.query(
        `INSERT INTO reminder_events
           (reminder_id, customer_id, pic_id, event_type, previous_status,
            new_status, approval_status, note, performed_by, gym_location_id)
         VALUES ($1, $2, $3, 'assigned', $4, $5, 'approved', $6, $7, $8)`,
        [
          reminder.id,
          reminder.customer_id,
          assignedTo,
          reminder.status,
          reminder.status,
          'Reminder ditugaskan kepada SPV.',
          actorId,
          locationId,
        ],
      );
    }
    await client.query('COMMIT');
    return { approvalStatus };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const markSent = async ({ id, actor }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reminder = await findForAction(
      client,
      id,
      actor.gym_location_id,
    );
    if (!reminder) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (reminder.status !== 'scheduled' || reminder.approval_status !== 'approved') {
      await client.query('ROLLBACK');
      return { notApproved: true };
    }
    if (!reminder.message?.trim()) {
      await client.query('ROLLBACK');
      return { missingMessage: true };
    }
    if (reminder.scheduled_at && new Date(reminder.scheduled_at) > new Date()) {
      await client.query('ROLLBACK');
      return { notDue: true };
    }
    if (
      actor.role !== 'spv'
      || !actor.gym_location_id
      || actor.gym_location_status !== 'active'
    ) {
      await client.query('ROLLBACK');
      return { forbidden: true };
    }

    const update = await client.query(
      `UPDATE reminders
       SET status = 'sent', sent_at = NOW(), sent_by = $1, updated_at = NOW()
       WHERE id = $2 AND gym_location_id = $3
         AND status = 'scheduled'
         AND approval_status = 'approved'
         AND (scheduled_at IS NULL OR scheduled_at <= NOW())
       RETURNING id`,
      [actor.id, id, actor.gym_location_id],
    );
    if (!update.rowCount) {
      await client.query('ROLLBACK');
      return { notApproved: true };
    }
    await appendEvent(client, reminder, {
      eventType: 'sent',
      previousStatus: 'scheduled',
      newStatus: 'sent',
      approvalStatus: 'approved',
      message: reminder.message,
      note: 'Manual delivery confirmed by SPV.',
      actorId: actor.id,
    });
    await client.query('COMMIT');
    return { status: 'sent' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const setResponse = async ({ id, responded, note, actor }) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reminder = await findForAction(
      client,
      id,
      actor.gym_location_id,
    );
    if (!reminder) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (reminder.status !== 'sent' && reminder.status !== 'no_response') {
      await client.query('ROLLBACK');
      return { notSent: true };
    }
    if (
      actor.role !== 'spv'
      || !actor.gym_location_id
      || actor.gym_location_status !== 'active'
    ) {
      await client.query('ROLLBACK');
      return { forbidden: true };
    }
    const nextStatus = responded ? 'responded' : 'no_response';
    const previousStatus = reminder.status;
    const update = await client.query(
      `UPDATE reminders
       SET status = $1,
           responded_at = CASE WHEN $2 THEN NOW() ELSE responded_at END,
           updated_at = NOW()
       WHERE id = $3 AND gym_location_id = $4
         AND status = $5
       RETURNING id`,
      [nextStatus, responded, id, actor.gym_location_id, previousStatus],
    );
    if (!update.rowCount) {
      await client.query('ROLLBACK');
      return { notSent: true };
    }
    await appendEvent(client, reminder, {
      eventType: nextStatus,
      previousStatus,
      newStatus: nextStatus,
      approvalStatus: reminder.approval_status,
      message: reminder.message,
      note,
      actorId: actor.id,
    });
    await client.query('COMMIT');
    return { status: nextStatus };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const findEvents = async (id, actor) => {
  const values = [id, actor.gym_location_id];
  const conditions = [
    'event.reminder_id = $1',
    'event.gym_location_id = $2',
  ];
  if (actor.role === 'staff') {
    values.push(actor.id);
    conditions.push(`reminder.assigned_to = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT event.id,
       event.customer_id AS "customerId",
       customer.name AS "customerName",
       event.pic_id AS "picId",
       pic.name AS "picName",
       event.event_type AS "eventType",
       event.previous_status AS "previousStatus",
       event.new_status AS "newStatus",
       event.approval_status AS "approvalStatus",
       event.message_snapshot AS message,
       event.note,
       event.genai_provider AS "genaiProvider",
       event.genai_model AS "genaiModel",
       event.genai_prompt_version AS "genaiPromptVersion",
       event.created_at AS "createdAt",
       event.performed_by AS "performedById",
       actor.name AS "performedBy"
     FROM reminder_events event
     JOIN reminders reminder ON reminder.id = event.reminder_id
     JOIN customers customer ON customer.id = event.customer_id
     LEFT JOIN users pic ON pic.id = event.pic_id
     LEFT JOIN users actor ON actor.id = event.performed_by
     WHERE ${conditions.join(' AND ')}
     ORDER BY event.created_at DESC, event.id DESC`,
    values,
  );
  return result.rows;
};

const findNotifications = async (userId, locationId) => {
  const result = await pool.query(
    `SELECT id,
       notification_type AS type,
       notification_date AS date,
       title,
       payload,
       read_at AS "readAt",
       created_at AS "createdAt"
     FROM staff_notifications
     WHERE user_id = $1 AND gym_location_id = $2
     ORDER BY notification_date DESC, created_at DESC
     LIMIT 30`,
    [userId, locationId],
  );
  return result.rows;
};

const markNotificationRead = async (id, userId, locationId) => {
  const result = await pool.query(
    `UPDATE staff_notifications
     SET read_at = COALESCE(read_at, NOW())
     WHERE id = $1 AND user_id = $2 AND gym_location_id = $3
     RETURNING id, read_at AS "readAt"`,
    [id, userId, locationId],
  );
  return result.rows[0] || null;
};

const findNotificationById = async (id, locationId) => {
  const result = await pool.query(
    `SELECT id FROM staff_notifications
     WHERE id = $1 AND gym_location_id = $2`,
    [id, locationId],
  );
  return result.rowCount > 0;
};

const ReminderRepositories = {
  findAll,
  getDraftGenerationContext,
  saveGeneratedDraft,
  review,
  markSent,
  setResponse,
  findEvents,
  findNotifications,
  markNotificationRead,
  findNotificationById,
};

export default ReminderRepositories;
