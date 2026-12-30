import { useEffect, useMemo, useState } from 'react';
import { Activity, CalendarDays, IdCard } from 'lucide-react';
import {
  bookCustomerPortalSchedule,
  cancelCustomerPortalMembershipRequest,
  cancelCustomerPortalSchedule,
  createCustomerPortalMembershipRequest,
  getActiveGymLocations,
  getCustomerPortalDashboard,
  getCustomerPortalMembershipOptions,
  getCustomerPortalMemberships,
  getCustomerPortalSchedules,
  getCustomerPortalSchedulePreview,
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
  const [classOptions, setClassOptions] = useState([]);
  const [trainers, setTrainers] = useState([]);
  const [membershipOptionsLocationId, setMembershipOptionsLocationId] = useState('');
  const [optionsError, setOptionsError] = useState('');
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerTab, setPickerTab] = useState('package');
  const [membershipRequestMode, setMembershipRequestMode] = useState('add');
  const [targetMembershipId, setTargetMembershipId] = useState('');
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [selectedClass, setSelectedClass] = useState(null);
  const [previewSchedules, setPreviewSchedules] = useState([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [coachFilter, setCoachFilter] = useState('all');
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelRequestId, setCancelRequestId] = useState('');
  const [isCancellingRequest, setIsCancellingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const pendingRequests = dashboard?.membershipRequests?.filter(
    (request) => request.status === 'pending',
  ) || (
    dashboard?.membershipRequest?.status === 'pending'
      ? [dashboard.membershipRequest]
      : []
  );
  const hasPendingRequest = pendingRequests.length > 0;
  const activeMemberships = useMemo(() => memberships.filter(
    (membership) => membership.isCurrent
      && (membership.remainingSessions === null
        || membership.remainingSessions > 0),
  ), [memberships]);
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
          const packages = data.options?.packages || [];
          setMembershipOptions(packages);
          setClassOptions(data.options?.classes || []);
          setTrainers(data.options?.trainers || []);
          setMembershipOptionsLocationId(selectedLocationId);
          setSelectedPackage(packages.find((packageOption) => (
            !activeMemberships.some((membership) => (
              membership.packageId === packageOption.id
              && membership.locationId === selectedLocationId
            ))
          )) || null);
        }
      })
      .catch((error) => {
        if (active) setOptionsError(error.message);
      })
    return () => {
      active = false;
    };
  }, [
    activeMemberships,
    isPickerOpen,
    membershipOptionsLocationId,
    selectedLocationId,
  ]);

  const optionsLoading = Boolean(
    isPickerOpen
    && selectedLocationId
    && membershipOptionsLocationId !== selectedLocationId
    && !optionsError,
  );

  useEffect(() => {
    const target = pickerTab === 'package' ? selectedPackage : selectedClass;
    if (!isPickerOpen || !selectedLocationId || !target) {
      return undefined;
    }
    let active = true;
    getCustomerPortalSchedulePreview({
      locationId: selectedLocationId,
      targetType: pickerTab,
      targetId: target.id,
    })
      .then((data) => {
        if (active) {
          setPreviewSchedules(data.schedules || []);
          setIsLoadingPreview(false);
        }
      })
      .catch((error) => {
        if (active) {
          setRequestError(error.message);
          setIsLoadingPreview(false);
        }
      });
    return () => {
      active = false;
    };
  }, [isPickerOpen, pickerTab, selectedClass, selectedLocationId, selectedPackage]);

  const openMembershipPicker = (mode, membership = null) => {
    setMembershipRequestMode(mode);
    setTargetMembershipId(membership?.id || '');
    setSelectedLocationId(membership?.locationId || selectedLocationId);
    setSelectedPackage(null);
    setSelectedClass(null);
    setPreviewSchedules([]);
    setSelectedScheduleId('');
    setCoachFilter('all');
    setPickerTab('package');
    setMembershipOptions([]);
    setClassOptions([]);
    setTrainers([]);
    setMembershipOptionsLocationId('');
    setIsPickerOpen(true);
    setRequestError('');
    setRequestMessage('');
    setOptionsError('');
  };

  const handleLocationSelection = (locationId) => {
    setSelectedLocationId(locationId);
    setSelectedPackage(null);
    setSelectedClass(null);
    setPreviewSchedules([]);
    setSelectedScheduleId('');
    setCoachFilter('all');
    setMembershipOptions([]);
    setClassOptions([]);
    setTrainers([]);
    setMembershipOptionsLocationId('');
    setOptionsError('');
    setRequestError('');
    setRequestMessage('');
  };

  const handleMembershipRequest = async () => {
    if (!selectedLocationId) return;
    if (pickerTab === 'class') {
      if (!selectedClass || !selectedScheduleId) return;
      const schedule = previewSchedules.find((item) => item.id === selectedScheduleId);
      if (membershipRequestMode === 'replace') {
        setIsSubmittingRequest(true);
        setRequestError('');
        setRequestMessage('');
        try {
          const data = await createCustomerPortalMembershipRequest({
            location_id: selectedLocationId,
            trainer_id: schedule?.trainerId || trainers[0]?.id,
            request_mode: 'replace',
            membership_id: targetMembershipId,
            target_class_id: selectedClass.id,
            target_schedule_id: selectedScheduleId,
          });
          const location = locations.find((item) => item.id === selectedLocationId);
          const createdRequest = {
            ...data.request,
            locationName: location?.name || '',
            packageName: selectedClass.name,
            usageType: 'group_class',
            requestMode: 'replace',
            targetMembershipId,
            targetClassId: selectedClass.id,
            targetScheduleId: selectedScheduleId,
            trainerId: schedule?.trainerId,
            trainerName: schedule?.trainerName,
          };
          setDashboard((current) => ({
            ...current,
            membershipRequest: createdRequest,
            membershipRequests: [
              createdRequest,
              ...(current?.membershipRequests || []).filter(
                (request) => request.id !== createdRequest.id,
              ),
            ],
          }));
          setRequestMessage(t('Pengajuan terkirim dan menunggu tindak lanjut SPV.'));
          setIsPickerOpen(false);
        } catch (error) {
          setRequestError(error.message);
        } finally {
          setIsSubmittingRequest(false);
        }
        return;
      }
      const membership = schedule?.eligibleMemberships?.find(
        (item) => item.remainingSessions !== null && item.remainingSessions > 0,
      ) || schedule?.eligibleMemberships?.[0];
      setIsSubmittingRequest(true);
      setRequestError('');
      setRequestMessage('');
      try {
        await bookCustomerPortalSchedule(selectedScheduleId, membership?.id);
        setRequestMessage(t('Jadwal kelas berhasil diambil.'));
        setIsPickerOpen(false);
        await refreshPortalScheduleData();
      } catch (error) {
        setRequestError(error.message);
      } finally {
        setIsSubmittingRequest(false);
      }
      return;
    }
    if (!selectedPackage) return;
    const trainer = previewSchedules.find((item) => item.trainerId)?.trainerId
      || trainers[0]?.id;
    if (!trainer) {
      setRequestError(t('Coach aktif tidak tersedia di cabang ini.'));
      return;
    }
    setIsSubmittingRequest(true);
    setRequestError('');
    setRequestMessage('');
    try {
      const data = await createCustomerPortalMembershipRequest({
        location_id: selectedLocationId,
        package_id: selectedPackage.id,
        trainer_id: trainer,
        request_mode: membershipRequestMode,
        ...(membershipRequestMode === 'replace'
          ? { membership_id: targetMembershipId }
          : {}),
      });
      const location = locations.find((item) => item.id === selectedLocationId);
      const createdRequest = {
        ...data.request,
        locationName: location?.name || '',
        packageName: selectedPackage.name,
        usageType: selectedPackage.usageType,
        requestMode: membershipRequestMode,
        targetMembershipId,
        trainerId: trainer,
        trainerName: previewSchedules.find((item) => item.trainerId === trainer)?.trainerName
          || trainers.find((item) => item.id === trainer)?.name,
      };
      setDashboard((current) => ({
        ...current,
        membershipRequest: createdRequest,
        membershipRequests: [
          createdRequest,
          ...(current?.membershipRequests || []).filter(
            (request) => request.id !== createdRequest.id,
          ),
        ],
      }));
      setRequestMessage(t('Pengajuan terkirim dan menunggu tindak lanjut SPV.'));
      setIsPickerOpen(false);
      setSelectedPackage(null);
      setSelectedClass(null);
    } catch (error) {
      setRequestError(error.message);
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const handleCancelMembershipRequest = async () => {
    const requestId = cancelRequestId;
    if (!requestId) return;
    setIsCancellingRequest(true);
    setRequestError('');
    setRequestMessage('');
    try {
      const data = await cancelCustomerPortalMembershipRequest(requestId);
      setDashboard((current) => ({
        ...current,
        membershipRequest: {
          ...(current?.membershipRequest || {}),
          ...data.request,
          status: 'cancelled',
        },
        membershipRequests: (current?.membershipRequests || []).map((request) => (
          request.id === requestId
            ? { ...request, ...data.request, status: 'cancelled' }
            : request
        )),
      }));
      setRequestMessage(
        t('Pengajuan membership dibatalkan. Anda dapat memilih paket kembali.'),
      );
      setIsCancelModalOpen(false);
      setCancelRequestId('');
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

  const membershipRequests = (
    dashboard?.membershipRequests || (
      dashboard?.membershipRequest ? [dashboard.membershipRequest] : []
    )
  ).filter((request) => request.status === 'pending');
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
              >
                {t('+ Tambah Paket atau Kelas')}
              </button>
            </div>
            {activeMemberships.length === 0 ? (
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
                        disabled={pendingRequests.some(
                          (request) => request.targetMembershipId === membership.id,
                        )}
                      >
                        {t('Ganti / Perpanjang')}
                      </button>
                    </article>
                  ))}
              </div>
            )}
            {membershipRequests.map((request) => {
              const statusClass = {
                pending: 'pending',
                cancelled: 'cancelled',
                approved: 'approved',
                rejected: 'rejected',
              }[request.status] || 'completed';
              return (
                <div
                  className={`customer-dashboard__request-status customer-dashboard__request-status--${statusClass}`}
                  role="status"
                  key={request.id}
                >
                  <div className="customer-dashboard__request-info">
                    <strong>
                      {request.status === 'pending'
                        ? t('Pengajuan membership menunggu tindak lanjut SPV.')
                        : request.status === 'cancelled'
                          ? t('Pengajuan membership dibatalkan.')
                          : request.status === 'approved'
                            ? t('Pengajuan disetujui. Membership Anda aktif.')
                            : request.status === 'rejected'
                              ? t('Pengajuan ditolak. Anda dapat mengajukan paket kembali.')
                              : t('Pengajuan membership sudah ditindaklanjuti SPV.')}
                    </strong>
                    <span>
                      {request.requestMode === 'replace'
                        ? t('Ganti membership tertentu')
                        : t('Tambah membership baru')}
                      {' · '}
                      {request.packageName}
                      {request.usageType && (
                        <>
                          {' · '}
                          {t(`membership.type.${request.usageType}`)}
                        </>
                      )}
                      {' · '}
                      {request.locationName}
                    </span>
                  </div>
                  {request.status === 'pending' && (
                    <button
                      className="customer-dashboard__cancel-request-button"
                      type="button"
                      onClick={() => {
                        setCancelRequestId(request.id);
                        setRequestError('');
                        setIsCancelModalOpen(true);
                      }}
                    >
                      {t('Batalkan pengajuan')}
                    </button>
                  )}
                </div>
              );
            })}
            {requestMessage && <p className="customer-dashboard__notice" role="status">{requestMessage}</p>}
            {requestError && <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">{t(requestError)}</p>}
            <div className="customer-dashboard__membership-actions" />
          </section>

          <section className="customer-dashboard__section" aria-labelledby="customer-schedules-title">
            <div className="customer-dashboard__section-heading">
              <h2 id="customer-schedules-title">{t('Jadwal kelas mendatang')}</h2>
              <p>{t('Jadwal mendatang untuk membership aktif Anda.')}</p>
            </div>
            {scheduleActionMessage && (
              <p className="customer-dashboard__notice" role="status">
                {scheduleActionMessage}
              </p>
            )}
            {scheduleActionError && (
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
        open={isPickerOpen}
        title={t(membershipRequestMode === 'add'
          ? 'Tambah Paket atau Kelas'
          : 'Ganti / Perpanjang')}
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
              || (pickerTab === 'package' ? !selectedPackage : (
                !selectedClass || !selectedScheduleId
              ))
            }
          >
            {isSubmittingRequest
              ? t('Mengirim pengajuan...')
              : t('Setuju & Ambil Jadwal')}
          </button>
        )}
      >
        <div className="customer-dashboard__membership-picker">
          <div className="customer-dashboard__section-heading">
            <h3>{t('Pilih cabang dan paket')}</h3>
            <p>{t('Pilih cabang aktif untuk melihat paket atau kelas yang tersedia.')}</p>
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
                      disabled={membershipRequestMode === 'replace'}
                      onClick={() => handleLocationSelection(location.id)}
                    >
                      {location.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="customer-dashboard__empty-state">{t('Belum ada cabang aktif.')}</p>
              )}
              {optionsLoading && <p role="status">{t('Memuat paket dan kelas...')}</p>}
              {optionsError && (
                <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
                  {t(optionsError)}
                </p>
              )}
              {!optionsLoading && !optionsError && selectedLocationId && (
                <div className="customer-dashboard__picker-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pickerTab === 'package'}
                    className={pickerTab === 'package' ? 'is-selected' : ''}
                    onClick={() => {
                      setPickerTab('package');
                      setSelectedClass(null);
                      setSelectedScheduleId('');
                      setRequestError('');
                    }}
                  >
                    {t('Paket')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pickerTab === 'class'}
                    className={pickerTab === 'class' ? 'is-selected' : ''}
                    onClick={() => {
                      setPickerTab('class');
                      setSelectedPackage(null);
                      setSelectedScheduleId('');
                      setRequestError('');
                    }}
                  >
                    {t('Kelas')}
                  </button>
                </div>
              )}
              {!optionsLoading && !optionsError && selectedLocationId && pickerTab === 'package' && (
                membershipOptions.length ? (
                  <div className="customer-dashboard__package-options">
                    {membershipOptions.map((packageOption) => {
                      const activeMembership = activeMemberships.find((membership) => (
                        membership.packageId === packageOption.id
                        && membership.locationId === selectedLocationId
                      ));
                      const isCurrentMembership = membershipRequestMode === 'replace'
                        && activeMembership?.id === targetMembershipId;
                      const duplicateActivePackage = Boolean(activeMembership);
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
                            setSelectedClass(null);
                            setSelectedScheduleId('');
                            setIsLoadingPreview(true);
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
                            {isCurrentMembership
                              ? t('Paket saat ini')
                              : duplicateActivePackage
                                ? t('Sudah aktif')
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
              {!optionsLoading && !optionsError && selectedLocationId && pickerTab === 'class' && (
                classOptions.length ? (
                  <div className="customer-dashboard__package-options">
                    {classOptions.map((classOption) => (
                      <button
                        className={`customer-dashboard__package-card ${
                          selectedClass?.id === classOption.id ? 'is-selected' : ''
                        }`}
                        key={classOption.id}
                        type="button"
                        aria-pressed={selectedClass?.id === classOption.id}
                        onClick={() => {
                          setSelectedClass(classOption);
                          setSelectedPackage(null);
                          setSelectedScheduleId('');
                          setIsLoadingPreview(true);
                          setRequestError('');
                        }}
                      >
                        <span>
                          <strong>{classOption.name}</strong>
                          <small>{t('Kelas')}</small>
                        </span>
                        <span>{t(selectedClass?.id === classOption.id ? 'Dipilih' : 'Pilih kelas')}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="customer-dashboard__empty-state">{t('Belum ada kelas aktif untuk cabang ini.')}</p>
                )
              )}
              {(selectedPackage || selectedClass) && (
                <section className="customer-dashboard__schedule-preview">
                  <div className="customer-dashboard__schedule-preview-heading">
                    <div>
                      <h3>{t('Pratinjau Jadwal Mendatang')}</h3>
                      <p>{t('Schedule Kelas yang Akan Datang')}</p>
                    </div>
                    <label>
                      <span>{t('Filter Coach / Trainer')}</span>
                      <select
                        value={coachFilter}
                        onChange={(event) => setCoachFilter(event.target.value)}
                      >
                        <option value="all">{t('Semua Coach')}</option>
                        {trainers.map((trainer) => (
                          <option key={trainer.id} value={trainer.id}>{trainer.name}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {isLoadingPreview && <p role="status">{t('Memuat jadwal mendatang...')}</p>}
                  {!isLoadingPreview && (
                    <div className="customer-dashboard__schedule-preview-list">
                      {previewSchedules
                        .filter((schedule) => (
                          coachFilter === 'all' || schedule.trainerId === coachFilter
                        ))
                        .slice(0, pickerTab === 'package' ? selectedPackage?.sessionQuota || 12 : 50)
                        .map((schedule) => (
                          <button
                            type="button"
                            key={schedule.id}
                            className={`customer-dashboard__schedule-preview-card ${
                              selectedScheduleId === schedule.id ? 'is-selected' : ''
                            }`}
                            aria-pressed={selectedScheduleId === schedule.id}
                            onClick={() => pickerTab === 'class' && setSelectedScheduleId(schedule.id)}
                            disabled={pickerTab === 'package'}
                          >
                            <strong>{schedule.className || schedule.title}</strong>
                            <span>{formatDateTime(schedule.startsAt)} - {formatDateTime(schedule.endsAt)}</span>
                            <span>{schedule.location}</span>
                            <span>{t('Sisa kuota slot')}: {formatNumber(schedule.availableSlots)}</span>
                            <span>{t('Coach')}: {schedule.trainerName || t('Belum ditentukan')}</span>
                          </button>
                        ))}
                      {!previewSchedules.filter((schedule) => (
                        coachFilter === 'all' || schedule.trainerId === coachFilter
                      )).length && (
                        <p className="customer-dashboard__empty-state">
                          {t('Belum ada jadwal mendatang yang tersedia.')}
                        </p>
                      )}
                    </div>
                  )}
                </section>
              )}
              {pickerTab === 'class' && selectedScheduleId && (
                <div className="customer-dashboard__quota-status" role="status">
                  {previewSchedules.find((schedule) => schedule.id === selectedScheduleId)
                    ?.eligibleMemberships?.some((membership) => (
                      membership.remainingSessions === null
                        || membership.remainingSessions > 0
                    ))
                    ? t('Jadwal ini akan menggunakan sisa kuota membership aktif yang sesuai.')
                    : t('Kuota membership aktif sudah penuh; jadwal ini akan otomatis menambah paket kelas baru 1 sesi.')}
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
            disabled={isCancellingRequest || !cancelRequestId}
          >
            {isCancellingRequest
              ? t('Membatalkan pengajuan...')
              : t('Ya, batalkan pengajuan')}
          </button>
        )}
      >
        <div className="customer-dashboard__confirmation">
          <p>{t('Pengajuan ini akan dibatalkan dan tidak lagi muncul pada antrean SPV.')}</p>
          <strong>
            {pendingRequests.find((request) => request.id === cancelRequestId)?.packageName}
          </strong>
          <span>
            {pendingRequests.find((request) => request.id === cancelRequestId)?.locationName}
          </span>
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
