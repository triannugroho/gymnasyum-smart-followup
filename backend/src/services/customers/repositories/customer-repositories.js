import pool from '../../../config/database.js';
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from '../../../utils/customer-phone.js';
import {
  getRemainingSessionsForMembership,
  reconcileFutureBookingsForMembership,
} from './membership-schedule-reconciler.js';

const customerSelect = `
  SELECT
    c.id, c.name, c.email, c.phone, c.gender, c.address,
    membership.notes,
    COALESCE(membership_package.name, membership.package_name_snapshot) AS membership_package,
    membership.membership_package_id AS membership_package_id,
    membership.membership_class_id AS membership_class_id,
    membership.trainer_id,
    membership_package.usage_type AS membership_package_type,
    membership_class.name AS membership_class_name,
    membership.id AS membership_id,
    COALESCE(membership.session_quota, membership_package.session_quota)
      AS session_quota,
    CASE
      WHEN COALESCE(membership.session_quota, membership_package.session_quota) IS NULL
        THEN NULL
      ELSE GREATEST(
        COALESCE(membership.session_quota, membership_package.session_quota)
          - COALESCE(session_usage.used_sessions, 0),
        0
      )
    END AS remaining_sessions,
    (
      membership.membership_package_id IS NOT NULL
      OR membership.membership_class_id IS NOT NULL
    ) AS membership_verified,
    (
      membership.membership_package_id IS NULL
      AND membership.package_name_snapshot IS NOT NULL
    ) AS membership_package_mapping_required,
    (
      (
        membership.membership_package_id IS NOT NULL
        OR membership.membership_class_id IS NOT NULL
      )
      AND membership.status = 'active'
      AND (
        membership.membership_start IS NULL
        OR membership.membership_start <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
      )
      AND membership.membership_end >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
    ) AS membership_current,
    membership.membership_start::text AS membership_start,
    membership.membership_end::text AS membership_end,
    membership.contact_permission,
    membership.pic_id,
    pic.name AS pic_name,
    COALESCE(membership.status, c.status) AS status,
    (membership.id IS NOT NULL) AS has_membership,
    membership.created_at,
    COALESCE(assigned_trainer.name, membership_trainer.name) AS trainer_name,
    latest_progress.result AS last_followup_status,
    latest_progress.note AS last_followup_note,
    latest_progress.created_at AS last_followup_at,
    latest_progress_actor.name AS last_followup_by,
    c.created_at AS customer_created_at,
    c.updated_at AS customer_updated_at,
    visits.last_visit
  FROM customers c
  LEFT JOIN LATERAL (
    SELECT
      customer_membership.id,
      customer_membership.gym_location_id,
      customer_membership.membership_package_id,
      customer_membership.membership_class_id,
      customer_membership.trainer_id,
      customer_membership.session_quota,
      customer_membership.package_name_snapshot,
      customer_membership.membership_start,
      customer_membership.membership_end,
      customer_membership.session_usage_started_at,
      customer_membership.contact_permission,
      customer_membership.pic_id,
      customer_membership.status,
      customer_membership.created_at,
      customer_membership.notes
    FROM customer_memberships customer_membership
    WHERE customer_membership.customer_id = c.id
      AND customer_membership.gym_location_id = $1
    ORDER BY
      CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
      customer_membership.created_at DESC,
      customer_membership.id DESC
    LIMIT 1
  ) membership ON TRUE
  LEFT JOIN users customer_account
    ON customer_account.id = c.user_id
    AND customer_account.role = 'customer'
  LEFT JOIN schedule_packages membership_package
    ON membership_package.id = membership.membership_package_id
  LEFT JOIN schedule_classes membership_class
    ON membership_class.id = membership.membership_class_id
  LEFT JOIN schedule_trainers membership_trainer
    ON membership_trainer.id = membership.trainer_id
  LEFT JOIN users pic
    ON pic.id = membership.pic_id
    AND pic.is_active = TRUE
    AND pic.role IN ('spv', 'staff')
    AND pic.gym_location_id = membership.gym_location_id
  LEFT JOIN LATERAL (
    SELECT COALESCE(trainer.name, schedule.trainer_name) AS name
    FROM schedules schedule
    LEFT JOIN schedule_trainers trainer
      ON trainer.id = schedule.trainer_id
    WHERE schedule.gym_location_id = $1
      AND schedule.deleted_at IS NULL
      AND schedule.status IN ('scheduled', 'completed')
      AND (
        schedule.customer_id = c.id
        OR EXISTS (
          SELECT 1
          FROM schedule_members schedule_member
          WHERE schedule_member.schedule_id = schedule.id
            AND schedule_member.customer_id = c.id
            AND schedule_member.removed_at IS NULL
        )
      )
      AND COALESCE(trainer.name, schedule.trainer_name) IS NOT NULL
    ORDER BY
      CASE
        WHEN schedule.status = 'scheduled' AND schedule.starts_at >= NOW()
          THEN 0
        ELSE 1
      END,
      CASE
        WHEN schedule.status = 'scheduled' AND schedule.starts_at >= NOW()
          THEN schedule.starts_at
        ELSE NULL
      END,
      schedule.starts_at DESC,
      schedule.id
    LIMIT 1
  ) assigned_trainer ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS used_sessions
    FROM attendances attendance
    JOIN schedules schedule
      ON schedule.id = attendance.schedule_id
      AND schedule.gym_location_id = $1
    WHERE attendance.customer_id = c.id
      AND attendance.status IN ('present', 'late')
      AND (
        (
          membership_package.usage_type = 'group_class'
          AND schedule.type = 'group_class'
          AND (
            membership.membership_class_id IS NULL
            OR schedule.class_id = membership.membership_class_id
          )
        )
        OR (
          membership_package.usage_type = 'personal_training'
          AND schedule.type = 'personal_training'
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
      AND (
        membership.membership_start IS NULL
        OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
          >= membership.membership_start
      )
      AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
        <= membership.membership_end
      AND (
        membership.session_usage_started_at IS NULL
        OR schedule.starts_at >= membership.session_usage_started_at
      )
      AND (
        membership.session_usage_started_at IS NULL
        OR COALESCE(attendance.checked_in_at, attendance.created_at)
          >= membership.session_usage_started_at
      )
  ) session_usage ON TRUE
  LEFT JOIN LATERAL (
    SELECT event.result, event.note, event.created_at, event.performed_by
    FROM followup_events event
    WHERE event.customer_id = c.id
      AND event.gym_location_id = $1
      AND event.event_type = 'activity'
      AND event.channel = 'Internal'
      AND event.result IN (
        'needs_contact', 'contacted', 'reschedule', 'renew_membership'
      )
    ORDER BY event.created_at DESC, event.id DESC
    LIMIT 1
  ) latest_progress ON TRUE
  LEFT JOIN users latest_progress_actor
    ON latest_progress_actor.id = latest_progress.performed_by
    AND latest_progress_actor.gym_location_id = $1
  LEFT JOIN (
    SELECT attendance.customer_id,
      MAX(COALESCE(attendance.checked_in_at, attendance.created_at)) AS last_visit
    FROM attendances attendance
    JOIN schedules schedule
      ON schedule.id = attendance.schedule_id
      AND schedule.gym_location_id = $1
    WHERE attendance.status IN ('present', 'late')
    GROUP BY attendance.customer_id
  ) visits ON visits.customer_id = c.id
`;

const findAll = async ({
  search = '',
  status,
  activeMembershipOnly = false,
  limit = 10,
  offset = 0,
  locationId,
}) => {
  const values = [locationId];
  const conditions = [
    '(membership.id IS NOT NULL OR customer_account.gym_location_id = $1)',
  ];

  if (search) {
    values.push(`%${search}%`);
    conditions.push(
      `(c.name ILIKE $${values.length}
        OR c.email ILIKE $${values.length}
        OR c.phone ILIKE $${values.length}
        OR COALESCE(membership_package.name, membership.package_name_snapshot) ILIKE $${values.length}
        OR membership_class.name ILIKE $${values.length}
        OR pic.name ILIKE $${values.length})`,
    );
  }

  if (status) {
    values.push(status);
    conditions.push(`COALESCE(membership.status, c.status) = $${values.length}`);
  }

  if (activeMembershipOnly) {
    conditions.push(`(
      c.status = 'active'
      AND membership.status = 'active'
      AND (
        membership.membership_start IS NULL
        OR membership.membership_start
          <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
      )
      AND membership.membership_end
        >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
      AND (
        membership.membership_package_id IS NOT NULL
        OR membership.membership_class_id IS NOT NULL
      )
    )`);
  }

  const whereClause = conditions.length
    ? `WHERE ${conditions.join(' AND ')}`
    : '';

  values.push(limit);
  const limitIndex = values.length;
  values.push(offset);
  const offsetIndex = values.length;

  const countValues = values.slice(0, values.length - 2);
  const [data, count] = await Promise.all([
    pool.query(
      `${customerSelect}
       ${whereClause}
       ORDER BY membership.created_at DESC NULLS LAST, c.name
       LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      values,
    ),
    pool.query(
      `SELECT COUNT(c.id) AS total
       FROM customers c
       LEFT JOIN LATERAL (
         SELECT
           customer_membership.id,
           customer_membership.gym_location_id,
           customer_membership.membership_package_id,
           customer_membership.membership_class_id,
           customer_membership.package_name_snapshot,
           customer_membership.membership_start,
           customer_membership.membership_end,
           customer_membership.pic_id,
           customer_membership.status
         FROM customer_memberships customer_membership
         WHERE customer_membership.customer_id = c.id
           AND customer_membership.gym_location_id = $1
         ORDER BY
           CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
           customer_membership.created_at DESC,
           customer_membership.id DESC
         LIMIT 1
       ) membership ON TRUE
       LEFT JOIN users customer_account
         ON customer_account.id = c.user_id
         AND customer_account.role = 'customer'
       LEFT JOIN schedule_packages membership_package
         ON membership_package.id = membership.membership_package_id
       LEFT JOIN schedule_classes membership_class
         ON membership_class.id = membership.membership_class_id
       LEFT JOIN users pic
         ON pic.id = membership.pic_id
         AND pic.is_active = TRUE
         AND pic.role IN ('spv', 'staff')
         AND pic.gym_location_id = membership.gym_location_id
       ${whereClause}`,
      countValues,
    ),
  ]);

  return {
    customers: data.rows,
    total: Number(count.rows[0].total),
  };
};

const findById = async (id, locationId) => {
  const result = await pool.query(
    `${customerSelect}
     WHERE c.id = $2
       AND (membership.id IS NOT NULL OR customer_account.gym_location_id = $1)`,
    [locationId, id],
  );
  return result.rows[0] || null;
};

const resolveMembership = async (
  client,
  packageId,
  classId,
  locationId,
  trainerId,
) => {
  if (!packageId && !classId) {
    return { invalid: true, reason: 'membership_required' };
  }

  let membershipPackage = null;
  if (packageId) {
    const packageResult = await client.query(
      `SELECT package.id, package.name, package.usage_type, package.session_quota
       FROM schedule_packages package
       JOIN gym_location_packages location_package
         ON location_package.package_id = package.id
         AND location_package.gym_location_id = $2
         AND location_package.is_available = TRUE
       WHERE package.id = $1 AND package.archived_at IS NULL
       FOR SHARE OF location_package`,
      [packageId, locationId],
    );
    if (!packageResult.rowCount) {
      return { invalid: true, reason: 'invalid_master' };
    }
    membershipPackage = packageResult.rows[0];
  }

  let membershipClass = null;
  if (classId) {
    const classResult = await client.query(
      `SELECT class.id, class.name
       FROM schedule_classes class
       JOIN gym_location_classes location_class
         ON location_class.class_id = class.id
         AND location_class.gym_location_id = $2
         AND location_class.is_available = TRUE
       WHERE class.id = $1 AND class.archived_at IS NULL
       FOR SHARE OF location_class`,
      [classId, locationId],
    );
    if (!classResult.rowCount) {
      return { invalid: true, reason: 'invalid_master' };
    }
    membershipClass = classResult.rows[0];
  }

  let trainer = null;
  if (trainerId) {
    const trainerResult = await client.query(
      `SELECT trainer.id, trainer.name
       FROM schedule_trainers trainer
       JOIN gym_location_trainers location_trainer
         ON location_trainer.trainer_id = trainer.id
         AND location_trainer.gym_location_id = $2
         AND location_trainer.is_available = TRUE
       WHERE trainer.id = $1
         AND trainer.is_active = TRUE
         AND trainer.archived_at IS NULL
       FOR SHARE OF location_trainer, trainer`,
      [trainerId, locationId],
    );
    if (!trainerResult.rowCount) {
      return { invalid: true, reason: 'invalid_trainer' };
    }
    trainer = trainerResult.rows[0];
  }

  return {
    package: membershipPackage,
    membershipClass,
    trainer,
    sessionQuota: membershipPackage?.session_quota ?? null,
  };
};

const findIdentity = async (client, { email, phone }) => {
  const normalizedPhone = normalizeCustomerPhone(phone);
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtext($1))',
    [normalizedPhone],
  );

  const result = await client.query(
    `SELECT id
     FROM customers
     WHERE public.normalize_customer_phone(phone) = $1
       OR (
         $2::text IS NOT NULL
         AND LOWER(BTRIM(email)) = LOWER(BTRIM($2))
       )
     FOR UPDATE`,
    [normalizedPhone, email || null],
  );
  const ids = [...new Set(result.rows.map((row) => row.id))];
  return ids.length > 1
    ? { ambiguous: true }
    : { customerId: ids[0] || null };
};

const insertMembership = async (
  client,
  customerId,
  data,
  locationId,
  actorId,
  membership,
  packageNameSnapshot = null,
) => {
  const result = await client.query(
    `INSERT INTO customer_memberships
       (customer_id, gym_location_id, membership_package_id,
        membership_class_id, trainer_id, package_name_snapshot,
        membership_start, membership_end, session_quota, contact_permission,
        pic_id, notes, status, purchased_at, created_by,
        session_usage_started_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'active', NOW(), $13, $14)
     RETURNING id`,
    [
      customerId,
      locationId,
      membership.package?.id || null,
      membership.membershipClass?.id || null,
      membership.trainer?.id || null,
      membership.package ? null : packageNameSnapshot,
      data.membership_start || null,
      data.membership_end,
      Object.hasOwn(data, 'session_quota')
        ? data.session_quota
        : membership.sessionQuota,
      data.contact_permission,
      data.pic_id || null,
      data.notes || null,
      actorId,
      data.session_usage_started_at || null,
    ],
  );
  return result.rows[0].id;
};

const create = async (customerData, locationId) => {
  const {
    name,
    email,
    phone,
    gender,
    address,
    notes,
    membership_package_id: packageId,
    membership_class_id: classId,
    membership_start: membershipStart,
    membership_end: membershipEnd,
    contact_permission: contactPermission,
    pic_id: picId,
    trainer_id: trainerId,
    createdBy,
  } = customerData;
  const normalizedPhone = normalizeCustomerPhone(phone);

  if (!isValidCustomerPhone(normalizedPhone)) {
    return { invalidPhone: true };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const membership = await resolveMembership(
      client,
      packageId,
      classId,
      locationId,
      trainerId,
    );
    if (membership.invalid) {
      await client.query('ROLLBACK');
      return {
        invalidMembership: true,
        reason: membership.reason,
      };
    }

    const identity = await findIdentity(client, {
      email,
      phone: normalizedPhone,
    });
    if (identity.ambiguous) {
      await client.query('ROLLBACK');
      return { ambiguousIdentity: true };
    }

    let customerId = identity.customerId;
    if (customerId) {
      const currentMembershipResult = await client.query(
        `SELECT id
         FROM customer_memberships
         WHERE customer_id = $1
           AND gym_location_id = $2
           AND status = 'active'
         LIMIT 1
         FOR UPDATE`,
        [customerId, locationId],
      );
      if (currentMembershipResult.rowCount) {
        await client.query('ROLLBACK');
        return { alreadyEnrolled: true };
      }
    } else {
      const result = await client.query(
        `INSERT INTO customers
          (name, email, phone, gender, address, notes, membership_package,
           membership_start, membership_end, contact_permission, pic_id,
           status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'active', $12)
         RETURNING id`,
        [
          name,
          email || null,
          normalizedPhone,
          gender || null,
          address || null,
          notes || null,
          membership.package?.name || '',
          membershipStart || null,
          membershipEnd,
          contactPermission,
          picId || null,
          createdBy,
        ],
      );
      customerId = result.rows[0].id;
    }

    await insertMembership(
      client,
      customerId,
      customerData,
      locationId,
      createdBy,
      membership,
    );

    await client.query('COMMIT');
    return {
      customer: await findById(customerId, locationId),
      reusedIdentity: Boolean(identity.customerId),
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const update = async (id, customerData, locationId, actorId) => {
  const normalizedPhone = Object.hasOwn(customerData, 'phone')
    ? normalizeCustomerPhone(customerData.phone)
    : null;
  if (
    normalizedPhone !== null
    && !isValidCustomerPhone(normalizedPhone)
  ) {
    return { invalidPhone: true };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existingResult = await client.query(
      `SELECT customer.id AS customer_id,
         customer.email AS customer_email,
         customer.phone AS customer_phone,
         customer.gender AS customer_gender,
         membership.id AS membership_id,
         membership.customer_id,
         membership.gym_location_id,
         membership.membership_package_id,
         membership.membership_class_id,
         membership.trainer_id,
         membership.package_name_snapshot,
         package.usage_type AS package_usage_type,
         COALESCE(membership.session_quota, package.session_quota) AS session_quota,
         membership.membership_start,
         membership.membership_end,
         membership.session_usage_started_at,
         membership.contact_permission,
         membership.pic_id,
         membership.notes,
         membership.status,
         membership.created_at
       FROM customers customer
       LEFT JOIN LATERAL (
         SELECT customer_membership.id,
           customer_membership.customer_id,
           customer_membership.gym_location_id,
           customer_membership.membership_package_id,
           customer_membership.membership_class_id,
           customer_membership.trainer_id,
           customer_membership.package_name_snapshot,
           customer_membership.session_quota,
           customer_membership.membership_start,
           customer_membership.membership_end,
           customer_membership.session_usage_started_at,
           customer_membership.contact_permission,
           customer_membership.pic_id,
           customer_membership.notes,
           customer_membership.status,
           customer_membership.created_at
         FROM customer_memberships customer_membership
         WHERE customer_membership.customer_id = customer.id
           AND customer_membership.gym_location_id = $2
         ORDER BY
           CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
           customer_membership.created_at DESC,
           customer_membership.id DESC
         LIMIT 1
       ) membership ON TRUE
       LEFT JOIN schedule_packages package
         ON package.id = membership.membership_package_id
       LEFT JOIN users customer_account
         ON customer_account.id = customer.user_id
         AND customer_account.role = 'customer'
       WHERE customer.id = $1
         AND (
           membership.id IS NOT NULL
           OR customer_account.gym_location_id = $2
         )
       ORDER BY
         CASE WHEN membership.status = 'active' THEN 0 ELSE 1 END,
         membership.created_at DESC,
         membership.id DESC
       LIMIT 1
       FOR UPDATE OF customer`,
      [id, locationId],
    );
    if (!existingResult.rowCount) {
      await client.query('ROLLBACK');
      return { customer: null };
    }

    const existing = existingResult.rows[0];
    if (existing.membership_id) {
      await client.query(
        'SELECT id FROM customer_memberships WHERE id = $1 FOR UPDATE',
        [existing.membership_id],
      );
    }
    const membershipChanged = Object.hasOwn(customerData, 'membership_package_id')
      || Object.hasOwn(customerData, 'membership_class_id')
      || Object.hasOwn(customerData, 'membership_start')
      || Object.hasOwn(customerData, 'membership_end')
      || Object.hasOwn(customerData, 'session_quota')
      || Object.hasOwn(customerData, 'trainer_id')
      || (
        !existing.membership_id
        && Object.hasOwn(customerData, 'notes')
      );
    const membershipPackageId = Object.hasOwn(customerData, 'membership_package_id')
      ? customerData.membership_package_id
      : existing.membership_package_id;
    const membershipClassId = Object.hasOwn(customerData, 'membership_class_id')
      ? customerData.membership_class_id
      : existing.membership_class_id;
    const packageOrClassChanged = membershipPackageId
      !== existing.membership_package_id
      || membershipClassId !== existing.membership_class_id;
    const membershipActivationChanged = packageOrClassChanged
      || (
        Object.hasOwn(customerData, 'membership_start')
        && customerData.membership_start !== existing.membership_start
      );
    const trainerId = Object.hasOwn(customerData, 'trainer_id')
      ? customerData.trainer_id
      : existing.trainer_id;
    let membership = null;
    let insertedMembershipId = null;
    let packageActivation = null;
    if (membershipChanged) {
      membership = await resolveMembership(
        client,
        membershipPackageId,
        membershipClassId,
        locationId,
        trainerId,
      );
      if (membership.invalid) {
        await client.query('ROLLBACK');
        return {
          invalidMembership: true,
          reason: membership.reason,
        };
      }
      if (membershipActivationChanged) {
        const activationResult = await client.query(
          `SELECT activation.started_at AS "startedAt",
             (activation.started_at AT TIME ZONE 'Asia/Jakarta')::date::text
               AS "membershipStart"
           FROM (SELECT clock_timestamp() AS started_at) activation`,
        );
        packageActivation = activationResult.rows[0];
      }
    }

    const customerFields = {
      name: 'name',
      email: 'email',
      phone: 'phone',
      gender: 'gender',
      address: 'address',
    };
    const identityFields = Object.keys(customerData)
      .filter((field) => customerFields[field]);
    if (identityFields.length) {
      const identity = await findIdentity(client, {
        email: Object.hasOwn(customerData, 'email')
          ? customerData.email
          : existing.customer_email,
        phone: Object.hasOwn(customerData, 'phone')
          ? normalizedPhone
          : existing.customer_phone,
      });
      if (identity.ambiguous || (identity.customerId && identity.customerId !== id)) {
        await client.query('ROLLBACK');
        return { identityConflict: true };
      }

      const values = identityFields.map((field) => {
        if (field === 'phone') return normalizedPhone;
        return customerData[field] === '' ? null : customerData[field];
      });
      const assignments = identityFields.map(
        (field, index) => `${customerFields[field]} = $${index + 1}`,
      );
      assignments.push('updated_at = NOW()');
      values.push(id);
      await client.query(
        `UPDATE customers
         SET ${assignments.join(', ')}
         WHERE id = $${values.length}`,
        values,
      );
    }

    if (membershipChanged) {
      const membershipEnd = Object.hasOwn(customerData, 'membership_end')
        ? customerData.membership_end
        : existing.membership_end;
      if (!membershipEnd) {
        await client.query('ROLLBACK');
        return { invalidMembership: true, reason: 'membership_end_required' };
      }
      await client.query(
        `UPDATE customer_memberships
         SET status = 'inactive', updated_at = NOW()
         WHERE customer_id = $1
           AND gym_location_id = $2
           AND status = 'active'`,
        [id, locationId],
      );
      const nextMembership = {
        membership_start: Object.hasOwn(customerData, 'membership_start')
          ? customerData.membership_start
          : membershipActivationChanged
            ? packageActivation.membershipStart
            : existing.membership_start,
        membership_end: membershipEnd,
        session_usage_started_at: membershipActivationChanged
          ? packageActivation.startedAt
          : existing.session_usage_started_at,
        contact_permission: Object.hasOwn(customerData, 'contact_permission')
          ? customerData.contact_permission
          : existing.contact_permission ?? false,
        session_quota: Object.hasOwn(customerData, 'session_quota')
          ? customerData.session_quota
          : (
            membershipPackageId !== existing.membership_package_id
            || membershipClassId !== existing.membership_class_id
          )
            ? membership.sessionQuota
            : existing.session_quota,
        trainer_id: trainerId || null,
        pic_id: Object.hasOwn(customerData, 'pic_id')
          ? customerData.pic_id
          : existing.pic_id,
        notes: Object.hasOwn(customerData, 'notes')
          ? customerData.notes
          : existing.notes,
      };
      insertedMembershipId = await insertMembership(
        client,
        id,
        nextMembership,
        locationId,
        actorId,
        membership,
        existing.package_name_snapshot,
      );
    } else if (existing.membership_id) {
      const membershipFields = {
        contact_permission: 'contact_permission',
        pic_id: 'pic_id',
        notes: 'notes',
        status: 'status',
      };
      const fields = Object.keys(customerData)
        .filter((field) => membershipFields[field]);
      if (fields.length) {
        const values = fields.map((field) => (
          customerData[field] === '' ? null : customerData[field]
        ));
        const assignments = fields.map(
          (field, index) => `${membershipFields[field]} = $${index + 1}`,
        );
        assignments.push('updated_at = NOW()');
        values.push(existing.membership_id);
        await client.query(
          `UPDATE customer_memberships
           SET ${assignments.join(', ')}
           WHERE id = $${values.length}`,
          values,
        );
      }
    }

    const shouldReconcileSchedules = membershipChanged
      || Object.hasOwn(customerData, 'gender');
    const activeMembershipId = membershipChanged
      ? insertedMembershipId
      : existing.membership_id;
    const scheduleMembership = membershipChanged
      ? {
        packageId: membership.package?.id || null,
        packageType: membership.package?.usage_type
          || (membership.membershipClass ? 'group_class' : null),
        membershipClassId: membership.membershipClass?.id || null,
        membershipStart: Object.hasOwn(customerData, 'membership_start')
          ? customerData.membership_start
          : packageOrClassChanged
            ? packageActivation.membershipStart
            : existing.membership_start,
        membershipEnd: Object.hasOwn(customerData, 'membership_end')
          ? customerData.membership_end
          : existing.membership_end,
        sessionUsageStartedAt: membershipActivationChanged
          ? packageActivation.startedAt
          : existing.session_usage_started_at,
      }
      : {
        packageId: existing.membership_package_id,
        packageType: existing.package_usage_type
          || (existing.membership_class_id ? 'group_class' : null),
        membershipClassId: existing.membership_class_id,
        membershipStart: existing.membership_start,
        membershipEnd: existing.membership_end,
        sessionUsageStartedAt: existing.session_usage_started_at,
      };
    if (
      shouldReconcileSchedules
      && activeMembershipId
      && (membershipChanged || existing.status === 'active')
      && scheduleMembership.packageType
    ) {
      const remainingSessions = await getRemainingSessionsForMembership(
        client,
        activeMembershipId,
      );
      await reconcileFutureBookingsForMembership(client, {
        customerId: id,
        locationId,
        packageId: scheduleMembership.packageId,
        packageType: scheduleMembership.packageType,
        membershipClassId: scheduleMembership.membershipClassId,
        membershipStart: scheduleMembership.membershipStart,
        membershipEnd: scheduleMembership.membershipEnd,
        sessionUsageStartedAt: scheduleMembership.sessionUsageStartedAt,
        gender: Object.hasOwn(customerData, 'gender')
          ? customerData.gender
          : existing.customer_gender,
        remainingSessions,
      });
    }

    await client.query('COMMIT');
    return { customer: await findById(id, locationId) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const deactivate = async (id, locationId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT customer.id, customer.status, membership.id AS membership_id,
         membership.status AS membership_status
       FROM customers customer
       LEFT JOIN LATERAL (
         SELECT customer_membership.id, customer_membership.status
         FROM customer_memberships customer_membership
         WHERE customer_membership.customer_id = customer.id
           AND customer_membership.gym_location_id = $2
         ORDER BY
           CASE WHEN customer_membership.status = 'active' THEN 0 ELSE 1 END,
           customer_membership.created_at DESC,
           customer_membership.id DESC
         LIMIT 1
       ) membership ON TRUE
       WHERE customer.id = $1
         AND (
           membership.id IS NOT NULL
           OR (
             customer.status = 'active'
             AND EXISTS (
               SELECT 1
               FROM users customer_account
               WHERE customer_account.id = customer.user_id
                 AND customer_account.role = 'customer'
                 AND customer_account.gym_location_id = $2
             )
           )
         )
       FOR UPDATE OF customer`,
      [id, locationId],
    );
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      return null;
    }

    const customer = existing.rows[0];
    if (customer.membership_id && customer.membership_status === 'active') {
      await client.query(
        `UPDATE customer_memberships
         SET status = 'inactive', updated_at = NOW()
         WHERE id = $1 AND status = 'active'`,
        [customer.membership_id],
      );
    } else if (!customer.membership_id && customer.status === 'active') {
      await client.query(
        `UPDATE customers
         SET status = 'inactive', updated_at = NOW()
         WHERE id = $1 AND status = 'active'`,
        [id],
      );
    } else {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query('COMMIT');
    return findById(id, locationId);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const isEligiblePic = async (id, locationId) => {
  const result = await pool.query(
    `SELECT EXISTS(
       SELECT 1
       FROM users
       WHERE id = $1
         AND gym_location_id = $2
         AND is_active = TRUE
         AND role IN ('spv', 'staff')
     ) AS eligible`,
    [id, locationId],
  );
  return result.rows[0].eligible;
};

const CustomerRepositories = {
  findAll,
  findById,
  create,
  update,
  deactivate,
  isEligiblePic,
};

export default CustomerRepositories;
