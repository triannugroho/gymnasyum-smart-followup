import { useEffect, useState } from 'react';
import { getAdminDashboard } from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import '../../assets/styles/admin/AdminDashboard.css';

const metrics = [
  ['customerCount', 'Pelanggan'],
  ['activeMemberships', 'Membership aktif'],
  ['scheduledSchedules', 'Jadwal mendatang'],
  ['openFollowups', 'Follow-up terbuka'],
  ['scheduledReminders', 'Reminder terjadwal'],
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
        <p>{t('RINGKASAN GYMNASYUM')}</p>
        <h1 id="admin-dashboard-title">{t('Dashboard global')}</h1>
        <span>{t('Ringkasan mengikuti lokasi aktif yang dipilih di sidebar.')}</span>
      </header>

      {errorMessage && (
        <p className="admin-dashboard__error" role="alert">
          {t(errorMessage)}
        </p>
      )}
      {isLoading && <p role="status">{t('Memuat ringkasan dashboard...')}</p>}

      {!isLoading && !errorMessage && dashboard && (
        <div className="admin-dashboard__metrics">
          {metrics.map(([key, label]) => (
            <article className="admin-dashboard__metric" key={key}>
              <span>{t(label)}</span>
              <strong>{formatNumber(dashboard[key] ?? 0)}</strong>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default AdminDashboard;
