import { useEffect, useState } from 'react';
import {
  cancelCustomerPortalMembershipRequest,
  createCustomerPortalMembershipRequest,
  getActiveGymLocations,
  getCustomerPortalDashboard,
  getCustomerPortalMembershipOptions,
  getCustomerPortalMemberships,
  getCustomerPortalSchedules,
  updateCustomerPortalMembershipContactPermission,
} from '../../services/api.js';
import useI18n from '../../i18n/useI18n.js';
import Modal from '../../components/Modal.jsx';
import '../../assets/styles/customer/CustomerDashboard.css';

function CustomerDashboard() {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [dashboard, setDashboard] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [schedules, setSchedules] = useState([]);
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
  const [selectedPackage, setSelectedPackage] = useState(null);
  const [selectedTrainer, setSelectedTrainer] = useState(null);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [isCancellingRequest, setIsCancellingRequest] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const [isSavingContactPermission, setIsSavingContactPermission] = useState(false);
  const [contactPermissionError, setContactPermissionError] = useState('');
  const [contactPermissionMessage, setContactPermissionMessage] = useState('');
  const hasPendingRequest = dashboard?.membershipRequest?.status === 'pending';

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
      });
      const location = locations.find((item) => item.id === selectedLocationId);
      setDashboard((current) => ({
        ...current,
        membershipRequest: {
          ...data.request,
          locationName: location?.name || '',
          packageName: selectedPackage.name,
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

  const handleContactPermissionChange = async (membershipId, contactPermission) => {
    setIsSavingContactPermission(true);
    setContactPermissionError('');
    setContactPermissionMessage('');
    try {
      const result = await updateCustomerPortalMembershipContactPermission(
        membershipId,
        contactPermission,
      );
      setMemberships((current) => current.map((membership) => (
        membership.id === result.membership.id
          ? { ...membership, contactPermission: result.membership.contactPermission }
          : membership
      )));
      setContactPermissionMessage(t('Izin kontak WhatsApp berhasil diperbarui.'));
    } catch (error) {
      setContactPermissionError(error.message);
    } finally {
      setIsSavingContactPermission(false);
    }
  };

  const activeMemberships = memberships.filter(
    (membership) => membership.isCurrent,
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
            {activeMemberships.length === 0 && !hasPendingRequest ? (
              <p className="customer-dashboard__empty-state">
                {t('Belum ada membership aktif.')}
              </p>
            ) : activeMemberships.length > 0 && (
              <div className="customer-dashboard__cards">
                {activeMemberships.map((membership) => (
                    <article className="customer-dashboard__detail-card" key={membership.id}>
                      <h3>{membership.packageName || t('Membership')}</h3>
                      {membership.className && (
                        <p>{t('Kelas')}: {membership.className}</p>
                      )}
                      <dl>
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
                          <dd>{t('Belum tersedia untuk paket ini.')}</dd>
                        </div>
                      </dl>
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
                    {dashboard.membershipRequest.packageName}
                    {' · '}
                    {dashboard.membershipRequest.locationName}
                  </span>
                  {dashboard.membershipRequest.trainerName && (
                    <span>
                      {t('Trainer')}: {dashboard.membershipRequest.trainerName}
                      {dashboard.membershipRequest.trainerSpecialization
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
              <button
                className="customer-dashboard__primary-button"
                type="button"
                onClick={() => {
                  setSelectedPackage(null);
                  setSelectedTrainer(null);
                  setIsPickerOpen(true);
                  setRequestError('');
                  setRequestMessage('');
                  setOptionsError('');
                }}
                disabled={hasPendingRequest}
              >
                {activeMemberships.length
                  ? t('Ganti atau perpanjang paket')
                  : t('Pilih paket membership')}
              </button>
              {hasPendingRequest && (
                <span>{t('Satu pengajuan membership Anda sedang menunggu tindak lanjut.')}</span>
              )}
            </div>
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
              <p>{t('Atur izin kontak WhatsApp untuk setiap membership aktif Anda.')}</p>
            </div>
            {activeMemberships.length === 0 ? (
              <p className="customer-dashboard__empty-state">
                {t('Tidak ada membership aktif untuk pengaturan izin kontak.')}
              </p>
            ) : (
              <div className="customer-dashboard__contact-permissions">
                {activeMemberships.map((membership) => (
                  <article
                    className="customer-dashboard__contact-permission"
                    key={membership.id}
                  >
                    <div className="customer-dashboard__contact-permission-info">
                      <strong>{membership.packageName || t('Membership')}</strong>
                      <span>{membership.locationName || t('Belum ditentukan')}</span>
                      <span>
                        {t(membership.contactPermission
                          ? 'Izin kontak WhatsApp aktif'
                          : 'Izin kontak WhatsApp nonaktif')}
                      </span>
                    </div>
                    <label className="customer-dashboard__contact-toggle">
                      <input
                        type="checkbox"
                        aria-label={`${t('Ubah izin kontak WhatsApp untuk')} ${membership.packageName || t('Membership')}`}
                        checked={Boolean(membership.contactPermission)}
                        disabled={isSavingContactPermission}
                        onChange={(event) => handleContactPermissionChange(
                          membership.id,
                          event.target.checked,
                        )}
                      />
                      <span className="customer-dashboard__contact-toggle-track" aria-hidden="true" />
                    </label>
                  </article>
                ))}
              </div>
            )}
            {isSavingContactPermission && (
              <p className="customer-dashboard__notice" role="status">
                {t('Menyimpan izin kontak...')}
              </p>
            )}
            {contactPermissionMessage && (
              <p className="customer-dashboard__notice" role="status">
                {contactPermissionMessage}
              </p>
            )}
            {contactPermissionError && (
              <p className="customer-dashboard__notice customer-dashboard__notice--error" role="alert">
                {t(contactPermissionError)}
              </p>
            )}
          </section>
        </div>
      )}
      <Modal
        open={isPickerOpen}
        title={t('Pilih membership dan trainer')}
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
                    {membershipOptions.map((packageOption) => (
                      <button
                        className={`customer-dashboard__package-card ${
                          selectedPackage?.id === packageOption.id ? 'is-selected' : ''
                        }`}
                        key={packageOption.id}
                        type="button"
                        aria-pressed={selectedPackage?.id === packageOption.id}
                        onClick={() => {
                          setSelectedPackage(packageOption);
                          setSelectedTrainer(null);
                          setRequestError('');
                        }}
                      >
                        <span>
                          <strong>{packageOption.name}</strong>
                          {packageOption.sessionQuota !== null
                            && packageOption.sessionQuota !== undefined && (
                              <small>{formatNumber(packageOption.sessionQuota)} {t('sesi')}</small>
                            )}
                        </span>
                        <span>{t(selectedPackage?.id === packageOption.id ? 'Dipilih' : 'Pilih paket')}</span>
                      </button>
                    ))}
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
                  <p>{t('Anda akan mengajukan paket berikut ke SPV cabang untuk ditindaklanjuti.')}</p>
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
