import assert from 'node:assert/strict';
import test from 'node:test';
import { getFollowupSendPolicyError } from './followup-send-policy.js';

const validAction = {
  followup: {
    gym_location_id: 'branch-1',
    customer_status: 'active',
    status: 'pending',
    assigned_to: 'spv-1',
    customer_id: 'customer-1',
  },
  actorId: 'spv-1',
  actorRole: 'spv',
  actorLocationId: 'branch-1',
  pic: null,
  membership: {
    status: 'active',
    contact_permission: false,
  },
  recommendations: [],
};

test('allows SPV follow-up when contact permission is false', () => {
  assert.equal(getFollowupSendPolicyError(validAction), '');
});

test('keeps SPV follow-up actions scoped to the assigned branch', () => {
  assert.equal(
    getFollowupSendPolicyError({
      ...validAction,
      actorLocationId: 'branch-2',
    }),
    'forbidden',
  );
});

test('allows follow-up confirmation after 18:00 WIB and without a send cooldown', () => {
  assert.equal(
    getFollowupSendPolicyError({
      ...validAction,
      now: new Date('2026-12-17T11:42:00.000Z'),
      lastConfirmedSendAt: new Date('2026-12-17T11:40:00.000Z'),
    }),
    '',
  );
});
