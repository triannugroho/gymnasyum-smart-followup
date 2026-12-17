import { createHash } from 'node:crypto';

const createAttendanceStatusRequestHash = ({
  attendanceId,
  eventType,
  newStatus,
  supersedesEventId = null,
  correctionReasonCode = null,
  actorId,
  locationId,
}) => {
  const canonicalRequest = JSON.stringify({
    version: 1,
    attendanceId: attendanceId.toLowerCase(),
    eventType,
    newStatus,
    supersedesEventId: supersedesEventId?.toLowerCase() || null,
    correctionReasonCode,
    actorId: actorId.toLowerCase(),
    locationId: locationId.toLowerCase(),
  });

  return createHash('sha256').update(canonicalRequest).digest('hex');
};

export default createAttendanceStatusRequestHash;
