import followupContactPolicy from '../../../../../config/followup-contact-policy.json' with { type: 'json' };

const sendableStatuses = new Set(['pending', 'in_progress']);
const operationalPicRoles = new Set(['spv', 'staff']);

const getContactTimeParts = (date) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: followupContactPolicy.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  const weekdays = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    weekday: weekdays[part('weekday')],
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
};

const isWithinContactHours = (date) => {
  const { weekday, minutes } = getContactTimeParts(date);
  const [startHour, startMinute] = followupContactPolicy.contactStart
    .split(':')
    .map(Number);
  const [endHour, endMinute] = followupContactPolicy.contactEnd
    .split(':')
    .map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  return followupContactPolicy.allowedWeekdays.includes(weekday)
    && minutes >= start
    && minutes < end;
};

export const getFollowupSendPolicyError = ({
  followup,
  actorId,
  actorRole,
  actorLocationId,
  pic,
  membership,
  recommendations,
  lastConfirmedSendAt,
  hasConfirmedReply = false,
  now = new Date(),
}) => {
  if (!followup.gym_location_id) return 'unverifiedLocation';
  if (followup.customer_status !== 'active') return 'inactiveCustomer';
  const manualFollowupAfterReply = (
    followup.status === 'completed'
    && hasConfirmedReply
  );
  if (
    !sendableStatuses.has(followup.status)
    && !manualFollowupAfterReply
  ) return 'invalidStatus';
  if (actorRole === 'staff' && !followup.assigned_to) return 'unassigned';
  if (
    !operationalPicRoles.has(actorRole)
    || actorLocationId !== followup.gym_location_id
    || (
      actorRole === 'staff'
      && followup.assigned_to !== actorId
    )
  ) return 'forbidden';
  if (!membership || membership.status !== 'active') return 'noActiveMembership';
  if (!isWithinContactHours(now)) return 'outsideContactHours';
  if (
    lastConfirmedSendAt
    && now.getTime() - new Date(lastConfirmedSendAt).getTime()
      < followupContactPolicy.minimumGapHours * 60 * 60 * 1000
  ) return 'contactCooldown';
  if (recommendations.length > 1) return 'invalidRecommendation';
  if (recommendations.length === 1) {
    const [recommendation] = recommendations;
    if (
      recommendation.followup_id !== followup.id
      || recommendation.customer_id !== followup.customer_id
      || recommendation.gym_location_id !== followup.gym_location_id
    ) return 'invalidRecommendation';
    if (recommendation.status !== 'approved') return 'unapprovedRecommendation';
    if (
      actorRole === 'staff'
      && recommendation.assigned_to !== followup.assigned_to
    ) return 'invalidRecommendation';
  }
  if (actorRole === 'staff') {
    if (
      !pic
      || pic.is_active !== true
      || !operationalPicRoles.has(pic.role)
      || pic.gym_location_id !== followup.gym_location_id
    ) return 'invalidPic';
  }
  return '';
};

export { followupContactPolicy, isWithinContactHours };
