import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createScheduleSchema,
  updateScheduleSchema,
} from './schema.js';

const scheduleTimes = {
  starts_at: '2027-01-01T09:00:00.000Z',
  ends_at: '2027-01-01T10:00:00.000Z',
};

test('schedule updates may retain their existing category and participants', () => {
  const result = updateScheduleSchema.validate({
    type: 'personal_training',
    trainer_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    ...scheduleTimes,
  });

  assert.equal(result.error, undefined);
  assert.equal(Object.hasOwn(result.value, 'member_ids'), false);
});

test('new personal training schedules still require a participant', () => {
  const result = createScheduleSchema.validate({
    type: 'personal_training',
    package_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    trainer_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    ...scheduleTimes,
  });

  assert.ok(result.error);
});

test('schedule capacity defaults by activity type', () => {
  const groupClass = createScheduleSchema.validate({
    type: 'group_class',
    class_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    trainer_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    ...scheduleTimes,
  });
  const personalTraining = createScheduleSchema.validate({
    type: 'personal_training',
    package_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    trainer_id: 'a95046e2-b33f-4dbd-af67-e6afca1e39d1',
    member_ids: ['a95046e2-b33f-4dbd-af67-e6afca1e39d1'],
    ...scheduleTimes,
  });

  assert.equal(groupClass.value.capacity, 12);
  assert.equal(personalTraining.value.capacity, 1);
});
