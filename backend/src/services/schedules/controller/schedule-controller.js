import ScheduleRepositories from '../repositories/schedule-repositories.js';
import response from '../../../utils/response.js';

const getSchedules = async (req, res, next) => {
  try {
    const schedules = await ScheduleRepositories.findAll({
      ...req.validated,
      locationId: req.gymLocationId,
    });
    return response.success(res, 'Schedules retrieved successfully', {
      schedules,
    });
  } catch (error) {
    next(error);
  }
};

const getScheduleById = async (req, res, next) => {
  try {
    const schedule = await ScheduleRepositories.findById(
      req.params.id,
      req.gymLocationId,
    );
    if (!schedule) return response.error(res, 'Schedule not found', 404);
    return response.success(res, 'Schedule retrieved successfully', {
      schedule,
    });
  } catch (error) {
    next(error);
  }
};

const createSchedule = async (req, res, next) => {
  try {
    const result = await ScheduleRepositories.create(
      req.validated,
      req.user.id,
      req.gymLocationId,
    );
    if (result.invalidMaster) {
      return response.error(res, 'One or more schedule master records were not found', 400);
    }
    if (result.invalidCategory) {
      return response.error(
        res,
        'The selected class and package do not match the schedule activity type',
        400,
      );
    }
    if (result.invalidCustomer) {
      return response.error(res, 'Schedule members must be active customers', 400);
    }
    if (result.invalidMembership) {
      return response.error(
        res,
        'Every schedule member must have a verified, current membership that matches this activity and class',
        400,
      );
    }
    if (result.trainerConflict) {
      return response.error(
        res,
        'The selected trainer already has a schedule that overlaps this time',
        409,
      );
    }
    if (result.capacityExceeded) {
      return response.error(
        res,
        'The schedule capacity cannot be lower than its current participant count',
        409,
      );
    }
    if (result.timeConflict) {
      return response.error(
        res,
        'A member already has a schedule that overlaps this time',
        409,
      );
    }
    if (result.quotaExceeded) {
      return response.error(
        res,
        'A member has no remaining sessions for another upcoming booking',
        409,
      );
    }
    return response.success(
      res,
      'Schedule created successfully',
      { schedule: result.schedule },
      201,
    );
  } catch (error) {
    next(error);
  }
};

const updateSchedule = async (req, res, next) => {
  try {
    const result = await ScheduleRepositories.update(
      req.params.id,
      req.validated,
      req.gymLocationId,
    );
    if (result.notFound) return response.error(res, 'Schedule not found', 404);
    if (result.invalidMaster) {
      return response.error(res, 'One or more schedule master records were not found', 400);
    }
    if (result.invalidCategory) {
      return response.error(
        res,
        'The selected class and package do not match the schedule activity type',
        400,
      );
    }
    if (result.invalidCustomer) {
      return response.error(res, 'Schedule members must be active customers', 400);
    }
    if (result.invalidMembership) {
      return response.error(
        res,
        'Every schedule member must have a verified, current membership that matches this activity and class',
        400,
      );
    }
    if (result.trainerConflict) {
      return response.error(
        res,
        'The selected trainer already has a schedule that overlaps this time',
        409,
      );
    }
    if (result.capacityExceeded) {
      return response.error(
        res,
        'The schedule capacity cannot be lower than its current participant count',
        409,
      );
    }
    if (result.timeConflict) {
      return response.error(
        res,
        'A member already has a schedule that overlaps this time',
        409,
      );
    }
    if (result.quotaExceeded) {
      return response.error(
        res,
        'A member has no remaining sessions for another upcoming booking',
        409,
      );
    }
    if (result.attendanceConflict) {
      return response.error(
        res,
        'Schedule members with attendance records cannot be removed or reassigned',
        409,
      );
    }
    return response.success(res, 'Schedule updated successfully', {
      schedule: result.schedule,
    });
  } catch (error) {
    next(error);
  }
};

const deleteSchedule = async (req, res, next) => {
  try {
    const result = await ScheduleRepositories.remove(
      req.params.id,
      req.gymLocationId,
    );
    if (result.attendanceConflict) {
      return response.error(
        res,
        'Schedule has attendance history and cannot be deleted',
        409,
      );
    }
    if (result.reminderConflict) {
      return response.error(
        res,
        'Schedule has reminder history and cannot be deleted; cancel it to preserve the history',
        409,
      );
    }
    if (!result.deleted) return response.error(res, 'Schedule not found', 404);
    return response.success(res, 'Schedule deleted successfully', {
      id: req.params.id,
    });
  } catch (error) {
    next(error);
  }
};

export {
  getSchedules,
  getScheduleById,
  createSchedule,
  updateSchedule,
  deleteSchedule,
};
