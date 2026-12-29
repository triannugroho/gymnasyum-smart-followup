import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import AuthenticationRepositories from '../repositories/authentication-repositories.js';
import response from '../../../utils/response.js';
import CustomerPortalService, {
  CustomerPortalError,
} from '../../customers/services/customer-portal-service.js';
import {
  isValidCustomerPhone,
  normalizeCustomerPhone,
} from '../../../utils/customer-phone.js';

const hashToken = (token) =>
  crypto.createHash('sha256').update(token).digest('hex');
const REFRESH_COOKIE_NAME = 'gymnasyum_refresh';
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const refreshCookieOptions = (clear = false) => {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    path: '/api/auth',
  };
  if (!clear) options.maxAge = REFRESH_TOKEN_TTL_MS;
  return options;
};
const setRefreshCookie = (res, token) => {
  res.cookie(REFRESH_COOKIE_NAME, token, refreshCookieOptions());
};
const clearRefreshCookie = (res) => {
  res.clearCookie(REFRESH_COOKIE_NAME, refreshCookieOptions(true));
};
const getRefreshCookie = (req) => {
  const cookieHeader = req.headers.cookie;
  if (typeof cookieHeader !== 'string') return null;

  const cookie = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!cookie) return null;

  try {
    const token = decodeURIComponent(
      cookie.slice(REFRESH_COOKIE_NAME.length + 1),
    );
    return token.length <= 2048 ? token : null;
  } catch {
    return null;
  }
};
const isTokenValidationError = (error) => [
  'TokenExpiredError',
  'JsonWebTokenError',
  'NotBeforeError',
].includes(error.name);

const hasOperationalLocation = (user) => (
  user.role !== 'spv'
  || Boolean(
    user.gym_location_id
    && user.gym_location_status === 'active',
  )
);

const LOCATION_ASSIGNMENT_REQUIRED =
  'Cabang belum ditetapkan atau tidak aktif. Hubungi Admin.';
const REGISTRATION_NOTICE =
  'Registrasi berhasil. Silakan masuk menggunakan akun Customer Anda.';
const REGISTRATION_INVALID =
  'Data registrasi tidak dapat diproses. Periksa kembali dan coba lagi.';
const REGISTRATION_RATE_LIMITED =
  'Permintaan registrasi terlalu banyak. Silakan coba kembali nanti.';
const LOGIN_RATE_LIMITED =
  'Too many login attempts. Please try again later.';
const CUSTOMER_REGISTRATION_NOT_READY =
  'Registrasi Customer belum tersedia. Perubahan role dan nomor WhatsApp perlu diterapkan terlebih dahulu.';

const createLoginRateLimitFingerprint = (email, remoteAddress) => {
  const key = process.env.JWT_ACCESS_SECRET;
  if (!key) throw new Error('JWT_ACCESS_SECRET is required for login rate limiting');

  return crypto
    .createHmac('sha256', key)
    .update(
      `employee-customer-login\0${remoteAddress || ''}\0${email.toLowerCase()}`,
    )
    .digest();
};

const createTokens = (user) => {
  const accessToken = jwt.sign(
    {
      sub: user.id,
      role: user.role,
      authVersion: user.auth_token_version ?? 0,
    },
    process.env.JWT_ACCESS_SECRET,
    { expiresIn: '15m', algorithm: 'HS256' },
  );

  const refreshToken = jwt.sign(
    { sub: user.id, jti: crypto.randomUUID() },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: '7d', algorithm: 'HS256' },
  );

  return { accessToken, refreshToken };
};

const loginWithRoles = (allowedRoles) => async (req, res, next) => {
  let reservation = null;
  try {
    const { email, password } = req.validated;
    const fingerprint = createLoginRateLimitFingerprint(
      email,
      req.socket?.remoteAddress,
    );
    const attemptId = crypto.randomUUID();
    const allowed = await AuthenticationRepositories
      .reserveAuthenticationLoginAttempt(fingerprint, attemptId);

    if (!allowed) {
      return response.error(res, LOGIN_RATE_LIMITED, 429);
    }

    reservation = { fingerprint, attemptId };
    const completeAttempt = async (outcome) => {
      await AuthenticationRepositories.completeAuthenticationLoginAttempt(
        fingerprint,
        attemptId,
        outcome,
      );
      reservation = null;
    };
    const rejectLogin = async () => {
      await completeAttempt('failure');
      return response.error(res, 'Invalid email or password', 401);
    };

    const account = await AuthenticationRepositories.findUserByEmail(
      email.toLowerCase(),
    );

    if (!account || !account.is_active) {
      return await rejectLogin();
    }

    const validPassword = await bcrypt.compare(
      password,
      account.password_hash,
    );

    if (!validPassword) {
      return await rejectLogin();
    }

    if (!allowedRoles.includes(account.role)) {
      return await rejectLogin();
    }

    const user = await AuthenticationRepositories.findUserById(account.id);

    if (!user || !user.is_active) {
      return await rejectLogin();
    }

    if (
      user.role === 'customer'
      && !user.has_active_customer_profile
    ) {
      return await rejectLogin();
    }

    await completeAttempt('success');

    if (!hasOperationalLocation(user)) {
      return response.error(res, LOCATION_ASSIGNMENT_REQUIRED, 403);
    }

    const tokens = createTokens(user);
    const decoded = jwt.decode(tokens.refreshToken);

    await AuthenticationRepositories.saveSession(
      user.id,
      hashToken(tokens.refreshToken),
      new Date(decoded.exp * 1000),
    );
    setRefreshCookie(res, tokens.refreshToken);

    return response.success(res, 'Login successful', {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        gym_location_id: user.gym_location_id || null,
        gym_location_name: user.gym_location_name || null,
        gym_location_status: user.gym_location_status || null,
        whatsapp_number: user.whatsapp_number || null,
        gender: user.gender || null,
        address: user.address || null,
        emergency_contact_name: user.emergency_contact_name || null,
        emergency_contact_phone: user.emergency_contact_phone || null,
      },
      accessToken: tokens.accessToken,
    });
  } catch (error) {
    if (reservation) {
      try {
        await AuthenticationRepositories.completeAuthenticationLoginAttempt(
          reservation.fingerprint,
          reservation.attemptId,
          'aborted',
        );
        reservation = null;
      } catch (releaseError) {
        return next(new AggregateError(
          [error, releaseError],
          'Login failed and its rate-limit reservation could not be released',
        ));
      }
    }
    return next(error);
  }
};

const login = loginWithRoles(['admin', 'spv']);
const customerLogin = loginWithRoles(['customer']);

const registerCustomer = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password,
      whatsappNumber,
      gymLocationId,
      portalLinkCode,
    } = req.validated;
    const registrationEnabled =
      await AuthenticationRepositories.isCustomerRegistrationEnabled();

    if (!registrationEnabled) {
      return response.error(
        res,
        CUSTOMER_REGISTRATION_NOT_READY,
        503,
      );
    }

    const rateLimitKey = process.env.JWT_ACCESS_SECRET;
    if (!rateLimitKey) {
      return response.error(res, CUSTOMER_REGISTRATION_NOT_READY, 503);
    }
    const clientFingerprint = crypto
      .createHmac('sha256', rateLimitKey)
      .update(
        `customer-portal-registration\0${req.socket.remoteAddress || ''}`,
      )
      .digest();
    const allowed = await AuthenticationRepositories
      .consumeCustomerRegistrationAttempt(clientFingerprint);
    if (!allowed) {
      return response.error(res, REGISTRATION_RATE_LIMITED, 429);
    }

    const normalizedWhatsApp = normalizeCustomerPhone(whatsappNumber);
    if (!isValidCustomerPhone(normalizedWhatsApp)) {
      return response.error(
        res,
        'Nomor WhatsApp harus berisi 8 sampai 15 digit.',
        400,
      );
    }

    if (!await AuthenticationRepositories.isActiveGymLocation(gymLocationId)) {
      return response.error(res, 'Select an active Gymnasyum location.', 400);
    }

    if (!portalLinkCode) {
      const passwordHash = await bcrypt.hash(password, 12);
      await AuthenticationRepositories.createCustomerAccount({
        name,
        email,
        passwordHash,
        whatsappNumber: normalizedWhatsApp,
        gymLocationId,
      });

      return response.success(
        res,
        'Registrasi berhasil. Silakan masuk menggunakan akun Customer Anda.',
        { created: true },
        201,
      );
    }

    const claimCandidates =
      await CustomerPortalService.getRegistrationClaimCandidates(
        portalLinkCode,
      );
    const existingAccount =
      await AuthenticationRepositories.findAccountForCustomerRegistration(email);
    let existingCustomerAccount = null;
    if (existingAccount) {
      const validExistingCustomer = existingAccount.role === 'customer'
        && existingAccount.is_active
        && await bcrypt.compare(password, existingAccount.password_hash);
      if (!validExistingCustomer) {
        return response.error(res, REGISTRATION_INVALID, 400);
      }
      existingCustomerAccount = existingAccount;
    }

    const passwordHash = existingCustomerAccount
      ? null
      : await bcrypt.hash(password, 12);
    const result = await AuthenticationRepositories.createCustomerAccountAndLink({
      name,
      email,
      passwordHash,
      whatsappNumber: normalizedWhatsApp,
      gymLocationId,
      existingAccount: existingCustomerAccount,
      ...claimCandidates,
    });

    if (!result.linked) {
      return response.error(res, REGISTRATION_INVALID, 400);
    }

    return response.success(res, REGISTRATION_NOTICE, { linked: true }, 201);
  } catch (error) {
    if (
      error.code === '23505'
      && [
        'users_customer_normalized_phone_uq',
        'customers_normalized_phone_uq',
      ].includes(error.constraint)
    ) {
      return response.error(res, 'Nomor HP sudah terdaftar pada akun Customer lain.', 409);
    }

    if (error.code === '23505') {
      return response.error(res, REGISTRATION_INVALID, 400);
    }
    if (error.code === '22023' || error.code === 'P0002') {
      return response.error(res, REGISTRATION_INVALID, 400);
    }

    if (
      (error.code === '23514' && error.constraint === 'users_role_check')
      || (error.code === '42703' && error.column === 'whatsapp_number')
      || error.code === '42883'
    ) {
      return response.error(
        res,
        CUSTOMER_REGISTRATION_NOT_READY,
        503,
      );
    }

    if (error instanceof CustomerPortalError) {
      return response.error(res, error.message, error.statusCode);
    }

    return next(error);
  }
};

const me = async (req, res, next) => {
  try {
    if (!['admin', 'spv', 'customer'].includes(req.user.role)) {
      return response.error(res, 'Account role is not supported', 403);
    }

    return response.success(res, 'User profile', {
      user: req.user,
    });
  } catch (error) {
    return next(error);
  }
};

const logout = async (req, res, next) => {
  try {
    const refreshToken = getRefreshCookie(req);

    if (refreshToken) {
      let decoded;
      try {
        decoded = jwt.verify(
          refreshToken,
          process.env.JWT_REFRESH_SECRET,
          { algorithms: ['HS256'] },
        );
      } catch (error) {
        if (isTokenValidationError(error)) {
          clearRefreshCookie(res);
          return response.error(res, 'Invalid session', 401);
        }
        throw error;
      }
      if (decoded.sub !== req.user.id) {
        clearRefreshCookie(res);
        return response.error(res, 'Invalid session owner', 403);
      }
      await AuthenticationRepositories.revokeSession(
        req.user.id,
        hashToken(refreshToken),
      );
    }

    clearRefreshCookie(res);
    return response.success(res, 'Logout successful', null);
  } catch (error) {
    if (isTokenValidationError(error)) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }
    return next(error);
  }
};

const refresh = async (req, res, next) => {
  try {
    const refreshToken = getRefreshCookie(req);
    if (!refreshToken) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }

    const decoded = jwt.verify(
      refreshToken,
      process.env.JWT_REFRESH_SECRET,
      { algorithms: ['HS256'] },
    );

    const tokenHash = hashToken(refreshToken);
    const session = await AuthenticationRepositories.findSession(tokenHash);

    if (!session || session.user_id !== decoded.sub) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }

    const user = await AuthenticationRepositories.findUserById(decoded.sub);

    if (!user || !user.is_active) {
      clearRefreshCookie(res);
      return response.error(res, 'Account inactive', 401);
    }

    if (
      !['admin', 'spv', 'customer'].includes(user.role)
      || (
        user.role === 'customer'
        && !user.has_active_customer_profile
      )
    ) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }

    if (!hasOperationalLocation(user)) {
      clearRefreshCookie(res);
      return response.error(res, LOCATION_ASSIGNMENT_REQUIRED, 403);
    }

    const tokens = createTokens(user);
    const newDecoded = jwt.decode(tokens.refreshToken);

    const rotated = await AuthenticationRepositories.rotateSession(
      user.id,
      tokenHash,
      hashToken(tokens.refreshToken),
      new Date(newDecoded.exp * 1000),
    );

    if (!rotated) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }

    setRefreshCookie(res, tokens.refreshToken);
    return response.success(res, 'Token refreshed', {
      accessToken: tokens.accessToken,
    });
  } catch (error) {
    if (isTokenValidationError(error)) {
      clearRefreshCookie(res);
      return response.error(res, 'Invalid session', 401);
    }
    return next(error);
  }
};

export {
  login,
  customerLogin,
  registerCustomer,
  me,
  logout,
  refresh,
};