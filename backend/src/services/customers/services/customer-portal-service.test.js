import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCustomerPortalService,
  CustomerPortalError,
} from './customer-portal-service.js';
import {
  createMembershipRequestSchema,
  membershipContactPermissionSchema,
  scheduleBookingSchema,
  scheduleIdSchema,
} from '../validator/schema.js';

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
  assert.ok(createMembershipRequestSchema.validate({
    ...selection,
    trainer_id: '550e8400-e29b-41d4-a716-446655440002',
    request_mode: 'replace',
  }).error);
  assert.equal(createMembershipRequestSchema.validate({
    ...selection,
    trainer_id: '550e8400-e29b-41d4-a716-446655440002',
    request_mode: 'replace',
    membership_id: '550e8400-e29b-41d4-a716-446655440003',
  }).error, undefined);
});

test('membership request validation accepts class replacement targets', () => {
  const result = createMembershipRequestSchema.validate({
    location_id: '550e8400-e29b-41d4-a716-446655440000',
    trainer_id: '550e8400-e29b-41d4-a716-446655440002',
    request_mode: 'replace',
    membership_id: '550e8400-e29b-41d4-a716-446655440003',
    target_class_id: '550e8400-e29b-41d4-a716-446655440004',
    target_schedule_id: '550e8400-e29b-41d4-a716-446655440005',
  });

  assert.equal(result.error, undefined);
});

test('contact permission validation accepts only a required boolean', () => {
  assert.equal(
    membershipContactPermissionSchema.validate({
      contact_permission: false,
    }).error,
    undefined,
  );
  assert.ok(
    membershipContactPermissionSchema.validate({
      contact_permission: 'true',
    }).error,
  );
  assert.ok(membershipContactPermissionSchema.validate({}).error);
});

test('schedule booking validation requires a schedule UUID', () => {
  assert.ok(scheduleIdSchema.validate({ id: 'not-a-uuid' }).error);
  assert.equal(
    scheduleIdSchema.validate({
      id: '550e8400-e29b-41d4-a716-446655440000',
    }).error,
    undefined,
  );
  assert.equal(scheduleBookingSchema.validate({
    membership_id: '550e8400-e29b-41d4-a716-446655440003',
  }).error, undefined);
  assert.equal(scheduleBookingSchema.validate({}).error, undefined);
});

const createRepository = (overrides = {}) => ({
  findPortalCustomerByUserId: async () => ({ id: 'customer-1' }),
  findPortalMembershipsByUserId: async () => [],
  updatePortalMembershipContactPermission: async ({
    membershipId,
    contactPermission,
  }) => ({
    id: membershipId,
    contactPermission,
  }),
  findMembershipOptionsByLocationId: async () => ({
    locationId: 'location-1',
    locationName: 'Gymnasyum Bintaro',
    packages: [{ id: 'package-1', name: 'Paket 8 Sesi' }],
    trainers: [{ id: 'trainer-1', name: 'Andi Wibowo', specialization: 'Strength training' }],
  }),
  createMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'pending' },
  }),
  findPendingMembershipRequestsByLocationId: async () => [],
  processMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'approved', membershipId: 'membership-1' },
  }),
  cancelMembershipRequest: async () => ({
    request: { id: 'request-1', status: 'cancelled' },
  }),
  findAvailablePortalSchedulesByUserId: async () => [],
  bookPortalSchedule: async () => ({ booked: true }),
  cancelPortalSchedule: async () => ({ cancelled: true }),
  ...overrides,
});

test('customer schedule booking uses the authenticated customer and reports success', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      bookPortalSchedule: async (...args) => {
        received = args;
        return { booked: true };
      },
    }),
  });

  const result = await service.bookSchedule(
    customerUser,
    'schedule-1',
    'membership-1',
  );

  assert.deepEqual(received, [customerUser.id, 'schedule-1', 'membership-1']);
  assert.deepEqual(result, {
    booked: true,
    createdNewMembership: false,
  });
});

test('class take lets the backend auto-create a one-session membership when quota is full', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      bookPortalSchedule: async (...args) => {
        received = args;
        return { booked: true, createdNewMembership: true };
      },
    }),
  });

  const result = await service.bookSchedule(
    customerUser,
    'schedule-1',
  );

  assert.deepEqual(received, [customerUser.id, 'schedule-1', undefined]);
  assert.deepEqual(result, {
    booked: true,
    createdNewMembership: true,
  });
});

test('customer dashboard serializes multiple active memberships independently', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      findPortalMembershipsByUserId: async () => [
        {
          id: 'group-membership',
          packageId: 'group-package',
          packageName: 'Group Class Regular 12 sesi',
          usageType: 'group_class',
          locationId: 'branch-1',
          locationName: 'Gymnasyum Bintaro',
          status: 'active',
          isCurrent: true,
          sessionQuota: 12,
          usedSessions: 1,
        },
        {
          id: 'pt-membership',
          packageId: 'pt-package',
          packageName: 'Personal Training 8 sesi',
          usageType: 'personal_training',
          locationId: 'branch-1',
          locationName: 'Gymnasyum Bintaro',
          status: 'active',
          isCurrent: true,
          sessionQuota: 8,
          usedSessions: 3,
        },
      ],
    }),
  });

  const memberships = await service.getMemberships(customerUser.id);

  assert.equal(memberships.length, 2);
  assert.deepEqual(
    memberships.map(({ id, remainingSessions, locationId }) => ({
      id,
      remainingSessions,
      locationId,
    })),
    [
      { id: 'group-membership', remainingSessions: 11, locationId: 'branch-1' },
      { id: 'pt-membership', remainingSessions: 5, locationId: 'branch-1' },
    ],
  );
});

test('schedule booking rejects invalid membership and non-customer roles', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      bookPortalSchedule: async () => ({ invalidMembership: true }),
    }),
  });

  await assert.rejects(
    service.bookSchedule(customerUser, 'schedule-1'),
    (error) => error instanceof CustomerPortalError
      && error.statusCode === 409
      && /membership aktif/.test(error.message),
  );
  await assert.rejects(
    service.bookSchedule(spvUser, 'schedule-1'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
});

test('schedule booking rejects full SPV slots', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      bookPortalSchedule: async () => ({ capacityExceeded: true }),
    }),
  });

  await assert.rejects(
    service.bookSchedule(customerUser, 'schedule-1'),
    (error) => error instanceof CustomerPortalError
      && error.statusCode === 409
      && /Kapasitas jadwal/.test(error.message),
  );
});

test('customer can cancel their own upcoming class schedule', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      cancelPortalSchedule: async (...args) => {
        received = args;
        return { cancelled: true };
      },
    }),
  });

  const result = await service.cancelSchedule(customerUser, 'schedule-1');

  assert.deepEqual(received, [customerUser.id, 'schedule-1']);
  assert.deepEqual(result, { cancelled: true });
});

test('customer membership response includes contact permission for active memberships', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      findPortalMembershipsByUserId: async () => [{
        id: 'membership-1',
        packageName: 'Paket 8 Sesi',
        contactPermission: false,
        status: 'active',
        isCurrent: true,
      }],
    }),
  });

  const memberships = await service.getMemberships(customerUser.id);

  assert.equal(memberships[0].contactPermission, false);
});

test('customer membership response calculates remaining quota from attendance usage', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      findPortalMembershipsByUserId: async () => [
        {
          id: 'membership-with-sessions-left',
          sessionQuota: 12,
          usedSessions: 5,
          isCurrent: true,
        },
        {
          id: 'membership-at-zero',
          sessionQuota: 8,
          usedSessions: 10,
          isCurrent: true,
        },
        {
          id: 'membership-unlimited',
          sessionQuota: null,
          usedSessions: 0,
          isCurrent: true,
        },
      ],
    }),
  });

  const memberships = await service.getMemberships(customerUser.id);

  assert.deepEqual(
    memberships.map(({ remainingSessions }) => remainingSessions),
    [7, 0, null],
  );
});

test('customer can change contact permission only for their active membership', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      updatePortalMembershipContactPermission: async (selection) => {
        received = selection;
        return {
          id: selection.membershipId,
          contactPermission: selection.contactPermission,
        };
      },
    }),
  });

  const result = await service.updateMembershipContactPermission(
    customerUser,
    'membership-1',
    true,
  );

  assert.deepEqual(received, {
    userId: customerUser.id,
    membershipId: 'membership-1',
    contactPermission: true,
  });
  assert.deepEqual(result, {
    id: 'membership-1',
    contactPermission: true,
  });
});

test('customers cannot update another customer or inactive membership contact permission', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      updatePortalMembershipContactPermission: async () => null,
    }),
  });

  await assert.rejects(
    service.updateMembershipContactPermission(
      customerUser,
      'membership-other',
      false,
    ),
    (error) => error instanceof CustomerPortalError && error.statusCode === 404,
  );
});

test('only customer-role users may update contact permission', async () => {
  const service = createCustomerPortalService({
    repository: createRepository(),
  });

  await assert.rejects(
    service.updateMembershipContactPermission(spvUser, 'membership-1', true),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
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
          locationName: 'Gymnasyum Kemang',
          packages: [{ id: 'package-2', name: 'Paket 12 Sesi' }],
          trainers: [{ id: 'trainer-2', name: 'Rani Putri', specialization: 'Mobility' }],
        };
      },
    }),
  });

  const options = await service.getMembershipOptions(customerUser, 'location-2');

  assert.equal(queriedLocation, 'location-2');
  assert.equal(options.locationName, 'Gymnasyum Kemang');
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
    requestMode: undefined,
    membershipId: undefined,
    targetClassId: undefined,
    targetScheduleId: undefined,
  });
  assert.equal(result.status, 'pending');
});

test('customer class replacement requests include target class and schedule', async () => {
  let received;
  const repository = createRepository({
    createMembershipRequest: async (request) => {
      received = request;
      return {
        request: {
          id: 'request-class-1',
          status: 'pending',
          targetClassId: request.targetClassId,
          targetScheduleId: request.targetScheduleId,
        },
      };
    },
  });
  const service = createCustomerPortalService({ repository });

  const result = await service.createMembershipRequest(customerUser, {
    locationId: 'location-2',
    trainerId: 'trainer-2',
    requestMode: 'replace',
    membershipId: 'membership-2',
    targetClassId: 'class-1',
    targetScheduleId: 'schedule-1',
  });

  assert.equal(received.targetClassId, 'class-1');
  assert.equal(received.targetScheduleId, 'schedule-1');
  assert.equal(received.requestMode, 'replace');
  assert.equal(received.membershipId, 'membership-2');
  assert.equal(result.status, 'pending');
});

test('customer can replace a membership with a request in another branch', async () => {
  let received;
  const repository = createRepository({
    createMembershipRequest: async (request) => {
      received = request;
      return {
        request: {
          id: 'request-cross-branch',
          status: 'pending',
          targetMembershipId: request.membershipId,
          locationId: request.locationId,
        },
      };
    },
  });
  const service = createCustomerPortalService({ repository });

  const result = await service.createMembershipRequest(customerUser, {
    locationId: 'location-3',
    packageId: 'package-3',
    trainerId: 'trainer-3',
    requestMode: 'replace',
    membershipId: 'membership-galaxy',
  });

  assert.equal(received.locationId, 'location-3');
  assert.equal(received.membershipId, 'membership-galaxy');
  assert.equal(result.locationId, 'location-3');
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

test('a duplicate pending replacement request is rejected', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      createMembershipRequest: async () => ({ duplicatePendingRequest: true }),
    }),
  });

  await assert.rejects(
    service.createMembershipRequest(customerUser, {
      locationId: 'location-1',
      packageId: 'package-1',
      trainerId: 'trainer-1',
      requestMode: 'replace',
      membershipId: 'membership-1',
    }),
    (error) => error instanceof CustomerPortalError && error.statusCode === 409,
  );
});

test('a customer can submit another pending request for a different membership', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      createMembershipRequest: async (request) => ({
        request: {
          id: `request-${request.membershipId}`,
          status: 'pending',
          targetMembershipId: request.membershipId,
        },
      }),
    }),
  });

  const first = await service.createMembershipRequest(customerUser, {
    locationId: 'location-1',
    packageId: 'package-1',
    trainerId: 'trainer-1',
    requestMode: 'replace',
    membershipId: 'membership-1',
  });
  const second = await service.createMembershipRequest(customerUser, {
    locationId: 'location-2',
    packageId: 'package-2',
    trainerId: 'trainer-2',
    requestMode: 'replace',
    membershipId: 'membership-2',
  });

  assert.equal(first.status, 'pending');
  assert.equal(second.status, 'pending');
  assert.notEqual(first.id, second.id);
});

test('an identical package already active in the selected branch is rejected', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      createMembershipRequest: async () => ({ duplicateActivePackage: true }),
    }),
  });

  await assert.rejects(
    service.createMembershipRequest(customerUser, {
      locationId: 'location-1',
      packageId: 'package-1',
      trainerId: 'trainer-1',
    }),
    (error) => error instanceof CustomerPortalError
      && error.statusCode === 409
      && /Paket identik masih aktif/.test(error.message),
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

test('SPV approval activates a request using its user and assigned branch', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      processMembershipRequest: async (...args) => {
        received = args;
        return {
          request: {
            id: 'request-1',
            status: 'approved',
            membershipId: 'membership-1',
          },
        };
      },
    }),
  });

  const result = await service.approveMembershipRequest(
    spvUser,
    'request-1',
    'location-2',
  );

  assert.deepEqual(received, [
    'request-1',
    'location-2',
    'spv-1',
    'approve',
  ]);
  assert.equal(result.status, 'approved');
  assert.equal(result.membershipId, 'membership-1');
});

test('SPV rejection marks a request rejected without creating a membership', async () => {
  let received;
  const service = createCustomerPortalService({
    repository: createRepository({
      processMembershipRequest: async (...args) => {
        received = args;
        return { request: { id: 'request-1', status: 'rejected' } };
      },
    }),
  });

  const result = await service.rejectMembershipRequest(
    spvUser,
    'request-1',
    'location-2',
  );

  assert.deepEqual(received, [
    'request-1',
    'location-2',
    'spv-1',
    'reject',
  ]);
  assert.equal(result.status, 'rejected');
});

test('SPV cannot process a request outside its assigned branch or process it twice', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      processMembershipRequest: async () => ({ notFound: true }),
    }),
  });

  await assert.rejects(
    service.approveMembershipRequest(spvUser, 'request-1', 'location-2'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 404,
  );

  const alreadyProcessedService = createCustomerPortalService({
    repository: createRepository({
      processMembershipRequest: async () => ({ alreadyProcessed: true }),
    }),
  });
  await assert.rejects(
    alreadyProcessedService.rejectMembershipRequest(
      spvUser,
      'request-1',
      'location-2',
    ),
    (error) => error instanceof CustomerPortalError && error.statusCode === 409,
  );
});

test('only SPVs assigned to a branch may process membership requests', async () => {
  const service = createCustomerPortalService({
    repository: createRepository(),
  });

  await assert.rejects(
    service.approveMembershipRequest(customerUser, 'request-1', 'location-1'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
  await assert.rejects(
    service.rejectMembershipRequest(spvUser, 'request-1', null),
    (error) => error instanceof CustomerPortalError && error.statusCode === 403,
  );
});

test('SPV approval fails when the customer or requested options are no longer active', async () => {
  const service = createCustomerPortalService({
    repository: createRepository({
      processMembershipRequest: async () => ({ invalidOption: true }),
    }),
  });

  await assert.rejects(
    service.approveMembershipRequest(spvUser, 'request-1', 'location-1'),
    (error) => error instanceof CustomerPortalError && error.statusCode === 409,
  );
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
          locationName: 'Gymnasyum Bintaro',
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
  assert.equal(dashboard.membershipRequest.locationName, 'Gymnasyum Bintaro');
  assert.equal(dashboard.membershipRequest.packageName, 'Paket 8 Sesi');
  assert.equal(dashboard.membershipRequest.trainerName, 'Andi Wibowo');
  assert.equal(
    dashboard.membershipRequest.trainerSpecialization,
    'Strength training',
  );
});
