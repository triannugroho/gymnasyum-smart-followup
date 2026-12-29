import { useEffect, useState } from 'react';
import {
  Bell,
  CalendarDays,
  IdCard,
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
  { key: 'activeMemberships', label: 'Membership aktif', Icon: IdCard },
  { key: 'scheduledSchedules', label: 'Jadwal mendatang', Icon: CalendarDays },
  { key: 'openFollowups', label: 'Follow-up terbuka', Icon: MessageCircle },
  { key: 'scheduledReminders', label: 'Reminder terjadwal', Icon: Bell },
];

const metricSummaries = {
  customerCount: {
    title: 'Pelanggan terbaru',
    rowsKey: 'customerSamples',
    columns: [
      { key: 'name', label: 'Pelanggan' },
      {
        key: 'createdAt',
        label: 'Tanggal',
        format: 'date',
      },
    ],
  },
  activeMemberships: {
    title: 'Membership segera berakhir',
    rowsKey: 'expiringMemberships',
    columns: [
      { key: 'customerName', label: 'Pelanggan' },
      { key: 'packageName', label: 'Paket' },
      {
        key: 'membershipEnd',
        label: 'Tanggal berakhir',
        format: 'date',
      },
    ],
  },
  scheduledSchedules: {
    title: 'Jadwal terdekat',
    rowsKey: 'upcomingScheduleDetails',
    columns: [
      { key: 'title', label: 'Jadwal' },
      {
        key: 'startsAt',
        label: 'Waktu mulai',
        format: 'dateTime',
      },
    ],
  },
  openFollowups: {
    title: 'Follow-up terbuka',
    rowsKey: 'openFollowupDetails',
    columns: [
      { key: 'customerName', label: 'Pelanggan' },
      { key: 'subject', label: 'Tugas Follow-up' },
      {
        key: 'dueAt',
        label: 'Batas waktu',
        format: 'dateTime',
      },
    ],
  },
  scheduledReminders: {
    title: 'Reminder terjadwal',
    rowsKey: 'scheduledReminderDetails',
    columns: [
      { key: 'customerName', label: 'Pelanggan' },
      {
        key: 'scheduledAt',
        label: 'Waktu reminder',
        format: 'dateTime',
      },
    ],
  },
};

function AdminDashboard({ locationId }) {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [selectedSummary, setSelectedSummary] = useState('openFollowups');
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
  const summary = metricSummaries[selectedSummary];
  const summaryRows = dashboard?.[summary.rowsKey] || [];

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
        <>
          <div className="admin-dashboard__metrics">
            {metrics.map(({ key, label, Icon }) => (
              <button
                className="admin-dashboard__metric"
                type="button"
                key={key}
                aria-controls="admin-dashboard-summary"
                aria-pressed={selectedSummary === key}
                onClick={() => setSelectedSummary(key)}
              >
                <span className="dashboard-metric-header">
                  <span>{t(label)}</span>
                  <span className="dashboard-metric-icon"><Icon aria-hidden="true" /></span>
                </span>
                <strong>{formatNumber(dashboard[key] ?? 0)}</strong>
              </button>
            ))}
          </div>
          <section
            className="admin-dashboard__summary"
            id="admin-dashboard-summary"
            aria-labelledby="admin-dashboard-summary-title"
            aria-live="polite"
          >
            <h2 id="admin-dashboard-summary-title">{t(summary.title)}</h2>
            <div className="admin-dashboard__summary-table-wrapper">
              <table className="admin-dashboard__summary-table">
                <thead>
                  <tr>
                    {summary.columns.map((column) => (
                      <th key={column.key} scope="col">{t(column.label)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {summaryRows.length > 0 ? summaryRows.map((row) => (
                    <tr key={row.id}>
                      {summary.columns.map((column) => {
                        const value = row[column.key];
                        const formattedValue = column.format === 'date'
                          ? formatDate(value)
                          : column.format === 'dateTime'
                            ? formatDateTime(value)
                            : value || t('Belum ditentukan');
                        return <td key={column.key}>{formattedValue}</td>;
                      })}
                    </tr>
                  )) : (
                    <tr>
                      <td colSpan={summary.columns.length}>
                        {t('Tidak ada data ringkasan untuk lokasi dan kategori ini.')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  );
}

export default AdminDashboard;
