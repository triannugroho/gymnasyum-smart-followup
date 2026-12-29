import AttendanceRepositories from '../repositories/attendance-repositories.js';
import AttendanceService from '../services/attendance-service.js';
import response from '../../../utils/response.js';

const getAttendances = async (req, res, next) => {
  try {
    const result = await AttendanceRepositories.findAll({
      ...req.validated,
      includeAllStatuses: req.user.role === 'spv'
        && req.validated.include_all_statuses,
      recordedBy: req.user.role === 'staff' ? req.user.id : undefined,
      locationId: req.gymLocationId,
      actorId: req.user.id,
    });
    return response.success(res, 'Attendance records retrieved successfully', result);
  } catch (error) {
    next(error);
  }
};

const createAttendance = async (req, res, next) => {
  try {
    const result = await AttendanceService.createAttendance({
      scheduleId: req.validated.schedule_id,
      customerId: req.validated.customer_id,
      actorId: req.user.id,
      locationId: req.gymLocationId,
      operationId: req.idempotencyKey,
    });

    if (result.idempotencyConflict) {
      return response.error(
        res,
        'Idempotency key was already used with a different request',
        409,
        'IDEMPOTENCY_KEY_REUSED',
      );
    }

    if (result.invalidSchedule) {
      return response.error(res, 'Schedule not found or cancelled', 400);
    }
    if (result.invalidCustomer) {
      return response.error(
        res,
        'Customer is inactive or is not assigned to this training schedule',
        400,
      );
    }
    if (result.duplicate) {
      return response.error(
        res,
        'This customer already has an attendance record for the schedule',
        409,
      );
    }

    return response.success(
      res,
      'Attendance recorded successfully',
      { attendance: result.attendance },
      201,
    );
  } catch (error) {
    next(error);
  }
};

const updateAttendanceStatus = async (req, res, next) => {
  try {
    const result = await AttendanceService.changeAttendanceStatus({
      attendanceId: req.params.id,
      newStatus: req.validated.status,
      actorId: req.user.id,
      locationId: req.gymLocationId,
      operationId: req.idempotencyKey,
    });

    if (result.idempotencyConflict) {
      return response.error(
        res,
        'Idempotency key was already used with a different request',
        409,
        'IDEMPOTENCY_KEY_REUSED',
      );
    }
    if (result.invalidAttendance) {
      return response.error(res, 'Attendance record not found', 404);
    }
    if (result.statusUnchanged) {
      return response.error(
        res,
        'Attendance already has the requested status',
        409,
        'ATTENDANCE_STATUS_UNCHANGED',
      );
    }

    return response.success(
      res,
      'Attendance status updated successfully',
      { attendance: result.attendance },
    );
  } catch (error) {
    next(error);
  }
};

const correctAttendance = async (req, res, next) => {
  try {
    const result = await AttendanceService.correctAttendance({
      attendanceId: req.params.id,
      newStatus: req.validated.status,
      supersedesEventId: req.validated.supersedes_event_id,
      correctionReasonCode: req.validated.correction_reason_code,
      actorId: req.user.id,
      locationId: req.gymLocationId,
      operationId: req.idempotencyKey,
    });

    if (result.idempotencyConflict) {
      return response.error(
        res,
        'Idempotency key was already used with a different request',
        409,
        'IDEMPOTENCY_KEY_REUSED',
      );
    }
    if (result.invalidAttendance) {
      return response.error(res, 'Attendance record not found', 404);
    }
    if (result.statusUnchanged) {
      return response.error(
        res,
        'Attendance already has the requested status',
        409,
        'ATTENDANCE_STATUS_UNCHANGED',
      );
    }
    if (result.staleCorrection || result.correctionHeadMissing) {
      return response.error(
        res,
        'Attendance history changed; reload before correcting this record',
        409,
        'ATTENDANCE_CORRECTION_CONFLICT',
      );
    }

    return response.success(
      res,
      'Attendance correction recorded successfully',
      { attendance: result.attendance },
    );
  } catch (error) {
    next(error);
  }
};

const updateAttendanceNotes = async (req, res, next) => {
  try {
    const attendance = await AttendanceRepositories.updateNotes(
      req.params.id,
      req.validated.notes,
      req.gymLocationId,
      req.user.id,
    );
    if (!attendance) {
      return response.error(res, 'Attendance record not found', 404);
    }
    return response.success(
      res,
      'Attendance notes updated successfully',
      { attendance },
    );
  } catch (error) {
    next(error);
  }
};

export {
  getAttendances,
  createAttendance,
  updateAttendanceStatus,
  correctAttendance,
  updateAttendanceNotes,
};
