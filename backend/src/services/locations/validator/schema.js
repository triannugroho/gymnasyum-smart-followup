import Joi from 'joi';

const uuid = Joi.string().guid({ version: ['uuidv4', 'uuidv5'] });

export const locationIdSchema = Joi.object({
  id: uuid.required(),
});

export const locationMasterDataQuerySchema = Joi.object({
  include_archived: Joi.boolean().default(false),
});

export const scheduleMappingParamsSchema = Joi.object({
  id: uuid.required(),
  scheduleId: uuid.required(),
});

export const membershipMappingParamsSchema = Joi.object({
  id: uuid.required(),
  membershipId: uuid.required(),
});

export const createLocationSchema = Joi.object({
  name: Joi.string().trim().min(2).max(150).required(),
});

export const updateLocationSchema = Joi.object({
  name: Joi.string().trim().min(2).max(150),
  status: Joi.string().valid('active', 'inactive'),
}).min(1);

export const locationMasterDataSchema = Joi.object({
  packageIds: Joi.array().items(uuid).unique().required(),
  classIds: Joi.array().items(uuid).unique().required(),
  trainerIds: Joi.array().items(uuid).unique().required(),
});

export const mapMembershipPackageSchema = Joi.object({
  packageId: uuid.required(),
});

export const bulkMembershipMappingSchema = Joi.object({
  locationId: uuid.required(),
  sourceLocationId: uuid.allow(null).required(),
  legacyPackageLabel: Joi.string().trim().min(1).max(150).required(),
  mappingKind: Joi.string().valid('package', 'class').required(),
  packageId: uuid.when('mappingKind', {
    is: 'class',
    then: Joi.forbidden(),
  }),
});
