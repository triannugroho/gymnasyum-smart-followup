import { Router } from 'express';
import multer from 'multer';
import authentication from '../../../middleware/authentication.js';
import authorization from '../../../middleware/authorization.js';
import {
  getUsers,
  getCustomerAccounts,
  updateCustomerAccountStatus,
  updateCustomerAccountLocation,
  deleteCustomerAccount,
  deleteOwnCustomerAccount,
  getUserById,
  updateOwnProfile,
  changeOwnPassword,
  uploadOwnProfilePhoto,
  getOwnProfilePhoto,
  getUserProfilePhoto,
  deleteOwnProfilePhoto,
  createUser,
  updateUser,
  deleteUser,
} from '../controller/user-controller.js';
import {
  createUserSchema,
  updateUserSchema,
  customerAccountListSchema,
  customerAccountIdSchema,
  customerAccountLocationSchema,
  customerAccountStatusSchema,
  updateOwnProfileSchema,
  changeOwnPasswordSchema,
  PROFILE_PHOTO_MIME_TYPES,
} from '../validator/schema.js';
import response from '../../../utils/response.js';
import requireAssignedLocation from '../../../middleware/location-authorization.js';

const router = Router();

const validate = (schema, source = 'body') => (req, res, next) => {
  const { error, value } = schema.validate(req[source]);

  if (error) return next(error);

  if (source === 'params') {
    req.validatedParams = value;
  } else {
    req.validated = value;
  }
  next();
};

const uploadProfilePhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    if (!PROFILE_PHOTO_MIME_TYPES.has(file.mimetype)) {
      const error = new Error('File harus berupa JPG, PNG, atau WebP.');
      error.statusCode = 400;
      return callback(error);
    }
    return callback(null, true);
  },
});

const handleProfilePhotoUpload = (req, res, next) => {
  uploadProfilePhoto.single('photo')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return response.error(res, 'Ukuran foto maksimal 2 MB.', 413);
    }
    return response.error(res, error.message, error.statusCode || 400);
  });
};

const scopeSpvUserAccess = (req, res, next) => {
  if (req.user.role === 'spv') {
    return requireAssignedLocation(req, res, next);
  }
  return next();
};

router.use(authentication);

router.get('/', authorization('admin', 'spv'), scopeSpvUserAccess, getUsers);
router.get(
  '/customer-accounts',
  authorization('admin', 'spv'),
  scopeSpvUserAccess,
  validate(customerAccountListSchema, 'query'),
  getCustomerAccounts,
);
router.delete(
  '/customer-accounts/:id',
  authorization('admin', 'spv'),
  scopeSpvUserAccess,
  validate(customerAccountIdSchema, 'params'),
  deleteCustomerAccount,
);
router.patch(
  '/customer-accounts/:id/status',
  authorization('admin'),
  validate(customerAccountIdSchema, 'params'),
  validate(customerAccountStatusSchema),
  updateCustomerAccountStatus,
);
router.delete(
  '/me/customer-account',
  authorization('customer'),
  deleteOwnCustomerAccount,
);
router.get('/me/photo', authorization('admin', 'spv', 'customer'), getOwnProfilePhoto);
router.post(
  '/me/photo',
  authorization('admin', 'spv', 'customer'),
  handleProfilePhotoUpload,
  uploadOwnProfilePhoto,
);
router.delete(
  '/me/photo',
  authorization('admin', 'spv', 'customer'),
  deleteOwnProfilePhoto,
);
router.put(
  '/me',
  authorization('admin', 'spv', 'customer'),
  validate(updateOwnProfileSchema),
  updateOwnProfile,
);
router.patch(
  '/me/password',
  authorization('admin', 'spv', 'customer'),
  validate(changeOwnPasswordSchema),
  changeOwnPassword,
);
router.get('/:id/photo', authorization('admin'), getUserProfilePhoto);
router.get('/:id', authorization('admin', 'spv'), scopeSpvUserAccess, getUserById);
router.post('/', authorization('admin'), validate(createUserSchema), createUser);
router.patch(
  '/customer-accounts/:id/location',
  authorization('admin'),
  validate(customerAccountIdSchema, 'params'),
  validate(customerAccountLocationSchema),
  updateCustomerAccountLocation,
);
router.put('/:id', authorization('admin'), validate(updateUserSchema), updateUser);
router.delete('/:id', authorization('admin'), deleteUser);

export default router;