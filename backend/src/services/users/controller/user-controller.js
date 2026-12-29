import bcrypt from 'bcrypt';
import UserRepositories from '../repositories/user-repositories.js';
import response from '../../../utils/response.js';
import { validateProfilePhotoFile } from '../validator/schema.js';
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from '../../../utils/customer-phone.js';

const getUsers = async (req, res, next) => {
  try {
    const users = await UserRepositories.getAll(
      req.gymLocationId,
      req.user.role === 'admin',
    );
    return response.success(res, 'Users retrieved', users);
  } catch (error) {
    next(error);
  }
};

const getCustomerAccounts = async (req, res, next) => {
  try {
    const accounts = await UserRepositories.getRegisteredCustomerAccounts(
      {
        search: req.validated.search,
        actorRole: req.user.role,
        locationId: req.gymLocationId,
      },
    );

    return response.success(res, 'Registered Customer accounts retrieved', {
      accounts,
    });
  } catch (error) {
    return next(error);
  }
};

const updateCustomerAccountLocation = async (req, res, next) => {
  try {
    const { gym_location_id: locationId } = req.validated;
    if (
      locationId
      && !(await UserRepositories.isActiveLocation(locationId))
    ) {
      return response.error(res, 'Select an active Gymnasyum location.', 400);
    }

    const account = await UserRepositories.updateCustomerAccountLocation(
      req.validatedParams.id,
      locationId || null,
    );
    if (!account) {
      return response.error(
        res,
        'Customer account not found or location is inactive.',
        404,
      );
    }

    return response.success(res, 'Customer account location updated', {
      account,
    });
  } catch (error) {
    return next(error);
  }
};

const deleteCustomerAccount = async (req, res, next) => {
  try {
    const account = await UserRepositories.hardDeleteCustomerAccount(
      req.validatedParams.id,
      req.user.id,
    );
    if (!account) {
      return response.error(
        res,
        'Customer account not found or outside your assigned location.',
        404,
      );
    }

    return response.success(res, 'Customer account permanently deleted', { account });
  } catch (error) {
    if (error.code === 'P2003') {
      return response.error(
        res,
        'Customer account has retained operational or audit history and cannot be permanently deleted.',
        409,
      );
    }
    if (error.code === 'P2004') {
      return response.error(
        res,
        'An active Admin or SPV account is required.',
        403,
      );
    }
    return next(error);
  }
};

const updateCustomerAccountStatus = async (req, res, next) => {
  try {
    const account = await UserRepositories.updateCustomerAccountStatus(
      req.validatedParams.id,
      req.validated.is_active,
    );
    if (!account) {
      return response.error(
        res,
        'Customer account not found or Customer profile is inactive.',
        404,
      );
    }

    return response.success(res, 'Customer account status updated', {
      account,
    });
  } catch (error) {
    return next(error);
  }
};

const deleteOwnCustomerAccount = async (req, res, next) => {
  try {
    const account = await UserRepositories.softDeleteOwnCustomerAccount(
      req.user.id,
    );
    if (!account) {
      return response.error(res, 'Customer account not found or inactive.', 404);
    }

    return response.success(res, 'Customer account deactivated', { account });
  } catch (error) {
    return next(error);
  }
};

const getUserById = async (req, res, next) => {
  try {
    const user = await UserRepositories.getById(
      req.params.id,
      req.gymLocationId,
      req.user.role === 'admin',
    );

    if (!user) return response.error(res, 'User not found', 404);

    return response.success(res, 'User retrieved', user);
  } catch (error) {
    next(error);
  }
};

const updateOwnProfile = async (req, res, next) => {
  try {
    const email = req.validated.email.toLowerCase();
    let whatsappNumber;
    if (
      req.user.role === 'customer'
      && !Object.hasOwn(req.validated, 'whatsappNumber')
    ) {
      return response.error(res, 'Nomor WhatsApp wajib diisi.', 400);
    }

    if (Object.hasOwn(req.validated, 'whatsappNumber')) {
      if (req.user.role !== 'customer') {
        return response.error(
          res,
          'Only Customer accounts can update a WhatsApp number.',
          403,
        );
      }
      whatsappNumber = normalizeCustomerPhone(req.validated.whatsappNumber);
      if (!isValidCustomerPhone(whatsappNumber)) {
        return response.error(
          res,
          'Nomor WhatsApp harus berisi 8 sampai 15 digit.',
          400,
        );
      }
    }

    const optionalProfileFields = {};
    for (const field of [
      'gender',
      'address',
      'emergency_contact_name',
      'emergency_contact_phone',
    ]) {
      if (Object.hasOwn(req.validated, field)) {
        const value = req.validated[field];
        optionalProfileFields[field] = typeof value === 'string'
          ? value.trim() || null
          : value;
      }
    }

    if (await UserRepositories.findByEmail(email, req.user.id)) {
      return response.error(res, 'Email sudah digunakan akun lain.', 409);
    }

    const user = await UserRepositories.updateOwnProfile(req.user.id, {
      name: req.validated.name,
      email,
      whatsappNumber,
      ...optionalProfileFields,
    });
    if (!user) return response.error(res, 'User not found', 404);
    return response.success(res, 'Profile updated', user);
  } catch (error) {
    if (error.code === '23505') {
      if ([
        'users_customer_normalized_phone_uq',
        'customers_normalized_phone_uq',
      ].includes(error.constraint)) {
        return response.error(
          res,
          'Nomor HP sudah terdaftar pada akun Customer lain.',
          409,
        );
      }
      return response.error(res, 'Email sudah digunakan akun lain.', 409);
    }
    if (error.code === 'P0002') {
      return response.error(res, 'Customer profile not found or inactive.', 404);
    }
    return next(error);
  }
};

const changeOwnPassword = async (req, res, next) => {
  try {
    const passwordHash = await UserRepositories.getPasswordHash(req.user.id);
    if (!passwordHash) return response.error(res, 'User not found', 404);

    const currentPasswordValid = await bcrypt.compare(
      req.validated.currentPassword,
      passwordHash,
    );
    if (!currentPasswordValid) {
      return response.error(res, 'Current password is incorrect.', 400);
    }

    const samePassword = await bcrypt.compare(
      req.validated.newPassword,
      passwordHash,
    );
    if (samePassword) {
      return response.error(
        res,
        'New password must be different from current password.',
        400,
      );
    }

    const newPasswordHash = await bcrypt.hash(req.validated.newPassword, 12);
    const updated = await UserRepositories.updatePasswordHash(
      req.user.id,
      newPasswordHash,
    );
    if (!updated) return response.error(res, 'User not found', 404);

    return response.success(res, 'Password updated', null);
  } catch (error) {
    return next(error);
  }
};

const uploadOwnProfilePhoto = async (req, res, next) => {
  try {
    if (!validateProfilePhotoFile(req.file)) {
      return response.error(res, 'File harus berupa gambar JPG, PNG, atau WebP yang valid.', 400);
    }

    const mimeType = req.file.mimetype === 'image/jpg'
      ? 'image/jpeg'
      : req.file.mimetype;
    const updated = await UserRepositories.updateOwnProfilePhoto(
      req.user.id,
      req.file.buffer,
      mimeType,
    );
    if (!updated) return response.error(res, 'User not found', 404);

    return response.success(res, 'Profile photo uploaded', {
      mimeType,
      size: req.file.size,
    });
  } catch (error) {
    return next(error);
  }
};

const getOwnProfilePhoto = async (req, res, next) => {
  try {
    const photo = await UserRepositories.getOwnProfilePhoto(req.user.id);
    if (!photo) return response.error(res, 'User not found', 404);
    if (!photo.profile_photo) {
      return res.status(204).end();
    }

    res.set({
      'Content-Type': photo.profile_photo_mime_type,
      'Content-Length': photo.profile_photo.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.status(200).send(photo.profile_photo);
  } catch (error) {
    return next(error);
  }
};

const getUserProfilePhoto = async (req, res, next) => {
  try {
    const photo = await UserRepositories.getProfilePhoto(
      req.params.id,
      req.user.role === 'admin',
    );
    if (!photo) return response.error(res, 'User not found', 404);
    if (!photo.profile_photo) {
      return res.status(204).end();
    }

    res.set({
      'Content-Type': photo.profile_photo_mime_type,
      'Content-Length': photo.profile_photo.length,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.status(200).send(photo.profile_photo);
  } catch (error) {
    return next(error);
  }
};

const deleteOwnProfilePhoto = async (req, res, next) => {
  try {
    const updated = await UserRepositories.deleteOwnProfilePhoto(req.user.id);
    if (!updated) return response.error(res, 'User not found', 404);
    return response.success(res, 'Profile photo deleted', null);
  } catch (error) {
    return next(error);
  }
};

const createUser = async (req, res, next) => {
  try {
    if (
      req.validated.gym_location_id
      && !(await UserRepositories.isActiveLocation(req.validated.gym_location_id))
    ) {
      return response.error(res, 'Select an active Gymnasyum location.', 400);
    }

    const email = req.validated.email.toLowerCase();

    if (await UserRepositories.findByEmail(email)) {
      return response.error(res, 'Email sudah terdaftar.', 409);
    }

    const data = {
      ...req.validated,
      email,
      password_hash: await bcrypt.hash(req.validated.password, 12),
    };

    delete data.password;

    const user = await UserRepositories.create(data);

    return response.success(res, 'User created', user, 201);
  } catch (error) {
    if (error.code === '23505') {
      return response.error(res, 'Email sudah terdaftar.', 409);
    }

    next(error);
  }
};

const updateUser = async (req, res, next) => {
  try {
    if (!(await UserRepositories.isInternalAccount(req.params.id))) {
      return response.error(res, 'User not found', 404);
    }

    if (
      req.params.id === req.user.id &&
      (
        req.validated.is_active === false ||
        (req.validated.role && req.validated.role !== req.user.role)
      )
    ) {
      return response.error(res, 'Cannot deactivate or change your own role', 400);
    }

    const data = { ...req.validated };
    if (
      Object.hasOwn(data, 'gym_location_id')
      && data.gym_location_id
      && !(await UserRepositories.isActiveLocation(data.gym_location_id))
    ) {
      return response.error(res, 'Select an active Gymnasyum location.', 400);
    }

    if (data.email) {
      data.email = data.email.toLowerCase();

      if (await UserRepositories.findByEmail(data.email, req.params.id)) {
        return response.error(res, 'Email sudah digunakan akun lain.', 409);
      }
    }

    if (data.password) {
      data.password_hash = await bcrypt.hash(data.password, 12);
      delete data.password;
    }

    const user = await UserRepositories.update(
      req.params.id,
      data,
    );

    if (!user) return response.error(res, 'User not found', 404);

    return response.success(res, 'User updated', user);
  } catch (error) {
    if (error.code === '23505') {
      return response.error(res, 'Email sudah digunakan akun lain.', 409);
    }
    if (error.code === 'P1002') {
      return response.error(
        res,
        'At least one active Admin account must be retained.',
        409,
      );
    }

    next(error);
  }
};

const deleteUser = async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) {
      return response.error(res, 'Cannot permanently delete your own account', 400);
    }

    if (!(await UserRepositories.isInternalAccount(req.params.id))) {
      return response.error(res, 'User not found', 404);
    }

    const user = await UserRepositories.delete(req.params.id, req.user.id);

    if (!user) return response.error(res, 'User not found', 404);

    return response.success(res, 'User permanently deleted', user);
  } catch (error) {
    if (error.code === 'P1001') {
      return response.error(res, 'Cannot permanently delete your own account', 400);
    }
    if (error.code === 'P1002') {
      return response.error(
        res,
        'The only active Admin account cannot be permanently deleted.',
        409,
      );
    }
    if (error.code === 'P1003') {
      return response.error(
        res,
        'This account has retained operational or audit history and cannot be permanently deleted. Deactivate it instead.',
        409,
      );
    }
    if (error.code === 'P1004') {
      return response.error(res, 'An active Admin account is required.', 403);
    }
    next(error);
  }
};

export {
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
};