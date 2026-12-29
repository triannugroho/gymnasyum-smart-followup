import { useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  Dumbbell,
  MessageCircle,
  Users,
} from 'lucide-react';
import { getAdminDashboard } from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import LiveClock from '../../components/LiveClock.jsx';
import '../../assets/styles/shared/DashboardMetrics.css';
import '../../assets/styles/admin/AdminDashboard.css';

const metrics = [
  { key: 'customerCount', label: 'Pelanggan', Icon: Users },
  { key: 'activeMemberships', label: 'Membership aktif', Icon: Dumbbell },
  { key: 'scheduledSchedules', label: 'Jadwal mendatang', Icon: CalendarDays },
  { key: 'openFollowups', label: 'Follow-up terbuka', Icon: MessageCircle },
  { key: 'scheduledReminders', label: 'Reminder terjadwal', Icon: Bell },
];

function AdminDashboard({ locationId }) {
  const { t, formatNumber } = useI18n();
  const selectedLocationId = locationId || '';
  const [requestState, setRequestState] = useState({
    locationId: null,
    dashboard: null,
    errorMessage: '',
  });

  useEffect(() => {
    let active = true;

    getAdminDashboard(selectedLocationId || undefined)
      .then((result) => {
        if (active) {
          setRequestState({
            locationId: selectedLocationId,
            dashboard: result.dashboard,
            errorMessage: '',
          });
        }
      })
      .catch((error) => {
        if (active) {
          setRequestState({
            locationId: selectedLocationId,
            dashboard: null,
            errorMessage: error.message,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [selectedLocationId]);

  const isLoading = requestState.locationId !== selectedLocationId;
  const dashboard = isLoading ? null : requestState.dashboard;
  const errorMessage = isLoading ? '' : requestState.errorMessage;

  return (
    <section className="admin-dashboard" aria-labelledby="admin-dashboard-title">
      <header className="admin-dashboard__heading">
        <div className="admin-dashboard__heading-copy">
          <p>{t('RINGKASAN GYMNASYUM')}</p>
          <h1 id="admin-dashboard-title">{t('Dashboard global')}</h1>
          <span>{t('Ringkasan mengikuti lokasi aktif yang dipilih di sidebar.')}</span>
        </div>
        <LiveClock />
      </header>

      {errorMessage && (
        <p className="admin-dashboard__error" role="alert">
          {t(errorMessage)}
        </p>
      )}
      {isLoading && <p role="status">{t('Memuat ringkasan dashboard...')}</p>}

      {!isLoading && !errorMessage && dashboard && (
        <div className="admin-dashboard__metrics">
          {metrics.map(({ key, label, Icon }) => (
            <article className="admin-dashboard__metric" key={key}>
              <div className="dashboard-metric-header">
                <span>{t(label)}</span>
                <span className="dashboard-metric-icon"><Icon aria-hidden="true" /></span>
              </div>
              <strong>{formatNumber(dashboard[key] ?? 0)}</strong>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default AdminDashboard;
