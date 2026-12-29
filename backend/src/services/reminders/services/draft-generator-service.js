const geminiApiUrl = 'https://generativelanguage.googleapis.com/v1beta/models';
const promptVersion = 'gymnasium-followup-draft-v2';
const localTemplateVersion = 'followup-purpose-tone-template-v2';
const defaultGeminiModel = 'gemini-3.5-flash-lite';
const fallbackGeminiModels = ['gemini-2.5-flash-lite', 'gemini-3.8-flash'];
const transientGeminiStatuses = new Set([429, 503]);
const maxGeminiRetries = 2;
const purposes = new Set([
  'promo',
  'membership_reminder',
  'session_followup',
  'reactivation',
]);
const tones = new Set(['friendly', 'formal', 'persuasive', 'concise']);
const purposeByIntent = {
  upcoming_schedule_reminder: 'session_followup',
  membership_review: 'membership_reminder',
  reminder_follow_up: 'session_followup',
  re_engagement: 'reactivation',
  general_check_in: 'promo',
};

const fallbackTemplates = {
  promo: {
    friendly: {
      openers: ['Hai, {{name}}!', 'Halo {{name}}, semoga harimu menyenangkan!', 'Hai {{name}}, senang menyapa lagi!'],
      bodies: [
        'Kalau berkenan, saya bisa membantu mengecek informasi promo yang sedang tersedia untuk Anda.',
        'Bila Anda tertarik, saya siap membantu mencari tahu program yang mungkin sesuai dengan rencana latihan Anda.',
        'Saya ingin berbagi kabar seputar program yang tersedia; silakan beri tahu jika ingin mengetahui lebih lanjut.',
      ],
      closings: ['Tidak perlu terburu-buru, kabari kami saat Anda berkenan.', 'Semoga informasinya bermanfaat, {{name}}.', 'Saya siap membantu kapan pun Anda membutuhkan informasi.'],
    },
    formal: {
      openers: ['Selamat pagi, {{name}}.', 'Salam hangat, {{name}}.', 'Yth. {{name}}, semoga Anda dalam keadaan baik.'],
      bodies: [
        'Apabila berkenan, kami dapat membantu menjelaskan informasi program promosi yang tersedia.',
        'Kami siap menyampaikan informasi program yang mungkin sesuai dengan rencana latihan Anda.',
        'Silakan sampaikan apabila Bapak/Ibu ingin mengetahui program yang saat ini tersedia.',
      ],
      closings: ['Terima kasih atas perhatian Anda.', 'Kami siap membantu apabila diperlukan.', 'Silakan hubungi kami pada waktu yang nyaman bagi Anda.'],
    },
    persuasive: {
      openers: ['Hai {{name}}, saya ingin berbagi pilihan yang mungkin menarik.', 'Halo {{name}}, semoga latihan Anda berjalan baik.', 'Salam {{name}}, ada informasi yang mungkin sesuai untuk Anda.'],
      bodies: [
        'Mungkin ada program yang cocok dengan rencana latihan Anda; saya siap membantu meninjau pilihannya bersama Anda.',
        'Jika Anda sedang merencanakan latihan berikutnya, mari lihat informasi program yang tersedia tanpa terburu-buru.',
        'Pilihan program yang tepat dapat membantu menyusun rutinitas; saya siap menjelaskan opsi yang bisa dipertimbangkan.',
      ],
      closings: ['Bagaimana menurut Anda?', 'Beri tahu saya jika ingin membahas pilihan tersebut.', 'Keputusan sepenuhnya ada pada Anda; kami siap membantu.'],
    },
    concise: {
      openers: ['Halo {{name}},', 'Hai {{name}},', 'Salam {{name}},'],
      bodies: [
        'Ingin tahu program promo yang tersedia? Saya siap membantu mengeceknya.',
        'Kami punya informasi program yang mungkin relevan untuk rencana latihan Anda.',
        'Saya bisa membantu menjelaskan pilihan program yang sedang tersedia.',
      ],
      closings: ['Silakan kabari kami.', 'Beri tahu jika tertarik.', 'Kami siap membantu.'],
    },
  },
  membership_reminder: {
    friendly: {
      openers: ['Hai, {{name}}!', 'Halo {{name}}, semoga kabarnya baik.', 'Hai {{name}}, semoga aktivitasmu lancar.'],
      bodies: [
        'Saya ingin mengingatkan masa membership agar Anda sempat merencanakan latihan berikutnya.',
        'Sekadar mengingatkan membership Anda; kalau ada yang ingin ditanyakan, saya siap membantu.',
        'Mari cek kembali informasi membership supaya rencana latihan Anda tetap nyaman.',
      ],
      closings: ['Kabarilah kami bila perlu bantuan.', 'Semoga pengingat ini bermanfaat.', 'Saya siap membantu kapan saja.'],
    },
    formal: {
      openers: ['Selamat pagi, {{name}}.', 'Yth. {{name}}, salam sehat.', 'Salam hormat, {{name}}.'],
      bodies: [
        'Kami menyampaikan pengingat mengenai masa membership agar Anda dapat merencanakan penggunaan fasilitas.',
        'Mohon meninjau kembali informasi membership Anda; tim kami siap membantu menjawab pertanyaan.',
        'Kami ingin memastikan informasi membership Anda tetap jelas untuk mendukung rencana latihan.',
      ],
      closings: ['Terima kasih atas perhatian Anda.', 'Kami siap membantu apabila diperlukan.', 'Silakan menghubungi kami jika ada pertanyaan.'],
    },
    persuasive: {
      openers: ['Halo {{name}}, mari rencanakan latihan Anda berikutnya.', 'Hai {{name}}, saya ingin membantu rencana latihan Anda.', 'Salam {{name}}, semoga rutinitas latihan tetap menyenangkan.'],
      bodies: [
        'Meninjau membership lebih awal dapat membantu Anda menyiapkan jadwal latihan dengan nyaman.',
        'Rencana yang disiapkan lebih awal membuat Anda lebih leluasa memilih langkah berikutnya untuk latihan.',
        'Bila Anda ingin menjaga rutinitas, kami dapat membantu meninjau pilihan terkait membership.',
      ],
      closings: ['Apakah ada yang ingin Anda tanyakan?', 'Silakan pilih waktu yang nyaman untuk berdiskusi.', 'Kami siap membantu Anda mempertimbangkannya.'],
    },
    concise: {
      openers: ['Halo {{name}},', 'Hai {{name}},', 'Salam {{name}},'],
      bodies: [
        'Pengingat singkat tentang membership Anda. Saya siap membantu bila diperlukan.',
        'Silakan tinjau informasi membership dan kabari kami jika ada pertanyaan.',
        'Kami siap membantu membahas membership dan rencana latihan Anda.',
      ],
      closings: ['Terima kasih.', 'Kami siap membantu.', 'Silakan balas kapan saja.'],
    },
  },
  session_followup: {
    friendly: {
      openers: ['Hai, {{name}}!', 'Halo {{name}}, apa kabar?', 'Hai {{name}}, senang bisa menyapa.'],
      bodies: [
        'Bagaimana pengalaman sesi latihan Anda? Ceritakan bila ada yang dapat kami bantu.',
        'Saya ingin mendengar bagaimana sesi latihan berjalan dan apakah ada dukungan yang Anda perlukan.',
        'Semoga sesi latihan terasa nyaman; kabari kami jika ada masukan atau pertanyaan.',
      ],
      closings: ['Masukan Anda sangat berarti.', 'Kami siap mendengarkan.', 'Terima kasih sudah berbagi, {{name}}.'],
    },
    formal: {
      openers: ['Salam hormat, {{name}}.', 'Yth. {{name}}, semoga Anda sehat.', 'Selamat siang, {{name}}.'],
      bodies: [
        'Kami ingin mengetahui pengalaman sesi latihan Anda dan menerima masukan yang diperlukan.',
        'Mohon sampaikan apabila terdapat hal dari sesi latihan yang perlu kami bantu.',
        'Kami terbuka untuk menerima masukan mengenai pengalaman latihan Anda.',
      ],
      closings: ['Terima kasih atas waktu Anda.', 'Kami menantikan masukan Anda.', 'Kami siap membantu lebih lanjut.'],
    },
    persuasive: {
      openers: ['Hai {{name}}, mari jaga semangat latihan.', 'Halo {{name}}, saya ingin mendukung rutinitas latihan Anda.', 'Salam {{name}}, semoga Anda menikmati sesi latihan.'],
      bodies: [
        'Mari susun sesi latihan berikutnya agar tetap sesuai dengan tujuan dan waktu Anda.',
        'Langkah kecil yang konsisten dapat membantu rutinitas; saya siap membantu merencanakan sesi berikutnya.',
        'Jika Anda ingin melanjutkan latihan, kita bisa membahas pilihan jadwal yang paling nyaman.',
      ],
      closings: ['Bagaimana rencana Anda selanjutnya?', 'Beri tahu kami apa yang paling sesuai.', 'Saya siap membantu menyusun langkah berikutnya.'],
    },
    concise: {
      openers: ['Halo {{name}},', 'Hai {{name}},', 'Salam {{name}},'],
      bodies: [
        'Bagaimana sesi latihan terakhir? Kami siap membantu.',
        'Ada masukan tentang sesi latihan Anda? Silakan ceritakan.',
        'Kami ingin memastikan pengalaman latihan Anda berjalan baik.',
      ],
      closings: ['Terima kasih.', 'Kami siap mendengar.', 'Silakan balas kapan saja.'],
    },
  },
  reactivation: {
    friendly: {
      openers: ['Hai, {{name}}!', 'Halo {{name}}, semoga kabarmu baik.', 'Hai {{name}}, lama tidak menyapa.'],
      bodies: [
        'Kami siap membantu jika Anda ingin kembali berlatih dengan ritme yang terasa nyaman.',
        'Kalau rutinitas latihan sedang terhenti, kita bisa mulai lagi dengan langkah yang sesuai untuk Anda.',
        'Bila Anda berencana berlatih kembali, saya senang membantu menyiapkan pilihan yang nyaman.',
      ],
      closings: ['Tidak ada tekanan, {{name}}.', 'Semoga segera ada kesempatan menyapa lagi.', 'Kabari kami kapan pun Anda siap.'],
    },
    formal: {
      openers: ['Yth. {{name}}, salam sehat.', 'Selamat pagi, {{name}}.', 'Salam hormat, {{name}}.'],
      bodies: [
        'Kami berharap Anda dalam keadaan baik dan siap membantu apabila ingin kembali beraktivitas.',
        'Apabila Anda berencana kembali berlatih, tim kami dapat membantu meninjau pilihan yang tersedia.',
        'Kami ingin menyampaikan bahwa bantuan tersedia jika Anda ingin memulai kembali rutinitas latihan.',
      ],
      closings: ['Terima kasih atas perhatian Anda.', 'Silakan menghubungi kami pada waktu yang nyaman.', 'Kami siap membantu apabila diperlukan.'],
    },
    persuasive: {
      openers: ['Hai {{name}}, pintu latihan selalu terbuka.', 'Halo {{name}}, mari mulai kembali dengan nyaman.', 'Salam {{name}}, kami siap mendukung langkah Anda.'],
      bodies: [
        'Kembali berlatih bisa dimulai sesuai ritme yang nyaman; saya siap membantu merencanakannya.',
        'Rutinitas baru dapat dimulai dari langkah sederhana, dan kami siap membantu menemukan pilihan yang sesuai.',
        'Jika ingin kembali bergerak, mari cari cara yang cocok dengan waktu dan kenyamanan Anda.',
      ],
      closings: ['Apakah Anda ingin membahas langkah awal?', 'Silakan pilih waktu yang terasa tepat.', 'Kami siap mendukung keputusan Anda.'],
    },
    concise: {
      openers: ['Halo {{name}},', 'Hai {{name}},', 'Salam {{name}},'],
      bodies: [
        'Ingin mulai latihan kembali? Kami siap membantu.',
        'Kami siap menyambut Anda kembali saat waktunya terasa tepat.',
        'Jika ingin kembali berlatih, kabari kami untuk mendapat bantuan.',
      ],
      closings: ['Tanpa tekanan.', 'Silakan hubungi kami.', 'Kami siap membantu.'],
    },
  },
};

const readConfiguration = (environment = process.env) => ({
  provider: environment.GEMINI_API_KEY?.trim() ? 'gemini' : '',
  apiKey: environment.GEMINI_API_KEY?.trim() || '',
  model: environment.GEMINI_MODEL?.trim() || defaultGeminiModel,
});

const normalizePurpose = (context) => (
  purposes.has(context.purpose)
    ? context.purpose
    : purposeByIntent[context.intent]
);

const isValidDraft = (message) => (
  typeof message === 'string'
  && message.trim().length >= 30
  && message.trim().length <= 700
  && !/(https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d\s().-]{7,})/i.test(message)
  && !/(\[[^\]]+\]|\{\{?[^}]+\}?\})/.test(message)
  && !/\b(diskon|potongan harga|biaya|harga khusus|jaminan kesehatan)\b/i.test(message)
);

const isValidContextualDraft = (message) => (
  typeof message === 'string'
  && message.trim().length >= 30
  && message.trim().length <= 900
  && !/(https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d\s().-]{7,})/i.test(message)
  && !/(\[[^\]]+\]|\{\{?[^}]+\}?\})/.test(message)
  && !/\b(diskon|potongan harga|biaya|harga khusus|jaminan kesehatan)\b/i.test(message)
);

const safeContextValue = (value, maxLength = 100) => {
  if (typeof value !== 'string') return '';
  const normalized = [...value]
    .map((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint <= 31 || codePoint === 127 ? ' ' : character;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  if (
    !normalized
    || normalized.length > maxLength
    || /(https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d\s().-]{7,})/i.test(normalized)
  ) return '';
  return normalized;
};

const formatDate = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'long',
  }).format(date);
};

const formatScheduleTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
};

const buildContextSentence = (context) => {
  const membershipPackage = safeContextValue(context.membershipPackage);
  const membershipClass = safeContextValue(context.membershipClass);
  const scheduleTitle = safeContextValue(context.scheduleTitle);
  const locationName = safeContextValue(context.locationName);
  const scheduleTime = formatScheduleTime(context.scheduleStartsAt);
  const membershipFact = [membershipPackage, membershipClass]
    .filter(Boolean)
    .join(' dan ');
  const scheduleFact = [
    scheduleTitle,
    scheduleTime ? `pada ${scheduleTime}` : '',
  ].filter(Boolean).join(' ');
  const details = [
    membershipFact ? `membership ${membershipFact}` : '',
    context.purpose === 'membership_reminder' && formatDate(context.membershipEnd)
      ? `masa berlaku hingga ${formatDate(context.membershipEnd)}`
      : '',
    context.purpose === 'session_followup' && formatDate(context.lastVisit)
      ? `kunjungan terakhir tercatat pada ${formatDate(context.lastVisit)}`
      : '',
    scheduleFact ? `jadwal ${scheduleFact}` : '',
    locationName ? `cabang ${locationName}` : '',
  ].filter(Boolean);
  return details.length
    ? `Pesan ini terkait ${details.join(', ')}.`
    : 'Kami siap membantu jika ada informasi yang ingin ditanyakan.';
};

const buildContextualFallback = (context) => {
  const purpose = normalizePurpose(context);
  const tone = tones.has(context.tone) ? context.tone : 'friendly';
  if (!purposes.has(purpose)) {
    return {
      status: 'failed',
      available: false,
      code: 'unsupported_draft_context',
    };
  }
  const template = fallbackTemplates[purpose][tone];
  const customerName = safeContextValue(context.customerName);
  const name = customerName ? customerName.split(' ')[0] : 'Kak';
  const variation = Number.isSafeInteger(context.variation) && context.variation >= 0
    ? context.variation
    : 0;
  const previousDraft = typeof context.previousDraft === 'string'
    ? context.previousDraft.trim()
    : '';
  let draft = '';
  for (let offset = 0; offset < template.openers.length; offset += 1) {
    const index = (variation + offset) % template.openers.length;
    const greeting = template.openers[index].replaceAll('{{name}}', name);
    const body = template.bodies[index];
    const closing = template.closings[index].replaceAll('{{name}}', name);
    const candidate = `${greeting} ${body} ${buildContextSentence({
      ...context,
      purpose,
    })} ${closing}`;
    if (candidate !== previousDraft && isValidContextualDraft(candidate)) {
      draft = candidate;
      break;
    }
  }
  if (!draft) throw new Error('Local contextual draft failed validation');
  return {
    status: 'generated',
    available: false,
    provider: 'local_template',
    model: localTemplateVersion,
    promptVersion: localTemplateVersion,
    draft,
    researchContext: { purpose, tone },
  };
};

const buildPrompt = (purpose, tone) => JSON.stringify({
  language: 'Bahasa Indonesia',
  purpose,
  tone,
  instructions: [
    'Buat hanya isi utama pesan WhatsApp, tanpa salam pembuka atau penutup.',
    'Sesuaikan pesan dengan tujuan dan nada yang diberikan; gunakan bahasa alami, ringkas, sopan, dan tidak memaksa.',
    'Jangan mengarang nama, tanggal, jam, jumlah, harga, promo tertentu, kondisi kesehatan, kunjungan, booking, atau percakapan sebelumnya.',
    'Jangan meminta atau menyertakan nomor telepon, alamat email, tautan, angka, maupun placeholder.',
    'Jangan menyebutkan bahwa pesan dibuat oleh AI.',
    'Kembalikan hanya JSON dengan properti message.',
  ],
}, null, 2);

const extractGeminiMessage = (payload) => {
  const text = payload?.candidates?.[0]?.content?.parts
    ?.map((part) => part?.text || '')
    .join('')
    .trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed.message === 'string'
      ? parsed.message
      : null;
  } catch {
    return null;
  }
};

const redactProviderMessage = (value, apiKey) => {
  if (typeof value !== 'string') return '';
  let message = value;
  if (apiKey) message = message.replaceAll(apiKey, '[redacted]');
  return message
    .replace(/([?&]key=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
};

const createDraftGeneratorService = ({
  getConfiguration = readConfiguration,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
  sleep = (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)),
  random = Math.random,
  logger = console,
} = {}) => {
  const createFallback = (context, configuration, code, message, model = configuration.model) => {
    const reason = {
      code,
      message: redactProviderMessage(message, configuration.apiKey) || code,
    };
    logger.warn?.(
      `[followup-draft] Gemini fallback: ${reason.code}; model=${model}; ${reason.message}`,
    );
    return {
      ...buildContextualFallback(context),
      fallbackReason: reason,
    };
  };

  const getDraftGeneratorStatus = async () => {
    const configuration = getConfiguration();
    return {
      available: Boolean(configuration.apiKey),
      provider: configuration.apiKey ? 'gemini' : null,
      model: configuration.apiKey ? configuration.model : null,
      reason: configuration.apiKey ? null : 'provider_not_configured',
      fallbackAvailable: true,
    };
  };

  const generateDraft = async (context) => {
    const purpose = normalizePurpose(context);
    const tone = tones.has(context.tone) ? context.tone : 'friendly';
    const normalizedContext = { ...context, purpose, tone };
    if (!purposes.has(purpose)) {
      return {
        status: 'failed',
        available: false,
        code: 'unsupported_draft_context',
      };
    }
    const configuration = getConfiguration();
    if (!configuration.apiKey) {
      return {
        ...buildContextualFallback(normalizedContext),
        fallbackReason: {
          code: 'provider_not_configured',
          message: 'GEMINI_API_KEY is not configured.',
        },
      };
    }
    if (typeof fetchImpl !== 'function') {
      return createFallback(
        normalizedContext,
        configuration,
        'fetch_unavailable',
        'The server fetch implementation is unavailable.',
      );
    }

    const models = [configuration.model, ...fallbackGeminiModels]
      .filter((model, index, availableModels) => (
        typeof model === 'string'
        && model.trim()
        && availableModels.indexOf(model) === index
      ));
    const requestBody = JSON.stringify({
      systemInstruction: {
        parts: [{
          text: 'Tulis isi pesan berdasarkan instruksi generik saja. Data anggota ditambahkan secara lokal dan tidak dikirim ke model.',
        }],
      },
      contents: [{
        role: 'user',
        parts: [{ text: buildPrompt(purpose, tone) }],
      }],
      generationConfig: {
        temperature: 0.9,
        topP: 0.95,
        maxOutputTokens: 180,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: { message: { type: 'STRING' } },
          required: ['message'],
          propertyOrdering: ['message'],
        },
      },
    });
    let lastTransientFailure = null;

    for (const model of models) {
      let tryNextModel = false;
      for (let attempt = 0; attempt <= maxGeminiRetries; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        let response;
        let payload;
        try {
          response = await fetchImpl(
            `${geminiApiUrl}/${model}:generateContent`,
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-goog-api-key': configuration.apiKey,
              },
              body: requestBody,
              signal: controller.signal,
            },
          );
          try {
            payload = await response.json();
          } catch {
            payload = null;
          }
        } catch {
          const timedOut = controller.signal.aborted;
          return createFallback(
            normalizedContext,
            configuration,
            timedOut ? 'request_timeout' : 'network_error',
            timedOut
              ? `Gemini request timed out after ${timeoutMs} ms.`
              : 'Gemini request failed before a response was received.',
            model,
          );
        } finally {
          clearTimeout(timeout);
        }

        if (!response.ok) {
          const providerStatus = typeof payload?.error?.status === 'string'
            ? ` (${payload.error.status})`
            : '';
          const providerMessage = redactProviderMessage(
            payload?.error?.message,
            configuration.apiKey,
          );
          const code = `http_${response.status}`;
          const message = `Gemini returned HTTP ${response.status}${providerStatus}${providerMessage
            ? `: ${providerMessage}`
            : '.'}`;

          if (transientGeminiStatuses.has(response.status)) {
            lastTransientFailure = { code, message, model };
            if (attempt < maxGeminiRetries) {
              const delayMs = Math.min(1200, 600 + Math.floor(random() * 601));
              await sleep(delayMs);
              continue;
            }
            tryNextModel = true;
            break;
          }
          return createFallback(normalizedContext, configuration, code, message, model);
        }

        if (!payload) {
          return createFallback(
            normalizedContext,
            configuration,
            'invalid_json_response',
            'Gemini returned an unreadable JSON response.',
            model,
          );
        }

        const message = extractGeminiMessage(payload);
        if (!message) {
          const blockReason = payload?.promptFeedback?.blockReason
            || payload?.candidates?.[0]?.finishReason;
          return createFallback(
            normalizedContext,
            configuration,
            'empty_candidate',
            blockReason
              ? `Gemini returned no message (${blockReason}).`
              : 'Gemini returned no usable message content.',
            model,
          );
        }
        if (!isValidDraft(message)) {
          return createFallback(
            normalizedContext,
            configuration,
            'draft_rejected',
            'Gemini returned a message that failed content validation.',
            model,
          );
        }

        const customerName = safeContextValue(context.customerName);
        const greeting = customerName
          ? `Halo, ${customerName.split(' ')[0]}.`
          : 'Halo, Kak.';
        const contextualDraft = `${greeting} ${message.trim()} ${buildContextSentence(normalizedContext)}`;
        if (!isValidContextualDraft(contextualDraft)) {
          return createFallback(
            normalizedContext,
            configuration,
            'contextual_draft_rejected',
            'The generated message failed contextual validation.',
            model,
          );
        }
        if (contextualDraft.trim() === context.previousDraft?.trim()) {
          return createFallback(
            normalizedContext,
            configuration,
            'duplicate_draft',
            'Gemini returned the same draft as before.',
            model,
          );
        }

        return {
          status: 'generated',
          available: true,
          draft: contextualDraft,
          provider: 'gemini',
          model,
          promptVersion,
        };
      }

      if (!tryNextModel) break;
    }

    return createFallback(
      normalizedContext,
      configuration,
      lastTransientFailure?.code || 'provider_unavailable',
      lastTransientFailure?.message || 'All configured Gemini models are unavailable.',
      lastTransientFailure?.model,
    );
  };

  return {
    generateReminderDraft: generateDraft,
    generateFollowupDraft: generateDraft,
    getDraftGeneratorStatus,
  };
};

const DraftGeneratorService = createDraftGeneratorService();

export {
  buildContextualFallback,
  createDraftGeneratorService,
  readConfiguration,
  isValidContextualDraft,
  isValidDraft,
  localTemplateVersion,
  promptVersion,
};
export default DraftGeneratorService;
