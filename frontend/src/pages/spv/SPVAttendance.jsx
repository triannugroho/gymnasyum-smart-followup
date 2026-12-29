import { useEffect, useMemo, useState } from 'react';
import {
  createAttendance,
  changeAttendanceStatus,
  correctAttendance,
  getAllCustomers,
  getAttendances,
  getSchedules,
  updateAttendanceNotes,
} from '../../services/api';
import {
  ATTENDANCE_CORRECTION_REASON_CODES,
  ATTENDANCE_STATUSES,
  buildAttendanceCorrectionPayload,
  canCorrectAttendance,
  canManageAttendanceOperations,
  isStaleAttendanceCorrectionError,
} from '../../utils/attendanceOperations.js';
import '../../assets/styles/spv/SPVAttendance.css';
import useI18n from '../../i18n/useI18n.js';
import Modal from '../../components/Modal.jsx';

const isEligibleMemberForSchedule = (customer, schedule) => {
  if (!customer.membership_current) return false;
  const isScheduledMember = schedule.customerId === customer.id
    || (schedule.members || []).some((member) => member.id === customer.id);
  if (!isScheduledMember) return false;

  if (schedule.type === 'group_class') {
    return customer.membership_class_id === schedule.classId
      || (
        !schedule.classId
        && customer.membership_package_id === schedule.packageId
        && customer.membership_package_type === 'group_class'
      );
  }

  return customer.membership_package_id === schedule.packageId
    && customer.membership_package_type === 'personal_training'
    && schedule.packageType === 'personal_training';
};

function SPVAttendance({ currentUserRole }) {
  const { t, formatDateTime, formatNumber } = useI18n();
  const canManageOperations = canManageAttendanceOperations(currentUserRole);
  const [attendance, setAttendance] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [scheduleId, setScheduleId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [summary, setSummary] = useState({
    totalVisits: 0,
    uniqueMembers: 0,
    recordingStaff: 0,
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNoteId, setSavingNoteId] = useState(null);
  const [statusDrafts, setStatusDrafts] = useState({});
  const [editingStatusId, setEditingStatusId] = useState(null);
  const [correctionDrafts, setCorrectionDrafts] = useState({});
  const [editingCorrectionId, setEditingCorrectionId] = useState(null);
  const [savingOperationId, setSavingOperationId] = useState(null);
  const [error, setError] = useState('');
  const selectedSchedule = useMemo(
    () => schedules.find((schedule) => schedule.id === scheduleId),
    [schedules, scheduleId],
  );
  const eligibleCustomers = useMemo(() => {
    if (!selectedSchedule) return [];
    return customers.filter(
      (customer) => isEligibleMemberForSchedule(customer, selectedSchedule),
    );
  }, [customers, selectedSchedule]);
  const eligibleSchedules = useMemo(() => (
    schedules.filter((schedule) => customers.some(
      (customer) => isEligibleMemberForSchedule(customer, schedule),
    ))
  ), [customers, schedules]);
  const editingNote = attendance.find((item) => item.id === editingNoteId);
  const editingCorrection = attendance.find(
    (item) => item.id === editingCorrectionId,
  );
  const editingStatus = attendance.find((item) => item.id === editingStatusId);

  const refreshAttendance = async () => {
    const data = await getAttendances({
      search: searchTerm,
      include_all_statuses: 'true',
    });
    setAttendance(data.attendances || []);
    setSummary(data.summary || {
      totalVisits: 0,
      uniqueMembers: 0,
      recordingStaff: 0,
    });
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      getAllCustomers({ status: 'active', active_membership: 'true' }),
      getSchedules({ upcoming: 'true' }),
    ])
      .then(([customerData, scheduleData]) => {
        if (!active) return;
        setCustomers(customerData.customers || []);
        setSchedules(scheduleData.schedules || []);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoadingOptions(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getAttendances({
      search: searchTerm,
      include_all_statuses: 'true',
    })
      .then((data) => {
        if (!active) return;
        setAttendance(data.attendances || []);
        setSummary(data.summary || {
          totalVisits: 0,
          uniqueMembers: 0,
          recordingStaff: 0,
        });
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [searchTerm]);

  const handleScheduleChange = (nextScheduleId) => {
    setScheduleId(nextScheduleId);
    const schedule = schedules.find((item) => item.id === nextScheduleId);
    setCustomerId(
      schedule?.type === 'personal_training'
        ? schedule.customerId
        : '',
    );
  };

  const handleSubmitAttendance = async (event) => {
    event.preventDefault();
    if (!selectedSchedule || !customerId) {
      setError(t('Pilih jadwal dan member terlebih dahulu.'));
      return;
    }

    setSavingAttendance(true);
    setError('');
    try {
      await createAttendance({
        schedule_id: scheduleId,
        customer_id: customerId,
      });
      setScheduleId('');
      setCustomerId('');
      setLoading(true);
      await refreshAttendance();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingAttendance(false);
      setLoading(false);
    }
  };

  const handleSaveNote = async (id) => {
    setSavingNoteId(id);
    setError('');
    try {
      const result = await updateAttendanceNotes(id, noteDraft);
      setAttendance((current) => current.map((item) => (
        item.id === id ? result.attendance : item
      )));
      setEditingNoteId(null);
      setNoteDraft('');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingNoteId(null);
    }
  };

  const closeNoteEdit = () => {
    if (savingNoteId === editingNoteId) return;
    setEditingNoteId(null);
    setNoteDraft('');
    setError('');
  };

  const closeStatusEdit = () => {
    if (savingOperationId === editingStatusId) return;
    setEditingStatusId(null);
    setError('');
  };

  const closeCorrectionEdit = () => {
    if (savingOperationId === editingCorrectionId) return;
    setEditingCorrectionId(null);
    setError('');
  };

  const handleStatusChange = async (item) => {
    if (!canManageOperations) return;
    const status = statusDrafts[item.id] ?? item.status;
    if (!ATTENDANCE_STATUSES.includes(status) || status === item.status) return;

    setSavingOperationId(item.id);
    setError('');
    try {
      const result = await changeAttendanceStatus(item.id, status);
      const updatedAttendance = result.attendance || result;
      setAttendance((current) => current.map((record) => (
        record.id === item.id
          ? { ...record, ...updatedAttendance, status: updatedAttendance.status || status }
          : record
      )));
      setStatusDrafts((current) => ({
        ...current,
        [item.id]: updatedAttendance.status || status,
      }));
      setEditingStatusId(null);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingOperationId(null);
    }
  };

  const handleCorrection = async (item) => {
    if (!canManageOperations || !canCorrectAttendance(item.eventHeadId)) return;

    const draft = correctionDrafts[item.id] || {};
    let correction;
    try {
      correction = buildAttendanceCorrectionPayload({
        status: draft.status,
        eventHeadId: item.eventHeadId,
        reasonCode: draft.reasonCode,
      });
    } catch (validationError) {
      setError(t(validationError.message));
      return;
    }

    if (correction.status === item.status) {
      setError(t('Pilih status kehadiran yang berbeda untuk koreksi.'));
      return;
    }

    setSavingOperationId(item.id);
    setError('');
    try {
      const result = await correctAttendance(item.id, correction);
      const updatedAttendance = result.attendance || result;
      setAttendance((current) => current.map((record) => (
        record.id === item.id
          ? { ...record, ...updatedAttendance, status: updatedAttendance.status || correction.status }
          : record
      )));
      setStatusDrafts((current) => ({
        ...current,
        [item.id]: updatedAttendance.status || correction.status,
      }));
      setEditingCorrectionId(null);
    } catch (saveError) {
      if (isStaleAttendanceCorrectionError(saveError)) {
        setEditingCorrectionId(null);
        setLoading(true);
        try {
          await refreshAttendance();
          setError(t('Data absensi berubah. Data terbaru sudah dimuat; periksa kembali sebelum mengirim koreksi.'));
        } catch (refreshError) {
          setError(
            `${t('Data absensi berubah. Gagal memuat ulang; muat ulang data sebelum mencoba kembali.')} ${refreshError.message}`,
          );
        } finally {
          setLoading(false);
        }
      } else {
        setError(saveError.message);
      }
    } finally {
      setSavingOperationId(null);
    }
  };

  return (
    <div className="spv-attendance">
      <div className="spv-attendance-heading">
        <div>
          <h1>{t('Monitoring Absensi')}</h1>
          <p>{t('Pantau seluruh aktivitas kunjungan member Gymnasyum.')}</p>
        </div>
        <span className="spv-attendance-label">
          <span className="spv-attendance-live-dot" />
          {t('Data Kunjungan')}
        </span>
      </div>

      {error && <p role="alert">{t(error)}</p>}

      <section className="spv-attendance-summary">
        <div className="spv-attendance-card">
          <div className="spv-attendance-card-top">
            <span>{t('Total Kunjungan')}</span>
            <span className="spv-attendance-icon">📋</span>
          </div>
          <h2>{formatNumber(summary.totalVisits)}</h2>
          <p>{t('Seluruh kunjungan tercatat')}</p>
        </div>

        <div className="spv-attendance-card">
          <div className="spv-attendance-card-top">
            <span>{t('Member Berkunjung')}</span>
            <span className="spv-attendance-icon">👥</span>
          </div>
          <h2>{formatNumber(summary.uniqueMembers)}</h2>
          <p>{t('Jumlah member unik')}</p>
        </div>

        <div className="spv-attendance-card">
          <div className="spv-attendance-card-top">
            <span>{t('Petugas Pencatat')}</span>
            <span className="spv-attendance-icon">👤</span>
          </div>
          <h2>{formatNumber(summary.recordingStaff)}</h2>
          <p>{t('Petugas yang pernah mencatat kunjungan')}</p>
        </div>
      </section>

      <section className="spv-attendance-panel">
        <div className="spv-attendance-panel-heading">
          <div>
            <h2>{t('Catat Kunjungan')}</h2>
            <p>{t('Pilih jadwal dan member yang datang ke Gymnasyum.')}</p>
          </div>
        </div>
        <form
          className="spv-attendance-form"
          onSubmit={handleSubmitAttendance}
        >
          <label>
            {t('Jadwal')}
            <select
              value={scheduleId}
              onChange={(event) => handleScheduleChange(event.target.value)}
              required
              disabled={loadingOptions || savingAttendance}
            >
              <option value="">{t('-- Pilih Jadwal --')}</option>
              {eligibleSchedules.map((schedule) => (
                <option key={schedule.id} value={schedule.id}>
                  {schedule.title}
                  {' — '}
                  {formatDateTime(schedule.startsAt, { timeZone: 'Asia/Jakarta' })}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Nama Member')}
            <select
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              required
              disabled={
                loadingOptions
                || savingAttendance
                || selectedSchedule?.type === 'personal_training'
                || !selectedSchedule
                || !eligibleCustomers.length
              }
            >
              <option value="">{t('-- Pilih Member --')}</option>
              {eligibleCustomers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={
              loadingOptions
              || savingAttendance
              || !eligibleCustomers.length
              || !eligibleSchedules.length
            }
          >
            {savingAttendance ? t('Menyimpan...') : t('Catat Kunjungan')}
          </button>
        </form>
        {!loadingOptions && !error && !eligibleSchedules.length && (
          <p className="spv-attendance-empty-state">
            {t('Belum ada jadwal aktif dengan member bermembership sesuai.')}
          </p>
        )}
      </section>

      <section className="spv-attendance-panel">
        <div className="spv-attendance-panel-heading">
          <div>
            <h2>{t('Riwayat Kunjungan Member')}</h2>
            <p>{t('Daftar seluruh kunjungan yang dicatat oleh Petugas.')}</p>
          </div>
          <span className="spv-attendance-total">
            {loading ? t('Memuat...') : `${formatNumber(attendance.length)} ${t('data')}`}
          </span>
        </div>

        <div className="spv-attendance-toolbar">
          <div className="spv-attendance-search">
            <span>⌕</span>
            <input
              type="text"
              placeholder={t('Cari nama member atau Petugas...')}
              value={searchTerm}
              onChange={(event) => {
                setLoading(true);
                setSearchTerm(event.target.value);
              }}
            />
          </div>
        </div>

        <div className="spv-record-list spv-attendance-records">
          {loading ? (
            <p className="spv-record-list__message">{t('Memuat data...')}</p>
          ) : attendance.length === 0 ? (
            <p className="spv-record-list__message">
              {error
                ? t('Data kunjungan tidak dapat dimuat.')
                : searchTerm
                  ? t('Data kunjungan tidak ditemukan.')
                  : t('Belum ada data kunjungan.')}
            </p>
          ) : attendance.map((item) => (
            <article className="spv-record-card" key={item.id}>
              <header className="spv-record-card__header">
                <h3 className="spv-record-card__title">{item.customerName}</h3>
                <span className={`spv-attendance-status spv-record-card__badge ${
                  item.status === 'present' ? 'is-success' : ''
                }`}>
                  {ATTENDANCE_STATUSES.includes(item.status)
                    ? t(`attendance.status.${item.status}`)
                    : t('Tidak diketahui')}
                </span>
              </header>
              <dl className="spv-record-card__fields">
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Jadwal')}</dt>
                  <dd className="spv-record-card__value">{item.scheduleTitle}</dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Waktu Kunjungan')}</dt>
                  <dd className="spv-record-card__value">{formatDateTime(item.visitAt)}</dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Dicatat Oleh')}</dt>
                  <dd className="spv-record-card__value">
                    <span className="spv-attendance-staff">
                      <span className="spv-attendance-avatar">
                        {item.recordedBy?.charAt(0) || '?'}
                      </span>
                      {item.recordedBy || t('Tidak diketahui')}
                    </span>
                  </dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Event head terpercaya')}</dt>
                  <dd className="spv-record-card__value spv-attendance-event-head">
                    {canCorrectAttendance(item.eventHeadId)
                      ? <code title={item.eventHeadId}>{item.eventHeadId}</code>
                      : t('Tidak tersedia')}
                  </dd>
                </div>
                <div className="spv-record-card__field">
                  <dt className="spv-record-card__label">{t('Catatan')}</dt>
                  <dd className="spv-record-card__value spv-attendance-note">
                    {item.notes || '—'}
                  </dd>
                </div>
              </dl>
              <div className="spv-attendance-row-actions spv-record-card__actions">
                <button
                  type="button"
                  className="spv-attendance-edit-note"
                  aria-label={`${t('Edit')} ${t('Catatan')} ${item.customerName}`}
                  onClick={() => {
                    setEditingCorrectionId(null);
                    setEditingStatusId(null);
                    setEditingNoteId(item.id);
                    setNoteDraft(item.notes || '');
                    setError('');
                  }}
                >
                  {t('Edit')}
                </button>
                {canManageOperations && (
                  <div className="spv-attendance-operation">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNoteId(null);
                        setEditingCorrectionId(null);
                        setEditingStatusId(item.id);
                        setStatusDrafts((current) => ({
                          ...current,
                          [item.id]: item.status || '',
                        }));
                        setError('');
                      }}
                      disabled={savingOperationId !== null}
                    >
                      {t('Ubah status')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setEditingNoteId(null);
                        setEditingStatusId(null);
                        setEditingCorrectionId(item.id);
                        setCorrectionDrafts((current) => ({
                          ...current,
                          [item.id]: {
                            status: item.status || '',
                            reasonCode: '',
                          },
                        }));
                      }}
                      disabled={
                        savingOperationId !== null
                        || !canCorrectAttendance(item.eventHeadId)
                      }
                    >
                      {t('Koreksi status')}
                    </button>
                    {!canCorrectAttendance(item.eventHeadId) && (
                      <p className="spv-attendance-legacy-note">
                        {t('Data lama belum memiliki trusted event history.')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      <Modal
        open={Boolean(editingStatus)}
        title={`${t('Ubah status')} ${editingStatus?.customerName || ''}`}
        onClose={closeStatusEdit}
        closeDisabled={savingOperationId === editingStatusId}
      >
        {editingStatus && (
          <form
            className="spv-attendance-correction-form"
            onSubmit={(event) => {
              event.preventDefault();
              handleStatusChange(editingStatus);
            }}
          >
            {error && <p className="spv-attendance-error" role="alert">{t(error)}</p>}
            <label>
              {t('Status kehadiran')}
              <select
                aria-label={`${t('Ubah status')} ${editingStatus.customerName}`}
                value={statusDrafts[editingStatus.id] ?? editingStatus.status ?? ''}
                onChange={(event) => setStatusDrafts((current) => ({
                  ...current,
                  [editingStatus.id]: event.target.value,
                }))}
                disabled={savingOperationId !== null}
                required
              >
                <option value="">{t('Pilih status')}</option>
                {ATTENDANCE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`attendance.status.${status}`)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={
                savingOperationId !== null
                || !ATTENDANCE_STATUSES.includes(
                  statusDrafts[editingStatus.id] ?? editingStatus.status,
                )
                || (statusDrafts[editingStatus.id] ?? editingStatus.status)
                  === editingStatus.status
              }
            >
              {savingOperationId === editingStatus.id
                ? t('Menyimpan...')
                : t('Simpan status')}
            </button>
          </form>
        )}
      </Modal>
      <Modal
        open={Boolean(editingNote)}
        title={`${t('Edit')} ${t('Catatan')} ${editingNote?.customerName || ''}`}
        onClose={closeNoteEdit}
        closeDisabled={savingNoteId === editingNoteId}
      >
        {editingNote && (
          <div className="spv-attendance-correction-form">
            {error && <p className="spv-attendance-error" role="alert">{t(error)}</p>}
            <label>
              {t('Catatan')}
              <textarea
                aria-label={`${t('Catatan')} ${editingNote.customerName}`}
                maxLength={1000}
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                disabled={savingNoteId === editingNote.id}
              />
            </label>
            <button
              type="button"
              onClick={() => handleSaveNote(editingNote.id)}
              disabled={savingNoteId === editingNote.id}
            >
              {savingNoteId === editingNote.id
                ? t('Menyimpan...')
                : t('Simpan Perubahan')}
            </button>
          </div>
        )}
      </Modal>
      <Modal
        open={Boolean(editingCorrection)}
        title={`${t('Koreksi status')} ${editingCorrection?.customerName || ''}`}
        onClose={closeCorrectionEdit}
        closeDisabled={savingOperationId === editingCorrectionId}
      >
        {editingCorrection && (
          <form
            className="spv-attendance-correction-form"
            onSubmit={(event) => {
              event.preventDefault();
              handleCorrection(editingCorrection);
            }}
          >
            {error && <p className="spv-attendance-error" role="alert">{t(error)}</p>}
            <label>
              {t('Status kehadiran')}
              <select
                aria-label={`${t('Koreksi status')} ${editingCorrection.customerName}`}
                value={correctionDrafts[editingCorrection.id]?.status ?? ''}
                onChange={(event) => setCorrectionDrafts((current) => ({
                  ...current,
                  [editingCorrection.id]: {
                    ...current[editingCorrection.id],
                    status: event.target.value,
                  },
                }))}
                disabled={savingOperationId !== null}
              >
                <option value="">{t('Pilih status')}</option>
                {ATTENDANCE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(`attendance.status.${status}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('Alasan koreksi')}
              <select
                aria-label={`${t('Alasan koreksi')} ${editingCorrection.customerName}`}
                value={correctionDrafts[editingCorrection.id]?.reasonCode ?? ''}
                onChange={(event) => setCorrectionDrafts((current) => ({
                  ...current,
                  [editingCorrection.id]: {
                    ...current[editingCorrection.id],
                    reasonCode: event.target.value,
                  },
                }))}
                required
                disabled={savingOperationId !== null}
              >
                <option value="">{t('Pilih alasan koreksi')}</option>
                {ATTENDANCE_CORRECTION_REASON_CODES.map((reasonCode) => (
                  <option key={reasonCode} value={reasonCode}>
                    {t(`attendance.reason.${reasonCode}`)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={
                savingOperationId !== null
                || !correctionDrafts[editingCorrection.id]?.status
                || !correctionDrafts[editingCorrection.id]?.reasonCode
                || correctionDrafts[editingCorrection.id]?.status === editingCorrection.status
              }
            >
              {savingOperationId === editingCorrection.id
                ? t('Menyimpan...')
                : t('Kirim koreksi')}
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}

export default SPVAttendance;
