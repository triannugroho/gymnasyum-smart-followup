import { useEffect, useState } from 'react';
import {
  getCustomerById,
  getReminderDraftStatus,
  getReminderHistory,
  getReminders,
  generateReminderDraft,
  markReminderSent,
  reviewReminder,
  setReminderResponse,
} from '../../services/api';
import { REMINDER_TIME_ZONE } from '../../utils/reminderSchedule.js';
import useI18n from '../../i18n/useI18n.js';
import FollowupActionModal from '../../components/FollowupActionModal.jsx';

const getPriorityLabel = (priority) => ({
  high: 'Tinggi',
  medium: 'Sedang',
  normal: 'Sedang',
  low: 'Rendah',
}[priority] || 'Belum diklasifikasikan');

const getPriorityClass = (priority) => (
  priority === 'high'
    ? 'high'
    : priority === 'medium' || priority === 'normal'
      ? 'medium'
      : priority === 'low'
        ? 'low'
        : 'unknown'
);

function SPVReminderReview() {
  const { t, formatDateTime } = useI18n();
  const [reminders, setReminders] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [aiStatus, setAiStatus] = useState(null);
  const [error, setError] = useState('');
  const [savingId, setSavingId] = useState('');
  const [historyEvents, setHistoryEvents] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedReminder, setSelectedReminder] = useState(null);
  const [savedDrafts, setSavedDrafts] = useState({});
  const [openingReminderId, setOpeningReminderId] = useState('');
  const [confirmingSendId, setConfirmingSendId] = useState('');
  const [sendingId, setSendingId] = useState('');
  const [generatingDraftId, setGeneratingDraftId] = useState('');
  const [updatingResponseId, setUpdatingResponseId] = useState('');
  const [modalInitialTab, setModalInitialTab] = useState('summary');

  const loadData = async () => {
    const [reminderData, status] = await Promise.all([
      getReminders(),
      getReminderDraftStatus(),
    ]);
    setReminders(reminderData.reminders || []);
    setAiStatus(status);
  };

  useEffect(() => {
    let active = true;
    Promise.all([getReminders(), getReminderDraftStatus()])
      .then(([reminderData, status]) => {
        if (!active) return;
        setReminders(reminderData.reminders || []);
        setAiStatus(status);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleReview = async (reminder, decision, messageOverride) => {
    setSavingId(reminder.id);
    setError('');
    try {
      await reviewReminder(reminder.id, {
        message: messageOverride ?? drafts[reminder.id] ?? reminder.message ?? '',
        decision,
      });
      await loadData();
      setSelectedReminder(null);
      setHistoryEvents([]);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingId('');
    }
  };

  const handleConfirmSent = async (reminder) => {
    setSendingId(reminder.id);
    setError('');
    try {
      await markReminderSent(reminder.id);
      await loadData();
      setConfirmingSendId('');
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setSendingId('');
    }
  };

  const handleSetReminderResponse = async (reminder, responded) => {
    setUpdatingResponseId(reminder.id);
    setError('');
    try {
      await setReminderResponse(reminder.id, responded);
      await loadData();
    } catch (statusError) {
      setError(statusError.message);
    } finally {
      setUpdatingResponseId('');
    }
  };

  const handleGenerateDraft = async (reminder) => {
    setGeneratingDraftId(reminder.id);
    try {
      const result = await generateReminderDraft(reminder.id);
      if (result.status !== 'generated') {
        throw new Error(
          result.reason
            ? t('Draft AI tidak tersedia: {{reason}}', { reason: result.reason })
            : 'Provider AI tidak menghasilkan draft.',
        );
      }
      await loadData().catch((loadError) => setError(loadError.message));
      return result;
    } finally {
      setGeneratingDraftId('');
    }
  };

  const loadReminderHistory = async (reminder) => {
    setHistoryLoading(true);
    setHistoryEvents([]);
    setError('');
    try {
      const data = await getReminderHistory(reminder.id);
      setHistoryEvents(data.events || []);
    } catch (loadError) {
      setError(loadError.message);
      setHistoryEvents([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const openReminderModal = async (reminder, initialTab = 'summary') => {
    setOpeningReminderId(reminder.id);
    setError('');
    try {
      const { customer } = await getCustomerById(reminder.customerId);
      setSelectedReminder({
        ...reminder,
        phone: customer.phone,
      });
      setModalInitialTab(initialTab);
      if (initialTab === 'history') {
        await loadReminderHistory(reminder);
      } else {
        setHistoryEvents([]);
      }
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setOpeningReminderId('');
    }
  };

  const closeReminderModal = () => {
    setSelectedReminder(null);
    setHistoryEvents([]);
    setModalInitialTab('summary');
  };

  const pending = reminders.filter((reminder) => (
    reminder.status === 'scheduled' && reminder.approvalStatus === 'pending'
  ));
  const historyReminders = reminders.filter((reminder) => (
    reminder.status !== 'scheduled' || reminder.approvalStatus !== 'pending'
  ));
  const isSelectedReminderPending = selectedReminder
    && selectedReminder.status === 'scheduled'
    && selectedReminder.approvalStatus === 'pending';
  const selectedFollowup = selectedReminder
    ? {
      ...selectedReminder,
      name: selectedReminder.customerName,
      draftMessage: drafts[selectedReminder.id] ?? selectedReminder.message ?? '',
    }
    : null;
  const hasSelectedDraft = selectedReminder
    && Object.prototype.hasOwnProperty.call(drafts, selectedReminder.id);
  const isSelectedDraftSaved = selectedReminder
    ? Object.prototype.hasOwnProperty.call(savedDrafts, selectedReminder.id)
      ? savedDrafts[selectedReminder.id]
      : !hasSelectedDraft && Boolean(selectedReminder.message)
    : false;

  return (
    <>
    <section className="spv-followups-panel">
      <div className="spv-followups-heading">
        <div>
          <span className="spv-section-label">{t('HUMAN REVIEW')}</span>
          <h2>{t('Reminder menunggu persetujuan')}</h2>
          <p>{t('Reminder tidak dikirim otomatis; SPV mengonfirmasi pengiriman manual setelah benar-benar mengirim pesan.')}</p>
        </div>
      </div>
      {aiStatus && !aiStatus.available && (
        <p className="spv-ai-availability-alert" role="status">
          {aiStatus.fallbackAvailable
            ? t('Draf kontekstual dapat disusun secara lokal, lalu ditinjau SPV.')
            : t('Pesan reminder dapat disusun atau diedit secara manual sebelum disetujui.')}
        </p>
      )}
      {error && !selectedReminder && <p role="alert">{t(error)}</p>}
      {pending.length ? pending.map((reminder) => (
        <article
          className="spv-followup-row spv-reminder-summary-row"
          key={reminder.id}
        >
          <div className="spv-member-identity">
            <div className="spv-member-avatar">
              {(reminder.customerName || '?').charAt(0).toUpperCase()}
            </div>
            <div>
              <strong>{reminder.customerName}</strong>
              <span>{reminder.membershipPackage || t('Paket belum tercatat')}</span>
              <span>{reminder.scheduleTitle || t('Reminder follow-up')}</span>
              <span>
                {t('Waktu reminder')}: {formatDateTime(reminder.scheduledAt, {
                  timeZone: REMINDER_TIME_ZONE,
                })}
              </span>
              {reminder.scheduleStartsAt && (
                <span>
                  {t('Jadwal kelas')}: {formatDateTime(reminder.scheduleStartsAt, {
                    timeZone: REMINDER_TIME_ZONE,
                  })}
                </span>
              )}
            </div>
          </div>
          <div className="spv-followup-field">
            <span className="spv-field-label">{t('Prioritas')}</span>
            <span className={`spv-priority-tag ${getPriorityClass(reminder.priority)}`}>
              {t(getPriorityLabel(reminder.priority))}
            </span>
          </div>
          {!reminder.phone && (
            <small role="status">{t('Nomor WhatsApp belum diisi')}</small>
          )}
          <button
            type="button"
            className="spv-followup-review-button"
            disabled={Boolean(openingReminderId) || !reminder.phone}
            onClick={() => openReminderModal(reminder)}
          >
            {openingReminderId === reminder.id ? t('Memuat...') : t('Kirim Pesan')}
          </button>
        </article>
      )) : (
        <div className="spv-followups-empty">
          <strong>{t('Tidak ada reminder menunggu persetujuan.')}</strong>
        </div>
      )}
      <div className="spv-reminder-history">
        <h3>{t('Riwayat reminder sebelumnya')}</h3>
        {historyReminders.length ? historyReminders.map((reminder) => (
          <article className="spv-reminder-history-row" key={`history-${reminder.id}`}>
            <div className="spv-member-identity">
              <div className="spv-member-avatar">
                {(reminder.customerName || '?').charAt(0).toUpperCase()}
              </div>
              <div>
                <strong>{reminder.customerName}</strong>
                <span>{reminder.membershipPackage || t('Paket belum tercatat')}</span>
                <span>{reminder.scheduleTitle || t('Reminder follow-up')}</span>
              </div>
            </div>
            <div className="spv-followup-field">
              <span>{t(reminder.status)} · {t(reminder.approvalStatus)}</span>
              <span>
                {t('Waktu reminder')}: {formatDateTime(reminder.scheduledAt, {
                  timeZone: REMINDER_TIME_ZONE,
                })}
              </span>
              {reminder.scheduleStartsAt && (
                <span>
                  {t('Jadwal kelas')}: {formatDateTime(reminder.scheduleStartsAt, {
                    timeZone: REMINDER_TIME_ZONE,
                  })}
                </span>
              )}
            </div>
            {reminder.status === 'scheduled' && reminder.approvalStatus === 'approved' && (
              confirmingSendId === reminder.id ? (
                <>
                  <button
                    type="button"
                    disabled={sendingId === reminder.id}
                    onClick={() => handleConfirmSent(reminder)}
                  >
                    {sendingId === reminder.id
                      ? t('Menyimpan...')
                      : t('Ya, saya sudah mengirim pesan secara manual')}
                  </button>
                  <button
                    type="button"
                    disabled={sendingId === reminder.id}
                    onClick={() => setConfirmingSendId('')}
                  >
                    {t('Batal')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(sendingId)}
                  onClick={() => setConfirmingSendId(reminder.id)}
                >
                  {t('Konfirmasi pengiriman manual')}
                </button>
              )
            )}
            {['sent', 'no_response'].includes(reminder.status) && (
              <>
                {reminder.status === 'sent' && (
                  <button
                    type="button"
                    disabled={Boolean(updatingResponseId)}
                    onClick={() => handleSetReminderResponse(reminder, false)}
                  >
                    {updatingResponseId === reminder.id
                      ? t('Menyimpan...')
                      : t('Catat belum ada respons')}
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(updatingResponseId)}
                  onClick={() => handleSetReminderResponse(reminder, true)}
                >
                  {updatingResponseId === reminder.id
                    ? t('Menyimpan...')
                    : t('Catat respons diterima')}
                </button>
              </>
            )}
            <button
              type="button"
              disabled={Boolean(openingReminderId)}
              onClick={() => openReminderModal(reminder, 'history')}
            >
              {openingReminderId === reminder.id
                ? t('Memuat...')
                : t('Lihat riwayat')}
            </button>
          </article>
        )) : (
          <p className="spv-reminder-history-empty">{t('Belum ada riwayat.')}</p>
        )}
      </div>
    </section>
      {selectedReminder && (
        <FollowupActionModal
          followup={selectedFollowup}
          hidePicDetails
          draftGeneratorStatus={aiStatus}
          initialTab={modalInitialTab}
          draftSavedInitially={isSelectedDraftSaved}
          draftSavedLabel="Draft tersimpan sementara"
          hideSendConfirmation
          readOnlyMessage={!isSelectedReminderPending}
          generatingDraft={generatingDraftId === selectedReminder.id}
          onGenerateDraft={handleGenerateDraft}
          onMessageChange={(message) => {
            setDrafts((previous) => ({
              ...previous,
              [selectedReminder.id]: message,
            }));
            setSavedDrafts((previous) => ({
              ...previous,
              [selectedReminder.id]: false,
            }));
          }}
          onSaveDraft={(message) => {
            setDrafts((previous) => ({
              ...previous,
              [selectedReminder.id]: message,
            }));
            setSavedDrafts((previous) => ({
              ...previous,
              [selectedReminder.id]: true,
            }));
          }}
          onHistoryOpen={() => loadReminderHistory(selectedReminder)}
          renderHistory={() => (
            <section className="followup-modal-history">
              {error && <p className="followup-modal-error" role="alert">{t(error)}</p>}
              {historyLoading ? <p>{t('Memuat riwayat...')}</p> : historyEvents.length ? (
                historyEvents.map((event) => (
                  <article className="followup-history-event" key={event.id}>
                    <strong>{t(event.eventType)}</strong>
                    <time>{formatDateTime(event.createdAt, {
                      timeZone: REMINDER_TIME_ZONE,
                    })}</time>
                    {event.previousStatus && event.newStatus && (
                      <span>
                        {t(event.previousStatus)} → {t(event.newStatus)}
                      </span>
                    )}
                    <span>{t('Petugas')}: {event.performedBy || t('Sistem')}</span>
                    {event.genaiProvider && (
                      <span>
                        {t('Provider')}: {event.genaiProvider} · {t('Model')}: {event.genaiModel}
                        {' · '}{t('Versi prompt')}: {event.genaiPromptVersion}
                      </span>
                    )}
                    {event.note && <p>{event.note}</p>}
                  </article>
                ))
              ) : (
                <p>{t('Belum ada riwayat.')}</p>
              )}
            </section>
          )}
          workflowActions={(message) => isSelectedReminderPending && (
            <>
              {error && <p className="followup-modal-error" role="alert">{t(error)}</p>}
              <button
                type="button"
                className="primary"
                disabled={
                  savingId === selectedReminder.id
                  || !message.trim()
                }
                onClick={() => handleReview(selectedReminder, 'approve', message)}
              >
                {t('Setujui sebagai SPV')}
              </button>
              <button
                type="button"
                disabled={savingId === selectedReminder.id}
                onClick={() => handleReview(selectedReminder, 'reject', message)}
              >
                {t('Tolak draft')}
              </button>
            </>
          )}
          onClose={closeReminderModal}
        />
      )}
    </>
  );
}

export default SPVReminderReview;
