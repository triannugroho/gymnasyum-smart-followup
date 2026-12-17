import followupContactPolicy from '../../../config/followup-contact-policy.json' with { type: 'json' };

const sendableTaskStatuses = new Set(['pending', 'in_progress']);
const operationalPicRoles = new Set(['spv', 'staff']);

const getContactTimeParts = (date) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: followupContactPolicy.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  const weekdays = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    weekday: weekdays[part('weekday')],
    minutes: Number(part('hour')) * 60 + Number(part('minute')),
  };
};

const isWithinContactHours = (date) => {
  const { weekday, minutes } = getContactTimeParts(date);
  const [startHour, startMinute] = followupContactPolicy.contactStart
    .split(':')
    .map(Number);
  const [endHour, endMinute] = followupContactPolicy.contactEnd
    .split(':')
    .map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  return followupContactPolicy.allowedWeekdays.includes(weekday)
    && minutes >= start
    && minutes < end;
};

const getContactTimeBlockReason = (followup, now) => {
  if (!isWithinContactHours(now)) {
    const start = followupContactPolicy.contactStart.replace(':', '.');
    const end = followupContactPolicy.contactEnd.replace(':', '.');
    return `Pengiriman hanya dapat dikonfirmasi pukul ${start}–${end} WIB.`;
  }
  if (
    followup.lastConfirmedSendAt
    && now.getTime() - new Date(followup.lastConfirmedSendAt).getTime()
      < followupContactPolicy.minimumGapHours * 60 * 60 * 1000
  ) {
    return `Jeda minimal ${followupContactPolicy.minimumGapHours} jam sejak pengiriman terkonfirmasi terakhir belum terpenuhi.`;
  }
  return '';
};

const isManualFollowupAfterReply = (followup) => (
  followup?.hasConfirmedReply === true
  && (followup.taskStatus || followup.status) === 'completed'
);

export const getFollowupActionBlockReason = (followup) => {
  if (followup?.recommendationStatus === 'pending') {
    return 'Rekomendasi belum disetujui. Tinjau dan tugaskan PIC sebelum mengirim.';
  }
  if (!followup?.followupId) {
    return 'Follow-up belum tersedia.';
  }
  if (!followup.assignedTo) {
    return 'PIC belum ditugaskan.';
  }
  if (!followup.gymLocationId) {
    return 'Lokasi follow-up lama belum terverifikasi.';
  }
  if (followup.customerStatus !== 'active') {
    return 'Pelanggan tidak aktif.';
  }
  if (followup.membershipStatus !== 'active') {
    return 'Membership aktif tidak ditemukan di cabang follow-up.';
  }
  if (
    followup.assigneeIsActive !== true
    || !operationalPicRoles.has(followup.assigneeRole)
    || followup.assigneeLocationId !== followup.gymLocationId
  ) {
    return 'PIC harus aktif di cabang follow-up.';
  }

  if (followup.recommendationId) {
    if (
      followup.recommendationStatus !== 'approved'
      || followup.recommendationFollowupId !== followup.followupId
      || followup.recommendationAssignedTo !== followup.assignedTo
    ) {
      return 'Relasi rekomendasi dan PIC follow-up tidak valid.';
    }
  } else if (followup.recommendationStatus) {
    return 'Relasi rekomendasi dan follow-up tidak valid.';
  }

  return '';
};

export const getFollowupSendBlockReason = (
  followup,
  currentUserId,
  currentUserRole,
  currentUserLocationId,
  now = new Date(),
) => {
  if (!followup?.phone) {
    return 'Nomor WhatsApp belum diisi.';
  }

  if (currentUserRole === 'spv') {
    if (!currentUserId) {
      return 'Pengguna tidak berwenang mengirim atau mengonfirmasi follow-up.';
    }
    if (!followup?.gymLocationId) {
      return 'Lokasi follow-up lama belum terverifikasi.';
    }
    if (
      !currentUserLocationId
      || currentUserLocationId !== followup.gymLocationId
    ) {
      return 'Follow-up hanya dapat dikirim oleh pengguna dari cabang yang sama.';
    }
    if (followup.customerStatus !== 'active') {
      return 'Pelanggan tidak aktif.';
    }
    if (followup.membershipStatus !== 'active') {
      return 'Membership aktif tidak ditemukan di cabang follow-up.';
    }
    if (followup.recommendationStatus === 'pending') {
      return 'Rekomendasi harus disetujui SPV sebelum pengiriman.';
    }
    const contactTimeBlockReason = getContactTimeBlockReason(followup, now);
    if (contactTimeBlockReason) return contactTimeBlockReason;
    if (
      followup.followupId
      && !sendableTaskStatuses.has(followup.taskStatus)
      && !isManualFollowupAfterReply(followup)
    ) {
      return 'Status follow-up tidak mengizinkan pengiriman.';
    }
    if (
      !followup.followupId
      && (
        !followup.recommendationId
        || followup.recommendationStatus !== 'approved'
      )
    ) {
      return 'Follow-up belum tersedia.';
    }
    if (
      followup.recommendationId
      && followup.recommendationStatus !== 'approved'
    ) {
      return 'Rekomendasi tidak dapat digunakan untuk pengiriman.';
    }
    if (
      followup.followupId
      && followup.recommendationFollowupId
      && followup.recommendationFollowupId !== followup.followupId
    ) {
      return 'Relasi rekomendasi dan follow-up tidak valid.';
    }
    return '';
  }

  const actionBlockReason = getFollowupActionBlockReason(followup);
  if (actionBlockReason) return actionBlockReason;
  if (
    !operationalPicRoles.has(currentUserRole)
    || !currentUserId
  ) {
    return 'Pengguna tidak berwenang mengirim atau mengonfirmasi follow-up.';
  }
  if (
    !currentUserLocationId
    || currentUserLocationId !== followup.gymLocationId
  ) {
    return 'Follow-up hanya dapat dikirim oleh pengguna dari cabang yang sama.';
  }
  if (
    currentUserRole === 'staff'
    && followup.assignedTo !== currentUserId
  ) {
    return 'Staff hanya dapat mengirim follow-up yang ditugaskan kepadanya.';
  }
  const contactTimeBlockReason = getContactTimeBlockReason(followup, now);
  if (contactTimeBlockReason) return contactTimeBlockReason;
  if (
    !sendableTaskStatuses.has(followup.taskStatus)
    && !isManualFollowupAfterReply(followup)
  ) {
    return 'Status follow-up tidak mengizinkan pengiriman.';
  }
  return '';
};
