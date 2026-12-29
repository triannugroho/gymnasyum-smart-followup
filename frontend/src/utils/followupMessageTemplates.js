const purposeAliases = {
  return_visit: 'reactivation',
};

const templates = {
  promo: {
    friendly: 'Kalau berkenan, saya bisa membantu mengecek informasi promo yang sedang tersedia untuk Anda.',
    formal: 'Apabila berkenan, kami dapat membantu menjelaskan informasi program promosi yang tersedia.',
    persuasive: 'Mungkin ada program yang cocok dengan rencana latihan Anda; saya siap membantu meninjau pilihannya bersama Anda.',
    concise: 'Ingin tahu program promo yang tersedia? Saya siap membantu mengeceknya.',
  },
  membership_reminder: {
    friendly: 'Saya ingin mengingatkan masa membership agar Anda sempat merencanakan latihan berikutnya.',
    formal: 'Kami menyampaikan pengingat mengenai masa membership agar Anda dapat merencanakan penggunaan fasilitas.',
    persuasive: 'Meninjau membership lebih awal dapat membantu Anda menyiapkan jadwal latihan dengan nyaman.',
    concise: 'Pengingat singkat tentang membership Anda. Saya siap membantu bila diperlukan.',
  },
  session_followup: {
    friendly: 'Bagaimana pengalaman sesi latihan Anda? Ceritakan bila ada yang dapat kami bantu.',
    formal: 'Kami ingin mengetahui pengalaman sesi latihan Anda dan menerima masukan yang diperlukan.',
    persuasive: 'Mari susun sesi latihan berikutnya agar tetap sesuai dengan tujuan dan waktu Anda.',
    concise: 'Bagaimana sesi latihan terakhir? Kami siap membantu.',
  },
  reactivation: {
    friendly: 'Kami siap membantu jika Anda ingin kembali berlatih dengan ritme yang terasa nyaman.',
    formal: 'Kami berharap Anda dalam keadaan baik dan siap membantu apabila ingin kembali beraktivitas.',
    persuasive: 'Kembali berlatih bisa dimulai sesuai ritme yang nyaman; saya siap membantu merencanakannya.',
    concise: 'Ingin mulai latihan kembali? Kami siap membantu.',
  },
};

const variationText = {
  friendly: [
    ['Hai, {{name}}!', 'Semoga harimu menyenangkan, {{name}}!', 'Senang bisa menyapa lagi, {{name}}!'],
    ['Tidak perlu terburu-buru, {{name}}.', 'Semoga informasi ini bermanfaat.', 'Saya siap membantu kapan pun Anda membutuhkan informasi.'],
  ],
  formal: [
    ['Selamat pagi, {{name}}.', 'Yth. {{name}}, salam sehat.', 'Salam hormat, {{name}}.'],
    ['Terima kasih atas perhatian Anda.', 'Kami siap membantu apabila diperlukan.', 'Silakan menghubungi kami jika ada pertanyaan.'],
  ],
  persuasive: [
    ['Hai {{name}}, mari rencanakan langkah berikutnya.', 'Halo {{name}}, saya ingin membantu rencana latihan Anda.', 'Salam {{name}}, ada pilihan yang dapat kita pertimbangkan.'],
    ['Bagaimana menurut Anda?', 'Beri tahu saya jika ingin membahas pilihan tersebut.', 'Keputusan sepenuhnya ada pada Anda; kami siap membantu.'],
  ],
  concise: [
    ['Halo {{name}},', 'Hai {{name}},', 'Salam {{name}},'],
    ['Silakan kabari kami.', 'Beri tahu jika tertarik.', 'Kami siap membantu.'],
  ],
};

const getPriorityContext = (priority, t) => {
  const contextByPriority = {
    high: t('Kami ingin memastikan Anda mendapatkan bantuan yang dibutuhkan.'),
    medium: t('Kami ingin berbagi pengingat yang mungkin berguna.'),
    low: t('Sekadar menyapa dan berbagi pengingat ringan.'),
  };
  return contextByPriority[priority] || contextByPriority.medium;
};

const getScheduleContext = (followup, t) => {
  if (!followup.scheduleTitle) return '';
  const scheduleDate = followup.scheduleStartsAt
    ? new Date(followup.scheduleStartsAt)
    : null;
  const scheduleTime = scheduleDate && Number.isFinite(scheduleDate.getTime())
    ? new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(scheduleDate)
    : '';
  return scheduleTime
    ? t('Pengingat jadwal {{title}} pada {{time}}.', {
      title: followup.scheduleTitle,
      time: scheduleTime,
    })
    : t('Pengingat jadwal {{title}}.', { title: followup.scheduleTitle });
};

const getMembershipLabel = (followup, t) => {
  const membershipDetails = [
    followup.membershipPackage,
    followup.membershipClass,
  ].filter(Boolean);
  return membershipDetails.length
    ? membershipDetails.join(' · ')
    : t('Anda');
};

export const getFollowupMessageFacts = (
  followup,
  t,
  formatDate,
  goal,
) => {
  const membershipDetails = [
    followup.membershipPackage,
    followup.membershipClass,
  ].filter(Boolean);
  const purpose = purposeAliases[goal] || goal;
  const facts = [
    {
      label: t('Nama pelanggan'),
      value: followup.name || t('Pelanggan'),
    },
    {
      label: t('Membership'),
      value: membershipDetails.length
        ? membershipDetails.join(' · ')
        : t('Belum tercatat'),
    },
    {
      label: t('Konteks prioritas'),
      value: getPriorityContext(followup.priority, t),
    },
  ];

  if (purpose === 'membership_reminder' && followup.membershipEnd) {
    facts.push({
      label: t('Masa berlaku membership'),
      value: formatDate(followup.membershipEnd),
    });
  }
  if (followup.scheduleTitle) {
    facts.push({
      label: t('Jadwal kelas'),
      value: getScheduleContext(followup, t),
    });
  }
  if (purpose === 'session_followup' || purpose === 'reactivation') {
    facts.push({
      label: t('Kunjungan terakhir'),
      value: followup.lastVisit
        ? formatDate(followup.lastVisit)
        : t('Belum ada riwayat kunjungan.'),
    });
  }
  facts.push({
    label: t('Gaya komunikasi'),
    value: t(followup.priority === 'high'
      ? 'Empatik dan berfokus menawarkan bantuan'
      : followup.priority === 'low'
        ? 'Ramah dan ringkas'
        : 'Suportif dan memberi pengingat yang jelas'),
  });
  facts.push({
    label: t('Cabang'),
    value: followup.gymLocationName || t('Belum tercatat'),
  });
  return facts;
};

export const createFollowupMessageTemplate = (
  followup,
  goal,
  t,
  tone = 'friendly',
  formatDate = (date) => date,
  variation = 0,
) => {
  const purpose = purposeAliases[goal] || goal;
  const body = templates[purpose]?.[tone];
  if (!body) {
    throw new Error(`Unknown follow-up message goal or tone: ${goal}/${tone}`);
  }
  const options = variationText[tone];
  const index = Number.isSafeInteger(variation) && variation >= 0
    ? variation % 3
    : 0;
  const name = followup.name || t('Pelanggan');
  const greeting = options[0][index].replaceAll('{{name}}', name);
  const closing = options[1][index].replaceAll('{{name}}', name);
  const visitContext = followup.lastVisit
    ? t('Kunjungan terakhir Anda tercatat pada {{date}}.', {
      date: formatDate(followup.lastVisit),
    })
    : '';
  const goalContext = purpose === 'membership_reminder' && followup.membershipEnd
    ? t('Masa berlaku membership tercatat hingga {{date}}.', {
      date: formatDate(followup.membershipEnd),
    })
    : purpose === 'session_followup' && visitContext
      ? visitContext
      : '';
  const scheduleContext = getScheduleContext(followup, t);
  const locationContext = followup.gymLocationName
    ? t('Membership {{membership}} di {{location}}.', {
      membership: getMembershipLabel(followup, t),
      location: followup.gymLocationName,
    })
    : t('Membership {{membership}}.', {
      membership: getMembershipLabel(followup, t),
    });

  return [
    greeting,
    t(body),
    goalContext,
    scheduleContext,
    locationContext,
    closing,
  ].filter(Boolean).join(' ').replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
};
