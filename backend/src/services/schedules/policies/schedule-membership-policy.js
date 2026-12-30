const timestamp = (value) => {
  const result = typeof value === 'number'
    ? value
    : value instanceof Date
      ? value.getTime()
      : Date.parse(value);
  if (!Number.isFinite(result)) {
    throw new TypeError('Schedule timestamps must be valid.');
  }
  return result;
};

const overlaps = (startsAt, endsAt, schedule) => (
  timestamp(startsAt) < timestamp(schedule.endsAt)
  && timestamp(endsAt) > timestamp(schedule.startsAt)
);

export const evaluateMemberScheduleLimits = ({
  startsAt,
  endsAt,
  sessionQuota,
  completedSessions,
  scheduledSessions,
  now = Date.now(),
}) => {
  const candidateStart = timestamp(startsAt);
  const candidateEnd = timestamp(endsAt);
  const currentTime = timestamp(now);
  const timeConflict = scheduledSessions.some((schedule) => (
    overlaps(candidateStart, candidateEnd, schedule)
  ));
  const scheduledSessionCount = new Set(
    scheduledSessions
      .filter((schedule) => (
        schedule.countsTowardQuota !== false
        && timestamp(schedule.endsAt) > currentTime
      ))
      .map(({ id }) => id),
  ).size;
  const requestedFutureSession = candidateEnd > currentTime ? 1 : 0;
  const quotaExceeded = sessionQuota != null
    && completedSessions
      + scheduledSessionCount
      + requestedFutureSession
      > sessionQuota;

  return { timeConflict, quotaExceeded };
};
