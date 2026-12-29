import jwt from 'jsonwebtoken';
import pool from '../config/database.js';
import {
  setProvenanceActor,
} from '../utils/provenance-context.js';

const authentication = async (req, res, next) => {
  try {
    const authorization = req.headers.authorization;

    if (!authorization?.startsWith('Bearer ')) {
      return res.status(401).json({
        status: 'error',
        message: 'Authentication required',
      });
    }

    const token = authorization.split(' ')[1];

    const decoded = jwt.verify(
      token,
      process.env.JWT_ACCESS_SECRET,
      { algorithms: ['HS256'] },
    );

    const result = await pool.query(
      `SELECT user_account.id, user_account.name, user_account.email,
         user_account.role, user_account.is_active,
         user_account.auth_token_version,
         user_account.gym_location_id,
         gym_location.name AS gym_location_name,
         gym_location.status AS gym_location_status,
         user_account.gender,
         user_account.address,
         user_account.emergency_contact_name,
         user_account.emergency_contact_phone,
         (
           SELECT customer.phone
           FROM customers customer
           WHERE customer.user_id = user_account.id
             AND customer.status = 'active'
           ORDER BY customer.created_at DESC
           LIMIT 1
         ) AS whatsapp_number
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       WHERE user_account.id = $1
         AND (
           user_account.role <> 'customer'
           OR EXISTS (
             SELECT 1
             FROM customers customer
             WHERE customer.user_id = user_account.id
               AND customer.status = 'active'
           )
         )`,
      [decoded.sub],
    );

    if (!result.rowCount || !result.rows[0].is_active) {
      return res.status(401).json({
        status: 'error',
        message: 'Account not found or inactive',
      });
    }

    const { auth_token_version: authTokenVersion, ...user } = result.rows[0];
    if ((decoded.authVersion ?? 0) !== authTokenVersion) {
      return res.status(401).json({
        status: 'error',
        message: 'Invalid or expired access token',
      });
    }

    req.user = user;
    setProvenanceActor({ id: user.id, role: user.role });
    next();
  } catch (error) {
  if (
    error.name === 'TokenExpiredError' ||
    error.name === 'JsonWebTokenError' ||
    error.name === 'NotBeforeError'
  ) {
    return res.status(401).json({
      status: 'error',
      message: 'Invalid or expired access token',
    });
  }

  next(error);
}
};

export default authentication;