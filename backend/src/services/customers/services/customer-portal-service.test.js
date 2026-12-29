import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCustomerPortalService,
  CustomerPortalError,
} from './customer-portal-service.js';
import { createMembershipRequestSchema } from '../validator/schema.js';

const customerUser = { id: 'user-1', role: 'customer' };
const spvUser = { id: 'spv-1', role: 'spv' };

test('membership request validation requires a trainer UUID', () => {
  const selection = {
    location_id: '550e8400-e29b-41d4-a716-446655440000',
    package_id: '550e8400-e29b-41d4-a716-446655440001',
  };

  assert.ok(createMembershipRequestSchema.validate(selection).error);
  assert.equal(
    createMembershipRequestSchema.validate({
      ...selection,
      trainer_id: '550e8400-e29b-41d4-a716-446655440002',
    }).error,
    undefined,
  );
});

const createRepository = (overrides = {}) => ({
  findPortalCustomerByUserId: async () => ({ id: 'customer-1' }),
  findMembershipOptionsByLocationId: async () => ({
    locationId: 'location-1',
    locationName: 'Gymnasium Bintaro',
    packages: [{ id: 'package-1', name: 'Paket 8 Sesi' }],
    trainers: [{ id: 'trainer-1', name: 'Andi Wibowo', specialization: 'Strength training' }],
  }),
  createMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'pending' },
  }),
  findPendingMembershipRequestsByLocationId: async () => [],
  completeMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'completed' },
  }),
  cancelMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'cancelled' },
  }),
  ...overrides,
});

test('customer membership catalog requires a linked customer account', async () => {
  const repository = createRepository({
    findPortalCustomerByUserId: async () => null,
  });
  const service = createCustomerPortalService({ repository });

  await assert.rejects(
    service.getMembershipOptions(customerUser, 'location-1'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 404,
  );
});

test('customer membership catalog returns only the selected branch options', async () => {
  let queriedLocation;
  const service = createCustomerPortalService({
    repository: createRepository({
      findMembershipOptionsByLocationId: async (locationId) => {
        queriedLocation = locationId;
        return {
          locationId,
          locationName: 'Gymnasium Kemang',
          packages: [{ id: 'package-2', name: 'Paket 12 Sesi' }],
          trainers: [{ id: 'trainer-2', name: 'Rani Putri', specialization: 'Mobility' }],
        };
      },
    }),
  });

  const options = await service.getMembershipOptions(customerUser, 'location-2');

  assert.equal(queriedLocation, 'location-2');
  assert.equal(options.locationName, 'Gymnasium Kemang');
  assert.deepEqual(options.packages, [
    { id: 'package-2', name: 'Paket 12 Sesi' },
  ]);
  assert.deepEqual(options.trainers, [
    { id: 'trainer-2', name: 'Rani Putri', specialization: 'Mobility' },
  ]);
});

test('customer membership requests use the authenticated customer and chosen options', async () => {
  let received;
  const repository = createRepository({
    createMembershipRequest: async (request) => {
      received = request;
      return { request: { id: 'request-1', status: 'pending' } };
    },
  });
  const service = createCustomerPortalService({ repository });

  const result = await service.createMembershipRequest(customerUser, {
    locationId: 'location-1',
    packageId: 'package-1',
    trainerId: 'trainer-1',
  });

  assert.deepEqual(received, {
    userId: 'user-1',
    locationId: 'location-1',
    packageId: 'package-1',
    trainerId: 'trainer-1',
  });
  assert.equal(result.status, 'pending');
});

test('customer cannot submit a package that is not active in the selected branch', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      createMembershipRequest: async () => ({ invalidOption: true }),
    }),
  });

  await assert.rejects(
    service.createMembershipRequest(customerUser, {
      locationId: 'location-2',
      packageId: 'package-1',
      trainerId: 'trainer-1',
    }),
    (error) => error instanceof CustomerPortalError && error.statusCode === 400,
  );
});

test('a customer can have only one pending membership request', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      createMembershipRequest: async () => ({ pendingRequestExists: true }),
    }),
  });

  await assert.rejects(
    service.createMembershipRequest(customerUser, {
      locationId: 'location-1',
      packageId: 'package-1',
      trainerId: 'trainer-1',
    }),
    (error) => error instanceof CustomerPortalError && error.statusCode === 409,
  );
});

test('customer can cancel a pending request for their linked customer profile', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      cancelMembershipRequest: async (customerId, requestId) => {
        received = { customerId, requestId };
        return {
          request: { id: requestId, status: 'cancelled' },
        };
      },
    }),
  });

  const result = await service.cancelMembershipRequest(customerUser, 'request-1');

  assert.deepEqual(received, {
    customerId: 'customer-1',
    requestId: 'request-1',
  });
  assert.equal(result.status, 'cancelled');
});

test('customer cannot cancel a completed, missing, or another customer request', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      cancelMembershipRequest: async () => ({ notFound: true }),
    }),
  });

  await assert.rejects(
    service.cancelMembershipRequest(customerUser, 'request-2'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 404,
  );
});

test('only customer-role users may cancel membership requests', async () => {
  const service = createCustomerPortalService({
    repository: createRepository(),
  });

  await assert.rejects(
    service.cancelMembershipRequest(spvUser, 'request-1'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
});

test('SPV membership request queue is limited to the assigned branch', async () => {
  let queriedLocation;
  const service = createCustomerPortalService({
    repository: createRepository({
      findPendingMembershipRequestsByLocationId: async (locationId) => {
        queriedLocation = locationId;
        return [{ id: 'request-1', locationId }];
      },
    }),
  });

  const result = await service.getMembershipRequests(spvUser, 'location-2');

  assert.equal(queriedLocation, 'location-2');
  assert.deepEqual(result, [{ id: 'request-1', locationId: 'location-2' }]);
});

test('SPV cannot complete a request outside its assigned branch', async () => {
  let completed;
  const service = createCustomerPortalService({
    repository: createRepository({
      completeMembershipRequest: async (id, locationId) => {
        completed = { id, locationId };
        return { notFound: true };
      },
    }),
  });

  await assert.rejects(
    service.completeMembershipRequest(spvUser, 'request-1', 'location-2'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 404,
  );
  assert.deepEqual(completed, { id: 'request-1', locationId: 'location-2' });
});

test('membership request endpoints reject unrelated roles', async () => {
  const service = createCustomerPortalService({
    repository: createRepository(),
  });

  await assert.rejects(
    service.createMembershipRequest({ id: 'admin-1', role: 'admin' }, {
      locationId: 'location-1',
      packageId: 'package-1',
      trainerId: 'trainer-1',
    }),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
});

test('customer dashboard includes the latest membership request status', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      findPortalDashboardByUserId: async () => ({
        activeMembershipCount: 0,
        upcomingScheduleCount: 0,
        totalVisits: 0,
        lastVisitAt: null,
        membershipRequest: {
          id: 'request-1',
          status: 'pending',
          locationId: 'location-1',
          locationName: 'Gymnasium Bintaro',
          packageId: 'package-1',
          packageName: 'Paket 8 Sesi',
          trainerId: 'trainer-1',
          trainerName: 'Andi Wibowo',
          trainerSpecialization: 'Strength training',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      }),
    }),
  });

  const dashboard = await service.getDashboard(customerUser.id);

  assert.equal(dashboard.membershipRequest.status, 'pending');
  assert.equal(dashboard.membershipRequest.locationName, 'Gymnasium Bintaro');
  assert.equal(dashboard.membershipRequest.packageName, 'Paket 8 Sesi');
  assert.equal(dashboard.membershipRequest.trainerName, 'Andi Wibowo');
  assert.equal(
    dashboard.membershipRequest.trainerSpecialization,
    'Strength training',
  );
});
