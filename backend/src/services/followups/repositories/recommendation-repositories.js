import pool from '../../../config/database.js';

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
const draftIntentByAction = new Map([
  ['Hubungi untuk perpanjangan', 'membership_review'],
  [
    'Tindak lanjuti reminder yang belum mendapat respons',
    'reminder_follow_up',
  ],
  ['Evaluasi pelanggan yang tidak aktif', 're_engagement'],
  ['Pantau aktivitas kunjungan', 'general_check_in'],
]);

const getDraftGenerationContext = async ({ id, locationId }) => {
  const result = await pool.query(
    `SELECT recommendation.status, recommendation.recommended_action,
       recommendation.priority,
       recommendation.source_snapshot,
       customer.status AS customer_status,
       customer.name AS "customerName",
       membership.status AS membership_status,
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       next_schedule.title AS "scheduleTitle",
       next_schedule.starts_at AS "scheduleStartsAt",
       location.name AS "locationName"
     FROM followup_recommendations recommendation
     JOIN customers customer ON customer.id = recommendation.customer_id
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
     JOIN gym_locations location ON location.id = $2
     LEFT JOIN LATERAL (
       SELECT schedule.title, schedule.starts_at
       FROM schedules schedule
       WHERE schedule.gym_location_id = $2
         AND schedule.deleted_at IS NULL
         AND schedule.status = 'scheduled'
         AND schedule.starts_at = NULLIF(
           recommendation.source_snapshot ->> 'nextScheduleAt', ''
         )::timestamptz
       ORDER BY schedule.id
       LIMIT 1
     ) next_schedule ON TRUE
     WHERE recommendation.id = $1
       AND recommendation.gym_location_id = $2`,
    [id, locationId],
  );
  if (!result.rowCount) return { notFound: true };
  const recommendation = result.rows[0];
  if (recommendation.status !== 'pending') return { alreadyReviewed: true };
  if (recommendation.customer_status !== 'active') return { inactiveCustomer: true };
  if (recommendation.membership_status !== 'active') return { noActiveMembership: true };
  const intent = draftIntentByAction.get(recommendation.recommended_action);
  if (!intent) return { unsupportedContext: true };
  return {
    intent,
    priority: recommendation.priority,
    customerName: recommendation.customerName,
    membershipPackage: recommendation.membershipPackage,
    membershipClass: recommendation.membershipClass,
    scheduleTitle: recommendation.scheduleTitle,
    scheduleStartsAt: recommendation.scheduleStartsAt,
    locationName: recommendation.locationName,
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
    const recommendationResult = await client.query(
      `SELECT recommendation.id, recommendation.customer_id,
         recommendation.status, recommendation.followup_id,
         recommendation.gym_location_id,
         customer.status AS customer_status,
         membership.pic_id
       FROM followup_recommendations recommendation
       JOIN customers customer ON customer.id = recommendation.customer_id
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = $2
         AND membership.status = 'active'
       WHERE recommendation.id = $1
         AND recommendation.gym_location_id = $2
       FOR UPDATE OF recommendation, customer`,
      [id, locationId],
    );
    if (!recommendationResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const recommendation = recommendationResult.rows[0];
    if (recommendation.status !== 'pending') {
      await client.query('ROLLBACK');
      return { alreadyReviewed: true };
    }
    if (recommendation.customer_status !== 'active') {
      await client.query('ROLLBACK');
      return { inactiveCustomer: true };
    }
    if (recommendation.followup_id) {
      const taskResult = await client.query(
        `SELECT id, customer_id, gym_location_id, status
         FROM followups
         WHERE id = $1 AND customer_id = $2 AND gym_location_id = $3
           AND status IN ('pending', 'in_progress', 'no_response')
         FOR UPDATE`,
        [
          recommendation.followup_id,
          recommendation.customer_id,
          locationId,
        ],
      );
      if (!taskResult.rowCount) {
        await client.query('ROLLBACK');
        return { invalidFollowup: true };
      }
      await client.query(
        `UPDATE followups
         SET draft_message = $1, updated_at = NOW()
         WHERE id = $2 AND customer_id = $3 AND gym_location_id = $4`,
        [draft, recommendation.followup_id, recommendation.customer_id, locationId],
      );
    }
    await client.query(
      `UPDATE followup_recommendations
       SET draft_message = $1, updated_at = NOW()
       WHERE id = $2 AND status = 'pending'
         AND gym_location_id = $3`,
      [draft, id, locationId],
    );
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, recommendation_id, event_type,
          note, result, performed_by, gym_location_id, genai_provider,
          genai_model, genai_prompt_version)
       VALUES ($1, $2, $3, $4, 'draft_generated', $5, 'pending_spv_review',
          $6, $7, $8, $9, $10)`,
      [
        recommendation.customer_id,
        recommendation.followup_id,
        recommendation.pic_id,
        id,
        draft,
        actorId,
        locationId,
        provider,
        model,
        promptVersion,
      ],
    );
    await client.query('COMMIT');
    return { status: 'generated', approvalStatus: 'pending' };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const findAllRecommendations = async (locationId) => {
  const result = await pool.query(
    `SELECT recommendation.id,
       recommendation.customer_id AS "customerId",
       customer.name AS "customerName",
    customer.status AS "customerStatus",
       customer.phone,
    membership.status AS "membershipStatus",
    membership.contact_permission AS "contactPermission",
    recommendation.gym_location_id AS "gymLocationId",
    location.name AS "gymLocationName",
    recommendation.followup_id AS "followupId",
       COALESCE(membership_package.name, membership.package_name_snapshot)
         AS "membershipPackage",
       membership_class.name AS "membershipClass",
       membership.membership_end AS "membershipEnd",
       membership.pic_id AS "picId",
       (membership.membership_package_id IS NULL
         AND membership.package_name_snapshot IS NOT NULL)
         AS "membershipPackageMappingRequired",
       pic.name AS "picName",
       recommendation.status,
       recommendation.priority,
       recommendation.reason,
       recommendation.recommended_action AS "recommendedAction",
       recommendation.source_snapshot AS "sourceSnapshot",
       next_schedule.title AS "scheduleTitle",
       next_schedule.starts_at AS "scheduleStartsAt",
       recommendation.assigned_to AS "assignedTo",
       assignee.name AS "assignedToName",
       followup.status AS "taskStatus",
       EXISTS (
         SELECT 1
         FROM followup_events reply
         WHERE reply.followup_id = followup.id
           AND reply.gym_location_id = $1
           AND reply.event_type = 'status'
           AND reply.new_status = 'completed'
           AND reply.note = $3
           AND reply.created_at >= (
             SELECT MAX(sent.created_at)
             FROM followup_events sent
             WHERE sent.followup_id = followup.id
               AND sent.gym_location_id = $1
               AND sent.event_type = 'activity'
               AND sent.channel = 'WhatsApp'
               AND sent.result = ANY($2::text[])
               AND NULLIF(BTRIM(sent.note), '') IS NOT NULL
           )
       ) AS "hasConfirmedReply",
       followup.assigned_to AS "followupAssignedTo",
       followupAssignee.name AS "followupAssignedToName",
       followupAssignee.is_active AS "followupAssigneeIsActive",
       followupAssignee.role AS "followupAssigneeRole",
       followupAssignee.gym_location_id AS "followupAssigneeLocationId",
       recommendation.draft_message AS "draftMessage",
       (SELECT MAX(sent.created_at)
        FROM followup_events sent
        WHERE sent.customer_id = customer.id
          AND sent.gym_location_id = $1
          AND sent.event_type = 'activity'
          AND sent.channel = 'WhatsApp'
          AND sent.result = ANY($2::text[])
          AND NULLIF(BTRIM(sent.note), '') IS NOT NULL)
         AS "lastConfirmedSendAt",
       recommendation.created_at AS "createdAt"
     FROM followup_recommendations recommendation
     JOIN customers customer ON customer.id = recommendation.customer_id
     JOIN gym_locations location
       ON location.id = recommendation.gym_location_id
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
       AND membership.gym_location_id = $1
       AND membership.status = 'active'
     LEFT JOIN schedule_packages membership_package
       ON membership_package.id = membership.membership_package_id
     LEFT JOIN schedule_classes membership_class
       ON membership_class.id = membership.membership_class_id
     LEFT JOIN LATERAL (
       SELECT schedule.title, schedule.starts_at
       FROM schedules schedule
       WHERE schedule.gym_location_id = $1
         AND schedule.deleted_at IS NULL
         AND schedule.status = 'scheduled'
         AND schedule.starts_at = NULLIF(
           recommendation.source_snapshot ->> 'nextScheduleAt', ''
         )::timestamptz
       ORDER BY schedule.id
       LIMIT 1
     ) next_schedule ON TRUE
     LEFT JOIN users pic ON pic.id = membership.pic_id
     LEFT JOIN users assignee ON assignee.id = recommendation.assigned_to
     LEFT JOIN followups followup
       ON followup.id = recommendation.followup_id
       AND followup.customer_id = customer.id
       AND followup.gym_location_id = $1
     LEFT JOIN users followupAssignee ON followupAssignee.id = followup.assigned_to
     WHERE recommendation.status = 'pending'
       AND recommendation.gym_location_id = $1
       AND customer.status = 'active'
     ORDER BY CASE recommendation.priority
       WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
       recommendation.created_at`,
    [locationId, confirmedWhatsAppResults, confirmedReplyNote],
  );
  return result.rows;
};

const reviewRecommendation = async ({
  id,
  decision,
  assignedTo,
  draftMessage,
  note,
  actorId,
  locationId,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const recommendationResult = await client.query(
      `SELECT recommendation.id, recommendation.customer_id,
         recommendation.status, recommendation.followup_id,
         recommendation.priority, recommendation.reason,
         recommendation.gym_location_id,
         customer.name AS customer_name,
         membership.pic_id,
         customer.status AS customer_status
       FROM followup_recommendations recommendation
       JOIN customers customer ON customer.id = recommendation.customer_id
       JOIN customer_memberships membership
         ON membership.customer_id = customer.id
         AND membership.gym_location_id = $2
         AND membership.status = 'active'
       WHERE recommendation.id = $1
         AND recommendation.gym_location_id = $2
       FOR UPDATE OF recommendation`,
      [id, locationId],
    );
    if (!recommendationResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const recommendation = recommendationResult.rows[0];
    if (recommendation.status !== 'pending') {
      await client.query('ROLLBACK');
      return { alreadyReviewed: true };
    }
    if (decision === 'approve' && recommendation.customer_status !== 'active') {
      await client.query('ROLLBACK');
      return { inactiveCustomer: true };
    }
    if (decision === 'dismiss') {
      await client.query(
        `UPDATE followup_recommendations
         SET status = 'dismissed', reviewed_by = $1,
             reviewed_at = NOW(), updated_at = NOW()
         WHERE id = $2`,
        [actorId, id],
      );
      await client.query(
        `INSERT INTO followup_events
           (customer_id, event_type, previous_status, new_status, note,
              performed_by, pic_id, gym_location_id)
           VALUES ($1, 'recommendation', 'pending', 'dismissed', $2, $3, $4, $5)`,
        [
          recommendation.customer_id,
          note?.trim() || recommendation.reason,
          actorId,
          recommendation.pic_id,
          locationId,
        ],
      );
      await client.query('COMMIT');
      return { status: 'dismissed' };
    }

    const assigneeResult = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND is_active = TRUE AND gym_location_id = $2
         AND (role = 'staff' OR (role = 'spv' AND id = $3))`,
      [assignedTo, locationId, actorId],
    );
    if (!assigneeResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidAssignee: true };
    }

    let followupId = recommendation.followup_id;
    let followupStatus = 'pending';
    if (followupId) {
      const existingFollowupResult = await client.query(
        `SELECT id, customer_id, gym_location_id, status
         FROM followups
         WHERE id = $1 AND customer_id = $2 AND gym_location_id = $3
           AND status IN ('pending', 'in_progress', 'no_response')
         FOR UPDATE`,
        [followupId, recommendation.customer_id, locationId],
      );
      if (!existingFollowupResult.rowCount) {
        await client.query('ROLLBACK');
        return { invalidFollowup: true };
      }
      followupStatus = existingFollowupResult.rows[0].status;
      const updateFollowupResult = await client.query(
        `UPDATE followups
         SET assigned_to = $1, approved_by = $2, approved_at = NOW(),
             draft_message = COALESCE(NULLIF($3, ''), draft_message),
             updated_at = NOW()
         WHERE id = $4 AND customer_id = $5 AND gym_location_id = $6`,
        [
          assignedTo,
          actorId,
          draftMessage?.trim() || '',
          followupId,
          recommendation.customer_id,
          locationId,
        ],
      );
      if (!updateFollowupResult.rowCount) {
        await client.query('ROLLBACK');
        return { invalidFollowup: true };
      }
    } else {
      const followupResult = await client.query(
        `INSERT INTO followups
           (customer_id, subject, status, priority, assigned_to, created_by,
            draft_message, approved_by, approved_at, gym_location_id)
        VALUES ($1, $2, 'pending', $3, $4, $5, $6, $5, NOW(), $7)
         RETURNING id`,
        [
          recommendation.customer_id,
          `Follow-up ${recommendation.customer_name}`,
          recommendation.priority === 'medium' ? 'normal' : recommendation.priority,
          assignedTo,
          actorId,
          draftMessage?.trim() || null,
          locationId,
        ],
      );
      followupId = followupResult.rows[0].id;
    }
    await client.query(
      `UPDATE followup_recommendations
       SET status = 'approved', followup_id = $1, assigned_to = $2,
           draft_message = COALESCE(NULLIF($3, ''), draft_message),
           reviewed_by = $4, reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $5`,
      [followupId, assignedTo, draftMessage?.trim() || '', actorId, id],
    );
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, event_type, previous_status, new_status,
          note, performed_by, pic_id, gym_location_id)
      VALUES ($1, $2, 'approved', $3, $3, $4, $5, $6, $7)`,
      [
        recommendation.customer_id,
        followupId,
        followupStatus,
        recommendation.reason,
        actorId,
        assignedTo,
        locationId,
      ],
    );
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, event_type, previous_status, new_status,
          note, performed_by, pic_id, gym_location_id)
      VALUES ($1, $2, 'assigned', $3, $3, $4, $5, $6, $7)`,
      [
        recommendation.customer_id,
        followupId,
        followupStatus,
        'PIC follow-up ditetapkan.',
        actorId,
        assignedTo,
        locationId,
      ],
    );
    await client.query('COMMIT');
    return { status: 'approved', followupId };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const assignPendingRecommendation = async ({
  id,
  assignedTo,
  actorId,
  locationId,
}) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const recommendationResult = await client.query(
      `SELECT recommendation.id, recommendation.customer_id,
         recommendation.status, recommendation.followup_id,
         recommendation.assigned_to, recommendation.gym_location_id,
         customer.status AS customer_status
       FROM followup_recommendations recommendation
       JOIN customers customer ON customer.id = recommendation.customer_id
       WHERE recommendation.id = $1
         AND recommendation.gym_location_id = $2
       FOR UPDATE OF recommendation, customer`,
      [id, locationId],
    );
    if (!recommendationResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    const recommendation = recommendationResult.rows[0];
    if (recommendation.status !== 'pending') {
      await client.query('ROLLBACK');
      return { invalidRecommendation: true };
    }
    if (recommendation.customer_status !== 'active') {
      await client.query('ROLLBACK');
      return { inactiveCustomer: true };
    }

    const staffResult = await client.query(
      `SELECT id, name
       FROM users
       WHERE id = $1 AND role = 'staff' AND is_active = TRUE
         AND gym_location_id = $2`,
      [assignedTo, locationId],
    );
    if (!staffResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidAssignee: true };
    }
    const staff = staffResult.rows[0];
    let linkedFollowup = null;
    if (recommendation.followup_id) {
      const followupResult = await client.query(
        `SELECT id, customer_id, gym_location_id, status, assigned_to
         FROM followups
         WHERE id = $1 AND customer_id = $2 AND gym_location_id = $3
           AND status IN ('pending', 'in_progress', 'no_response')
         FOR UPDATE`,
        [recommendation.followup_id, recommendation.customer_id, locationId],
      );
      if (!followupResult.rowCount) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }
      linkedFollowup = followupResult.rows[0];
    }

    if (
      recommendation.assigned_to === staff.id
      && (!linkedFollowup || linkedFollowup.assigned_to === staff.id)
    ) {
      await client.query('COMMIT');
      return {
        unchanged: true,
        recommendationId: id,
        assignedTo: staff.id,
        assignedToName: staff.name,
        followupId: linkedFollowup?.id || null,
      };
    }

    const assignmentResult = await client.query(
      `UPDATE followup_recommendations
       SET assigned_to = $1, updated_at = NOW()
       WHERE id = $2 AND status = 'pending'
         AND followup_id IS NOT DISTINCT FROM $3`,
      [staff.id, id, recommendation.followup_id],
    );
    if (!assignmentResult.rowCount) {
      await client.query('ROLLBACK');
      return { invalidRecommendation: true };
    }
    if (linkedFollowup) {
      const followupAssignment = await client.query(
        `UPDATE followups
         SET assigned_to = $1, updated_at = NOW()
         WHERE id = $2 AND customer_id = $3 AND gym_location_id = $4
           AND status IN ('pending', 'in_progress', 'no_response')`,
        [
          staff.id,
          linkedFollowup.id,
          recommendation.customer_id,
          locationId,
        ],
      );
      if (!followupAssignment.rowCount) {
        await client.query('ROLLBACK');
        return { invalidRecommendation: true };
      }
    }
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, event_type, note, performed_by, pic_id,
          gym_location_id)
       VALUES ($1, $2, 'assigned', $3, $4, $5, $6)`,
      [
        recommendation.customer_id,
        linkedFollowup?.id || null,
        'PIC rekomendasi ditetapkan kepada Staff.',
        actorId,
        staff.id,
        locationId,
      ],
    );
    await client.query('COMMIT');
    return {
      recommendationId: id,
      assignedTo: staff.id,
      assignedToName: staff.name,
      followupId: linkedFollowup?.id || null,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const RecommendationRepositories = {
  findAllRecommendations,
  getDraftGenerationContext,
  saveGeneratedDraft,
  reviewRecommendation,
  assignPendingRecommendation,
};

export default RecommendationRepositories;
