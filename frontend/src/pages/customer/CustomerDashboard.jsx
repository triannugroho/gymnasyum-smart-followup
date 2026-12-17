import { useEffect, useState } from 'react';
import {
  getCustomerPortalDashboard,
  getCustomerPortalMemberships,
  getCustomerPortalSchedules,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import '../../assets/styles/customer/CustomerDashboard.css';

function CustomerDashboard() {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [dashboard, setDashboard] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      getCustomerPortalDashboard(),
      getCustomerPortalMemberships(),
      getCustomerPortalSchedules(),
    ])
      .then(([dashboardResult, membershipResult, scheduleResult]) => {
        if (active) {
          setDashboard(dashboardResult.dashboard);
          setMemberships(membershipResult.memberships || []);
          setSchedules(scheduleResult.schedules || []);
          setErrorMessage('');
        }
      })
      .catch((error) => {
        if (active) setErrorMessage(error.message);
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <section className="customer-dashboard">
      <header className="customer-dashboard__header">
        <div>
          <span className="customer-dashboard__eyebrow">{t('PORTAL CUSTOMER')}</span>
          <h1>{t('Dashboard Customer')}</h1>
          <p>{t('Selamat datang di Gymnasyum.')}</p>
        </div>
      </header>
      {isLoading && <p role="status">{t('Memuat ringkasan dashboard...')}</p>}
      {errorMessage && <p role="alert">{t(errorMessage)}</p>}
      {!isLoading && !errorMessage && dashboard && (
        <div className="customer-dashboard__content">
          <div className="customer-dashboard__metrics">
            <article>
              <span>{t('Membership aktif')}</span>
              <strong>{formatNumber(dashboard.activeMembershipCount || 0)}</strong>
            </article>
            <article>
              <span>{t('Jadwal mendatang')}</span>
              <strong>{formatNumber(dashboard.upcomingScheduleCount || 0)}</strong>
            </article>
            <article>
              <span>{t('Total kunjungan')}</span>
              <strong>{formatNumber(dashboard.totalVisits || 0)}</strong>
            </article>
          </div>
          <p className="customer-dashboard__last-visit">
            {t('Kunjungan terakhir')}:{' '}
            {dashboard.lastVisitAt
              ? formatDateTime(dashboard.lastVisitAt)
              : t('Belum ada kunjungan tercatat')}
          </p>
          <section className="customer-dashboard__section" aria-labelledby="customer-memberships-title">
            <div className="customer-dashboard__section-heading">
              <h2 id="customer-memberships-title">{t('Membership aktif')}</h2>
              <p>{t('Ringkasan paket dan masa berlaku membership Anda.')}</p>
            </div>
            {memberships.filter((membership) => membership.isCurrent).length === 0 ? (
              <p className="customer-dashboard__empty-state">
                {t('Belum ada membership aktif.')}
              </p>
            ) : (
              <div className="customer-dashboard__cards">
                {memberships
                  .filter((membership) => membership.isCurrent)
                  .map((membership) => (
                    <article className="customer-dashboard__detail-card" key={membership.id}>
                      <h3>{membership.packageName || t('Membership')}</h3>
                      {membership.className && (
                        <p>{t('Kelas')}: {membership.className}</p>
                      )}
                      <dl>
                        <div>
                          <dt>{t('Lokasi')}</dt>
                          <dd>{t('Informasi lokasi membership belum tersedia di portal.')}</dd>
                        </div>
                        <div>
                          <dt>{t('Tanggal mulai')}</dt>
                          <dd>{formatDate(membership.membershipStart)}</dd>
                        </div>
                        <div>
                          <dt>{t('Tanggal berakhir')}</dt>
                          <dd>{formatDate(membership.membershipEnd)}</dd>
                        </div>
                        <div>
                          <dt>{t('Sisa sesi')}</dt>
                          <dd>{t('Belum tersedia untuk paket ini.')}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
              </div>
            )}
          </section>

          <section className="customer-dashboard__section" aria-labelledby="customer-schedules-title">
            <div className="customer-dashboard__section-heading">
              <h2 id="customer-schedules-title">{t('Jadwal kelas mendatang')}</h2>
              <p>{t('Jadwal mendatang untuk membership aktif Anda.')}</p>
            </div>
            {schedules.length === 0 ? (
              <p className="customer-dashboard__empty-state">
                {t('Belum ada jadwal kelas mendatang.')}
              </p>
            ) : (
              <div className="customer-dashboard__cards">
                {schedules.map((schedule) => (
                  <article className="customer-dashboard__detail-card" key={schedule.id}>
                    <h3>{schedule.title}</h3>
                    <dl>
                      <div>
                        <dt>{t('Waktu mulai')}</dt>
                        <dd>{formatDateTime(schedule.startsAt)}</dd>
                      </div>
                      <div>
                        <dt>{t('Waktu selesai')}</dt>
                        <dd>{formatDateTime(schedule.endsAt)}</dd>
                      </div>
                      <div>
                        <dt>{t('Lokasi')}</dt>
                        <dd>{schedule.location || t('Belum ditentukan')}</dd>
                      </div>
                    </dl>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="customer-dashboard__section" aria-labelledby="customer-contact-permission-title">
            <div className="customer-dashboard__section-heading">
              <h2 id="customer-contact-permission-title">{t('Izin kontak')}</h2>
              <p>{t('Pengaturan izin kontak belum tersedia di portal Customer.')}</p>
            </div>
            <p className="customer-dashboard__notice">
              {t('Izin kontak dikelola untuk setiap membership. Hubungi tim cabang Anda untuk melihat atau mengubah pengaturan ini.')}
            </p>
          </section>
        </div>
      )}
    </section>
  );
}

export default CustomerDashboard;
