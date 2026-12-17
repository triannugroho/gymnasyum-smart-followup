import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDraftGeneratorService,
  readConfiguration,
} from './draft-generator-service.js';

const purposes = [
  'promo',
  'membership_reminder',
  'session_followup',
  'reactivation',
];
const tones = ['friendly', 'formal', 'persuasive', 'concise'];

test('defaults to the configured 3.5 Flash Lite model', () => {
  const configuration = readConfiguration({});
  assert.equal(configuration.model, 'gemini-3.5-flash-lite');
  assert.equal(configuration.provider, '');
});

test('local fallback varies across purpose and tone and changes on regeneration', async () => {
  const service = createDraftGeneratorService({
    getConfiguration: () => ({ apiKey: '' }),
  });
  const purposeToneDrafts = new Set();

  for (const purpose of purposes) {
    for (const tone of tones) {
      const context = {
        purpose,
        tone,
        customerName: 'Raka Pratama',
        membershipPackage: 'Strength Club',
        membershipClass: 'Personal Training',
        membershipEnd: '2027-06-30',
        lastVisit: '2026-02-01T04:00:00.000Z',
        locationName: 'Gymnasium Bintaro',
      };
      const first = await service.generateFollowupDraft({
        ...context,
        variation: 0,
      });
      const regenerated = await service.generateFollowupDraft({
        ...context,
        variation: 1,
        previousDraft: first.draft,
      });

      assert.equal(first.status, 'generated');
      assert.equal(first.provider, 'local_template');
      assert.match(first.draft, /Raka/);
      assert.match(first.draft, /Strength Club/);
      assert.notEqual(regenerated.draft, first.draft, `${purpose}/${tone}`);
      purposeToneDrafts.add(first.draft);
    }
  }
  assert.equal(purposeToneDrafts.size, purposes.length * tones.length);
});

test('Gemini receives generic purpose and tone only, then localizes member context', async () => {
  let requestUrl = '';
  let requestBody = '';
  let requestOptions;
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-3.5-flash-lite',
    }),
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestBody = options.body;
      requestOptions = options;
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({
                message: 'Kami siap membantu Anda membahas rencana latihan berikutnya.',
              }) }],
            },
          }],
        }),
      };
    },
  });

  const result = await service.generateFollowupDraft({
    purpose: 'session_followup',
    tone: 'formal',
    customerName: 'Raka Pratama',
    membershipPackage: 'Strength Club',
    locationName: 'Gymnasium Bintaro',
    phone: '6281234567890',
    email: 'raka@example.test',
  });

  assert.equal(result.status, 'generated');
  assert.equal(result.provider, 'gemini');
  assert.match(requestUrl, /models\/gemini-3\.5-flash-lite:generateContent/);
  assert.doesNotMatch(requestUrl, /key=/i);
  assert.equal(requestOptions.headers['x-goog-api-key'], 'test-key-not-a-secret');
  const generationConfig = JSON.parse(requestBody).generationConfig;
  assert.equal('frequencyPenalty' in generationConfig, false);
  assert.equal('presencePenalty' in generationConfig, false);
  assert.match(result.draft, /Raka/);
  assert.match(result.draft, /Strength Club/);
  assert.doesNotMatch(requestBody, /Raka Pratama|6281234567890|raka@example\.test/);
});

test('retries transient errors twice per model before trying free-tier fallbacks', async () => {
  const requestedModels = [];
  const retryDelays = [];
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-3.5-flash-lite',
    }),
    random: () => 0.5,
    sleep: async (delayMs) => retryDelays.push(delayMs),
    logger: { warn: () => {} },
    fetchImpl: async (url) => {
      const model = url.split('/models/')[1].split(':')[0];
      requestedModels.push(model);
      if (model === 'gemini-3.5-flash-lite') {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            error: { status: 'RESOURCE_EXHAUSTED', message: 'Temporary quota pressure.' },
          }),
        };
      }
      if (model === 'gemini-2.5-flash-lite') {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            error: { status: 'UNAVAILABLE', message: 'High demand.' },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({
                message: 'Kami siap membantu Anda membahas pilihan latihan yang sesuai.',
              }) }],
            },
          }],
        }),
      };
    },
  });

  const result = await service.generateFollowupDraft({
    purpose: 'session_followup',
    tone: 'friendly',
  });

  assert.equal(result.status, 'generated');
  assert.equal(result.provider, 'gemini');
  assert.equal(result.model, 'gemini-3.8-flash');
  assert.deepEqual(requestedModels, [
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-3.8-flash',
  ]);
  assert.deepEqual(retryDelays, [900, 900, 900, 900]);
});

test('uses the local template only after retrying every configured model', async () => {
  const attempts = new Map();
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-3.5-flash-lite',
    }),
    random: () => 0,
    sleep: async () => {},
    logger: { warn: () => {} },
    fetchImpl: async (url) => {
      const model = url.split('/models/')[1].split(':')[0];
      attempts.set(model, (attempts.get(model) || 0) + 1);
      return {
        ok: false,
        status: 503,
        json: async () => ({
          error: { status: 'UNAVAILABLE', message: 'High demand.' },
        }),
      };
    },
  });

  const result = await service.generateFollowupDraft({
    purpose: 'membership_reminder',
    tone: 'formal',
  });

  assert.equal(result.provider, 'local_template');
  assert.equal(result.fallbackReason.code, 'http_503');
  assert.deepEqual([...attempts.entries()], [
    ['gemini-3.5-flash-lite', 3],
    ['gemini-2.5-flash-lite', 3],
    ['gemini-3.8-flash', 3],
  ]);
});

test('Gemini failures use a contextual local fallback', async () => {
  const warnings = [];
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-3.5-flash-lite',
    }),
    fetchImpl: async () => {
      throw new Error('simulated provider failure');
    },
    logger: { warn: (message) => warnings.push(message) },
  });

  const result = await service.generateFollowupDraft({
    purpose: 'reactivation',
    tone: 'persuasive',
    variation: 2,
    customerName: 'Salsa Putri',
    locationName: 'Gymnasium Kemang',
  });

  assert.equal(result.status, 'generated');
  assert.equal(result.provider, 'local_template');
  assert.equal(result.fallbackReason.code, 'network_error');
  assert.match(result.draft, /Salsa/);
  assert.match(result.draft, /Gymnasium Kemang/);
  assert.match(warnings[0], /network_error/);
});

test('Gemini HTTP errors return a safe reason and never log the API key', async () => {
  const apiKey = 'test-key-not-a-secret';
  const warnings = [];
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey,
      model: 'gemini-3.5-flash-lite',
    }),
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        error: {
          status: 'UNAUTHENTICATED',
          message: `Invalid API key ${apiKey}`,
        },
      }),
    }),
    logger: { warn: (message) => warnings.push(message) },
  });

  const result = await service.generateFollowupDraft({
    purpose: 'promo',
    tone: 'friendly',
    customerName: 'Nadia Kusuma',
  });

  assert.equal(result.provider, 'local_template');
  assert.equal(result.fallbackReason.code, 'http_401');
  assert.match(result.fallbackReason.message, /UNAUTHENTICATED/);
  assert.doesNotMatch(result.fallbackReason.message, new RegExp(apiKey));
  assert.doesNotMatch(warnings.join('\n'), new RegExp(apiKey));
});
