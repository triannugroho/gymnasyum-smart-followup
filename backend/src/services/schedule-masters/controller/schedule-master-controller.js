import ScheduleMasterRepositories from '../repositories/schedule-master-repositories.js';
import response from '../../../utils/response.js';

const getScheduleMasters = async (req, res, next) => {
  try {
    const data = await ScheduleMasterRepositories.findAll(req.gymLocationId);
    return response.success(res, 'Schedule master data retrieved successfully', data);
  } catch (error) {
    next(error);
  }
};

const createScheduleMaster = async (req, res, next) => {
  try {
    const result = await ScheduleMasterRepositories.createMaster(
      req.validated.resource,
      req.validated,
      req.validated.gym_location_id,
    );
    if (result.invalidLocation) {
      return response.error(res, 'Trainer branch must be active and selected.', 400);
    }
    if (result.duplicate) {
      return response.error(res, 'Schedule master name already exists.', 409);
    }
    return response.success(res, 'Schedule master created', result, 201);
  } catch (error) {
    next(error);
  }
};

const updateScheduleMaster = async (req, res, next) => {
  try {
    const result = await ScheduleMasterRepositories.updateMaster(
      req.validated.resource,
      req.validated.id,
      req.validated,
    );
    if (result.notFound) {
      return response.error(res, 'Schedule master not found.', 404);
    }
    if (result.usageTypeInUse) {
      return response.error(
        res,
        'Package usage type cannot change while the package is assigned to a schedule or customer',
        409,
      );
    }
    if (result.duplicate) {
      return response.error(res, 'Schedule master name already exists.', 409);
    }
    return response.success(res, 'Schedule master updated', result);
  } catch (error) {
    next(error);
  }
};

const deleteScheduleMaster = async (req, res, next) => {
  try {
    const result = await ScheduleMasterRepositories.deleteMaster(
      req.validated.resource,
      req.validated.id,
    );
    if (result.notFound) {
      return response.error(res, 'Schedule master not found.', 404);
    }
    if (result.inUse) {
      return response.error(
        res,
        'Schedule master data is used by a schedule or customer membership',
        409,
      );
    }
    return response.success(res, 'Schedule master deleted');
  } catch (error) {
    return next(error);
  }
};

const archiveScheduleMaster = async (req, res, next) => {
  try {
    const result = await ScheduleMasterRepositories.archiveMaster(
      req.validated.resource,
      req.validated.id,
    );
    if (result.notFound) {
      return response.error(res, 'Schedule master not found.', 404);
    }
    return response.success(res, 'Schedule master archived');
  } catch (error) {
    return next(error);
  }
};

const restoreScheduleMaster = async (req, res, next) => {
  try {
    const result = await ScheduleMasterRepositories.restoreMaster(
      req.validated.resource,
      req.validated.id,
    );
    if (result.notFound) {
      return response.error(res, 'Archived schedule master not found.', 404);
    }
    if (result.duplicate) {
      return response.error(res, 'Schedule master name already exists.', 409);
    }
    return response.success(res, 'Schedule master restored');
  } catch (error) {
    return next(error);
  }
};

export {
  getScheduleMasters,
  createScheduleMaster,
  updateScheduleMaster,
  deleteScheduleMaster,
  archiveScheduleMaster,
  restoreScheduleMaster,
};
