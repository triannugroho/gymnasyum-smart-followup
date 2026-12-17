import AttendanceRepositories from '../repositories/attendance-repositories.js';
import createAttendanceRequestHash from './attendance-request-hash.js';
import createAttendanceStatusRequestHash from './attendance-status-request-hash.js';

const createAttendance = async ({
  scheduleId,
  customerId,
  actorId,
  locationId,
  operationId,
}) => {
  const requestHash = createAttendanceRequestHash({
    scheduleId,
    customerId,
    actorId,
    locationId,
  });

  return AttendanceRepositories.create({
    scheduleId,
    customerId,
    actorId,
    locationId,
    operationId,
    requestHash,
  });
};

const changeAttendanceStatus = async ({
  attendanceId,
  newStatus,
  actorId,
  locationId,
  operationId,
}) => {
  const eventType = 'attendance.status_changed';
  const requestHash = createAttendanceStatusRequestHash({
    attendanceId,
    eventType,
    newStatus,
    actorId,
    locationId,
  });

  return AttendanceRepositories.recordStatusOperation({
    attendanceId,
    eventType,
    newStatus,
    actorId,
    locationId,
    operationId,
    requestHash,
  });
};

const correctAttendance = async ({
  attendanceId,
  newStatus,
  supersedesEventId,
  correctionReasonCode,
  actorId,
  locationId,
  operationId,
}) => {
  const eventType = 'attendance.corrected';
  const requestHash = createAttendanceStatusRequestHash({
    attendanceId,
    eventType,
    newStatus,
    supersedesEventId,
    correctionReasonCode,
    actorId,
    locationId,
  });

  return AttendanceRepositories.recordStatusOperation({
    attendanceId,
    eventType,
    newStatus,
    supersedesEventId,
    correctionReasonCode,
    actorId,
    locationId,
    operationId,
    requestHash,
  });
};

const AttendanceService = {
  createAttendance,
  changeAttendanceStatus,
  correctAttendance,
};

export default AttendanceService;
