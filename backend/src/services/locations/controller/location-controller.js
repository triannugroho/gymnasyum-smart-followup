import LocationRepositories from '../repositories/location-repositories.js';
import response from '../../../utils/response.js';

const getLocations = async (req, res, next) => {
  try {
    const locations = await LocationRepositories.findAll();
    return response.success(res, 'Gym locations retrieved', { locations });
  } catch (error) {
    return next(error);
  }
};

const getActiveRegistrationLocations = async (req, res, next) => {
  try {
    const locations = await LocationRepositories.findActiveForRegistration();
    return response.success(res, 'Active registration locations retrieved', {
      locations,
    });
  } catch (error) {
    return next(error);
  }
};

const createLocation = async (req, res, next) => {
  try {
    const result = await LocationRepositories.create(req.validated.name);
    if (result.duplicate) {
      return response.error(res, 'Gym location already exists.', 409);
    }
    return response.success(res, 'Gym location created', result, 201);
  } catch (error) {
    return next(error);
  }
};

const updateLocation = async (req, res, next) => {
  try {
    const result = await LocationRepositories.update(
      req.params.id,
      req.validated,
    );
    if (result.notFound) return response.error(res, 'Gym location not found', 404);
    if (result.duplicate) {
      return response.error(res, 'Gym location already exists.', 409);
    }
    return response.success(res, 'Gym location updated', result);
  } catch (error) {
    return next(error);
  }
};

const getLocationMasterData = async (req, res, next) => {
  try {
    if (!(await LocationRepositories.locationExists(req.params.id))) {
      return response.error(res, 'Gym location not found', 404);
    }
    const result = await LocationRepositories.findMasterData(
      req.params.id,
      req.validated.include_archived,
    );
    return response.success(res, 'Location master data retrieved', result);
  } catch (error) {
    return next(error);
  }
};

const updateLocationMasterData = async (req, res, next) => {
  try {
    const result = await LocationRepositories.updateMasterData(
      req.params.id,
      req.validated,
    );
    if (result.notFound) return response.error(res, 'Gym location not found', 404);
    if (result.invalidMaster) {
      return response.error(res, 'One or more master records do not exist.', 400);
    }
    return response.success(res, 'Location master data updated', result);
  } catch (error) {
    return next(error);
  }
};

const getPendingMappings = async (req, res, next) => {
  try {
    const pendingMappings = await LocationRepositories.findPendingMappings();
    return response.success(res, 'Pending location mappings retrieved', {
      pendingMappings,
    });
  } catch (error) {
    return next(error);
  }
};

const mapMembershipGroup = async (req, res, next) => {
  try {
    const result = await LocationRepositories.mapMembershipGroup(
      req.validated,
    );
    if (result.invalidLocation) {
      return response.error(res, 'Active gym location not found', 404);
    }
    if (result.invalidPackage) {
      return response.error(
        res,
        'Available membership package not found for this location.',
        404,
      );
    }
    if (result.packageRequired) {
      return response.error(res, 'Select a master package for this legacy membership.', 400);
    }
    if (result.noPendingMemberships) {
      return response.error(res, 'No pending memberships found for this legacy label.', 409);
    }
    if (result.mappingConflict) {
      return response.error(
        res,
        'Some memberships are already mapped to another location.',
        409,
      );
    }
    if (result.activeMembershipConflict) {
      return response.error(
        res,
        'One or more active memberships already exist at this location.',
        409,
      );
    }
    if (result.invalidExistingPackage) {
      return response.error(
        res,
        'An existing membership package is not available at this location.',
        409,
      );
    }
    return response.success(res, 'Legacy memberships mapped', {
      mappedCount: result.mappedCount,
    });
  } catch (error) {
    return next(error);
  }
};

const mapSchedule = async (req, res, next) => {
  try {
    const result = await LocationRepositories.mapSchedule(
      req.params.id,
      req.params.scheduleId,
    );
    if (result.notFound) return response.error(res, 'Schedule not found', 404);
    if (result.invalidLocation) {
      return response.error(res, 'Gym location not found', 404);
    }
    if (result.mappingConflict) {
      return response.error(res, 'Schedule is already mapped to another location.', 409);
    }
    return response.success(res, 'Schedule location mapping saved', result);
  } catch (error) {
    return next(error);
  }
};

const mapMembershipPackage = async (req, res, next) => {
  try {
    const result = await LocationRepositories.mapMembershipPackage(
      req.params.id,
      req.params.membershipId,
      req.validated.packageId,
    );
    if (result.notFoundOrInvalid) {
      return response.error(
        res,
        'Membership or available package not found for this location.',
        404,
      );
    }
    if (result.mappingConflict) {
      return response.error(
        res,
        'Legacy membership is already mapped to a different package.',
        409,
      );
    }
    return response.success(res, 'Legacy membership package mapped', result);
  } catch (error) {
    return next(error);
  }
};

const mapMembershipLocation = async (req, res, next) => {
  try {
    const result = await LocationRepositories.mapMembershipLocation(
      req.params.id,
      req.params.membershipId,
    );
    if (result.notFound) {
      return response.error(res, 'Membership not found', 404);
    }
    if (result.invalidLocation) {
      return response.error(res, 'Gym location not found', 404);
    }
    if (result.mappingConflict) {
      return response.error(
        res,
        'Membership is already mapped to another location.',
        409,
      );
    }
    if (result.activeMembershipConflict) {
      return response.error(
        res,
        'Customer already has an active membership at this location.',
        409,
      );
    }
    return response.success(res, 'Membership location mapping saved', result);
  } catch (error) {
    return next(error);
  }
};

export {
  getLocations,
  getActiveRegistrationLocations,
  createLocation,
  updateLocation,
  getLocationMasterData,
  updateLocationMasterData,
  getPendingMappings,
  mapMembershipGroup,
  mapSchedule,
  mapMembershipLocation,
  mapMembershipPackage,
};
