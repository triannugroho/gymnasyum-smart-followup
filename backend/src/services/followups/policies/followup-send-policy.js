const sendableStatuses = new Set(['pending', 'in_progress']);
const operationalPicRoles = new Set(['spv', 'staff']);

export const getFollowupSendPolicyError = ({
  followup,
  actorId,
  actorRole,
  actorLocationId,
  pic,
  membership,
  recommendations,
  hasConfirmedReply = false,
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
