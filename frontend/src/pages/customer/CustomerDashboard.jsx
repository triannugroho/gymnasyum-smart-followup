import { useEffect, useState } from 'react';
import { Activity, CalendarDays, IdCard } from 'lucide-react';
import {
  bookCustomerPortalSchedule,
  cancelCustomerPortalMembershipRequest,
  cancelCustomerPortalSchedule,
  createCustomerPortalMembershipRequest,
  getAvailableCustomerPortalSchedules,
  getActiveGymLocations,
  getCustomerPortalDashboard,
  getCustomerPortalMembershipOptions,
  getCustomerPortalMemberships,
  getCustomerPortalSchedules,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import Modal from '../../components/Modal.jsx';
import LiveClock from '../../components/LiveClock.jsx';
import '../../assets/styles/shared/DashboardMetrics.css';
import '../../assets/styles/customer/CustomerDashboard.css';

const schedulePageSize = 4;

function CustomerDashboard() {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [dashboard, setDashboard] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [schedulePage, setSchedulePage] = useState(0);
  const [availableSchedules, setAvailableSchedules] = useState([]);
  const [isBookingPickerOpen, setIsBookingPickerOpen] = useState(false);
  const [isLoadingAvailableSchedules, setIsLoadingAvailableSchedules] = useState(false);
  const [scheduleActionError, setScheduleActionError] = useState('');
  const [scheduleActionMessage, setScheduleActionMessage] = useState('');
  const [updatingScheduleId, setUpdatingScheduleId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [dashboardRefreshError, setDashboardRefreshError] = useState('');
  const [locations, setLocations] = useState([]);
  const [locationsLoading, setLocationsLoading] = useState(true);
  const [locationError, setLocationError] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [membershipOptions, setMembershipOptions] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [membershipOptionsLocationId, setMembershipOptionsLocationId] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [membershipRequestMode, setMembershipRequestMode] = useState('add');
  const [targetMembershipId, setTargetMembershipId] = useState('');
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [selectedTrainer, setSelectedTrainer] = useState(null);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isCancellingRequest, setIsCancellingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const [selectedBookingMemberships, setSelectedBookingMemberships] = useState({});
  const hasPendingRequest = dashboard?.membershipRequest?.status === 'pending';
  const schedulePageCount = Math.ceil(schedules.length / schedulePageSize);
  const activeSchedulePage = Math.min(
    schedulePage,
    Math.max(schedulePageCount - 1, 0),
  );
  const visibleSchedules = schedules.slice(
    activeSchedulePage * schedulePageSize,
    (activeSchedulePage + 1) * schedulePageSize,
  );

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

  useEffect(() => {
    if (!hasPendingRequest) return undefined;
    let active = true;
    const refreshPendingRequest = async () => {
      try {
        const [dashboardResult, membershipResult] = await Promise.all([
          getCustomerPortalDashboard(),
          getCustomerPortalMemberships(),
        ]);
        if (!active) return;
        setDashboard(dashboardResult.dashboard);
        setMemberships(membershipResult.memberships || []);
        setDashboardRefreshError('');
      } catch (refreshError) {
        if (active) setDashboardRefreshError(refreshError.message);
      }
    };
    const intervalId = window.setInterval(refreshPendingRequest, 15000);
    window.addEventListener('focus', refreshPendingRequest);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshPendingRequest);
    };
  }, [hasPendingRequest]);

  useEffect(() => {
    let active = true;
    getActiveGymLocations()
      .then((data) => {
        if (!active) return;
        const activeLocations = data.locations || [];
        setLocations(activeLocations);
        setSelectedLocationId((current) => (
          current || activeLocations[0]?.id || ''
        ));
        setLocationError('');
      })
      .catch((error) => {
        if (active) setLocationError(error.message);
      })
      .finally(() => {
        if (active) setLocationsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (
      !isPickerOpen
      || !selectedLocationId
      || membershipOptionsLocationId === selectedLocationId
    ) return undefined;
    let active = true;
    getCustomerPortalMembershipOptions(selectedLocationId)
      .then((data) => {
        if (active) {
          setMembershipOptions(data.options?.packages || []);
          setTrainers(data.options?.trainers || []);
          setMembershipOptionsLocationId(selectedLocationId);
        }
      })
      .catch((error) => {
        if (active) setOptionsError(error.message);
      })
    return () => {
      active = false;
    };
  }, [isPickerOpen, membershipOptionsLocationId, selectedLocationId]);

  const optionsLoading = Boolean(
    isPickerOpen
    && selectedLocationId
    && membershipOptionsLocationId !== selectedLocationId
    && !optionsError,
  );

  const openMembershipPicker = (mode, membership = null) => {
    setMembershipRequestMode(mode);
    setTargetMembershipId(membership?.id || '');
    setSelectedPackage(null);
    setSelectedTrainer(null);
    if (mode === 'replace' && membership?.locationId) {
      handleLocationSelection(membership.locationId);
    }
    setIsPickerOpen(true);
    setRequestError('');
    setRequestMessage('');
    setOptionsError('');
  };

  const handleLocationSelection = (locationId) => {
    setSelectedLocationId(locationId);
    setSelectedPackage(null);
    setSelectedTrainer(null);
    setMembershipOptions([]);
    setTrainers([]);
    setMembershipOptionsLocationId('');
    setOptionsError('');
    setRequestError('');
    setRequestMessage('');
  };

  const handleMembershipRequest = async () => {
    if (!selectedPackage || !selectedTrainer || !selectedLocationId) return;
    setIsSubmittingRequest(true);
    setRequestError('');
    setRequestMessage('');
    try {
      const data = await createCustomerPortalMembershipRequest({
        location_id: selectedLocationId,
        package_id: selectedPackage.id,
        trainer_id: selectedTrainer.id,
        request_mode: membershipRequestMode,
        ...(membershipRequestMode === 'replace'
          ? { membership_id: targetMembershipId }
          : {}),
      });
      const location = locations.find((item) => item.id === selectedLocationId);
      setDashboard((current) => ({
        ...current,
        membershipRequest: {
          ...data.request,
          locationName: location?.name || '',
          packageName: selectedPackage.name,
          usageType: selectedPackage.usageType,
          requestMode: membershipRequestMode,
          targetMembershipId,
          trainerId: selectedTrainer.id,
          trainerName: selectedTrainer.name,
          trainerSpecialization: selectedTrainer.specialization,
        },
      }));
      setRequestMessage(t('Pengajuan terkirim dan menunggu tindak lanjut SPV.'));
      setIsPickerOpen(false);
      setSelectedPackage(null);
      setSelectedTrainer(null);
    } catch (error) {
      setRequestError(error.message);
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleCancelMembershipRequest = async () => {
    const requestId = dashboard?.membershipRequest?.id;
    if (!requestId || !hasPendingRequest) return;
    setIsCancellingRequest(true);
    setRequestError('');
    setRequestMessage('');
    try {
      const data = await cancelCustomerPortalMembershipRequest(requestId);
      setDashboard((current) => ({
        ...current,
        membershipRequest: {
          ...current.membershipRequest,
          ...data.request,
          status: 'cancelled',
        },
      }));
      setRequestMessage(
        t('Pengajuan membership dibatalkan. Anda dapat memilih paket kembali.'),
      );
      setIsCancelModalOpen(false);
    } catch (error) {
      setRequestError(error.message);
    } finally {
      setIsCancellingRequest(false);
    }
  };

  const refreshPortalScheduleData = async () => {
    const [dashboardResult, scheduleResult] = await Promise.all([
      getCustomerPortalDashboard(),
      getCustomerPortalSchedules(),
    ]);
    setDashboard(dashboardResult.dashboard);
    setSchedules(scheduleResult.schedules || []);
  };

  const handleOpenBookingPicker = async () => {
    setIsBookingPickerOpen(true);
    setIsLoadingAvailableSchedules(true);
    setScheduleActionError('');
    try {
      const data = await getAvailableCustomerPortalSchedules();
      const schedulesResult = data.schedules || [];
      setAvailableSchedules(schedulesResult);
      setSelectedBookingMemberships((current) => {
        const next = { ...current };
        schedulesResult.forEach((schedule) => {
          if (!schedule.eligibleMemberships?.some(
            (membership) => membership.id === next[schedule.id],
          )) {
            next[schedule.id] = schedule.eligibleMemberships?.[0]?.id || '';
          }
        });
        return next;
      });
    } catch (error) {
      setScheduleActionError(error.message);
    } finally {
      setIsLoadingAvailableSchedules(false);
    }
  };

  const handleBookSchedule = async (scheduleId) => {
    const membershipId = selectedBookingMemberships[scheduleId];
    if (!membershipId) {
      setScheduleActionError(t('Pilih membership untuk jadwal ini.'));
      return;
    }
    setUpdatingScheduleId(scheduleId);
    setScheduleActionError('');
    setScheduleActionMessage('');
    try {
      await bookCustomerPortalSchedule(scheduleId, membershipId);
      setIsBookingPickerOpen(false);
      setScheduleActionMessage(t('Jadwal kelas berhasil diambil.'));
      await refreshPortalScheduleData();
    } catch (error) {
      setScheduleActionError(error.message);
    } finally {
      setUpdatingScheduleId('');
    }
  };

  const handleCancelSchedule = async (scheduleId) => {
    setUpdatingScheduleId(scheduleId);
    setScheduleActionError('');
    setScheduleActionMessage('');
    try {
      await cancelCustomerPortalSchedule(scheduleId);
      setScheduleActionMessage(t('Jadwal kelas berhasil dibatalkan.'));
      await refreshPortalScheduleData();
    } catch (error) {
      setScheduleActionError(error.message);
    } finally {
      setUpdatingScheduleId('');
    }
  };

  const activeMemberships = memberships.filter(
    (membership) => membership.isCurrent
      && (membership.remainingSessions === null
        || membership.remainingSessions > 0),
  );
  const hasBookableMembership = activeMemberships.some(
    (membership) => ['group_class', 'personal_training']
      .includes(membership.usageType),
  );
  const membershipRequestStatus = dashboard?.membershipRequest?.status;
  const showMembershipRequestStatus = Boolean(
    dashboard?.membershipRequest
    && !(
      dashboard.membershipRequest.status === 'cancelled'
      && activeMemberships.length > 0
      && !hasPendingRequest
    ),
  );
  const membershipRequestStatusClass = {
    pending: 'pending',
    cancelled: 'cancelled',
    approved: 'approved',
    rejected: 'rejected',
  }[membershipRequestStatus] || 'completed';
  const getScheduleLocation = (schedule) => {
    const matchingMembership = activeMemberships.find((membership) => (
      schedule.type === 'group_class'
        ? membership.className && membership.className === schedule.title
        : membership.packageName && membership.packageName === schedule.title
    ));
    return schedule.location
      || matchingMembership?.locationName
      || activeMemberships[0]?.locationName
      || t('Belum ditentukan');
  };

  return (
    <section className="customer-dashboard">
      <header className="customer-dashboard__header">
        <div>
          <span className="customer-dashboard__eyebrow">{t('PORTAL CUSTOMER')}</span>
          <h1>{t('Dashboard Customer')}</h1>
          <p>{t('Selamat datang di Gymnasyum.')}</p>
        </div>
        <div className="customer-dashboard__header-meta">
          <LiveClock />
        </div>
      </header>
      {isLoading && <p role="status">{t('Memuat ringkasan dashboard...')}</p>}
      {errorMessage && <p role="alert">{t(errorMessage)}</p>}
      {dashboardRefreshError && (
        <p className="customer-dashboard__notice" role="status">
          {t('Status pengajuan belum dapat disegarkan.')}{' '}
          {t(dashboardRefreshError)}
        </p>
      )}
      {!isLoading && !errorMessage && dashboard && (
        <div className="customer-dashboard__content">
          <div className="customer-dashboard__metrics">
            <article>
              <div className="dashboard-metric-header">
                <span>{t('Membership aktif')}</span>
                <span className="dashboard-metric-icon"><IdCard aria-hidden="true" /></span>
              </div>
              <strong>{formatNumber(dashboard.activeMembershipCount || 0)}</strong>
            </article>
            <article>
              <div className="dashboard-metric-header">
                <span>{t('Jadwal mendatang')}</span>
                <span className="dashboard-metric-icon"><CalendarDays aria-hidden="true" /></span>
              </div>
              <strong>{formatNumber(dashboard.upcomingScheduleCount || 0)}</strong>
            </article>
            <article>
              <div className="dashboard-metric-header">
                <span>{t('Total kunjungan')}</span>
                <span className="dashboard-metric-icon"><Activity aria-hidden="true" /></span>
              </div>
              <strong>{formatNumber(dashboard.totalVisits || 0)}</strong>
            </article>
          </div>
          <section className="customer-dashboard__section" aria-labelledby="customer-memberships-title">
            <div className="customer-dashboard__section-heading customer-dashboard__membership-heading">
              <div>
                <h2 id="customer-memberships-title">{t('Membership aktif')}</h2>
                <p>{t('Ringkasan paket dan masa berlaku membership Anda.')}</p>
              </div>
              <button
                className="customer-dashboard__primary-button"
                type="button"
                onClick={() => openMembershipPicker('add')}
                disabled={hasPendingRequest}
              >
                {t('+ Tambah Paket Baru')}
              </button>
            </div>
            {activeMemberships.length === 0 && !hasPendingRequest ? (
              <p className="customer-dashboard__empty-state">
                {t('Belum ada membership aktif.')}
              </p>
            ) : activeMemberships.length > 0 && (
              <div className="customer-dashboard__cards">
                {activeMemberships.map((membership) => (
                    <article className="customer-dashboard__detail-card" key={membership.id}>
                      <h3>{membership.packageName || t('Membership')}</h3>
                      <span className="customer-dashboard__membership-badge">
                        {t(`membership.type.${membership.usageType}`)}
                      </span>
                      {membership.className && (
                        <p>{t('Kelas')}: {membership.className}</p>
                      )}
                      <dl className="customer-dashboard__membership-details">
                        <div>
                          <dt>{t('Lokasi')}</dt>
                          <dd>{membership.locationName || t('Belum ditentukan')}</dd>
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
                          <dd>
                            {Number.isFinite(membership.remainingSessions)
                              ? t('{{count}} sesi tersisa', {
                                count: formatNumber(membership.remainingSessions),
                              })
                              : t('Belum tersedia untuk paket ini.')}
                          </dd>
                        </div>
                      </dl>
                      <button
                        className="customer-dashboard__secondary-button"
                        type="button"
                        onClick={() => openMembershipPicker('replace', membership)}
                        disabled={hasPendingRequest}
                      >
                        {t('Ganti / Perpanjang')}
                      </button>
                    </article>
                  ))}
              </div>
            )}
            {showMembershipRequestStatus && (
              <div
                className={`customer-dashboard__request-status customer-dashboard__request-status--${membershipRequestStatusClass}`}
                role="status"
              >
                <div className="customer-dashboard__request-info">
                  <strong>
                    {dashboard.membershipRequest.status === 'pending'
                      ? t('Pengajuan membership menunggu tindak lanjut SPV.')
                      : dashboard.membershipRequest.status === 'cancelled'
                        ? t('Pengajuan membership dibatalkan.')
                        : dashboard.membershipRequest.status === 'approved'
                          ? t('Pengajuan disetujui. Membership Anda aktif.')
                          : dashboard.membershipRequest.status === 'rejected'
                            ? t('Pengajuan ditolak. Anda dapat mengajukan paket kembali.')
                            : t('Pengajuan membership sudah ditindaklanjuti SPV.')}
                  </strong>
                  <span>
                    {dashboard.membershipRequest.requestMode === 'replace'
                      ? t('Ganti membership tertentu')
                      : t('Tambah membership baru')}
                    {' · '}
                    {dashboard.membershipRequest.packageName}
                    {dashboard.membershipRequest.usageType && (
                      <>
                        {' · '}
                        {t(`membership.type.${dashboard.membershipRequest.usageType}`)}
                      </>
                    )}
                    {' · '}
                    {dashboard.membershipRequest.locationName}
                  </span>
                  {dashboard.membershipRequest.trainerName && (
                    <span>
                      {t('Trainer')}: {dashboard.membershipRequest.trainerName}
                      {dashboard.membershipRequest.trainerSpecialization
                        && dashboard.membershipRequest.usageType !== 'group_class'
                        ? ` · ${dashboard.membershipRequest.trainerSpecialization}`
                        : ''}
                    </span>
                  )}
                </div>
                {dashboard.membershipRequest.status === 'pending' && (
                  <button
                    className="customer-dashboard__cancel-request-button"
                    type="button"
                    onClick={() => {
                      setRequestError('');
                      setIsCancelModalOpen(true);
                    }}
                  >
                    {t('Batalkan pengajuan')}
                  </button>
                )}
              </div>
            )}
            {requestMessage && <p className="customer-dashboard__notice" role="status">{requestMessage}</p>}
            {requestError && <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">{t(requestError)}</p>}
            <div className="customer-dashboard__membership-actions">
              {hasPendingRequest && (
                <span>{t('Satu pengajuan membership Anda sedang menunggu tindak lanjut.')}</span>
              )}
            </div>
          </section>

          <section className="customer-dashboard__section" aria-labelledby="customer-schedules-title">
            <div className="customer-dashboard__section-heading">
              <h2 id="customer-schedules-title">{t('Jadwal kelas mendatang')}</h2>
              <p>{t('Jadwal mendatang untuk membership aktif Anda.')}</p>
              {hasBookableMembership && (
                <button
                  className="customer-dashboard__primary-button customer-dashboard__schedule-book-button"
                  type="button"
                  onClick={handleOpenBookingPicker}
                  disabled={Boolean(updatingScheduleId)}
                >
                  {t('Ambil Jadwal Kelas')}
                </button>
              )}
            </div>
            {scheduleActionMessage && (
              <p className="customer-dashboard__notice" role="status">
                {scheduleActionMessage}
              </p>
            )}
            {scheduleActionError && !isBookingPickerOpen && (
              <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
                {t(scheduleActionError)}
              </p>
            )}
            {schedules.length === 0 ? (
              <p className="customer-dashboard__empty-state">
                {t('Belum ada jadwal kelas mendatang.')}
              </p>
            ) : (
              <>
                <div className="customer-dashboard__cards customer-dashboard__schedule-grid">
                  {visibleSchedules.map((schedule) => (
                    <article className="customer-dashboard__detail-card customer-dashboard__schedule-card" key={schedule.id}>
                      <h3>{schedule.title}</h3>
                      {schedule.membershipPackageName && (
                        <span className="customer-dashboard__membership-badge">
                          {schedule.membershipPackageName}
                        </span>
                      )}
                      <dl className="customer-dashboard__schedule-details">
                        <div>
                          <dt>{t('Waktu mulai')}</dt>
                          <dd>
                            <time className="customer-dashboard__schedule-time" dateTime={schedule.startsAt}>
                              {formatDateTime(schedule.startsAt)}
                            </time>
                          </dd>
                        </div>
                        <div>
                          <dt>{t('Waktu selesai')}</dt>
                          <dd>
                            <time className="customer-dashboard__schedule-time" dateTime={schedule.endsAt}>
                              {formatDateTime(schedule.endsAt)}
                            </time>
                          </dd>
                        </div>
                        <div>
                          <dt>{t('Lokasi')}</dt>
                          <dd>{getScheduleLocation(schedule)}</dd>
                        </div>
                      </dl>
                      <div className="customer-dashboard__schedule-actions">
                        <button
                          className="customer-dashboard__secondary-button"
                          type="button"
                          onClick={() => handleCancelSchedule(schedule.id)}
                          disabled={Boolean(updatingScheduleId)}
                        >
                          {updatingScheduleId === schedule.id
                            ? t('Membatalkan jadwal...')
                            : t('Batalkan')}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {schedulePageCount > 1 && (
                  <nav
                    className="customer-dashboard__pagination"
                    aria-label={t('Navigasi jadwal')}
                  >
                    <button
                      className="customer-dashboard__secondary-button"
                      type="button"
                      onClick={() => setSchedulePage((page) => Math.max(page - 1, 0))}
                      disabled={activeSchedulePage === 0}
                    >
                      {t('Sebelumnya')}
                    </button>
                    <span aria-live="polite">
                      {t('Halaman {{page}} dari {{total}}', {
                        page: activeSchedulePage + 1,
                        total: schedulePageCount,
                      })}
                    </span>
                    <button
                      className="customer-dashboard__secondary-button"
                      type="button"
                      onClick={() => setSchedulePage((page) => (
                        Math.min(page + 1, schedulePageCount - 1)
                      ))}
                      disabled={activeSchedulePage >= schedulePageCount - 1}
                    >
                      {t('Selanjutnya')}
                    </button>
                  </nav>
                )}
              </>
            )}
          </section>

        </div>
      )}
      <Modal
        open={isBookingPickerOpen}
        title={t('Ambil Jadwal Kelas')}
        onClose={() => setIsBookingPickerOpen(false)}
        closeDisabled={Boolean(updatingScheduleId)}
        size="medium"
        className="customer-dashboard__booking-modal"
        actions={(
          <button
            className="customer-dashboard__secondary-button"
            type="button"
            onClick={() => setIsBookingPickerOpen(false)}
            disabled={Boolean(updatingScheduleId)}
          >
            {t('Tutup')}
          </button>
        )}
      >
        <div className="customer-dashboard__booking-picker">
          <p>{t('Pilih jadwal kelas yang tersedia di cabang membership aktif Anda.')}</p>
          {isLoadingAvailableSchedules && (
            <p role="status">{t('Memuat jadwal kelas yang tersedia...')}</p>
          )}
          {scheduleActionError && (
            <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
              {t(scheduleActionError)}
            </p>
          )}
          {!isLoadingAvailableSchedules && !scheduleActionError && (
            availableSchedules.length ? (
              <div className="customer-dashboard__available-schedules">
                {availableSchedules.map((schedule) => (
                  <article className="customer-dashboard__available-schedule" key={schedule.id}>
                    <div>
                      <strong>{schedule.title}</strong>
                      {schedule.eligibleMemberships?.length === 1 && (
                        <span className="customer-dashboard__membership-badge">
                          {schedule.eligibleMemberships[0].packageName}
                        </span>
                      )}
                      <span>{formatDateTime(schedule.startsAt)}</span>
                      <span>{schedule.location || t('Belum ditentukan')}</span>
                      <span>
                        {t('Kuota tersedia: {{count}}', {
                          count: formatNumber(schedule.availableSlots),
                        })}
                      </span>
                      {schedule.eligibleMemberships?.length > 1 ? (
                        <label className="customer-dashboard__booking-membership">
                          <span>{t('Paket untuk jadwal ini')}</span>
                          <select
                            value={selectedBookingMemberships[schedule.id] || ''}
                            onChange={(event) => setSelectedBookingMemberships(
                              (current) => ({
                                ...current,
                                [schedule.id]: event.target.value,
                              }),
                            )}
                          >
                            {schedule.eligibleMemberships.map((membership) => (
                              <option key={membership.id} value={membership.id}>
                                {membership.packageName}
                                {membership.remainingSessions !== null
                                  ? ` · ${t('Sisa sesi')}: ${formatNumber(membership.remainingSessions)}`
                                  : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <span>
                          {schedule.eligibleMemberships?.[0]?.packageName}
                        </span>
                      )}
                    </div>
                    <button
                      className="customer-dashboard__primary-button"
                      type="button"
                      onClick={() => handleBookSchedule(schedule.id)}
                      disabled={Boolean(updatingScheduleId)}
                    >
                      {updatingScheduleId === schedule.id
                        ? t('Mengambil jadwal...')
                        : t('Ambil jadwal')}
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <p className="customer-dashboard__empty-state">
                {t('Tidak ada jadwal kelas yang tersedia untuk membership aktif Anda.')}
              </p>
            )
          )}
        </div>
      </Modal>
      <Modal
        open={isPickerOpen}
        title=        {membershipRequestMode === 'add'
          ? t('Tambah paket baru')
          : t('Ganti / Perpanjang')}
        onClose={() => setIsPickerOpen(false)}
        closeDisabled={isSubmittingRequest}
        size="medium"
        className="customer-dashboard__membership-modal"
        actions={(
          <button
            className="customer-dashboard__primary-button"
            type="button"
            onClick={handleMembershipRequest}
            disabled={
              isSubmittingRequest
              || hasPendingRequest
              || !selectedPackage
              || !selectedTrainer
            }
          >
            {isSubmittingRequest ? t('Mengirim pengajuan...') : t('Konfirmasi pengajuan')}
          </button>
        )}
      >
        <div className="customer-dashboard__membership-picker">
          <div className="customer-dashboard__section-heading">
            <h3>{t('Pilih cabang dan paket')}</h3>
            <p>{t('Pilih cabang aktif untuk melihat paket dan trainer yang tersedia.')}</p>
          </div>
          {locationsLoading && <p role="status">{t('Memuat cabang aktif...')}</p>}
          {locationError && (
            <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
              {t(locationError)}
            </p>
          )}
          {!locationsLoading && !locationError && (
            <>
              {locations.length ? (
                <div className="customer-dashboard__location-options" aria-label={t('Pilih cabang')}>
                  {locations.map((location) => (
                    <button
                      key={location.id}
                      className={`customer-dashboard__location-option ${
                        selectedLocationId === location.id ? 'is-selected' : ''
                      }`}
                      type="button"
                      aria-pressed={selectedLocationId === location.id}
                      onClick={() => handleLocationSelection(location.id)}
                    >
                      {location.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="customer-dashboard__empty-state">{t('Belum ada cabang aktif.')}</p>
              )}
              {optionsLoading && <p role="status">{t('Memuat paket membership dan trainer...')}</p>}
              {optionsError && (
                <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
                  {t(optionsError)}
                </p>
              )}
              {!optionsLoading && !optionsError && selectedLocationId && (
                membershipOptions.length ? (
                  <div className="customer-dashboard__package-options">
                    {membershipOptions.map((packageOption) => {
                      const duplicateActivePackage = membershipRequestMode === 'add'
                        && activeMemberships.some((membership) => (
                          membership.packageId === packageOption.id
                          && membership.locationId === selectedLocationId
                        ));
                      const isSelected = selectedPackage?.id === packageOption.id;
                      return (
                        <button
                          className={`customer-dashboard__package-card ${
                            isSelected ? 'is-selected' : ''
                          }`}
                          key={packageOption.id}
                          type="button"
                          aria-pressed={isSelected}
                          disabled={duplicateActivePackage}
                          onClick={() => {
                            setSelectedPackage(packageOption);
                            setSelectedTrainer(null);
                            setRequestError('');
                          }}
                        >
                          <span>
                            <strong>{packageOption.name}</strong>
                            <small>{t(`membership.type.${packageOption.usageType}`)}</small>
                            {packageOption.sessionQuota !== null
                              && packageOption.sessionQuota !== undefined && (
                                <small>{formatNumber(packageOption.sessionQuota)} {t('sesi')}</small>
                              )}
                          </span>
                          <span>
                            {duplicateActivePackage
                              ? t('Paket ini sudah aktif')
                              : t(isSelected ? 'Dipilih' : 'Pilih paket')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="customer-dashboard__empty-state">{t('Belum ada paket aktif untuk cabang ini.')}</p>
                )
              )}
              {selectedPackage && !optionsLoading && !optionsError && (
                <section className="customer-dashboard__trainer-selection" aria-labelledby="customer-trainers-title">
                  <div>
                    <h3 id="customer-trainers-title">{t('Pilih trainer')}</h3>
                    <p>{t('Trainer aktif di cabang dan paket pilihan Anda.')}</p>
                  </div>
                  {trainers.length ? (
                    <div className="customer-dashboard__trainer-options">
                      {trainers.map((trainer) => (
                        <button
                          className={`customer-dashboard__trainer-card ${
                            selectedTrainer?.id === trainer.id ? 'is-selected' : ''
                          }`}
                          key={trainer.id}
                          type="button"
                          aria-pressed={selectedTrainer?.id === trainer.id}
                          onClick={() => {
                            setSelectedTrainer(trainer);
                            setRequestError('');
                          }}
                        >
                          <strong>{trainer.name}</strong>
                          <span>{trainer.specialization || t('Spesialisasi belum dicantumkan')}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="customer-dashboard__empty-state">{t('Belum ada trainer aktif untuk cabang ini.')}</p>
                  )}
                </section>
              )}
              {selectedPackage && selectedTrainer && (
                <div className="customer-dashboard__confirmation">
                  <p>{membershipRequestMode === 'add'
                    ? t('Anda akan mengajukan paket tambahan berikut ke SPV cabang.')
                    : t('Anda akan mengajukan penggantian membership berikut ke SPV cabang.')}</p>
                  <strong>{selectedPackage.name}</strong>
                  <span>{locations.find((location) => location.id === selectedLocationId)?.name}</span>
                  <span>
                    {selectedTrainer.name}
                    {selectedTrainer.specialization
                      ? ` · ${selectedTrainer.specialization}`
                      : ''}
                  </span>
                  <small>{t('Pengajuan ini bukan pembayaran dan belum mengaktifkan membership.')}</small>
                </div>
              )}
              {requestError && (
                <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
                  {t(requestError)}
                </p>
              )}
            </>
          )}
        </div>
      </Modal>
      <Modal
        open={isCancelModalOpen}
        title={t('Batalkan pengajuan membership?')}
        onClose={() => setIsCancelModalOpen(false)}
        closeDisabled={isCancellingRequest}
        className="customer-dashboard__cancel-modal"
        actions={(
          <button
            className="customer-dashboard__cancel-request-button"
            type="button"
            onClick={handleCancelMembershipRequest}
            disabled={isCancellingRequest || !hasPendingRequest}
          >
            {isCancellingRequest
              ? t('Membatalkan pengajuan...')
              : t('Ya, batalkan pengajuan')}
          </button>
        )}
      >
        <div className="customer-dashboard__confirmation">
          <p>{t('Pengajuan ini akan dibatalkan dan tidak lagi muncul pada antrean SPV.')}</p>
          <strong>{dashboard?.membershipRequest?.packageName}</strong>
          <span>{dashboard?.membershipRequest?.locationName}</span>
          <small>{t('Anda dapat memilih cabang, paket, atau trainer kembali setelah pembatalan.')}</small>
          {requestError && (
            <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
              {t(requestError)}
            </p>
          )}
        </div>
      </Modal>
    </section>
  );
}

export default CustomerDashboard;
