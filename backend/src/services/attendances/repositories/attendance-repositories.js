import pool from '../../../config/database.js';

const findAll = async ({
  search = '',
  recordedBy,
  locationId,
  actorId,
  includeAllStatuses = false,
}) => {
  const values = [locationId, actorId];
  const conditions = [
    'schedule.gym_location_id = $1',
  ];
  if (!includeAllStatuses) {
    conditions.unshift("attendance.status IN ('present', 'late')");
  }

  if (recordedBy) {
    values.push(recordedBy);
    conditions.push(`attendance.recorded_by = $${values.length}`);
  }

  if (search.trim()) {
    values.push(`%${search.trim()}%`);
    conditions.push(
      `(customer.name ILIKE $${values.length} OR staff.name ILIKE $${values.length})`,
    );
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const summaryValues = [locationId];
  const summaryConditions = ['schedule.gym_location_id = $1'];
  if (!includeAllStatuses) {
    summaryConditions.push("attendance.status IN ('present', 'late')");
  }
  if (recordedBy) {
    summaryValues.push(recordedBy);
    summaryConditions.push(`attendance.recorded_by = $${summaryValues.length}`);
  }
  if (search.trim()) {
    summaryValues.push(`%${search.trim()}%`);
    summaryConditions.push(
      `(customer.name ILIKE $${summaryValues.length}
        OR staff.name ILIKE $${summaryValues.length})`,
    );
  }

  const [data, summary] = await Promise.all([
    pool.query(
      `SELECT attendance.id,
         public.get_attendance_event_head(
           attendance.id, $2, $1
         ) AS "eventHeadId",
         attendance.customer_id AS "customerId",
         customer.name AS "customerName",
         attendance.schedule_id AS "scheduleId",
         schedule.title AS "scheduleTitle",
         COALESCE(attendance.checked_in_at, attendance.created_at) AS "visitAt",
         attendance.status,
         attendance.notes,
         attendance.recorded_by AS "recordedById",
         staff.name AS "recordedBy"
       FROM attendances attendance
       JOIN customers customer ON customer.id = attendance.customer_id
       JOIN schedules schedule
         ON schedule.id = attendance.schedule_id
       LEFT JOIN users staff ON staff.id = attendance.recorded_by
       ${whereClause}
       ORDER BY COALESCE(attendance.checked_in_at, attendance.created_at) DESC`,
      values,
    ),
    pool.query(
      `SELECT COUNT(attendance.id)::int AS "totalVisits",
         COUNT(DISTINCT attendance.customer_id)::int AS "uniqueMembers",
         COUNT(DISTINCT attendance.recorded_by)
           FILTER (WHERE staff.id IS NOT NULL)::int AS "recordingStaff"
       FROM attendances attendance
       JOIN schedules schedule
         ON schedule.id = attendance.schedule_id
       JOIN customers customer ON customer.id = attendance.customer_id
       LEFT JOIN users staff ON staff.id = attendance.recorded_by
       WHERE ${summaryConditions.join(' AND ')}`,
      summaryValues,
    ),
  ]);

  return {
    attendances: data.rows,
    summary: summary.rows[0],
  };
};

const findById = async (id, locationId, actorId) => {
  const result = await pool.query(
    `SELECT attendance.id,
       public.get_attendance_event_head(
         attendance.id, $3, $1
       ) AS "eventHeadId",
       attendance.customer_id AS "customerId",
       customer.name AS "customerName",
       attendance.schedule_id AS "scheduleId",
       schedule.title AS "scheduleTitle",
       COALESCE(attendance.checked_in_at, attendance.created_at) AS "visitAt",
       attendance.status,
       attendance.notes,
       attendance.recorded_by AS "recordedById",
       staff.name AS "recordedBy"
     FROM attendances attendance
     JOIN customers customer ON customer.id = attendance.customer_id
     JOIN schedules schedule
       ON schedule.id = attendance.schedule_id AND schedule.deleted_at IS NULL
     LEFT JOIN users staff ON staff.id = attendance.recorded_by
     WHERE attendance.id = $2
       AND schedule.gym_location_id = $1`,
    [locationId, id, actorId],
  );
  return result.rows[0] || null;
};

const updateNotes = async (id, notes, locationId, actorId) => {
  const result = await pool.query(
    `UPDATE attendances
     SET notes = $2, updated_at = NOW()
     WHERE id = $1
       AND EXISTS (
         SELECT 1 FROM schedules
         WHERE schedules.id = attendances.schedule_id
           AND schedules.gym_location_id = $3
           AND schedules.deleted_at IS NULL
       )
     RETURNING id`,
    [id, notes, locationId],
  );
  if (!result.rowCount) return null;
  return findById(result.rows[0].id, locationId, actorId);
};

const create = async ({
  scheduleId,
  customerId,
  actorId,
  locationId,
  operationId,
  requestHash,
}) => {
  const client = await pool.connect();
  let transactionOpen = false;
  let attendanceId;
  let replayed;

  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    transactionOpen = true;

    const operationResult = await client.query(
      `SELECT attendance_id AS "attendanceId", replayed
       FROM public.record_attendance_checkin($1, $2, $3, $4, $5, $6)`,
      [
        operationId,
        requestHash,
        scheduleId,
        customerId,
        actorId,
        locationId,
      ],
    );
    attendanceId = operationResult.rows[0].attendanceId;
    replayed = operationResult.rows[0].replayed;
    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');

    if (error.message === 'attendance_invalid_schedule') {
      return { invalidSchedule: true };
    }
    if (error.message === 'attendance_invalid_customer') {
      return { invalidCustomer: true };
    }
    if (error.message === 'attendance_idempotency_conflict') {
      return { idempotencyConflict: true };
    }
    if (
      error.code === '23505'
      && error.constraint === 'attendances_schedule_customer_unique'
    ) {
      return { duplicate: true };
    }
    throw error;
  } finally {
    client.release();
  }

  const attendance = await findById(attendanceId, locationId, actorId);
  if (!attendance) {
    throw new Error('Committed attendance operation has no visible attendance');
  }

  return { attendance, replayed };
};

const recordStatusOperation = async ({
  attendanceId,
  eventType,
  newStatus,
  supersedesEventId = null,
  correctionReasonCode = null,
  actorId,
  locationId,
  operationId,
  requestHash,
}) => {
  const client = await pool.connect();
  let transactionOpen = false;
  let resultAttendanceId;
  let replayed;

  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    transactionOpen = true;
    const operationResult = await client.query(
      `SELECT attendance_id AS "attendanceId", replayed
       FROM public.record_attendance_status_operation(
         $1, $2, $3, $4, $5, $6, $7, $8, $9
       )`,
      [
        operationId,
        requestHash,
        attendanceId,
        eventType,
        newStatus,
        supersedesEventId,
        correctionReasonCode,
        actorId,
        locationId,
      ],
    );
    resultAttendanceId = operationResult.rows[0].attendanceId;
    replayed = operationResult.rows[0].replayed;
    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');

    if (error.message === 'attendance_idempotency_conflict') {
      return { idempotencyConflict: true };
    }
    if (error.message === 'attendance_invalid_record') {
      return { invalidAttendance: true };
    }
    if (error.message === 'attendance_status_unchanged') {
      return { statusUnchanged: true };
    }
    if (error.message === 'attendance_stale_correction') {
      return { staleCorrection: true };
    }
    if (error.message === 'attendance_correction_head_missing') {
      return { correctionHeadMissing: true };
    }
    throw error;
  } finally {
    client.release();
  }

  const attendance = await findById(resultAttendanceId, locationId, actorId);
  if (!attendance) {
    throw new Error('Committed attendance status operation has no visible attendance');
  }

  return { attendance, replayed };
};

const AttendanceRepositories = {
  findAll,
  findById,
  updateNotes,
  create,
  recordStatusOperation,
};
export default AttendanceRepositories;
