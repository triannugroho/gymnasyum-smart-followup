import { useEffect, useState } from 'react';
import {
  confirmFollowUpSent,
  getFollowUpHistory,
} from '../services/api';
import { openWhatsApp } from '../utils/whatsapp.js';
import {
  createFollowupMessageTemplate,
  getFollowupMessageFacts,
} from '../utils/followupMessageTemplates.js';
import { getFollowupSendBlockReason } from '../utils/followupSendEligibility.js';
import Modal from './Modal.jsx';
import useI18n from '../i18n/useI18n.js';
import '../assets/styles/shared/FollowupActionModal.css';

const confirmedWhatsAppResult = 'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.';
const confirmedWhatsAppResults = new Set([
  confirmedWhatsAppResult,
  `${confirmedWhatsAppResult} [Promo]`,
  `${confirmedWhatsAppResult} [Reminder]`,
  `${confirmedWhatsAppResult} [purpose=promo]`,
  `${confirmedWhatsAppResult} [purpose=return_visit]`,
  `${confirmedWhatsAppResult} [purpose=membership_reminder]`,
  `${confirmedWhatsAppResult} [purpose=session_followup]`,
  `${confirmedWhatsAppResult} [purpose=reactivation]`,
]);

const getMessagePurposeTitle = (messagePurpose, t) => {
  return ({
    promo: t('Promo'),
    membership_reminder: t('Pengingat Membership'),
    session_followup: t('Follow-up Sesi'),
    reactivation: t('Reaktivasi'),
    return_visit: t('Reaktivasi'),
  })[messagePurpose] || t('Pengingat');
};
const followupStatusLabels = {
  pending: 'Belum Dikirim',
  no_response: 'Menunggu Balasan',
  completed: 'Selesai',
};

function FollowupActionModal({
  followup,
  currentUserId,
  currentUserRole,
  currentUserLocationId,
  draftGeneratorStatus,
  draftGeneratorError,
  statusOptions = [],
  disabledStatusValues = [],
  hideSummaryStatusActions = false,
  hidePicDetails = false,
  onStatusChange,
  onViewHistory,
  canViewHistory = true,
  savingStatus = false,
  statusError = '',
  initialTab = 'summary',
  hideSendConfirmation = false,
  readOnlyMessage = false,
  onMessageChange,
  onGenerateDraft,
  generatingDraft = false,
  onHistoryOpen,
  renderHistory,
  workflowActions,
  onClose,
  onCompleted,
}) {
  const { t, formatDate, formatDateTime } = useI18n();
  const picName = followup.assignedToName
    || followup.recommendationAssignedToName
    || followup.picName
    || t('Belum ditugaskan');
  const [activeTab, setActiveTab] = useState(initialTab);
  const [messageGoal, setMessageGoal] = useState('promo');
  const [messageTone, setMessageTone] = useState('friendly');
  const [message, setMessage] = useState(
    () => followup.draftMessage
      || createFollowupMessageTemplate(
        followup,
        'promo',
        t,
        'friendly',
        formatDate,
      ),
  );
  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [messageError, setMessageError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(true);
  const [requestingDraft, setRequestingDraft] = useState(false);
  const [draftVariation, setDraftVariation] = useState(0);
  const [generatedDraftMetadata, setGeneratedDraftMetadata] = useState(null);
  const [sendConfirmation, setSendConfirmation] = useState(false);
  const [sendAttempted, setSendAttempted] = useState(false);
  const [savingSend, setSavingSend] = useState(false);
  const sendBlockReason = hideSendConfirmation
    ? ''
    : getFollowupSendBlockReason(
      followup,
      currentUserId,
      currentUserRole,
      currentUserLocationId,
    );
  const canConfirmSent = !hideSendConfirmation && !sendBlockReason;
  const canOpenWhatsApp = hideSendConfirmation
    ? !readOnlyMessage && followup.phone
    : canConfirmSent && !readOnlyMessage && followup.phone;
  const messageFacts = getFollowupMessageFacts(
    followup,
    t,
    formatDate,
    messageGoal,
  );
  const normalizedStatusOptions = statusOptions.map((option) => (
    Array.isArray(option)
      ? { value: option[0], label: option[1] }
      : { value: option, label: option }
  ));
  const visibleStatusOptions = normalizedStatusOptions.some(
    (option) => option.value === followup.status,
  )
    ? normalizedStatusOptions
    : [{ value: followup.status, label: followup.status }, ...normalizedStatusOptions];

  const hasExternalHistory = typeof renderHistory === 'function';
  const sentMessages = history.filter((event) => (
    event.eventType === 'activity'
    && event.channel === 'WhatsApp'
    && confirmedWhatsAppResults.has(event.result)
    && Boolean(event.note?.trim())
  ));
  const generatedDraftEvents = history.filter(
    (event) => event.eventType === 'draft_generated',
  );

  useEffect(() => {
    if (hasExternalHistory) return undefined;
    let active = true;
    getFollowUpHistory(followup.id)
      .then((data) => {
        if (active) setHistory(data.events || []);
      })
      .catch((error) => {
        if (active) setHistoryError(error.message);
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [followup.id, hasExternalHistory]);

  const handleGenerateDraft = async ({
    purpose = messageGoal,
    tone = messageTone,
    variation = draftVariation + 1,
  } = {}) => {
    setRequestingDraft(true);
    setMessageError('');
    setGeneratedDraftMetadata(null);
    const generatorAvailable = typeof onGenerateDraft === 'function';
    try {
      if (!generatorAvailable) {
        const fallback = createFollowupMessageTemplate(
          followup,
          purpose,
          t,
          tone,
          formatDate,
          variation,
        );
        setMessage(fallback);
        onMessageChange?.(fallback);
        setGeneratedDraftMetadata({
          provider: 'local_template',
          model: 'frontend-followup-template-v2',
        });
        setDraftVariation(variation);
        setSendConfirmation(false);
        return;
      }
      const options = {
        purpose,
        tone,
        variation,
        previousDraft: message,
      };
      const result = await onGenerateDraft(followup, options);
      if (result?.status !== 'generated' || !result.draft) {
        throw new Error(t('Provider AI tidak menghasilkan draft.'));
      }
      setMessage(result.draft);
      onMessageChange?.(result.draft);
      setGeneratedDraftMetadata({
        provider: result.provider,
        model: result.model,
        fallbackReason: result.fallbackReason?.message || '',
      });
      setDraftVariation(variation);
      setSendConfirmation(false);
    } catch (error) {
      const fallback = createFollowupMessageTemplate(
        followup,
        purpose,
        t,
        tone,
        formatDate,
        variation,
      );
      setMessage(fallback);
      onMessageChange?.(fallback);
      setGeneratedDraftMetadata({
        provider: 'local_template',
        model: 'frontend-followup-template-v2',
        fallbackReason: generatorAvailable ? error.message : '',
      });
      setDraftVariation(variation);
      setSendConfirmation(false);
      setMessageError(generatorAvailable
        ? t('Generasi otomatis gagal: {{reason}} Template lokal digunakan.', {
          reason: error.message || t('Terjadi kesalahan yang tidak diketahui.'),
        })
        : error.message);
    } finally {
      setRequestingDraft(false);
    }
  };

  const handleMessageSettingsChange = (purpose, tone) => {
    setMessageGoal(purpose);
    setMessageTone(tone);
    setDraftVariation(0);
    setSendConfirmation(false);
    void handleGenerateDraft({ purpose, tone, variation: 0 });
  };

  const handleOpenWhatsApp = () => {
    openWhatsApp(followup.phone, message.trim());
    setSendAttempted(true);
  };

  const handleConfirmSent = async () => {
    const hasSendTarget = followup.followupId
      || (
        currentUserRole === 'spv'
        && followup.recommendationId
        && ['pending', 'approved'].includes(followup.recommendationStatus)
      );
    if (
      !canConfirmSent
      || !hasSendTarget
      || !sendConfirmation
      || !message.trim()
    ) return;
    setSavingSend(true);
    setMessageError('');
    try {
      await confirmFollowUpSent(
        followup.followupId,
        message.trim(),
        messageGoal,
        followup.recommendationId,
      );
      await onCompleted();
    } catch (error) {
      setMessageError(error.message);
      setSavingSend(false);
    }
  };

  return (
    <Modal
      open
      title={t(followup.status === 'no_response'
        ? 'Menunggu Balasan'
        : followup.status === 'completed'
          ? 'Selesai'
          : 'Kirim Pesan')}
      onClose={onClose}
      closeDisabled={savingSend || generatingDraft || savingStatus}
      size="wide"
    >
        <p className="followup-modal-subtitle">{followup.name}</p>
        <nav className="followup-modal-tabs" aria-label={t('Detail follow-up')}>
          <button
            type="button"
            className={activeTab === 'summary' ? 'active' : ''}
            onClick={() => setActiveTab('summary')}
          >
            {t('Ringkasan')}
          </button>
          <button
            type="button"
            className={activeTab === 'history' ? 'active' : ''}
            onClick={() => {
              setActiveTab('history');
              onHistoryOpen?.();
            }}
          >
            {t('Riwayat')}
          </button>
        </nav>

        {activeTab === 'summary' ? (
          <div className="followup-modal-body">
            <section className="followup-member-summary">
              <h3>{t('Ringkasan Member')}</h3>
              {!hideSummaryStatusActions && onStatusChange && (
                <div className="followup-member-status">
                  <label>
                    {t('Status follow-up')}
                    <select
                      value={followup.status}
                      disabled={savingStatus}
                      onChange={(event) => onStatusChange(followup, event.target.value, message)}
                    >
                      {visibleStatusOptions.map(({ value, label }) => (
                        <option
                          key={value}
                          value={value}
                          disabled={disabledStatusValues.includes(value)}
                        >
                          {t(label)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {onViewHistory && (
                    <button
                      type="button"
                      disabled={!canViewHistory}
                      onClick={() => onViewHistory(message)}
                    >
                      {t('Riwayat dan catat aktivitas')}
                    </button>
                  )}
                  {savingStatus && <span>{t('Menyimpan status...')}</span>}
                </div>
              )}
              {statusError && (!hideSummaryStatusActions || workflowActions) && (
                <p className="followup-modal-error" role="alert">{t(statusError)}</p>
              )}
              <dl>
                <div><dt>{t('Nama pelanggan')}</dt><dd>{followup.name}</dd></div>
                <div>
                  <dt>{t('Membership')}</dt>
                  <dd>
                    <div className="followup-membership-lines">
                      {followup.membershipPackage && (
                        <span>{t('Paket:')} {followup.membershipPackage}</span>
                      )}
                      {followup.membershipClass && (
                        <span>{t('Kelas:')} {followup.membershipClass}</span>
                      )}
                      {!followup.membershipPackage && !followup.membershipClass
                        && <span>{t('Belum ditentukan')}</span>}
                    </div>
                  </dd>
                </div>
                <div>
                  <dt>{t('Cabang')}</dt>
                  <dd>{followup.gymLocationName || t('Belum terverifikasi')}</dd>
                </div>
                {!hidePicDetails && (
                  <div>
                    <dt>{t('PIC')}</dt>
                    <dd>{picName}</dd>
                  </div>
                )}
                {followup.followupId && (
                  <div>
                    <dt>{t('Status Follow-up')}</dt>
                    <dd>{t(followupStatusLabels[followup.status] || 'Belum Dikirim')}</dd>
                  </div>
                )}
              </dl>
            </section>

            <section className="followup-message-assistant">
              <div className="followup-message-heading">
                <div>
                  <h3>{t('Draf Pesan')}</h3>
                  <span>{t('Draf menggunakan fakta yang tercatat dan perlu ditinjau')}</span>
                </div>
                <label>
                  {t('Tujuan Pesan')}
                  <select
                    value={messageGoal}
                    disabled={readOnlyMessage || generatingDraft || requestingDraft}
                    onChange={(event) => {
                      handleMessageSettingsChange(event.target.value, messageTone);
                    }}
                  >
                    <option value="promo">{t('Promo')}</option>
                    <option value="membership_reminder">{t('Pengingat Membership')}</option>
                    <option value="session_followup">{t('Follow-up Sesi')}</option>
                    <option value="reactivation">{t('Reaktivasi')}</option>
                  </select>
                </label>
                <label>
                  {t('Nada')}
                  <select
                    value={messageTone}
                    disabled={readOnlyMessage || generatingDraft || requestingDraft}
                    onChange={(event) => {
                      handleMessageSettingsChange(messageGoal, event.target.value);
                    }}
                  >
                    <option value="friendly">{t('Ramah')}</option>
                    <option value="formal">{t('Formal')}</option>
                    <option value="persuasive">{t('Persuasif')}</option>
                    <option value="concise">{t('Singkat')}</option>
                  </select>
                </label>
              </div>

              {draftGeneratorError ? (
                <p className="followup-ai-notice" role="alert">
                  {t('Status provider AI tidak dapat diperiksa. Anda tetap dapat menulis pesan secara manual.')} {draftGeneratorError}
                </p>
              ) : !draftGeneratorStatus ? (
                <p className="followup-ai-notice">
                  {t('Memeriksa ketersediaan provider AI...')}
                </p>
              ) : draftGeneratorStatus?.available ? (
                <p className="followup-ai-notice">
                  {onGenerateDraft
                    ? t('Kunci Gemini terpasang. Sumber draf aktual ditampilkan setelah generasi.')
                    : t('Provider AI hanya dapat digunakan pada alur tinjauan SPV.')}
                </p>
              ) : draftGeneratorStatus?.fallbackAvailable ? (
                null
              ) : (
                <p className="followup-ai-notice">
                  {t('Draf dapat disusun dan diedit manual sebelum ditinjau SPV.')}
                </p>
              )}

              <section className="followup-message-facts" aria-label={t('Fakta yang digunakan')}>
                <h4>{t('Fakta yang digunakan')}</h4>
                <ul>
                  {messageFacts.map((fact) => (
                    <li key={fact.label}>
                      <strong>{fact.label}:</strong> {fact.value}
                    </li>
                  ))}
                </ul>
              </section>

              <textarea
                value={message}
                readOnly={readOnlyMessage || generatingDraft || requestingDraft}
                onChange={(event) => {
                  const nextMessage = event.target.value;
                  setMessage(nextMessage);
                  onMessageChange?.(nextMessage);
                  setSendConfirmation(false);
                }}
                maxLength={5000}
                rows={5}
                aria-label={t('Isi pesan')}
              />
              <div className="followup-message-meta">
                <span>{t('{{count}} karakter', { count: message.length })}</span>
              </div>
              <div className="followup-message-actions">
                <button
                  type="button"
                  onClick={() => handleGenerateDraft()}
                  disabled={readOnlyMessage || generatingDraft || requestingDraft}
                >
                  {requestingDraft || generatingDraft ? t('Menyusun...') : t('Buat Ulang')}
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={handleOpenWhatsApp}
                  disabled={
                    !canOpenWhatsApp
                    || !message.trim()
                    || generatingDraft
                    || requestingDraft
                  }
                >
                  {t(currentUserRole === 'spv' ? 'Kirim Pesan' : 'Tinjau Pesan')}
                </button>
              </div>
              {!followup.phone && (
                <p className="followup-ai-notice" role="status">
                  {t('Nomor WhatsApp belum diisi')}
                </p>
              )}

              {generatedDraftMetadata && (
                <p className="followup-ai-notice" role="status">
                  {generatedDraftMetadata.provider === 'gemini'
                    ? t('Draf disusun oleh AI Gemini ({{model}}). Tetap tinjau sebelum dikirim.', generatedDraftMetadata)
                    : generatedDraftMetadata.fallbackReason
                      ? t('Gemini gagal ({{reason}}). Draf template lokal digunakan.', {
                        reason: generatedDraftMetadata.fallbackReason,
                      })
                      : t('Variasi template lokal disiapkan untuk ditinjau.')}
                </p>
              )}
              {messageError && <p className="followup-modal-error" role="alert">{t(messageError)}</p>}
              {!hideSendConfirmation && sendAttempted && (
                canConfirmSent ? (
                  <div className="followup-send-confirmation">
                    <label>
                      <input
                        type="checkbox"
                        checked={sendConfirmation}
                        onChange={(event) => setSendConfirmation(event.target.checked)}
                      />
                      {t('Saya sudah mengirim pesan ini secara manual melalui WhatsApp di luar aplikasi.')}
                    </label>
                    <button
                      type="button"
                      className="primary"
                      onClick={handleConfirmSent}
                      disabled={!sendConfirmation || savingSend}
                    >
                      {savingSend
                        ? t('Menyimpan...')
                        : t('Konfirmasi Sudah Dikirim')}
                    </button>
                    <small>
                      {t('Konfirmasi manual hanya mencatat pernyataan petugas; aplikasi tidak mengirim pesan dan tidak menerima delivery receipt.')}
                    </small>
                  </div>
                ) : null
              )}
            </section>
            {workflowActions && (
              <div className="followup-modal-workflow-actions">
                {typeof workflowActions === 'function'
                  ? workflowActions(message)
                  : workflowActions}
              </div>
            )}
          </div>
        ) : (
          hasExternalHistory
            ? renderHistory()
            : (
              <section className="followup-modal-history">
                <p>{t('Riwayat ini mencatat konfirmasi manual, bukan bukti pengiriman atau penerimaan dari provider.')}</p>
                {historyError && <p className="followup-modal-error" role="alert">{t(historyError)}</p>}
                {historyLoading ? (
                  <p>{t('Memuat riwayat...')}</p>
                ) : sentMessages.length || generatedDraftEvents.length ? (
                  <>
                    {generatedDraftEvents.map((event) => (
                      <article className="followup-history-event" key={event.id}>
                        <div className="followup-history-topline">
                          <strong>{t('Draft AI menunggu tinjauan')}</strong>
                          <time dateTime={event.createdAt}>
                            {formatDateTime(event.createdAt, { timeZone: 'Asia/Jakarta' })} WIB
                          </time>
                        </div>
                        <div className="followup-history-meta">
                          <span>{t('Provider')}: {event.genaiProvider}</span>
                          <span>{t('Model')}: {event.genaiModel}</span>
                          <span>{t('Versi prompt')}: {event.genaiPromptVersion}</span>
                        </div>
                        <p>{event.note}</p>
                      </article>
                    ))}
                    {sentMessages.map((event) => (
                  <article className="followup-history-event" key={event.id}>
                    <div className="followup-history-topline">
                      <strong>{getMessagePurposeTitle(event.messagePurpose, t)}</strong>
                      <time dateTime={event.createdAt}>
                        {formatDateTime(event.createdAt, { timeZone: 'Asia/Jakarta' })} WIB
                      </time>
                    </div>
                    <div className="followup-history-meta">
                      <span>{followup.name}</span>
                      <span>{t('Dikonfirmasi oleh')}: {event.performedBy || t('Tidak diketahui')}</span>
                      {!hidePicDetails && (
                        <span>{t('PIC tugas')}: {event.picName || t('Belum ditugaskan')}</span>
                      )}
                    </div>
                    <p>{event.note}</p>
                  </article>
                    ))}
                  </>
                ) : (
                  <p>{t('Belum ada konfirmasi pengiriman manual.')}</p>
                )}
              </section>
            )
        )}
    </Modal>
  );
}

export default FollowupActionModal;
