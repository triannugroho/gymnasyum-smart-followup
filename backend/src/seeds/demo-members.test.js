import assert from 'node:assert/strict';
import test from 'node:test';
import { demoMembers } from './demo-members.js';

test('demo members provide the required unique branch account fixtures', () => {
  const counts = demoMembers.reduce((result, member) => {
    result[member.location] = (result[member.location] || 0) + 1;
    return result;
  }, {});

  assert.deepEqual(counts, {
    Bintaro: 12,
    Kemang: 10,
    Galaxy: 11,
  });
  assert.equal(new Set(demoMembers.map(({ email }) => email.toLowerCase())).size, 33);
  assert.equal(new Set(demoMembers.map(({ phone }) => phone)).size, 33);
});

test('demo members cover varied membership periods and follow-up states', () => {
  assert.ok(demoMembers.some(({ endDays }) => endDays > 7));
  assert.ok(demoMembers.some(({ endDays }) => endDays > 0 && endDays <= 7));
  assert.ok(demoMembers.some(({ endDays }) => endDays < 0));

  const followupStates = new Set(
    demoMembers.map(({ followupState }) => followupState).filter(Boolean),
  );
  assert.deepEqual(followupStates, new Set(['pending', 'sent', 'completed']));
});
