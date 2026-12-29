import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CircleCheck,
  MessageCircle,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  confirmFollowUpReply,
  generateFollowUpRecommendationDraft,
  generateFollowUpTaskDraft,
  getFollowUpDashboard,
  getFollowupDraftStatus,
} from '../services/api';
import {
  getFollowupActionBlockReason,
  getFollowupSendBlockReason,
} from '../utils/followupSendEligibility.js';
import useI18n from '../i18n/useI18n.js';
import FollowupActionModal from './FollowupActionModal.jsx';
import LiveClock from './LiveClock.jsx';
import '../assets/styles/shared/DashboardMetrics.css';
import '../assets/styles/shared/FollowupDashboard.css';

const activeStatuses = new Set(['pending', 'no_response']);
const confirmedReplyNote = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.';
const followupStatusLabels = {
  pending: 'Belum Dikirim',
  no_response: 'Menunggu Balasan',
  completed: 'Selesai',
};

const priorityOrder = {
  high: 0,
  medium: 1,
  normal: 1,
  low: 2,
};

const getPriority = (priority) => (
  priority === 'normal' || !['high', 'medium', 'low'].includes(priority)
    ? 'medium'
    : priority
);

const getPicName = (followup) => {
  if (followup.assigneeRole === 'spv') return followup.assignedToName || null;
  if (followup.picRole === 'spv') return followup.picName || null;
  if (!followup.assigneeRole && !followup.picRole) {
    return followup.picName || followup.assignedToName || null;
  }
  return null;
};

const getGoal = (followup) => {
  const packageName = String(followup.membershipPackage || '').toLowerCase();
  const recommendedAction = String(followup.recommendedAction || '').toLowerCase();
  if (
    packageName.includes('trial')
    || recommendedAction.includes('trial')
  ) return 'Trial';
  if (recommendedAction.includes('perpanjangan')) return 'Perpanjangan';
  return 'Lainnya';
};

const getActivityLabel = (activity, t) => {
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
    return activity.result?.includes('dikonfirmasi')
      ? t('Sudah Dikirim')
      : activity.result?.includes('Draft')
        ? t('Menyimpan draft pesan')
        : t('Mencatat aktivitas {{channel}}', {
          channel: activity.channel || t('follow-up'),
        });
  }
  return activity.eventType === 'assigned'
    ? t('Menugaskan follow-up')
    : t('Menyetujui follow-up');
};

function FollowupDashboard({
  role,
  currentUserId,
  currentUserRole,
  currentUserLocationId,
  onNavigate,
}) {
  const { t, formatDate, formatDateTime, formatNumber } = useI18n();
  const [dashboard, setDashboard] = useState({
    summary: null,
    followUps: [],
    activities: [],
  });
  const [draftGeneratorStatus, setDraftGeneratorStatus] = useState(null);
  const [draftGeneratorError, setDraftGeneratorError] = useState('');
  const [selectedFollowup, setSelectedFollowup] = useState(null);
  const [search, setSearch] = useState('');
  const [goalFilter, setGoalFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [picFilter, setPicFilter] = useState('all');
  const [sortBy, setSortBy] = useState('priority');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [savingReply, setSavingReply] = useState(false);

  const loadDashboard = useCallback(async () => {
    const data = await getFollowUpDashboard();
    setDashboard({
      summary: data.summary,
      followUps: data.followUps || [],
      activities: data.activities || [],
    });
  }, []);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      getFollowUpDashboard(),
      getFollowupDraftStatus(),
    ])
      .then(([dashboardResult, draftResult]) => {
        if (!active) return;
        if (dashboardResult.status === 'fulfilled') {
          const data = dashboardResult.value;
          setDashboard({
            summary: data.summary,
            followUps: data.followUps || [],
            activities: data.activities || [],
          });
        } else {
          setError(dashboardResult.reason.message);
        }
        if (draftResult.status === 'fulfilled') {
          setDraftGeneratorStatus(draftResult.value);
        } else {
          setDraftGeneratorError(draftResult.reason.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const actionableFollowUps = useMemo(() => (
    dashboard.followUps.filter((followup) => (
      (followup.followupId && activeStatuses.has(followup.status))
      || (
        role === 'spv'
        && followup.recommendationId
        && followup.recommendationStatus === 'pending'
      )
    ))
  ), [dashboard.followUps, role]);

  const picOptions = useMemo(() => (
    [...new Set(actionableFollowUps.map(getPicName).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
  ), [actionableFollowUps]);

  const filteredFollowUps = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const matches = actionableFollowUps.filter((followup) => {
      const pic = getPicName(followup);
      const priority = getPriority(followup.priority);
      const matchesSearch = [
        followup.name,
        followup.membershipPackage,
        followup.recommendedAction,
        followup.priorityReason,
      ].some((value) => String(value || '').toLocaleLowerCase().includes(query));
      return matchesSearch
        && (
          role === 'spv'
          || goalFilter === 'all'
          || getGoal(followup) === goalFilter
        )
        && (priorityFilter === 'all' || priority === priorityFilter)
        && (picFilter === 'all' || pic === picFilter);
    });

    const activeSort = role === 'spv' ? 'priority' : sortBy;
    return matches.sort((first, second) => {
      const priorityDiff = (priorityOrder[getPriority(first.priority)] ?? 3)
        - (priorityOrder[getPriority(second.priority)] ?? 3);
      const firstDue = new Date(first.dueAt || first.membershipEnd || '9999-12-31');
      const secondDue = new Date(second.dueAt || second.membershipEnd || '9999-12-31');
      const dueDiff = firstDue.getTime() - secondDue.getTime();
      const nameDiff = String(first.name || '').localeCompare(String(second.name || ''));
      return activeSort === 'due'
        ? dueDiff || priorityDiff || nameDiff
        : priorityDiff || dueDiff || nameDiff;
    });
  }, [
    actionableFollowUps,
    goalFilter,
    picFilter,
    priorityFilter,
    role,
    search,
    sortBy,
  ]);

  const canOpenFollowupAction = (followup) => {
    if (role === 'spv') {
      return Boolean(followup.followupId || followup.recommendationId);
    }
    if (getFollowupActionBlockReason(followup)) return false;
    if (['no_response', 'completed'].includes(followup.status)) return true;
    return !getFollowupSendBlockReason(
      followup,
      currentUserId,
      currentUserRole,
      currentUserLocationId,
    );
  };

  const openNext = () => {
    const firstActionable = filteredFollowUps.find(canOpenFollowupAction);
    if (!firstActionable) return;
    setSelectedFollowup(firstActionable);
  };

  const handleCompleted = async () => {
    setSelectedFollowup(null);
    try {
      await loadDashboard();
    } catch (loadError) {
      setError(loadError.message);
    }
  };

  const handleConfirmReply = async () => {
    if (
      !selectedFollowup
      || !window.confirm(t('Konfirmasi bahwa pelanggan sudah membalas pesan WhatsApp dan SPV telah memverifikasi balasan tersebut?'))
    ) return;
    setSavingReply(true);
    setError('');
    try {
      await confirmFollowUpReply(selectedFollowup.id);
      await handleCompleted();
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSavingReply(false);
    }
  };

  const handleGenerateFollowupDraft = async (followup, options) => {
    if (followup.followupId) {
      return generateFollowUpTaskDraft(followup.followupId, options);
    }
    if (followup.recommendationId) {
      return generateFollowUpRecommendationDraft(
        followup.recommendationId,
        options,
      );
    }
    throw new Error(t('Follow-up aktif tidak ditemukan.'));
  };

  const summary = dashboard.summary || {};

  return (
    <main className="followup-dashboard">
      <header className="followup-dashboard-heading">
        <div>
          <span className="followup-dashboard-eyebrow">{t('SMART FOLLOW-UP')}</span>
          <h1>{t('Dashboard')}</h1>
          <p>{t('Prioritaskan tindak lanjut dan pantau aktivitas cabang.')}</p>
        </div>
        <LiveClock />
      </header>

      {error && <p className="followup-dashboard-error" role="alert">{t(error)}</p>}

      <section className="followup-dashboard-stats">
        <button
          className="followup-dashboard-stat"
          type="button"
          onClick={() => onNavigate('operational-customers')}
        >
          <div className="dashboard-metric-header">
            <span>{t('Total Member')}</span>
            <span className="dashboard-metric-icon"><Users aria-hidden="true" /></span>
          </div>
          <strong>{formatNumber(summary.totalMembers || 0)}</strong>
          <small>{t('Seluruh pelanggan terdaftar')}</small>
        </button>
        <button
          className="followup-dashboard-stat"
          type="button"
          onClick={() => onNavigate('absensi')}
        >
          <div className="dashboard-metric-header">
            <span>{t('Member Berkunjung Hari Ini')}</span>
            <span className="dashboard-metric-icon"><UserCheck aria-hidden="true" /></span>
          </div>
          <strong>{formatNumber(summary.membersVisitedToday || 0)}</strong>
        </button>
        <button
          className="followup-dashboard-stat"
          type="button"
          onClick={() => onNavigate('followups')}
        >
          <div className="dashboard-metric-header">
            <span>{t('Perlu Ditindaklanjuti')}</span>
            <span className="dashboard-metric-icon"><MessageCircle aria-hidden="true" /></span>
          </div>
          <strong>{formatNumber(summary.needsFollowup || 0)}</strong>
          <small>{t('Follow-up yang masih aktif')}</small>
        </button>
        <button
          className="followup-dashboard-stat"
          type="button"
          onClick={() => onNavigate('followups')}
        >
          <div className="dashboard-metric-header">
            <span>{t('Selesai')}</span>
            <span className="dashboard-metric-icon"><CircleCheck aria-hidden="true" /></span>
          </div>
          <strong>{formatNumber(summary.completedFollowups || 0)}</strong>
          <small>{t('Seluruh follow-up berstatus selesai')}</small>
        </button>
      </section>

      <div className="followup-dashboard-grid">
        <section className="followup-dashboard-panel">
          <div className="followup-dashboard-panel-heading">
            <div>
              <h2>{t('Prioritas Hari Ini')}</h2>
              <p>{t('Urutkan dan tindak lanjuti pelanggan berdasarkan prioritas yang tersimpan.')}</p>
            </div>
            <span>{formatNumber(filteredFollowUps.length)} {t('pelanggan')}</span>
          </div>

          <div className={`followup-dashboard-filters${role === 'spv' ? ' followup-dashboard-filters-spv' : ''}`}>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t('Cari nama pelanggan')}
              aria-label={t('Cari nama pelanggan')}
            />
            {role !== 'spv' && (
              <select value={goalFilter} onChange={(event) => setGoalFilter(event.target.value)}>
                <option value="all">{t('Semua jenis follow-up')}</option>
                <option value="Perpanjangan">{t('Perpanjangan')}</option>
                <option value="Trial">{t('Trial')}</option>
                <option value="Lainnya">{t('Lainnya')}</option>
              </select>
            )}
            <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
              <option value="all">{t('Semua prioritas')}</option>
              <option value="high">{t('Tinggi')}</option>
              <option value="medium">{t('Sedang')}</option>
              <option value="low">{t('Rendah')}</option>
            </select>
            {role !== 'spv' && (
              <select value={picFilter} onChange={(event) => setPicFilter(event.target.value)}>
                <option value="all">{t('Semua PIC')}</option>
                {picOptions.map((pic) => <option value={pic} key={pic}>{pic}</option>)}
              </select>
            )}
            {role !== 'spv' && (
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
                <option value="priority">{t('Urutkan: Prioritas')}</option>
                <option value="due">{t('Urutkan: Tenggat')}</option>
              </select>
            )}
          </div>

          {loading ? (
            <p className="followup-dashboard-empty">{t('Memuat prioritas follow-up...')}</p>
          ) : filteredFollowUps.length ? (
            <div className="followup-priority-list">
              {filteredFollowUps.map((followup) => {
                const priority = getPriority(followup.priority);
                const pic = getPicName(followup);
                const dueDate = followup.dueAt || followup.membershipEnd;
                const isAssigned = Boolean(
                  followup.followupId
                  && followup.assignedTo
                  && activeStatuses.has(followup.status),
                );
                const actionBlockReason = getFollowupActionBlockReason(followup);
                const sendBlockReason = getFollowupSendBlockReason(
                  followup,
                  currentUserId,
                  currentUserRole,
                  currentUserLocationId,
                );
                const actionLabel = followup.status === 'no_response'
                  ? 'Tinjau Balasan'
                  : followup.status === 'completed'
                    ? 'Lihat Riwayat'
                    : 'Kirim Pesan';
                const isSendAction = actionLabel === 'Kirim Pesan';
                const actionNotice = isSendAction && !followup.phone
                  ? 'Nomor WhatsApp belum diisi.'
                  : ['no_response', 'completed'].includes(followup.status)
                    ? actionBlockReason
                    : sendBlockReason;
                return (
                  <article className="followup-priority-card" key={`${followup.id}-${followup.followupId || followup.recommendationId}`}>
                    <div className="followup-priority-card-heading">
                      <div>
                        <h3>{followup.name}</h3>
                        <p>{followup.membershipPackage || t('Membership')} · {t(getGoal(followup))}</p>
                      </div>
                      <span className={`followup-priority-badge ${priority}`}>
                        {t(({
                          high: 'Tinggi',
                          medium: 'Sedang',
                          low: 'Rendah',
                        })[priority])}
                      </span>
                    </div>
                    <div className="followup-priority-details">
                      <div>
                        <span>{t('Tujuan')}</span>
                        <strong>{t(followup.recommendedAction || 'Tindak lanjut pelanggan')}</strong>
                      </div>
                      <div>
                        <span>{t(followup.dueAt ? 'Tenggat follow-up' : 'Membership berakhir')}</span>
                        <strong>{dueDate ? formatDate(dueDate, { day: 'numeric', month: 'short', year: 'numeric' }) : t('Belum ditentukan')}</strong>
                      </div>
                      {role !== 'spv' && pic && (
                        <div>
                          <span>{t('PIC')}</span>
                          <strong>{pic}</strong>
                        </div>
                      )}
                      {isAssigned && (
                        <div>
                          <span>{t('Status Follow-up')}</span>
                          <strong>{t(followupStatusLabels[followup.status] || 'Belum Dikirim')}</strong>
                        </div>
                      )}
                    </div>
                    {followup.priorityReason && (
                      <p className="followup-priority-reason">{followup.priorityReason}</p>
                    )}
                    <div className="followup-priority-actions">
                      <button
                        type="button"
                        className="followup-primary-button"
                        disabled={
                          !canOpenFollowupAction(followup)
                          || (isSendAction && !followup.phone)
                        }
                        onClick={() => canOpenFollowupAction(followup)
                          && setSelectedFollowup(followup)}
                      >
                        {t(actionLabel)}
                      </button>
                    </div>
                    {actionNotice ? (
                      <small className="followup-unassigned-note">
                        {t(actionNotice)}
                      </small>
                    ) : !isAssigned
                      && followup.followupId
                      && !['no_response', 'completed'].includes(followup.status) ? (
                      <small className="followup-unassigned-note">
                        {t('Follow-up belum berada pada status aktif.')}
                      </small>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="followup-dashboard-empty">
              {loading ? t('Memuat...') : t('Tidak ada pelanggan yang sesuai dengan filter.')}
            </p>
          )}
        </section>

        <aside className="followup-dashboard-side">
          <section className="followup-dashboard-panel followup-attention-panel">
            <div>
              <h2>{t('Perlu Perhatian')}</h2>
              <p>{t('{{count}} pelanggan perlu ditindaklanjuti', {
                count: formatNumber(summary.needsFollowup || 0),
              })}</p>
            </div>
            {filteredFollowUps.length ? (
              <div className="followup-next-item">
                <span>{t('Rekomendasi berikutnya')}</span>
                <strong>{filteredFollowUps[0].name}</strong>
                <small>{t(filteredFollowUps[0].recommendedAction || 'Tindak lanjut pelanggan')}</small>
                <button
                  type="button"
                  className="followup-primary-button"
                  onClick={openNext}
                  disabled={!filteredFollowUps.some(canOpenFollowupAction)}
                >
                  {t('Buka Follow-up')}
                </button>
              </div>
            ) : (
              <p>{t('Belum ada follow-up yang perlu ditinjau.')}</p>
            )}
          </section>

          <section className="followup-dashboard-panel followup-team-activity">
            <div className="followup-dashboard-panel-heading">
              <div>
                <h2>{t('Aktivitas Tim')}</h2>
                <p>{t('Aktivitas follow-up yang tercatat di sistem.')}</p>
              </div>
            </div>
            {dashboard.activities.length ? (
              <div className="followup-activity-list">
                {dashboard.activities.map((activity) => (
                  <article className="followup-activity-item" key={activity.id}>
                    <span className="followup-activity-avatar">
                      {(activity.performedBy || '?').charAt(0).toUpperCase()}
                    </span>
                    <div>
                      <strong>{activity.performedBy || t('Tidak diketahui')}</strong>
                      <p>{getActivityLabel(activity, t)} · {activity.customerName}</p>
                      <time>{formatDateTime(activity.createdAt)}</time>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <p className="followup-dashboard-empty">{t('Belum ada aktivitas follow-up yang tercatat.')}</p>
            )}
          </section>
        </aside>
      </div>

      {selectedFollowup && (
        <FollowupActionModal
          followup={selectedFollowup}
          hidePicDetails={role === 'spv'}
          currentUserId={currentUserId}
          currentUserRole={currentUserRole}
          currentUserLocationId={currentUserLocationId}
          draftGeneratorStatus={draftGeneratorStatus}
          draftGeneratorError={draftGeneratorError}
          onGenerateDraft={role === 'spv' ? handleGenerateFollowupDraft : undefined}
          readOnlyMessage={['no_response', 'completed'].includes(selectedFollowup.status)}
          workflowActions={selectedFollowup.status === 'no_response' && (
            <button
              type="button"
              className="primary"
              onClick={handleConfirmReply}
              disabled={savingReply}
            >
              {savingReply ? t('Menyimpan...') : t('Konfirmasi Balasan Diterima')}
            </button>
          )}
          statusError={error}
          onClose={() => setSelectedFollowup(null)}
          onCompleted={handleCompleted}
        />
      )}
    </main>
  );
}

export default FollowupDashboard;
