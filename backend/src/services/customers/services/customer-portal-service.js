import { createHmac, randomInt } from 'node:crypto';

const KEY_CONFIG_ERROR =
  'Customer portal linking is temporarily unavailable.';
const INVALID_CODE_ERROR =
  'Kode tidak valid atau tidak dapat digunakan.';
const UNLINKED_ERROR =
  'Profil customer belum terhubung.';

export class CustomerPortalError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.name = 'CustomerPortalError';
    this.statusCode = statusCode;
  }
}

const parseKeyConfiguration = (rawConfiguration, policy, requireIssuingKey) => {
  if (!rawConfiguration) {
    throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }

  let configuredKeys;
  try {
    configuredKeys = JSON.parse(rawConfiguration);
  } catch {
    throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }

  if (
    !configuredKeys
    || typeof configuredKeys !== 'object'
    || Array.isArray(configuredKeys)
  ) {
    throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }

  const configuredVersions = Object.keys(configuredKeys);
  const registryVersions = policy
    .map((row) => Number(row.key_version))
    .sort((left, right) => left - right);

  if (
    !policy.length
    || policy.some((row) => row.can_issue && !row.can_verify)
    || policy.filter((row) => row.can_issue).length > 1
    || (
      requireIssuingKey
      && policy.filter((row) => row.can_issue).length !== 1
    )
    || configuredVersions.some((version) => !/^[1-9]\d*$/.test(version))
    || configuredVersions.some((version) => Number(version) > 32767)
    || configuredVersions.map(Number).sort((left, right) => left - right)
      .join(',') !== registryVersions.join(',')
  ) {
    throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }

  const keys = new Map();
  for (const version of configuredVersions) {
    const encodedKey = configuredKeys[version];
    if (
      typeof encodedKey !== 'string'
      || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
        .test(encodedKey)
    ) {
      throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
    }

    const key = Buffer.from(encodedKey, 'base64');
    if (key.length < 32 || key.toString('base64') !== encodedKey) {
      throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
    }
    keys.set(Number(version), key);
  }

  return keys;
};

const createCode = () => (
  randomInt(0, 1_000_000_000_000).toString().padStart(12, '0')
);

const createHmacCandidates = (code, policy, keys) => {
  const verifiableVersions = policy
    .filter((row) => row.can_verify)
    .map((row) => Number(row.key_version))
    .sort((left, right) => left - right);

  if (!verifiableVersions.length) {
    throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }

  return {
    keyVersions: verifiableVersions,
    codeHmacs: verifiableVersions.map((version) => (
      createHmac('sha256', keys.get(version)).update(code, 'utf8').digest()
    )),
  };
};

const getCandidates = async (
  repository,
  code,
  keyConfiguration,
  requireIssuingKey,
) => {
  const policy = await repository.getHmacKeyPolicy();
  const keys = parseKeyConfiguration(
    keyConfiguration,
    policy,
    requireIssuingKey,
  );
  return createHmacCandidates(code, policy, keys);
};

const mapIssueError = (error) => {
  if (error instanceof CustomerPortalError) return error;
  if (error.code === 'P0002') {
    return new CustomerPortalError('Customer tidak ditemukan.', 404);
  }
  if (error.code === '42501') {
    return new CustomerPortalError('Penerbitan kode tidak diizinkan.', 403);
  }
  if (error.code === '23505') {
    return new CustomerPortalError(
      'Customer sudah terhubung atau kode tidak dapat diterbitkan.',
      409,
    );
  }
  if (error.code === '55000' || error.code === '22023') {
    return new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }
  return error;
};

const mapClaimError = (error) => {
  if (error instanceof CustomerPortalError) return error;
  if (error.code === '55000' || error.code === '22023') {
    return new CustomerPortalError(KEY_CONFIG_ERROR, 503);
  }
  return error;
};

const serializeProfile = (customer) => ({
  id: customer.id,
  name: customer.name,
  email: customer.email,
  phone: customer.phone,
});

const serializeMembership = (membership) => ({
  id: membership.id,
  packageId: membership.packageId,
  packageName: membership.packageName,
  usageType: membership.usageType,
  className: membership.className,
  locationId: membership.locationId,
  locationName: membership.locationName,
  membershipStart: membership.membershipStart,
  membershipEnd: membership.membershipEnd,
  contactPermission: membership.contactPermission,
  status: membership.status,
  isCurrent: membership.isCurrent,
  remainingSessions: membership.sessionQuota == null
    ? null
    : Math.max(membership.sessionQuota - membership.usedSessions, 0),
});

const serializeDashboard = (dashboard) => {
  const request = dashboard.membershipRequest;
  const requests = dashboard.membershipRequests?.length
    ? dashboard.membershipRequests
    : (request ? [request] : []);
  const serializeRequest = (item) => item
    ? {
      id: item.id,
      status: item.status,
      createdAt: item.createdAt,
      locationId: item.locationId,
      locationName: item.locationName,
      packageId: item.packageId,
      packageName: item.packageName,
      usageType: item.usageType,
      requestMode: item.requestMode,
      targetMembershipId: item.targetMembershipId,
      targetClassId: item.targetClassId,
      targetScheduleId: item.targetScheduleId,
      trainerId: item.trainerId,
      trainerName: item.trainerName,
      trainerSpecialization: item.trainerSpecialization,
    }
    : null;
  return {
    activeMembershipCount: dashboard.activeMembershipCount,
    upcomingScheduleCount: dashboard.upcomingScheduleCount,
    totalVisits: dashboard.totalVisits,
    lastVisitAt: dashboard.lastVisitAt,
    membershipRequest: serializeRequest(request),
    membershipRequests: requests.map(serializeRequest),
  };
};

const serializeSchedule = (schedule) => ({
  id: schedule.id,
  membershipId: schedule.membershipId,
  membershipPackageName: schedule.membershipPackageName,
  title: schedule.title,
  type: schedule.type,
  startsAt: schedule.startsAt,
  endsAt: schedule.endsAt,
  trainerName: schedule.trainerName,
  location: schedule.location,
  capacity: schedule.capacity,
  availableSlots: schedule.availableSlots,
  eligibleMemberships: schedule.eligibleMemberships?.map((membership) => ({
    id: membership.id,
    packageName: membership.packageName,
    remainingSessions: membership.remainingSessions,
  })) || [],
});

const serializeAttendance = (attendance) => ({
  id: attendance.id,
  status: attendance.status,
  visitAt: attendance.visitAt,
  schedule: {
    title: attendance.scheduleTitle,
    startsAt: attendance.scheduleStartsAt,
    endsAt: attendance.scheduleEndsAt,
  },
});

const serializeReminder = (reminder) => ({
  id: reminder.id,
  type: reminder.type,
  channel: reminder.channel,
  message: reminder.message,
  status: reminder.status,
  sentAt: reminder.sentAt,
  respondedAt: reminder.respondedAt,
  schedule: reminder.scheduleTitle
    ? {
      title: reminder.scheduleTitle,
      startsAt: reminder.scheduleStartsAt,
    }
    : null,
});

const createCustomerPortalService = ({
  repository,
  keyConfiguration = () => process.env.CUSTOMER_PORTAL_HMAC_KEYS_JSON,
  generateCode = createCode,
} = {}) => {
  const getRepository = async () => {
    if (repository) return repository;
    const module = await import('../repositories/customer-portal-repositories.js');
    return module.default;
  };

  const requireRole = (user, role) => {
    if (user?.role !== role) {
      throw new CustomerPortalError('You do not have permission.', 403);
    }
  };

  const requireLinkedCustomer = async (userId) => {
    const customerRepository = await getRepository();
    const customer = await customerRepository.findPortalCustomerByUserId(userId);
    if (!customer) {
      throw new CustomerPortalError(UNLINKED_ERROR, 404);
    }
    return customer;
  };

  const processMembershipRequestDecision = async (
    user,
    id,
    locationId,
    decision,
  ) => {
    requireRole(user, 'spv');
    if (!locationId) {
      throw new CustomerPortalError('Cabang SPV belum ditetapkan.', 403);
    }
    const customerRepository = await getRepository();
    const result = await customerRepository.processMembershipRequest(
      id,
      locationId,
      user.id,
      decision,
    );
    if (result.notFound) {
      throw new CustomerPortalError(
        'Pengajuan tidak ditemukan di cabang Anda.',
        404,
      );
    }
    if (result.alreadyProcessed) {
      throw new CustomerPortalError(
        'Pengajuan tersebut sudah diproses.',
        409,
      );
    }
    if (result.invalidOption) {
      throw new CustomerPortalError(
        'Customer, cabang, paket, atau trainer sudah tidak aktif. Pengajuan tidak dapat disetujui.',
        409,
      );
    }
    if (result.duplicateActivePackage) {
      throw new CustomerPortalError(
        'Paket identik masih aktif. Pengajuan tidak dapat disetujui.',
        409,
      );
    }
    if (result.timeConflict) {
      throw new CustomerPortalError(
        'Jadwal bertabrakan dengan jadwal lain yang sudah Anda ambil.',
        409,
      );
    }
    return result.request;
  };

  return {
    async getRegistrationClaimCandidates(code) {
      try {
        const customerRepository = await getRepository();
        return await getCandidates(
          customerRepository,
          code,
          keyConfiguration(),
          false,
        );
      } catch (error) {
        throw mapClaimError(error);
      }
    },

    async issueLinkCode({ customerId, issuer }) {
      requireRole(issuer, 'spv');
      if (!issuer.gym_location_id || issuer.gym_location_status !== 'active') {
        throw new CustomerPortalError(
          'Akun belum ditugaskan ke cabang aktif.',
          403,
        );
      }

      const code = generateCode();
      const keyConfig = keyConfiguration();
      try {
        const customerRepository = await getRepository();
        const candidates = await getCandidates(
          customerRepository,
          code,
          keyConfig,
          true,
        );
        const issuedCode = await customerRepository.issuePortalLinkCode({
          customerId,
          issuerUserId: issuer.id,
          ...candidates,
        });
        if (!issuedCode) {
          throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
        }
        return {
          code,
          expiresAt: issuedCode.expires_at,
        };
      } catch (error) {
        throw mapIssueError(error);
      }
    },

    async claimLinkCode({ code, claimant }) {
      requireRole(claimant, 'customer');
      const keyConfig = keyConfiguration();
      try {
        const customerRepository = await getRepository();
        const candidates = await getCandidates(
          customerRepository,
          code,
          keyConfig,
          false,
        );
        const result = await customerRepository.claimPortalLinkCode({
          claimantUserId: claimant.id,
          ...candidates,
        });

        if (result?.result === 'linked') {
          return { linked: true };
        }
        if (result?.result === 'invalid_code') {
          throw new CustomerPortalError(INVALID_CODE_ERROR, 400);
        }
        if (result?.result === 'rate_limited') {
          throw new CustomerPortalError(
            'Percobaan klaim dibatasi. Silakan coba kembali nanti.',
            429,
          );
        }
        if (result?.result === 'account_ineligible') {
          throw new CustomerPortalError(
            'Akun tidak dapat melakukan linking.',
            403,
          );
        }
        throw new CustomerPortalError(KEY_CONFIG_ERROR, 503);
      } catch (error) {
        throw mapClaimError(error);
      }
    },

    async getProfile(userId) {
      const customer = await requireLinkedCustomer(userId);
      return serializeProfile(customer);
    },

    async getMemberships(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const memberships = await customerRepository.findPortalMembershipsByUserId(userId);
      return memberships.map(serializeMembership);
    },

    async updateMembershipContactPermission(user, membershipId, contactPermission) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const membership = await customerRepository
        .updatePortalMembershipContactPermission({
          userId: user.id,
          membershipId,
          contactPermission,
        });
      if (!membership) {
        throw new CustomerPortalError(
          'Membership aktif tidak ditemukan atau tidak dapat diubah.',
          404,
        );
      }
      return membership;
    },

    async getMembershipOptions(user, locationId) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const options = await customerRepository.findMembershipOptionsByLocationId(
        locationId,
        user.id,
      );
      if (!options) {
        throw new CustomerPortalError('Cabang aktif tidak ditemukan.', 404);
      }
      return options;
    },

    async getSchedulePreview(user, {
      locationId,
      targetType,
      targetId,
    }) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const schedules = await customerRepository.findPortalSchedulePreviewByUserId({
        userId: user.id,
        locationId,
        targetType,
        targetId,
      });
      return schedules.map((schedule) => ({
        id: schedule.id,
        title: schedule.title,
        type: schedule.type,
        startsAt: schedule.startsAt,
        endsAt: schedule.endsAt,
        capacity: schedule.capacity,
        availableSlots: schedule.availableSlots,
        trainerId: schedule.trainerId,
        trainerName: schedule.trainerName,
        location: schedule.location,
        classId: schedule.classId,
        className: schedule.className,
        packageId: schedule.packageId,
        packageType: schedule.packageType,
        eligibleMemberships: schedule.eligibleMemberships,
      }));
    },

    async createMembershipRequest(user, {
      locationId,
      packageId,
      trainerId,
      requestMode,
      membershipId,
      targetClassId,
      targetScheduleId,
    }) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const result = await customerRepository.createMembershipRequest({
        userId: user.id,
        locationId,
        packageId,
        trainerId,
        requestMode,
        membershipId,
        targetClassId,
        targetScheduleId,
      });
      if (result.customerNotFound) {
        throw new CustomerPortalError(UNLINKED_ERROR, 404);
      }
      if (result.invalidOption) {
        throw new CustomerPortalError(
          'Paket atau trainer tidak aktif atau tidak tersedia di cabang yang dipilih.',
          400,
        );
      }
      if (result.pendingRequestExists) {
        throw new CustomerPortalError(
          'Pengajuan perubahan untuk membership ini sudah menunggu tindak lanjut SPV.',
          409,
        );
      }
      if (result.duplicatePendingRequest) {
        throw new CustomerPortalError(
          'Pengajuan perubahan untuk membership ini sudah menunggu tindak lanjut SPV.',
          409,
        );
      }
      if (result.duplicateActivePackage) {
        throw new CustomerPortalError(
          'Paket identik masih aktif. Pilih Ganti / Perpanjang pada membership tersebut.',
          409,
        );
      }
      return result.request;
    },

    async cancelMembershipRequest(user, id) {
      requireRole(user, 'customer');
      const customer = await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const result = await customerRepository.cancelMembershipRequest(
        customer.id,
        id,
      );
      if (result.notFound) {
        throw new CustomerPortalError(
          'Pengajuan pending tidak ditemukan atau tidak dapat dibatalkan.',
          404,
        );
      }
      return result.request;
    },

    async getMembershipRequests(user, locationId) {
      requireRole(user, 'spv');
      if (!locationId) {
        throw new CustomerPortalError('Cabang SPV belum ditetapkan.', 403);
      }
      const customerRepository = await getRepository();
      return customerRepository.findPendingMembershipRequestsByLocationId(locationId);
    },

    async approveMembershipRequest(user, id, locationId) {
      return processMembershipRequestDecision(user, id, locationId, 'approve');
    },

    async rejectMembershipRequest(user, id, locationId) {
      return processMembershipRequestDecision(user, id, locationId, 'reject');
    },

    async getDashboard(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const dashboard = await customerRepository.findPortalDashboardByUserId(userId);
      if (!dashboard) {
        throw new CustomerPortalError(UNLINKED_ERROR, 404);
      }
      return serializeDashboard(dashboard);
    },

    async getSchedules(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const schedules = await customerRepository.findPortalSchedulesByUserId(userId);
      return schedules.map(serializeSchedule);
    },

    async getAvailableSchedules(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const schedules = await customerRepository
        .findAvailablePortalSchedulesByUserId(userId);
      return schedules.map(serializeSchedule);
    },

    async bookSchedule(user, scheduleId, membershipId) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const result = await customerRepository.bookPortalSchedule(
        user.id,
        scheduleId,
        membershipId,
      );
      if (result.notFound) {
        throw new CustomerPortalError(
          'Jadwal atau akun customer tidak ditemukan.',
          404,
        );
      }
      if (result.invalidMembership) {
        throw new CustomerPortalError(
          'Jadwal tidak sesuai dengan membership aktif Anda.',
          409,
        );
      }
      if (result.unavailable) {
        throw new CustomerPortalError(
          'Jadwal kelas sudah tidak tersedia untuk diambil.',
          409,
        );
      }
      if (result.alreadyBooked) {
        throw new CustomerPortalError(
          'Anda sudah mengambil jadwal kelas ini.',
          409,
        );
      }
      if (result.timeConflict) {
        throw new CustomerPortalError(
          'Jadwal bertabrakan dengan jadwal lain yang sudah Anda ambil.',
          409,
        );
      }
      if (result.quotaExceeded) {
        throw new CustomerPortalError(
          'Sisa sesi membership aktif tidak mencukupi untuk mengambil jadwal ini.',
          409,
        );
      }
      if (result.capacityExceeded) {
        throw new CustomerPortalError(
          'Kapasitas jadwal sudah penuh.',
          409,
        );
      }
      return {
        booked: true,
        createdNewMembership: Boolean(result.createdNewMembership),
      };
    },

    async cancelSchedule(user, scheduleId) {
      requireRole(user, 'customer');
      await requireLinkedCustomer(user.id);
      const customerRepository = await getRepository();
      const result = await customerRepository.cancelPortalSchedule(
        user.id,
        scheduleId,
      );
      if (result.notFound) {
        throw new CustomerPortalError(
          'Jadwal mendatang tidak ditemukan atau tidak dapat dibatalkan.',
          404,
        );
      }
      return { cancelled: true };
    },

    async getAttendance(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const attendances = await customerRepository.findPortalAttendancesByUserId(userId);
      return attendances.map(serializeAttendance);
    },

    async getReminders(userId) {
      await requireLinkedCustomer(userId);
      const customerRepository = await getRepository();
      const reminders = await customerRepository.findPortalRemindersByUserId(userId);
      return reminders.map(serializeReminder);
    },
  };
};

export default createCustomerPortalService();
export { createCustomerPortalService };
