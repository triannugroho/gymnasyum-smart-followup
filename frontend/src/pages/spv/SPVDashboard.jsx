
import FollowupDashboard from '../../components/FollowupDashboard.jsx';

function SPVDashboard({
  currentUserId,
  currentUserRole,
  currentUserLocationId,
  onNavigate,
}) {
  return (
    <FollowupDashboard
      role="spv"
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      currentUserLocationId={currentUserLocationId}
      onNavigate={onNavigate}
    />
  );
}

export default SPVDashboard;
