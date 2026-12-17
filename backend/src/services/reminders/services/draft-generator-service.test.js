import assert from 'node:assert/strict';
import test from 'node:test';
import { createDraftGeneratorService } from './draft-generator-service.js';

const purposes = [
  'promo',
  'membership_reminder',
  'session_followup',
  'reactivation',
];
const tones = ['friendly', 'formal', 'persuasive', 'concise'];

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
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-2.5-flash',
    }),
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestBody = options.body;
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
  assert.match(requestUrl, /models\/gemini-2\.5-flash:generateContent/);
  assert.match(result.draft, /Raka/);
  assert.match(result.draft, /Strength Club/);
  assert.doesNotMatch(requestBody, /Raka Pratama|6281234567890|raka@example\.test/);
});

test('Gemini failures use a contextual local fallback', async () => {
  const service = createDraftGeneratorService({
    getConfiguration: () => ({
      apiKey: 'test-key-not-a-secret',
      model: 'gemini-2.5-flash',
    }),
    fetchImpl: async () => {
      throw new Error('simulated provider failure');
    },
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
  assert.match(result.draft, /Salsa/);
  assert.match(result.draft, /Gymnasium Kemang/);
});
