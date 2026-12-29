import { useEffect, useRef, useState } from 'react';
import { getReports } from '../../services/api';
import '../../assets/styles/spv/SPVReports.css';
import useI18n from '../../i18n/useI18n.js';

const getDateInJakarta = (date) => {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
};

const shiftCalendarDate = (date, days) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const getReportPeriodRange = (days) => {
  const today = getDateInJakarta(new Date());
  const start = shiftCalendarDate(today, 1 - days);
  const end = shiftCalendarDate(today, 1);
  return {
    from: new Date(`${start}T00:00:00+07:00`).toISOString(),
    to: new Date(`${end}T00:00:00+07:00`).toISOString(),
  };
};

const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';
const getActivityDescription = (activity, t) => {
  if (activity.eventType === 'status') {
    if (activity.newStatus === 'completed') {
      return activity.note === confirmedReplyNote
        ? t('Menerima balasan pelanggan dan menyelesaikan follow-up')
        : t('Menunggu Balasan');
    }
    return activity.newStatus === 'no_response'
      ? t('Menunggu Balasan')
      : t('Memperbarui status follow-up');
  }
  if (activity.eventType === 'activity') {
    const result = String(activity.result || '').toLocaleLowerCase();
    if (
      String(activity.channel || '').toLocaleLowerCase() === 'whatsapp'
      && result.includes('dikonfirmasi')
    ) return t('Sudah Dikirim');
    if (result.includes('draft')) return t('Menyimpan draft pesan');
    return t('Mencatat aktivitas {{channel}}', {
      channel: activity.channel || t('Tindak lanjut pelanggan'),
    });
  }
  return activity.eventType === 'assigned'
    ? t('Menugaskan follow-up')
    : t('Menyetujui follow-up');
};

const summaryLabels = [
  ['followupMessagesSent', 'Konfirmasi Manual Follow-up ({{count}} Hari Terakhir)'],
  ['messagesRead', 'Pesan Dibaca'],
  ['messagesReplied', 'Pesan Dibalas'],
];

const funnelStageLabels = [
  ['sent', 'Konfirmasi Manual Tercatat'],
  ['waiting', 'Menunggu Balasan'],
  ['completed', 'Selesai'],
];

function SPVReports() {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [periodDays, setPeriodDays] = useState(7);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reportRequest = useRef(0);

  const loadReport = async (days = periodDays) => {
    const requestId = ++reportRequest.current;
    setLoading(true);
    setError('');
    setReport(null);
    try {
      const data = await getReports(getReportPeriodRange(days));
      if (requestId === reportRequest.current) setReport(data.report);
    } catch (loadError) {
      if (requestId === reportRequest.current) setError(loadError.message);
    } finally {
      if (requestId === reportRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    const requestId = ++reportRequest.current;
    getReports(getReportPeriodRange(7))
      .then((data) => {
        if (active && requestId === reportRequest.current) setReport(data.report);
      })
      .catch((loadError) => {
        if (active && requestId === reportRequest.current) setError(loadError.message);
      })
      .finally(() => {
        if (active && requestId === reportRequest.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handlePeriodChange = (event) => {
    const days = Number(event.target.value);
    setPeriodDays(days);
    loadReport(days);
  };

  const funnel = report?.followupFunnel || {};
  const funnelValues = funnelStageLabels
    .map(([key]) => funnel[key])
    .filter((value) => value !== null && value !== undefined)
    .map(Number);
  const maxFunnelValue = Math.max(0, ...funnelValues);
  const dailySent = report?.dailySent || [];
  const maxDailySent = Math.max(1, ...dailySent.map((day) => Number(day.count) || 0));
  const totalDailySent = dailySent.reduce(
    (total, day) => total + (Number(day.count) || 0),
    0,
  );
  const visibleActivities = [...(report?.activities || [])]
    .sort((first, second) => (
      new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime()
    ))
    .slice(0, 9);

  return (
    <main className="spv-reports">
      <header className="spv-reports-heading">
        <div>
          <span className="spv-section-label">{t('DATABASE REPORTS')}</span>
          <h1>{t('Laporan Aktivitas')}</h1>
          <p>{t('Filter laporan dan aktivitas mengikuti periode yang dipilih.')}</p>
        </div>
        <label className="spv-report-period">
          <span>{t('Periode')}</span>
          <select
            className="spv-report-period-select"
            value={periodDays}
            onChange={handlePeriodChange}
            aria-label={t('Periode laporan')}
          >
            <option value={7}>{t('7 Hari Terakhir')}</option>
            <option value={30}>{t('30 Hari Terakhir')}</option>
          </select>
        </label>
      </header>

      {error && <p className="spv-report-error" role="alert">{t(error)}</p>}
      {loading ? (
        <section className="spv-report-panel spv-report-state">{t('Memuat laporan...')}</section>
      ) : report ? (
          <>
            <section className="spv-report-stats" aria-label={t('Efektivitas Pesan Follow-up')}>
              {summaryLabels.map(([key, label]) => {
                const value = report.summary[key];
                return (
                  <article className="spv-report-stat" key={key}>
                    <span>{t(label, { count: periodDays })}</span>
                    <strong>
                      {value === null || value === undefined
                        ? t('Belum tersedia')
                        : formatNumber(value)}
                    </strong>
                  </article>
                );
              })}
            </section>

            <div className="spv-report-charts">
              <section className="spv-report-panel spv-report-section">
                <header className="spv-report-section-heading">
                  <h2>{t('Funnel tindak lanjut')}</h2>
                  <p>{t('{{count}} hari terakhir', { count: periodDays })}</p>
                </header>
                <div className="spv-report-funnel">
                  {funnelStageLabels.map(([key, label]) => {
                    const value = funnel[key];
                    const available = value !== null && value !== undefined;
                    const count = available ? Number(value) : 0;
                    const width = maxFunnelValue
                      ? Math.min(100, (count / maxFunnelValue) * 100)
                      : 0;
                    return (
                      <div className="spv-report-funnel-row" key={key}>
                        <span className="spv-report-funnel-label">{t(label)}</span>
                        <div
                          className="spv-report-funnel-track"
                          role={available ? 'progressbar' : undefined}
                          aria-label={available ? t(label) : undefined}
                          aria-valuemin={available ? 0 : undefined}
                          aria-valuemax={available ? Math.max(1, maxFunnelValue) : undefined}
                          aria-valuenow={available ? count : undefined}
                        >
                          {available && (
                            <span style={{ width: `${width}%` }} />
                          )}
                        </div>
                        <strong>
                          {available ? formatNumber(count) : t('Belum tersedia')}
                        </strong>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="spv-report-panel spv-report-section">
                <header className="spv-report-section-heading">
                  <h2>{t('Konfirmasi pengiriman manual per hari')}</h2>
                  <p>{t('{{count}} hari terakhir', { count: periodDays })}</p>
                </header>
                <div className="spv-report-daily-total">
                  <span>{t('Total konfirmasi manual periode ini')}</span>
                  <strong>{formatNumber(totalDailySent)}</strong>
                </div>
                {dailySent.length ? (
                  <div className="spv-report-daily-scroll">
                    <div className="spv-report-daily-chart" role="list">
                      {dailySent.map((day) => {
                        const count = Number(day.count) || 0;
                        const height = count ? Math.max(4, (count / maxDailySent) * 100) : 0;
                        const date = String(day.date).slice(0, 10);
                        const chartDate = new Date(`${date}T12:00:00+07:00`);
                        return (
                          <div
                            className="spv-report-daily-bar-group"
                            key={date}
                            role="listitem"
                            aria-label={t('{{count}} konfirmasi manual pada {{date}}', {
                              count: formatNumber(count),
                              date: formatDate(chartDate),
                            })}
                          >
                            <strong>{formatNumber(count)}</strong>
                            <div className="spv-report-daily-bar-track">
                              <span style={{ height: `${height}%` }} />
                            </div>
                            <time dateTime={date}>
                              {formatDate(chartDate, { month: 'short', day: 'numeric' })}
                            </time>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="spv-report-state">{t('Tidak ada konfirmasi manual pada periode ini.')}</p>
                )}
              </section>
            </div>

            <section className="spv-report-panel spv-report-section">
              <header className="spv-report-section-heading">
                <h2>{t('Aktivitas Tim')}</h2>
                <p>{t('Aktivitas follow-up yang tercatat di sistem.')}</p>
              </header>
              {visibleActivities.length ? (
                <div className="spv-report-activity-list">
                  {visibleActivities.map((activity) => (
                    <article className="spv-report-activity-item" key={activity.id}>
                      <span className="spv-report-activity-avatar" aria-hidden="true">
                        {(activity.performedBy || '?').charAt(0).toUpperCase()}
                      </span>
                      <div className="spv-report-activity-content">
                        <strong>{activity.performedBy || t('Tidak diketahui')}</strong>
                        <p>
                          {getActivityDescription(activity, t)}
                          {activity.customerName ? ` · ${activity.customerName}` : ''}
                        </p>
                        <time dateTime={activity.createdAt}>
                          {formatDateTime(activity.createdAt)}
                        </time>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="spv-report-state">{t('Tidak ada aktivitas Tim pada periode ini.')}</p>
              )}
            </section>
          </>
      ) : (
        <section className="spv-report-panel spv-report-state">
          {t('Belum ada data')}
        </section>
      )}
    </main>
  );
}

export default SPVReports;
