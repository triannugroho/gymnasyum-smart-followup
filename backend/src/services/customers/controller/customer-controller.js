import CustomerRepositories from '../repositories/customer-repositories.js';
import response from '../../../utils/response.js';
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from '../../../utils/customer-phone.js';

const getCustomers = async (req, res, next) => {
  try {
    const {
      search,
      status,
      active_membership: activeMembershipOnly,
      page,
      limit,
    } = req.validated;

    const offset = (page - 1) * limit;

    const result = await CustomerRepositories.findAll({
      search,
      status,
      activeMembershipOnly,
      limit,
      offset,
      locationId: req.gymLocationId,
    });

    return response.success(res, 'Customers retrieved successfully', {
      customers: result.customers,
      pagination: {
        page,
        limit,
        total: result.total,
        totalPages: Math.ceil(result.total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
};

const getCustomerById = async (req, res, next) => {
  try {
    const customer = await CustomerRepositories.findById(
      req.validated.id,
      req.gymLocationId,
    );

    if (!customer) {
      return response.error(res, 'Customer not found', 404);
    }

    return response.success(res, 'Customer retrieved successfully', {
      customer,
    });
  } catch (error) {
    next(error);
  }
};

const createCustomer = async (req, res, next) => {
  try {
    const phone = normalizeCustomerPhone(req.validated.phone);
    if (!isValidCustomerPhone(phone)) {
      return response.error(res, 'Nomor telepon harus berisi 8 sampai 15 digit.', 400);
    }

    if (
      req.validated.pic_id
      && !(await CustomerRepositories.isEligiblePic(
        req.validated.pic_id,
        req.gymLocationId,
      ))
    ) {
      return response.error(
        res,
        'PIC must be an active SPV or STAFF account',
        400,
      );
    }

    const result = await CustomerRepositories.create({
      ...req.validated,
      phone,
      createdBy: req.user.id,
    }, req.gymLocationId);
    if (result.invalidPhone) {
      return response.error(res, 'Nomor telepon harus berisi 8 sampai 15 digit.', 400);
    }
    if (result.invalidMembership) {
      return response.error(
        res,
        result.reason === 'membership_required'
          ? 'Select at least one membership option: Paket Membership or Class Membership.'
            : result.reason === 'membership_end_required'
              ? 'Tanggal berakhir membership wajib diisi.'
              : result.reason === 'invalid_trainer'
                ? 'Trainer harus aktif dan tersedia di lokasi ini.'
                : 'Selected membership package, class, or trainer does not exist in Master Data',
        400,
      );
    }
    if (result.ambiguousIdentity) {
      return response.error(
        res,
        'Customer identity is ambiguous. Ask Admin to resolve the existing customer records.',
        409,
      );
    }
    if (result.alreadyEnrolled) {
      return response.error(
        res,
        'Customer already has an active membership at this location.',
        409,
      );
    }

    return response.success(
      res,
      result.reusedIdentity
        ? 'Membership added to the existing customer identity'
        : 'Customer created successfully',
      { customer: result.customer },
      201,
    );
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'customers_normalized_phone_uq') {
      return response.error(
        res,
        'Nomor telepon sudah terdaftar pada Customer lain.',
        409,
      );
    }
    next(error);
  }
};

const updateCustomer = async (req, res, next) => {
  try {
    const customerData = { ...req.validated };
    if (Object.hasOwn(customerData, 'phone')) {
      customerData.phone = normalizeCustomerPhone(customerData.phone);
      if (!isValidCustomerPhone(customerData.phone)) {
        return response.error(res, 'Nomor telepon harus berisi 8 sampai 15 digit.', 400);
      }
    }

    if (
      Object.hasOwn(req.validated, 'pic_id')
      && req.validated.pic_id
      && !(await CustomerRepositories.isEligiblePic(
        req.validated.pic_id,
        req.gymLocationId,
      ))
    ) {
      return response.error(
        res,
        'PIC must be an active SPV or STAFF account',
        400,
      );
    }

    const result = await CustomerRepositories.update(
      req.params.id,
      customerData,
      req.gymLocationId,
      req.user.id,
    );
    if (result.invalidPhone) {
      return response.error(res, 'Nomor telepon harus berisi 8 sampai 15 digit.', 400);
    }

    if (result.invalidMembership) {
      return response.error(
        res,
        result.reason === 'membership_required'
          ? 'Select at least one membership option: Paket Membership or Class Membership.'
          : result.reason === 'membership_end_required'
            ? 'Tanggal berakhir membership wajib diisi.'
            : result.reason === 'invalid_trainer'
              ? 'Trainer harus aktif dan tersedia di lokasi ini.'
              : 'Selected membership package, class, or trainer does not exist in Master Data',
        400,
      );
    }
    if (result.identityConflict) {
      return response.error(
        res,
        'Customer phone or email is already linked to another customer identity.',
        409,
      );
    }

    if (!result.customer) {
      return response.error(res, 'Customer not found', 404);
    }

    return response.success(res, 'Customer updated successfully', {
      customer: result.customer,
    });
  } catch (error) {
    if (error.code === '23505' && error.constraint === 'customers_normalized_phone_uq') {
      return response.error(
        res,
        'Nomor telepon sudah terdaftar pada Customer lain.',
        409,
      );
    }
    next(error);
  }
};

const deactivateCustomer = async (req, res, next) => {
  try {
    const customer = await CustomerRepositories.deactivate(
      req.params.id,
      req.gymLocationId,
    );

    if (!customer) {
      return response.error(res, 'Customer not found', 404);
    }

    return response.success(res, 'Customer deactivated successfully', {
      customer,
    });
  } catch (error) {
    next(error);
  }
};

export {
  getCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  deactivateCustomer,
};