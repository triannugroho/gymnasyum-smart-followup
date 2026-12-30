import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveLocationScope } from './location-scope.js';

const makeRequest = ({ header, query, user } = {}) => ({
  get: (name) => (name === 'x-gym-location-id' ? header : undefined),
  query: query || {},
  user: user || {
    gym_location_id: 'a1111111-1111-4111-8111-111111111111',
    gym_location_status: 'active',
  },
});

test('SPV scope defaults to the account branch and resolves it dynamically', async () => {
  const req = makeRequest();
  let queryValues;
  const result = await resolveLocationScope(req, async (_sql, values) => {
    queryValues = values;
    return {
      rows: [{
        id: values[0],
        name: 'Gymnasyum Bintaro',
        status: 'active',
      }],
    };
  });

  assert.equal(result.location.id, req.user.gym_location_id);
  assert.deepEqual(queryValues, [req.user.gym_location_id]);
});

test('SPV scope accepts any active branch selected by the user', async () => {
  const selectedLocationId = 'b2222222-2222-4222-8222-222222222222';
  const req = makeRequest({ header: selectedLocationId });
  let queriedValues;
  const result = await resolveLocationScope(req, async (_sql, values) => {
    queriedValues = values;
    return {
      rows: [{
        id: selectedLocationId,
        name: 'New active branch',
        status: 'active',
      }],
    };
  });

  assert.deepEqual(queriedValues, [selectedLocationId]);
  assert.equal(result.location.id, selectedLocationId);
});

test('SPV scope rejects conflicting header and query branches', async () => {
  let queryCalled = false;
  const result = await resolveLocationScope(
    makeRequest({
      header: 'b2222222-2222-4222-8222-222222222222',
      query: { location_id: 'c3333333-3333-4333-8333-333333333333' },
    }),
    async () => {
      queryCalled = true;
      return { rows: [] };
    },
  );

  assert.equal(queryCalled, false);
  assert.equal(result.status, 400);
});
