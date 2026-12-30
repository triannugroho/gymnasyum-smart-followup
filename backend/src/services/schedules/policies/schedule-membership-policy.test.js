import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMemberScheduleLimits } from './schedule-membership-policy.js';

const now = new Date('2026-12-30T00:00:00Z');
const schedule = {
  id: 'existing-schedule',
  startsAt: new Date('2026-12-31T09:00:00Z'),
  endsAt: new Date('2026-12-31T10:00:00Z'),
};

test('schedule intervals may touch but may not overlap', () => {
  const adjacent = evaluateMemberScheduleLimits({
    startsAt: '2026-12-31T10:00:00Z',
    endsAt: '2026-12-31T11:00:00Z',
    sessionQuota: null,
    completedSessions: 0,
    scheduledSessions: [schedule],
    now,
  });
  const overlapping = evaluateMemberScheduleLimits({
    startsAt: '2026-12-31T09:30:00Z',
    endsAt: '2026-12-31T10:30:00Z',
    sessionQuota: null,
    completedSessions: 0,
    scheduledSessions: [schedule],
    now,
  });

  assert.equal(adjacent.timeConflict, false);
  assert.equal(overlapping.timeConflict, true);
});

test('future bookings cannot exceed remaining sessions; null quota is unlimited', () => {
  const withinQuota = evaluateMemberScheduleLimits({
    startsAt: '2027-01-02T09:00:00Z',
    endsAt: '2027-01-02T10:00:00Z',
    sessionQuota: 4,
    completedSessions: 2,
    scheduledSessions: [schedule],
    now,
  });
  const overQuota = evaluateMemberScheduleLimits({
    startsAt: '2027-01-02T09:00:00Z',
    endsAt: '2027-01-02T10:00:00Z',
    sessionQuota: 3,
    completedSessions: 2,
    scheduledSessions: [schedule],
    now,
  });
  const unlimited = evaluateMemberScheduleLimits({
    startsAt: '2027-01-02T09:00:00Z',
    endsAt: '2027-01-02T10:00:00Z',
    sessionQuota: null,
    completedSessions: 100,
    scheduledSessions: [schedule],
    now,
  });

  assert.equal(withinQuota.quotaExceeded, false);
  assert.equal(overQuota.quotaExceeded, true);
  assert.equal(unlimited.quotaExceeded, false);
});

test('an ineligible existing booking still blocks an overlapping time', () => {
  const result = evaluateMemberScheduleLimits({
    startsAt: '2026-12-31T09:30:00Z',
    endsAt: '2026-12-31T10:30:00Z',
    sessionQuota: 1,
    completedSessions: 0,
    scheduledSessions: [{
      ...schedule,
      countsTowardQuota: false,
    }],
    now,
  });

  assert.equal(result.timeConflict, true);
  assert.equal(result.quotaExceeded, false);
});
