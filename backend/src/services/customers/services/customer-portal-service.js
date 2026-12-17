import { createHmac, randomInt } from 'node:crypto';
import CustomerPortalRepositories from '../repositories/customer-portal-repositories.js';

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
  packageName: membership.packageName,
  className: membership.className,
  membershipStart: membership.membershipStart,
  membershipEnd: membership.membershipEnd,
  status: membership.status,
  isCurrent: membership.isCurrent,
});

const serializeDashboard = (dashboard) => ({
  activeMembershipCount: dashboard.activeMembershipCount,
  upcomingScheduleCount: dashboard.upcomingScheduleCount,
  totalVisits: dashboard.totalVisits,
  lastVisitAt: dashboard.lastVisitAt,
});

const serializeSchedule = (schedule) => ({
  id: schedule.id,
  title: schedule.title,
  type: schedule.type,
  startsAt: schedule.startsAt,
  endsAt: schedule.endsAt,
  trainerName: schedule.trainerName,
  location: schedule.location,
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
  repository = CustomerPortalRepositories,
  keyConfiguration = () => process.env.CUSTOMER_PORTAL_HMAC_KEYS_JSON,
  generateCode = createCode,
} = {}) => {
  const requireRole = (user, role) => {
    if (user?.role !== role) {
      throw new CustomerPortalError('You do not have permission.', 403);
    }
  };

  const requireLinkedCustomer = async (userId) => {
    const customer = await repository.findPortalCustomerByUserId(userId);
    if (!customer) {
      throw new CustomerPortalError(UNLINKED_ERROR, 404);
    }
    return customer;
  };

  return {
    async getRegistrationClaimCandidates(code) {
      try {
        return await getCandidates(
          repository,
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
        const candidates = await getCandidates(
          repository,
          code,
          keyConfig,
          true,
        );
        const issuedCode = await repository.issuePortalLinkCode({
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
        const candidates = await getCandidates(
          repository,
          code,
          keyConfig,
          false,
        );
        const result = await repository.claimPortalLinkCode({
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
      const memberships = await repository.findPortalMembershipsByUserId(userId);
      return memberships.map(serializeMembership);
    },

    async getDashboard(userId) {
      await requireLinkedCustomer(userId);
      const dashboard = await repository.findPortalDashboardByUserId(userId);
      if (!dashboard) {
        throw new CustomerPortalError(UNLINKED_ERROR, 404);
      }
      return serializeDashboard(dashboard);
    },

    async getSchedules(userId) {
      await requireLinkedCustomer(userId);
      const schedules = await repository.findPortalSchedulesByUserId(userId);
      return schedules.map(serializeSchedule);
    },

    async getAttendance(userId) {
      await requireLinkedCustomer(userId);
      const attendances = await repository.findPortalAttendancesByUserId(userId);
      return attendances.map(serializeAttendance);
    },

    async getReminders(userId) {
      await requireLinkedCustomer(userId);
      const reminders = await repository.findPortalRemindersByUserId(userId);
      return reminders.map(serializeReminder);
    },
  };
};

export default createCustomerPortalService();
export { createCustomerPortalService };
