export const ATTENDANCE_STATUSES = Object.freeze([
  'present',
  'absent',
  'late',
  'excused',
]);

export const ATTENDANCE_CORRECTION_REASON_CODES = Object.freeze([
  'incorrect_status',
  'verified_record',
  'system_correction',
]);

export const canManageAttendanceOperations = (role) => role === 'spv';

export const canCorrectAttendance = (eventHeadId) => (
  typeof eventHeadId === 'string' && eventHeadId.trim().length > 0
);

export const buildAttendanceCorrectionPayload = ({
  status,
  eventHeadId,
  reasonCode,
}) => {
  if (!ATTENDANCE_STATUSES.includes(status)) {
    throw new Error('Pilih status kehadiran yang valid.');
  }
  if (!canCorrectAttendance(eventHeadId)) {
    throw new Error('Data lama belum memiliki trusted event history.');
  }
  if (!ATTENDANCE_CORRECTION_REASON_CODES.includes(reasonCode)) {
    throw new Error('Pilih alasan koreksi.');
  }

  return {
    status,
    supersedes_event_id: eventHeadId,
    correction_reason_code: reasonCode,
  };
};

export const isStaleAttendanceCorrectionError = (error) => (
  error?.status === 409
  && error?.code === 'ATTENDANCE_CORRECTION_CONFLICT'
);
