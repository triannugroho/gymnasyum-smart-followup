import response from '../../../utils/response.js';
import CustomerPortalService, {
  CustomerPortalError,
} from '../services/customer-portal-service.js';

const handle = (action, message, dataKey) => async (req, res, next) => {
  try {
    const data = await action(req);
    return response.success(
      res,
      message,
      dataKey ? { [dataKey]: data } : data,
    );
  } catch (error) {
    if (error instanceof CustomerPortalError) {
      return response.error(res, error.message, error.statusCode);
    }
    return next(error);
  }
};

const issuePortalLinkCode = handle(
  (req) => CustomerPortalService.issueLinkCode({
    customerId: req.validated.id,
    issuer: req.user,
  }),
  'Kode linking berhasil diterbitkan.',
  'link',
);

const claimPortalLinkCode = handle(
  (req) => CustomerPortalService.claimLinkCode({
    code: req.validated.code,
    claimant: req.user,
  }),
  'Akun customer berhasil terhubung.',
);

const getPortalProfile = handle(
  (req) => CustomerPortalService.getProfile(req.user.id),
  'Customer profile retrieved successfully.',
  'customer',
);

const getPortalMemberships = handle(
  (req) => CustomerPortalService.getMemberships(req.user.id),
  'Customer memberships retrieved successfully.',
  'memberships',
);

const updatePortalMembershipContactPermission = handle(
  (req) => CustomerPortalService.updateMembershipContactPermission(
    req.user,
    req.validated.id,
    req.validated.contact_permission,
  ),
  'Izin kontak WhatsApp berhasil diperbarui.',
  'membership',
);

const getPortalDashboard = handle(
  (req) => CustomerPortalService.getDashboard(req.user.id),
  'Customer dashboard retrieved successfully.',
  'dashboard',
);

const getPortalMembershipOptions = handle(
  (req) => CustomerPortalService.getMembershipOptions(
    req.user,
    req.validated.location_id,
  ),
  'Active membership options retrieved successfully.',
  'options',
);

const getPortalSchedulePreview = handle(
  (req) => CustomerPortalService.getSchedulePreview(req.user, {
    locationId: req.validated.location_id,
    targetType: req.validated.target_type,
    targetId: req.validated.target_id,
  }),
  'Customer schedule preview retrieved successfully.',
  'schedules',
);

const createPortalMembershipRequest = handle(
  (req) => CustomerPortalService.createMembershipRequest(req.user, {
    locationId: req.validated.location_id,
    packageId: req.validated.package_id,
    trainerId: req.validated.trainer_id,
    requestMode: req.validated.request_mode,
    membershipId: req.validated.membership_id,
    targetClassId: req.validated.target_class_id,
    targetScheduleId: req.validated.target_schedule_id,
  }),
  'Pengajuan membership berhasil dikirim ke SPV cabang.',
  'request',
);

const cancelPortalMembershipRequest = handle(
  (req) => CustomerPortalService.cancelMembershipRequest(
    req.user,
    req.validated.id,
  ),
  'Pengajuan membership berhasil dibatalkan.',
  'request',
);

const getMembershipRequests = handle(
  (req) => CustomerPortalService.getMembershipRequests(
    req.user,
    req.gymLocationId,
  ),
  'Pengajuan membership retrieved successfully.',
  'requests',
);

const approveMembershipRequest = handle(
  (req) => CustomerPortalService.approveMembershipRequest(
    req.user,
    req.validated.id,
    req.gymLocationId,
  ),
  'Pengajuan membership disetujui dan membership berhasil diaktifkan.',
  'request',
);

const rejectMembershipRequest = handle(
  (req) => CustomerPortalService.rejectMembershipRequest(
    req.user,
    req.validated.id,
    req.gymLocationId,
  ),
  'Pengajuan membership ditolak.',
  'request',
);

const getPortalSchedules = handle(
  (req) => CustomerPortalService.getSchedules(req.user.id),
  'Customer schedules retrieved successfully.',
  'schedules',
);

const getPortalAvailableSchedules = handle(
  (req) => CustomerPortalService.getAvailableSchedules(req.user.id),
  'Available customer schedules retrieved successfully.',
  'schedules',
);

const bookPortalSchedule = handle(
  (req) => CustomerPortalService.bookSchedule(
    req.user,
    req.validated.id,
    req.validated.membership_id,
  ),
  'Jadwal kelas berhasil diambil.',
  'booking',
);

const cancelPortalSchedule = handle(
  (req) => CustomerPortalService.cancelSchedule(req.user, req.validated.id),
  'Jadwal kelas berhasil dibatalkan.',
  'booking',
);

const getPortalAttendance = handle(
  (req) => CustomerPortalService.getAttendance(req.user.id),
  'Customer attendance retrieved successfully.',
  'attendance',
);

const getPortalReminders = handle(
  (req) => CustomerPortalService.getReminders(req.user.id),
  'Customer reminders retrieved successfully.',
  'reminders',
);

export {
  issuePortalLinkCode,
  claimPortalLinkCode,
  getPortalProfile,
  getPortalMemberships,
  updatePortalMembershipContactPermission,
  getPortalDashboard,
  getPortalMembershipOptions,
  getPortalSchedulePreview,
  createPortalMembershipRequest,
  cancelPortalMembershipRequest,
  getMembershipRequests,
  approveMembershipRequest,
  rejectMembershipRequest,
  getPortalSchedules,
  getPortalAvailableSchedules,
  bookPortalSchedule,
  cancelPortalSchedule,
  getPortalAttendance,
  getPortalReminders,
};
