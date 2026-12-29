import manualDeliveryEvidence from '../../../utils/delivery-evidence.js';
import ReportRepositories from '../repositories/report-repositories.js';
import LocationRepositories from '../../locations/repositories/location-repositories.js';
import response from '../../../utils/response.js';

const getAdminDashboard = async (req, res, next) => {
  try {
    const locationId = req.validated.locationId || null;
    if (
      locationId
      && !(await LocationRepositories.locationExists(locationId))
    ) {
      return response.error(res, 'Gym location not found', 404);
    }

    const dashboard = await ReportRepositories.getAdminDashboard({
      locationId,
    });
    return response.success(res, 'Admin dashboard retrieved successfully', {
      dashboard,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    return next(error);
  }
};

const getReport = async (req, res, next) => {
  try {
    const now = new Date();
    const rawTo = req.query.to;
    const to = rawTo && /^\d{4}-\d{2}-\d{2}$/.test(rawTo)
      ? new Date(`${rawTo}T00:00:00.000Z`)
      : req.validated.to
        ? new Date(req.validated.to)
        : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
    if (rawTo && /^\d{4}-\d{2}-\d{2}$/.test(rawTo)) {
      to.setUTCDate(to.getUTCDate() + 1);
    }
    const from = req.validated.from
      ? new Date(req.validated.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
    const report = await ReportRepositories.getReport({
      from,
      to,
      locationId: req.gymLocationId,
    });
    return response.success(res, 'Report retrieved successfully', {
      report,
      deliveryEvidence: manualDeliveryEvidence,
    });
  } catch (error) {
    next(error);
  }
};

export { getAdminDashboard };
export default getReport;
