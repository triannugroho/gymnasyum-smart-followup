import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  approveFollowUpRecommendation,
  confirmFollowUpReply,
  createFollowUpActivity,
  dismissFollowUpRecommendation,
  approveCustomerMembershipRequest,
  rejectCustomerMembershipRequest,
  generateFollowUpTaskDraft,
  generateFollowUpRecommendationDraft,
  getFollowupDraftStatus,
  getFollowUpRecommendations,
  getFollowUpHistory,
  getFollowUpSentMessages,
  getCustomerMembershipRequests,
  getFollowUps,
} from '../../services/api';
import {
  getFollowupSendBlockReason,
} from '../../utils/followupSendEligibility.js';
import { toFollowupModalDataFromRecommendation } from '../../utils/followupRecommendation.js';
import FollowupActionModal from '../../components/FollowupActionModal.jsx';
import Modal from '../../components/Modal.jsx';
import '../../assets/styles/spv/SPVFollowUps.css';
import useI18n from '../../i18n/useI18n.js';

const tabs = [
  'Semua',
  'Verifikasi Balasan',
  'Riwayat',
];

const statusLabels = {
  pending: 'Belum Dikirim',
  in_progress: 'Belum Dikirim',
  no_response: 'Menunggu Balasan',
  postponed: 'Belum Dikirim',
  completed: 'Selesai',
  blocked: 'Belum Dikirim',
};

const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';
const getHistoryStatus = (event, key) => {
  if (
    key === 'newStatus'
    && event.newStatus === 'completed'
    && event.note !== confirmedReplyNote
  ) return 'no_response';
  if (
    key === 'previousStatus'
    && event.previousStatus === 'completed'
    && event.newStatus === 'no_response'
  ) return 'pending';
  return event[key];
};

const getPriorityLabel = (priority) => ({
  high: 'Tinggi',
  medium: 'Sedang',
  normal: 'Sedang',
  low: 'Rendah',
}[priority] || 'Sedang');

const getPriorityClass = (priority) => (
  priority === 'high'
    ? 'high'
    : priority === 'medium' || priority === 'normal'
      ? 'medium'
      : priority === 'low'
        ? 'low'
        : 'medium'
);

const priorityRank = { low: 1, normal: 2, medium: 2, high: 3 };
const normalizePriority = (priority) => (
  priority === 'normal' || !['high', 'medium', 'low'].includes(priority)
    ? 'medium'
    : priority
);

const isFollowUpInTab = (member, tab) => {
  if (tab === 'Semua') return true;
  if (tab === 'Verifikasi Balasan') {
    return member.status === 'no_response' && member.hasConfirmedReply !== true;
  }
  return member.status === tab;
};

const getSentMessagePurposeLabel = (message, t) => {
  return ({
    promo: t('Promo'),
    membership_reminder: t('Pengingat Membership'),
    session_followup: t('Follow-up Sesi'),
    reactivation: t('Reaktivasi'),
    return_visit: t('Reaktivasi'),
  })[message.messagePurpose] || t('Pengingat');
};

const getMembershipLines = (membershipPackage, membershipClass, t) => {
  const lines = [];
  if (membershipPackage) lines.push(`${t('Paket:')} ${membershipPackage}`);
  if (membershipClass) lines.push(`${t('Kelas:')} ${membershipClass}`);
  return lines.length ? lines : [t('Belum ditentukan')];
};

function SPVFollowUps({
  currentUserId,
  currentUserRole,
  currentUserLocationId,
}) {
  const {
    t,
    translateReason,
    formatDate,
    formatDateTime,
    formatNumber,
  } = useI18n();
  const [customers, setCustomers] = useState([]);
  const [sentMessages, setSentMessages] = useState([]);
  const [sentMessagesLoading, setSentMessagesLoading] = useState(true);
  const [sentMessagesError, setSentMessagesError] = useState('');
  const [recommendations, setRecommendations] = useState([]);
  const [membershipRequests, setMembershipRequests] = useState([]);
  const [membershipRequestsLocationId, setMembershipRequestsLocationId] = useState('');
  const [membershipRequestsLoading, setMembershipRequestsLoading] = useState(true);
  const [membershipRequestsError, setMembershipRequestsError] = useState('');
  const [processingMembershipRequestId, setProcessingMembershipRequestId] = useState('');
  const [membershipRequestDecision, setMembershipRequestDecision] = useState(null);
  const [membershipRequestMessage, setMembershipRequestMessage] = useState('');
  const [followupDraftStatus, setFollowupDraftStatus] = useState(null);
  const [recommendationDrafts, setRecommendationDrafts] = useState({});
  const [recommendationDraftMetadata, setRecommendationDraftMetadata] = useState({});
  const [selectedRecommendation, setSelectedRecommendation] = useState(null);
  const [reviewError, setReviewError] = useState('');
  const [reviewDataLoading, setReviewDataLoading] = useState(true);
  const [savingRecommendationId, setSavingRecommendationId] = useState('');
  const [generatingRecommendationDraftId, setGeneratingRecommendationDraftId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activityNote, setActivityNote] = useState('');
  const [activityResult, setActivityResult] = useState('');
  const [selectedHistoryMember, setSelectedHistoryMember] = useState(null);
  const [selectedMessageMember, setSelectedMessageMember] = useState(null);
  const [historyEvents, setHistoryEvents] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [savingActivity, setSavingActivity] = useState(false);
  const [savingReplyId, setSavingReplyId] = useState('');
  const [activeTab, setActiveTab] = useState(() => {
    const requestedTab = new URLSearchParams(window.location.search).get('tab');
    return ['review', 'reply-verification'].includes(requestedTab)
      ? 'Verifikasi Balasan'
      : 'Semua';
  });
  const [search, setSearch] = useState('');

  const loadSentMessages = useCallback(async () => {
    setSentMessagesLoading(true);
    try {
      const data = await getFollowUpSentMessages();
      setSentMessages(data.sentMessages || []);
      setSentMessagesError('');
    } catch (loadError) {
      setSentMessagesError(loadError.message);
    } finally {
      setSentMessagesLoading(false);
    }
  }, []);

  const loadFollowUps = async () => {
    try {
      const data = await getFollowUps();
      setCustomers(data.followUps || []);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    getFollowUps()
      .then((data) => {
        if (active) setCustomers(data.followUps || []);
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
  }, []);

  useEffect(() => {
    let active = true;
    getFollowUpSentMessages()
      .then((data) => {
        if (active) setSentMessages(data.sentMessages || []);
      })
      .catch((loadError) => {
        if (active) setSentMessagesError(loadError.message);
      })
      .finally(() => {
        if (active) setSentMessagesLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      getFollowUpRecommendations(),
      getFollowupDraftStatus(),
    ])
      .then(([recommendationData, draftStatus]) => {
        if (!active) return;
        setRecommendations(recommendationData.recommendations || []);
        setFollowupDraftStatus(draftStatus);
      })
      .catch((loadError) => {
        if (active) setError(loadError.message);
      })
      .finally(() => {
        if (active) setReviewDataLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUserLocationId]);

  useEffect(() => {
    let active = true;
    getCustomerMembershipRequests()
      .then((data) => {
        if (active) {
          setMembershipRequests(data.requests || []);
          setMembershipRequestsLocationId(currentUserLocationId || '');
          setMembershipRequestsError('');
        }
      })
      .catch((loadError) => {
        if (active) {
          setMembershipRequestsLocationId(currentUserLocationId || '');
          setMembershipRequestsError(loadError.message);
        }
      })
      .finally(() => {
        if (active) setMembershipRequestsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUserLocationId]);

  const reloadRecommendations = async () => {
    const data = await getFollowUpRecommendations();
    setRecommendations(data.recommendations || []);
  };

  const openRecommendationReview = (recommendation) => {
    if (!recommendation) {
      setReviewError('Data rekomendasi belum tersedia. Muat ulang halaman dan coba lagi.');
      return;
    }

    setReviewError('');
    setSelectedRecommendation(recommendation);
  };

  const handleReviewRecommendation = async (recommendation, decision) => {
    if (decision === 'approve' && (!currentUserId || currentUserRole !== 'spv')) {
      setReviewError('Hanya SPV cabang yang dapat menyetujui rekomendasi follow-up.');
      return;
    }

    setSavingRecommendationId(recommendation.id);
    setReviewError('');
    setError('');
    let decisionSaved = false;
    try {
      if (decision === 'approve') {
        await approveFollowUpRecommendation(recommendation.id, {
          assigned_to: currentUserId,
          draft_message: recommendationDrafts[recommendation.id] || '',
        });
      } else {
        await dismissFollowUpRecommendation(recommendation.id);
      }
      decisionSaved = true;
      setSelectedRecommendation(null);
      await Promise.all([reloadRecommendations(), loadFollowUps()]);
    } catch (saveError) {
      if (decisionSaved) {
        setError('Keputusan tersimpan, tetapi daftar tidak dapat diperbarui. Muat ulang halaman.');
      } else {
        setReviewError(saveError.message);
      }
    } finally {
      setSavingRecommendationId('');
    }
  };

  const handleGenerateRecommendationDraft = async (recommendation) => {
    setGeneratingRecommendationDraftId(recommendation.id);
    setReviewError('');
    try {
      const result = await generateFollowUpRecommendationDraft(recommendation.id);
      if (result.status !== 'generated') {
        throw new Error(
          result.reason
            ? t('Draft AI tidak tersedia: {{reason}}', { reason: result.reason })
            : 'Provider AI tidak menghasilkan draft.',
        );
      }
      setRecommendationDrafts((previous) => ({
        ...previous,
        [recommendation.id]: result.draft,
      }));
      setRecommendationDraftMetadata((previous) => ({
        ...previous,
        [recommendation.id]: {
          provider: result.provider,
          model: result.model,
          fallbackReason: result.fallbackReason?.message || '',
        },
      }));
    } catch (generationError) {
      setReviewError(generationError.message);
    } finally {
      setGeneratingRecommendationDraftId('');
    }
  };

  const followUps = useMemo(
    () => customers
      .map((customer) => {
        const name = customer.name || 'Tanpa nama';
        const priority = normalizePriority(customer.priority);
        const lastVisit = customer.lastVisit;
        const membershipEnd = customer.membershipEnd;
        return {
          ...customer,
          draftMessage: customer.draftMessage || '',
          name,
          initials: name
            .split(' ')
            .filter(Boolean)
            .slice(0, 2)
            .map((word) => word[0].toUpperCase())
            .join(''),
          priority,
          priorityReason: translateReason(
            customer.priorityReason || 'Belum ada rekomendasi aktif dari sistem.',
          ),
          recommendation: customer.recommendedAction || 'Belum ada rekomendasi',
          due: membershipEnd
            ? t('Berakhir {{date}}', { date: formatDate(membershipEnd) })
            : t('Masa membership belum ditentukan'),
          deadline: lastVisit
            ? t('Kunjungan terakhir: {{date}}', { date: formatDate(lastVisit) })
            : t('Belum memiliki riwayat kunjungan'),
          status: customer.status,
        };
      })
      .sort((a, b) => {
        const priorityDiff = (priorityRank[b.priority] || 2)
          - (priorityRank[a.priority] || 2);
        const aEnd = a.membershipEnd
          ? new Date(a.membershipEnd).getTime()
          : Number.MAX_SAFE_INTEGER;
        const bEnd = b.membershipEnd
          ? new Date(b.membershipEnd).getTime()
          : Number.MAX_SAFE_INTEGER;
        return priorityDiff
          || aEnd - bEnd
          || a.name.localeCompare(b.name);
      }),
    [customers, formatDate, t, translateReason],
  );

  const filteredData = useMemo(() => followUps.filter((member) => {
    const keyword = search.trim().toLocaleLowerCase();
    const matchesTab = isFollowUpInTab(member, activeTab);
    const matchesSearch = String(member.name || '')
      .toLocaleLowerCase()
      .includes(keyword);

    return matchesTab && matchesSearch;
  }), [
    followUps,
    activeTab,
    search,
  ]);

  const getTabCount = (tab) => (
    tab === 'Riwayat'
      ? sentMessages.length
      : followUps.filter((member) => isFollowUpInTab(member, tab)).length
  );

  const filteredSentMessages = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    return sentMessages.filter((message) => (
      String(message.customerName || '')
        .toLocaleLowerCase()
        .includes(keyword)
    ));
  }, [sentMessages, search]);

  const handleConfirmReply = async (member) => {
    if (
      !window.confirm(t('Konfirmasi bahwa pelanggan sudah membalas pesan WhatsApp dan SPV telah memverifikasi balasan tersebut?'))
    ) return;
    setSavingReplyId(member.id);
    setError('');
    try {
      await confirmFollowUpReply(member.id);
      setSelectedMessageMember(null);
      await loadFollowUps();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingReplyId('');
    }
  };

  const handleGenerateMessageDraft = async (member, options) => {
    if (member.followupId) {
      return generateFollowUpTaskDraft(member.followupId, options);
    }
    if (member.recommendationId) {
      return generateFollowUpRecommendationDraft(
        member.recommendationId,
        options,
      );
    }
    throw new Error(t('Follow-up aktif tidak ditemukan.'));
  };

  const openHistory = async (member) => {
    setSelectedHistoryMember(member);
    setHistoryEvents([]);
    setHistoryError('');
    setHistoryLoading(true);
    try {
      const data = await getFollowUpHistory(member.id);
      setHistoryEvents(data.events || []);
    } catch (loadError) {
      setHistoryError(loadError.message);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleAddActivity = async () => {
    if (!selectedHistoryMember || !activityNote.trim()) return;
    setSavingActivity(true);
    setHistoryError('');
    try {
      const data = await createFollowUpActivity(selectedHistoryMember.id, {
        channel: 'WhatsApp',
        note: activityNote.trim(),
        result: activityResult.trim(),
      });
      setHistoryEvents((previous) => [data.event, ...previous]);
      setActivityNote('');
      setActivityResult('');
    } catch (saveError) {
      setHistoryError(saveError.message);
    } finally {
      setSavingActivity(false);
    }
  };

  const handleMembershipRequestDecision = async () => {
    if (!membershipRequestDecision) return;
    const { request, decision } = membershipRequestDecision;
    setProcessingMembershipRequestId(request.id);
    setMembershipRequestsError('');
    setMembershipRequestMessage('');
    try {
      if (decision === 'approve') {
        await approveCustomerMembershipRequest(request.id);
      } else {
        await rejectCustomerMembershipRequest(request.id);
      }
      setMembershipRequests((current) => (
        current.filter((item) => item.id !== request.id)
      ));
      setMembershipRequestMessage(
        t(decision === 'approve'
          ? 'Pengajuan disetujui dan membership customer telah diaktifkan.'
          : 'Pengajuan ditolak. Customer dapat mengajukan paket kembali.'),
      );
      setMembershipRequestDecision(null);
    } catch (completionError) {
      setMembershipRequestsError(completionError.message);
    } finally {
      setProcessingMembershipRequestId('');
    }
  };

  const statusEvents = historyEvents.filter(
    (event) => event.eventType === 'status',
  );
  const activityEvents = historyEvents.filter(
    (event) => event.eventType === 'activity',
  );
  const otherEvents = historyEvents.filter(
    (event) => !['status', 'activity'].includes(event.eventType),
  );
  const visibleMembershipRequests = membershipRequestsLocationId
    === (currentUserLocationId || '')
    ? membershipRequests
    : [];
  const isMembershipRequestsLoading = membershipRequestsLoading
    || membershipRequestsLocationId !== (currentUserLocationId || '');
  return (
    <div className="spv-followups">
      <div className="spv-followups-heading">
        <div>
          <span className="spv-section-label">{t('SMART FOLLOW-UP')}</span>
          <h1>{t('Semua follow-up')}</h1>
          <p>{t('Kelola seluruh tindak lanjut member dari satu tempat.')}</p>
        </div>
      </div>

      <section className="spv-followups-panel spv-membership-requests">
        <div className="spv-membership-requests__heading">
          <div>
            <span className="spv-section-label">{t('CUSTOMER PORTAL')}</span>
            <h2>{t('Pengajuan paket membership')}</h2>
            <p>{t('Pengajuan customer masuk ke antrean cabang tanpa mengaktifkan membership atau mencatat pembayaran.')}</p>
          </div>
          <span className="spv-membership-requests__count">
            {formatNumber(visibleMembershipRequests.length)}
          </span>
        </div>
        {membershipRequestsError && <p className="spv-membership-requests__error" role="alert">{t(membershipRequestsError)}</p>}
        {membershipRequestMessage && <p className="spv-membership-requests__success" role="status">{membershipRequestMessage}</p>}
        {isMembershipRequestsLoading ? (
          <div className="spv-followups-empty"><strong>{t('Memuat pengajuan membership...')}</strong></div>
        ) : visibleMembershipRequests.length ? (
          <div className="spv-membership-requests__list">
            {visibleMembershipRequests.map((request) => (
              <article className="spv-membership-request" key={request.id}>
                <div className="spv-membership-request__details">
                  <strong>{request.customerName}</strong>
                  <span>{request.phone}</span>
                  <span>
                    {request.packageName}
                    {request.usageType
                      ? ` · ${t(`membership.type.${request.usageType}`)}`
                      : ''}
                  </span>
                  <span>
                    {request.requestMode === 'replace'
                      ? t('Ganti membership tertentu')
                      : t('Tambah membership baru')}
                  </span>
                  {request.trainerName && (
                    <span>
                      {t('Trainer')}: {request.trainerName}
                      {request.trainerSpecialization
                        && request.usageType !== 'group_class'
                        ? ` · ${request.trainerSpecialization}`
                        : ''}
                    </span>
                  )}
                  <small>
                    {request.locationName}
                    {' · '}
                    {formatDateTime(request.createdAt)}
                  </small>
                </div>
                <div className="spv-membership-request__actions">
                  <button
                    className="spv-membership-request__approve"
                    type="button"
                    disabled={Boolean(processingMembershipRequestId)}
                    onClick={() => {
                      setMembershipRequestsError('');
                      setMembershipRequestDecision({ request, decision: 'approve' });
                    }}
                  >
                    {t('Setujui')}
                  </button>
                  <button
                    className="spv-membership-request__reject"
                    type="button"
                    disabled={Boolean(processingMembershipRequestId)}
                    onClick={() => {
                      setMembershipRequestsError('');
                      setMembershipRequestDecision({ request, decision: 'reject' });
                    }}
                  >
                    {t('Tolak')}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="spv-followups-empty">
            <strong>{t('Belum ada pengajuan membership yang menunggu tindak lanjut.')}</strong>
          </div>
        )}
      </section>

      <section className="spv-followups-panel">
        <div className="spv-followups-tabs">
          {tabs.map((tab) => (
            <button
              key={tab}
              type="button"
              className={`spv-followups-tab ${activeTab === tab ? 'active' : ''}`}
              onClick={() => setActiveTab(tab)}
            >
              {t(tab)}
              <span>{formatNumber(getTabCount(tab))}</span>
            </button>
          ))}
        </div>

        <div className="spv-followups-filters">
          <div className="spv-followups-search">
            <span>⌕</span>
            <input
              type="text"
              placeholder={t('Cari nama pelanggan')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>

        {error && <p role="alert">{t(error)}</p>}

        <div className="spv-followups-list">
          {activeTab === 'Riwayat' ? (
            sentMessagesLoading ? (
              <div className="spv-followups-empty">
                <strong>{t('Memuat riwayat...')}</strong>
              </div>
            ) : sentMessagesError ? (
              <div className="spv-followups-empty" role="alert">
                <strong>{t('Riwayat pesan tidak dapat dimuat')}</strong>
                <p>{t(sentMessagesError)}</p>
              </div>
            ) : filteredSentMessages.length ? (
                <>
                <p>{t('Riwayat ini mencatat konfirmasi manual, bukan bukti pengiriman atau penerimaan dari provider.')}</p>
                {filteredSentMessages.map((message) => (
                <article className="spv-sent-message-card" key={message.id}>
                  <div className="spv-sent-message-topline">
                    <strong>{getSentMessagePurposeLabel(message, t)}</strong>
                    {message.hasConfirmedReply === true && (
                        <span className="spv-sent-message-response-status">
                          {t('Selesai · Sudah Dibalas')}
                        </span>
                      )}
                    <time dateTime={message.createdAt}>
                      {formatDateTime(message.createdAt, { timeZone: 'Asia/Jakarta' })} WIB
                    </time>
                  </div>
                  <div className="spv-sent-message-meta">
                    <span>{message.customerName}</span>
                    <span>{t('Dikonfirmasi oleh')}: {message.performedBy || t('Tidak diketahui')}</span>
                  </div>
                  <p>{message.message}</p>
                </article>
              ))}
              </>
            ) : (
              <div className="spv-followups-empty">
                <strong>{t('Belum ada konfirmasi pengiriman manual.')}</strong>
              </div>
            )
          ) : loading ? (
            <div className="spv-followups-empty"><strong>{t('Memuat data follow-up...')}</strong></div>
          ) : filteredData.length > 0 ? (
            filteredData.map((member) => {
              const isWaitingForReply = member.status === 'no_response';
              const sendBlockReason = isWaitingForReply
                ? ''
                : getFollowupSendBlockReason(
                  member,
                  currentUserId,
                  currentUserRole,
                  currentUserLocationId,
                );
              return (
                <article
                  className="spv-followup-row spv-member-followup-row spv-record-card"
                  key={member.id}
                >
                <div className="spv-member-identity spv-record-card__header">
                  <div className="spv-member-identity-main">
                    <div className="spv-member-avatar">{member.initials || '?'}</div>
                    <div>
                    <strong className="spv-record-card__title">{member.name}</strong>
                    <div className="spv-followup-membership">
                      {getMembershipLines(
                        member.membershipPackage,
                        member.membershipClass,
                        t,
                      ).map((line, index) => (
                        <span key={`${member.id}-membership-${index}`}>{line}</span>
                      ))}
                    </div>
                    {isWaitingForReply ? (
                      <small className="spv-followup-send-notice">
                        {t('Menunggu verifikasi balasan WhatsApp dari member.')}
                      </small>
                    ) : sendBlockReason && (
                      <small className="spv-followup-send-notice">
                        {t(sendBlockReason)}
                      </small>
                    )}
                    </div>
                  </div>
                  <span className="spv-record-card__badge">
                    {t(statusLabels[member.status] || 'Belum Dikirim')}
                  </span>
                </div>

                <div className="spv-followup-field">
                  <span className="spv-field-label">{t('Prioritas')}</span>
                  <span className={`spv-priority-tag ${getPriorityClass(member.priority)}`}>
                    {t(getPriorityLabel(member.priority))}
                  </span>
                </div>

                <div className="spv-followup-row-actions spv-record-card__actions">
                  {isWaitingForReply ? (
                    <button
                      type="button"
                      className="spv-followup-send-button"
                      disabled={Boolean(savingReplyId)}
                      onClick={() => handleConfirmReply(member)}
                    >
                      {savingReplyId === member.id
                        ? t('Menyimpan...')
                        : t('Sudah Dibalas')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="spv-followup-send-button"
                      disabled={!member.phone}
                      onClick={() => setSelectedMessageMember(member)}
                    >
                      {t('Kirim Pesan')}
                    </button>
                  )}
                </div>
                </article>
              );
            })
          ) : (
            <div className="spv-followups-empty">
              <span>⌕</span>
              <strong>{error ? t('Data follow-up tidak dapat dimuat') : t('Tidak ada follow-up ditemukan')}</strong>
              <p>
                {error
                  ? t('Periksa koneksi backend lalu coba lagi.')
                  : t('Belum ada pelanggan yang sesuai dengan pencarian atau filter yang digunakan.')}
              </p>
            </div>
          )}
        </div>

        <div className="spv-followups-footer">
          {activeTab === 'Riwayat'
            ? t('Menampilkan {{shown}} dari {{total}} pesan terkirim', {
              shown: formatNumber(filteredSentMessages.length),
              total: formatNumber(sentMessages.length),
            })
            : t('Menampilkan {{shown}} dari {{total}} follow-up', {
              shown: formatNumber(filteredData.length),
              total: formatNumber(getTabCount(activeTab)),
            })}
        </div>

        {selectedHistoryMember && (
          <div className="spv-history-overlay">
            <div className="spv-history-modal">
              <div className="spv-history-header">
                <div>
                  <h2>{t('Riwayat Follow-Up')}</h2>
                  <p>{selectedHistoryMember.name}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHistoryMember(null)}
                  aria-label={t('Tutup riwayat')}
                >
                  ✕
                </button>
              </div>

              {historyError && <p role="alert">{t(historyError)}</p>}
              {historyLoading ? (
                <p className="spv-history-empty">{t('Memuat riwayat...')}</p>
              ) : (
                <>
                  <section className="spv-history-section">
                    <h3>{t('Riwayat Perubahan Status')}</h3>
                    {statusEvents.length ? statusEvents.map((event) => (
                      <div className="spv-history-item" key={event.id}>
                        <strong>
                          {t(statusLabels[getHistoryStatus(event, 'previousStatus')] || getHistoryStatus(event, 'previousStatus'))}
                          {' → '}
                          {t(statusLabels[getHistoryStatus(event, 'newStatus')] || getHistoryStatus(event, 'newStatus'))}
                        </strong>
                        <span>
                          {formatDateTime(event.createdAt, {
                            dateStyle: 'long',
                            timeStyle: 'short',
                          })}
                        </span>
                        <small>{t('Petugas')}: {event.performedBy || t('Tidak diketahui')}</small>
                      </div>
                    )) : (
                      <p className="spv-history-empty">{t('Belum ada perubahan status.')}</p>
                    )}
                  </section>

                  <section className="spv-history-section">
                    <h3>{t('Persetujuan dan Penugasan')}</h3>
                    {otherEvents.length ? otherEvents.map((event) => (
                      <div className="spv-history-item" key={event.id}>
                        <strong>{t(event.eventType)}</strong>
                        <span>{formatDateTime(event.createdAt, {
                          dateStyle: 'long',
                          timeStyle: 'short',
                        })}</span>
                        {event.note && <small>{event.note}</small>}
                        <small>{t('Petugas')}: {event.performedBy || t('Tidak diketahui')}</small>
                      </div>
                    )) : (
                      <p className="spv-history-empty">{t('Belum ada persetujuan atau penugasan.')}</p>
                    )}
                  </section>

                  <section className="spv-activity-form">
                    <h3>{t('Tambah Aktivitas')}</h3>
                    <span>{t('Metode komunikasi')}: {t('WhatsApp')}</span>

                    <label htmlFor="followup-note">{t('Catatan aktivitas')}</label>
                    <textarea
                      id="followup-note"
                      value={activityNote}
                      onChange={(event) => setActivityNote(event.target.value)}
                      placeholder={t('Tuliskan aktivitas yang dilakukan...')}
                      rows={3}
                    />

                    <label htmlFor="followup-result">{t('Hasil tindak lanjut')}</label>
                    <input
                      id="followup-result"
                      type="text"
                      value={activityResult}
                      onChange={(event) => setActivityResult(event.target.value)}
                      placeholder={t('Contoh: Pelanggan tertarik memperpanjang')}
                    />
                    <button
                      type="button"
                      disabled={
                        !activityNote.trim()
                        || savingActivity
                      }
                      onClick={handleAddActivity}
                    >
                      {savingActivity ? t('Menyimpan...') : t('Simpan Aktivitas')}
                    </button>
                  </section>

                  <section className="spv-activity-list">
                    <h3>{t('Aktivitas Sebelumnya')}</h3>
                    {activityEvents.length ? activityEvents.map((event) => (
                      <div className="spv-activity-item" key={event.id}>
                        <strong>{t(event.result?.includes('dikonfirmasi') ? 'Konfirmasi Manual Tercatat' : event.channel)}</strong>
                        <span>{formatDateTime(event.createdAt)}</span>
                        <p>{event.note}</p>
                        {event.result && <p><strong>{t('Hasil')}:</strong> {event.result}</p>}
                        <small>{t('Petugas')}: {event.performedBy || t('Tidak diketahui')}</small>
                      </div>
                    )) : (
                      <p className="spv-history-empty">{t('Belum ada aktivitas yang dicatat.')}</p>
                    )}
                  </section>
                </>
              )}
            </div>
          </div>
        )}
      </section>
      <section className="spv-followups-panel">
        <div className="spv-followups-heading">
          <div>
            <span className="spv-section-label">{t('RULE-BASED CLASSIFICATION')}</span>
            <h2>{t('Rekomendasi menunggu tinjauan')}</h2>
            <p>
              {t('Klasifikasi dihitung dari aktivitas PostgreSQL, bukan model AI. Tidak ada pesan yang dikirim otomatis.')}
            </p>
          </div>
        </div>
        <div className="spv-recommendations-list">
          {recommendations.length ? recommendations.map((recommendation) => {
            const modalFollowup = toFollowupModalDataFromRecommendation(recommendation);
            const sendBlockReason = getFollowupSendBlockReason(
              modalFollowup,
              currentUserId,
              currentUserRole,
              currentUserLocationId,
            );
            return (
              <article
                className="spv-followup-row spv-recommendation-row spv-record-card"
                key={recommendation.id}
              >
                <div className="spv-member-identity spv-record-card__header">
                  <div className="spv-member-avatar">
                    {(recommendation.customerName || '?').charAt(0).toUpperCase()}
                  </div>
                  <div className="spv-member-identity-main">
                    <strong className="spv-record-card__title">
                      {recommendation.customerName}
                    </strong>
                    <div className="spv-followup-membership">
                      {getMembershipLines(
                        recommendation.membershipPackage,
                        recommendation.membershipClass,
                        t,
                      ).map((line, index) => (
                        <span key={`${recommendation.id}-membership-${index}`}>
                          {line}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span className={`spv-priority-tag spv-record-card__badge ${
                    getPriorityClass(recommendation.priority)
                  }`}>
                    {t(getPriorityLabel(recommendation.priority))}
                  </span>
                </div>
                <div className="spv-followup-field">
                  <span className="spv-field-label">{t('Alasan dari data')}</span>
                  <span>{translateReason(recommendation.reason)}</span>
                  <small>{t(recommendation.recommendedAction)}</small>
                </div>
                <div className="spv-recommendation-actions spv-record-card__actions">
                  <button
                    type="button"
                    className="spv-followup-review-button"
                    onClick={() => setSelectedMessageMember(modalFollowup)}
                    disabled={Boolean(sendBlockReason)}
                    title={sendBlockReason ? t(sendBlockReason) : undefined}
                  >
                    {t('Kirim Pesan')}
                  </button>
                  <button
                    type="button"
                    className="spv-followup-send-button"
                    disabled={reviewDataLoading}
                    onClick={() => openRecommendationReview(recommendation)}
                  >
                    {t('Tinjau rekomendasi')}
                  </button>
                </div>
              </article>
            );
          }) : (
            <div className="spv-followups-empty">
              <strong>{t('Belum ada rekomendasi yang menunggu tinjauan.')}</strong>
            </div>
          )}
        </div>
      </section>
      {membershipRequestDecision && (
        <Modal
          open
          title={t(membershipRequestDecision.decision === 'approve'
            ? 'Konfirmasi persetujuan membership'
            : 'Konfirmasi penolakan membership')}
          onClose={() => {
            setMembershipRequestDecision(null);
            setMembershipRequestsError('');
          }}
          closeDisabled={Boolean(processingMembershipRequestId)}
          size="small"
          className="spv-membership-decision-modal"
          actions={(
            <button
              type="button"
              className={membershipRequestDecision.decision === 'approve'
                ? 'primary'
                : 'spv-membership-request__reject'}
              disabled={Boolean(processingMembershipRequestId)}
              onClick={handleMembershipRequestDecision}
            >
              {processingMembershipRequestId
                ? t('Menyimpan...')
                : t(membershipRequestDecision.decision === 'approve'
                  ? 'Ya, setujui dan aktifkan'
                  : 'Ya, tolak pengajuan')}
            </button>
          )}
        >
          <div className="spv-membership-decision-modal__content">
            <p>
              {membershipRequestDecision.decision === 'approve'
                ? t(membershipRequestDecision.request.requestMode === 'replace'
                  ? 'Persetujuan ini mengganti membership yang dipilih selama 1 tahun.'
                  : 'Persetujuan ini menambahkan membership baru selama 1 tahun dan mempertahankan membership aktif lainnya.')
                : t('Pengajuan ini akan ditolak dan customer dapat mengajukan paket kembali.')}
            </p>
            <strong>{membershipRequestDecision.request.customerName}</strong>
            <span>
              {membershipRequestDecision.request.packageName}
              {membershipRequestDecision.request.usageType
                ? ` · ${t(`membership.type.${membershipRequestDecision.request.usageType}`)}`
                : ''}
              {' · '}
              {membershipRequestDecision.request.locationName}
            </span>
            {membershipRequestsError && (
              <p className="spv-membership-requests__error" role="alert">
                {t(membershipRequestsError)}
              </p>
            )}
          </div>
        </Modal>
      )}
      {selectedRecommendation && (
        <Modal
          open
          title={t('Tinjau rekomendasi')}
          onClose={() => {
            setSelectedRecommendation(null);
            setReviewError('');
          }}
          closeDisabled={
            savingRecommendationId === selectedRecommendation.id
            || generatingRecommendationDraftId === selectedRecommendation.id
          }
          size="large"
          className="spv-recommendation-review-modal"
          actions={(
            <div className="spv-recommendation-modal-actions">
              <button
                type="button"
                disabled={
                  savingRecommendationId === selectedRecommendation.id
                  || generatingRecommendationDraftId === selectedRecommendation.id
                }
                onClick={() => handleReviewRecommendation(
                  selectedRecommendation,
                  'dismiss',
                )}
              >
                {t('Abaikan Rekomendasi')}
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  reviewDataLoading
                  || savingRecommendationId === selectedRecommendation.id
                }
                onClick={() => handleReviewRecommendation(
                  selectedRecommendation,
                  'approve',
                )}
              >
                {savingRecommendationId === selectedRecommendation.id
                  ? t('Menyimpan...')
                  : t('Setujui rekomendasi')}
              </button>
            </div>
          )}
        >
          <div className="spv-recommendation-modal-content">
            <p className="spv-recommendation-review-hint">
              {selectedRecommendation.customerName}
            </p>
            <dl className="spv-recommendation-review-summary">
              <div>
                <dt>{t('Prioritas')}</dt>
                <dd>
                  <span className={`spv-priority-tag ${getPriorityClass(selectedRecommendation.priority)}`}>
                    {t(getPriorityLabel(selectedRecommendation.priority))}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{t('Tindakan yang direkomendasikan')}</dt>
                <dd>{t(selectedRecommendation.recommendedAction)}</dd>
              </div>
              <div>
                <dt>{t('Alasan dari data')}</dt>
                <dd>{translateReason(selectedRecommendation.reason)}</dd>
              </div>
            </dl>
            <p className="spv-recommendation-review-hint">
              {t('Sebagai SPV lokasi, Anda bertanggung jawab meninjau follow-up.')}
            </p>
            <section className="spv-recommendation-review-section spv-recommendation-review-draft">
              <label className="spv-recommendation-modal-field" htmlFor="spv-recommendation-draft">
                {t('Draft Pesan (Opsional)')}
                <textarea
                  id="spv-recommendation-draft"
                  rows={4}
                  maxLength={10000}
                  value={recommendationDrafts[selectedRecommendation.id] || ''}
                  onChange={(event) => {
                    setRecommendationDrafts((previous) => ({
                      ...previous,
                      [selectedRecommendation.id]: event.target.value,
                    }));
                    setRecommendationDraftMetadata((previous) => {
                      const next = { ...previous };
                      delete next[selectedRecommendation.id];
                      return next;
                    });
                  }}
                />
              </label>
              {followupDraftStatus?.available && (
                <button
                  type="button"
                  disabled={
                    generatingRecommendationDraftId === selectedRecommendation.id
                    || savingRecommendationId === selectedRecommendation.id
                  }
                  onClick={() => handleGenerateRecommendationDraft(selectedRecommendation)}
                >
                  {generatingRecommendationDraftId === selectedRecommendation.id
                    ? t('Membuat draft...')
                    : t('Buat draft dengan AI')}
                </button>
              )}
              {recommendationDraftMetadata[selectedRecommendation.id] && (
                <small className="spv-recommendation-review-hint">
                  {recommendationDraftMetadata[selectedRecommendation.id].provider === 'gemini'
                    ? t('Draf disusun oleh AI Gemini ({{model}}). Tetap tinjau sebelum dikirim.', recommendationDraftMetadata[selectedRecommendation.id])
                    : recommendationDraftMetadata[selectedRecommendation.id].fallbackReason
                      ? t('Gemini gagal ({{reason}}). Draf template lokal digunakan.', {
                        reason: recommendationDraftMetadata[selectedRecommendation.id].fallbackReason,
                      })
                      : t('Variasi template lokal disiapkan untuk ditinjau.')}
                </small>
              )}
              {followupDraftStatus && !followupDraftStatus.available && (
                <small className="spv-recommendation-review-hint">
                  {t('Draft otomatis tidak tersedia: {{reason}}', {
                    reason: t(followupDraftStatus.reason),
                  })}
                </small>
              )}
            </section>
            {reviewError && (
              <p className="spv-recommendation-modal-error" role="alert">
                {t(reviewError)}
              </p>
            )}
          </div>
        </Modal>
      )}
      {selectedMessageMember && (
        <FollowupActionModal
          followup={selectedMessageMember}
          hidePicDetails
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          currentUserLocationId={currentUserLocationId}
          draftGeneratorStatus={followupDraftStatus}
          onGenerateDraft={handleGenerateMessageDraft}
          hideSummaryStatusActions
          readOnlyMessage={
            selectedMessageMember.status === 'no_response'
            || (
              selectedMessageMember.status === 'completed'
              && selectedMessageMember.hasConfirmedReply !== true
            )
          }
          workflowActions={selectedMessageMember.status === 'no_response' && (
            <button
              type="button"
              className="primary"
              disabled={savingReplyId === selectedMessageMember.id}
              onClick={() => handleConfirmReply(selectedMessageMember)}
            >
              {savingReplyId === selectedMessageMember.id
                ? t('Menyimpan...')
                : t('Konfirmasi Balasan Diterima')}
            </button>
          )}
          onViewHistory={() => {
            setSelectedMessageMember(null);
            openHistory(selectedMessageMember);
          }}
          canViewHistory={Boolean(selectedMessageMember.followupId)}
          savingStatus={savingReplyId === selectedMessageMember.id}
          statusError={error}
          onClose={() => setSelectedMessageMember(null)}
          onCompleted={async () => {
            setSelectedMessageMember(null);
            await Promise.all([
              loadFollowUps(),
              loadSentMessages(),
              reloadRecommendations(),
            ]);
          }}
        />
      )}
    </div>
  );
}

export default SPVFollowUps;
