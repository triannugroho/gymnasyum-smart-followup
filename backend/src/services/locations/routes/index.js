import { Router } from 'express';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import {
  createLocation,
  getActiveRegistrationLocations,
  getLocations,
  getLocationMasterData,
  getPendingMappings,
  mapMembershipGroup,
  mapMembershipLocation,
  mapMembershipPackage,
  mapSchedule,
  updateLocation,
  updateLocationMasterData,
} from '../controller/location-controller.js';
import {
  createLocationSchema,
  bulkMembershipMappingSchema,
  locationIdSchema,
  locationMasterDataQuerySchema,
  locationMasterDataSchema,
  mapMembershipPackageSchema,
  membershipMappingParamsSchema,
  scheduleMappingParamsSchema,
  updateLocationSchema,
} from '../validator/schema.js';

const router = Router();

router.get('/active', getActiveRegistrationLocations);

const validate = (schema, source = 'body') => (req, res, next) => {
  const { error, value } = schema.validate(req[source]);
  if (error) {
    return res.status(400).json({
      status: 'error',
      message: error.details[0].message,
    });
  }
  req.validated = value;
  return next();
};

router.use(authentication, authorization('admin'));
router.get('/', getLocations);
router.get('/pending-mappings', getPendingMappings);
router.post(
  '/memberships/bulk-mapping',
  validate(bulkMembershipMappingSchema),
  mapMembershipGroup,
);
router.post('/', validate(createLocationSchema), createLocation);
router.get(
  '/:id/master-data',
  validate(locationIdSchema, 'params'),
  validate(locationMasterDataQuerySchema, 'query'),
  getLocationMasterData,
);
router.put(
  '/:id/master-data',
  validate(locationIdSchema, 'params'),
  validate(locationMasterDataSchema),
  updateLocationMasterData,
);
router.patch(
  '/:id/schedules/:scheduleId/mapping',
  validate(scheduleMappingParamsSchema, 'params'),
  mapSchedule,
);
router.patch(
  '/:id/memberships/:membershipId/location-mapping',
  validate(membershipMappingParamsSchema, 'params'),
  mapMembershipLocation,
);
router.patch(
  '/:id/memberships/:membershipId/package-mapping',
  validate(membershipMappingParamsSchema, 'params'),
  validate(mapMembershipPackageSchema),
  mapMembershipPackage,
);
router.patch(
  '/:id',
  validate(locationIdSchema, 'params'),
  validate(updateLocationSchema),
  updateLocation,
);

export default router;
