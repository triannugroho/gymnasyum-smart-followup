import { createHash } from 'node:crypto';

const createAttendanceRequestHash = ({
  scheduleId,
  customerId,
  actorId,
  locationId,
}) => {
  const canonicalRequest = JSON.stringify({
    version: 1,
    eventType: 'attendance.checked_in',
    scheduleId: scheduleId.toLowerCase(),
    customerId: customerId.toLowerCase(),
    actorId: actorId.toLowerCase(),
    locationId: locationId.toLowerCase(),
  });

  return createHash('sha256').update(canonicalRequest).digest('hex');
};

export default createAttendanceRequestHash;
