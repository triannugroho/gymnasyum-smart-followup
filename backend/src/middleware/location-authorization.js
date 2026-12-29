import pool from '../config/database.js';
import response from '../utils/response.js';
import { resolveLocationScope } from './location-scope.js';

const requireAssignedLocation = async (req, res, next) => {
  try {
    const { location, error, status } = await resolveLocationScope(
      req,
      (sql, values) => pool.query(sql, values),
    );
    if (error) return response.error(res, error, status);

    req.gymLocationId = location.id;
    req.user.gym_location_id = location.id;
    req.user.gym_location_name = location.name;
    req.user.gym_location_status = location.status;
    return next();
  } catch (error) {
    return next(error);
  }
};

export default requireAssignedLocation;
