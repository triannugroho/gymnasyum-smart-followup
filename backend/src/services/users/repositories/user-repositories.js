import pool, { getUserAdminPool } from '../../../config/database.js';

const INTERNAL_ACCOUNT_ROLE_FILTER =
  "user_account.role IN ('admin', 'spv', 'staff')";
const USER_UPDATE_FIELDS = new Set([
  'name',
  'email',
  'password_hash',
  'role',
  'is_active',
  'gym_location_id',
]);

const deactivateInternalUser = async (id, updates = {}) => {
  const fields = Object.keys(updates).filter(
    (field) => USER_UPDATE_FIELDS.has(field) && field !== 'is_active',
  );
  const client = await getUserAdminPool().connect();

  try {
    await client.query('BEGIN');
    const deactivation = await client.query(
      'SELECT public.deactivate_internal_user($1) AS deactivated',
      [id],
    );

    if (!deactivation.rows[0]?.deactivated) {
      await client.query('ROLLBACK');
      return null;
    }

    let account;
    if (fields.length) {
      const values = fields.map((field) => updates[field]);
      const assignments = fields.map(
        (field, index) => `${field} = $${index + 1}`,
      );
      assignments.push('updated_at = NOW()');
      values.push(id);

      const result = await client.query(
        `UPDATE users SET ${assignments.join(', ')}
         WHERE id = $${values.length}
         RETURNING id, name, email, role, is_active`,
        values,
      );
      account = result.rows[0];
    } else {
      const result = await client.query(
        `SELECT id, name, email, role, is_active
         FROM users WHERE id = $1`,
        [id],
      );
      account = result.rows[0];
    }

    await client.query('COMMIT');
    return account || null;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const requireCustomerAccountScope = (actorRole, locationId) => {
  if (!['admin', 'spv'].includes(actorRole)) {
    throw new TypeError('Customer account access requires an Admin or SPV role.');
  }
  if (actorRole === 'spv' && !locationId) {
    throw new Error('SPV customer account access requires an assigned location.');
  }
};

const deactivateCustomerAccount = async (id, locationId = null) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE users
       SET is_active = FALSE,
           auth_token_version = auth_token_version + 1,
           updated_at = NOW()
       WHERE id = $1
         AND role = 'customer'
         AND is_active = TRUE
         AND ($2::uuid IS NULL OR gym_location_id = $2)
       RETURNING id, name, email, is_active`,
      [id, locationId],
    );

    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return null;
    }

    const tokenVersion = await client.query(
      'SELECT public.bump_customer_auth_token_version($1) AS updated',
      [id],
    );
    if (!tokenVersion.rows[0]?.updated) {
      throw new Error('Failed to invalidate the Customer account credentials.');
    }

    await client.query(
      `UPDATE sessions
       SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [id],
    );
    await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const UserRepositories = {
  async getAll(locationId, internalAccountsOnly = false) {
    const values = [];
    const filters = [];

    if (locationId) values.push(locationId);
    if (locationId) filters.push(`user_account.gym_location_id = $${values.length}`);
    if (internalAccountsOnly) filters.push(INTERNAL_ACCOUNT_ROLE_FILTER);

    const whereClause = filters.length
      ? `WHERE ${filters.join(' AND ')}`
      : '';

    const result = await pool.query(
      `SELECT user_account.id, user_account.name, user_account.email,
         user_account.role, user_account.is_active, user_account.created_at,
         user_account.gym_location_id,
         gym_location.name AS gym_location_name
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       ${whereClause}
       ORDER BY user_account.created_at DESC`,
      values,
    );

    return result.rows;
  },

  async getRegisteredCustomerAccounts({
    search = '',
    actorRole,
    locationId,
  }) {
    requireCustomerAccountScope(actorRole, locationId);

    const values = [];
    const filters = ["user_account.role = 'customer'"];

    if (actorRole === 'spv') {
      values.push(locationId);
      filters.push(`user_account.gym_location_id = $${values.length}`);
    }

    if (search) {
      values.push(`%${search}%`);
      filters.push(
        `(user_account.name ILIKE $${values.length}
          OR user_account.email ILIKE $${values.length})`,
      );
    }

    const result = await pool.query(
      `SELECT user_account.id, user_account.name, user_account.email,
         user_account.is_active, user_account.created_at,
         user_account.gym_location_id,
         gym_location.name AS gym_location_name,
         customer.phone AS whatsapp_number
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       LEFT JOIN LATERAL (
         SELECT customer.phone
         FROM customers customer
         WHERE customer.user_id = user_account.id
           AND customer.status = 'active'
         ORDER BY customer.created_at DESC
         LIMIT 1
       ) customer ON TRUE
       WHERE ${filters.join(' AND ')}
       ORDER BY user_account.created_at DESC, user_account.name`,
      values,
    );

    return result.rows;
  },

  async updateCustomerAccountLocation(id, locationId) {
    const updated = await getUserAdminPool().query(
      `UPDATE users
       SET gym_location_id = $2, updated_at = NOW()
       WHERE id = $1 AND role = 'customer'
       RETURNING id`,
      [id, locationId],
    );

    if (!updated.rowCount) return null;

    const result = await pool.query(
      `SELECT user_account.id, user_account.name, user_account.email,
         user_account.is_active, user_account.created_at,
         user_account.gym_location_id,
         gym_location.name AS gym_location_name,
         customer.phone AS whatsapp_number
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       LEFT JOIN LATERAL (
         SELECT customer.phone
         FROM customers customer
         WHERE customer.user_id = user_account.id
           AND customer.status = 'active'
         ORDER BY customer.created_at DESC
         LIMIT 1
       ) customer ON TRUE
       WHERE user_account.id = $1 AND user_account.role = 'customer'`,
      [id],
    );
    return result.rows[0] || null;
  },

  async softDeleteCustomerAccount(id, { actorRole, locationId }) {
    requireCustomerAccountScope(actorRole, locationId);
    return deactivateCustomerAccount(
      id,
      actorRole === 'spv' ? locationId : null,
    );
  },

  async hardDeleteCustomerAccount(id, actorId) {
    const result = await pool.query(
      'SELECT public.hard_delete_customer_account($1, $2) AS id',
      [id, actorId],
    );
    return result.rows[0]?.id ? { id: result.rows[0].id } : null;
  },

  async softDeleteOwnCustomerAccount(id) {
    return deactivateCustomerAccount(id);
  },

  async updateCustomerAccountStatus(id, isActive) {
    if (!isActive) return deactivateCustomerAccount(id);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE users
         SET is_active = TRUE, updated_at = NOW()
         WHERE id = $1
           AND role = 'customer'
           AND is_active = FALSE
           AND EXISTS (
             SELECT 1
             FROM customers customer
             WHERE customer.user_id = users.id
               AND customer.status = 'active'
           )
         RETURNING id, name, email, is_active`,
        [id],
      );
      if (!result.rowCount) {
        await client.query('ROLLBACK');
        return null;
      }

      await client.query(
        `UPDATE sessions
         SET revoked_at = NOW()
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [id],
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async getById(id, locationId, internalAccountsOnly = false) {
    const values = [id];
    const filters = ['user_account.id = $1'];

    if (locationId) values.push(locationId);
    if (locationId) {
      filters.push(`user_account.gym_location_id = $${values.length}`);
    }
    if (internalAccountsOnly) filters.push(INTERNAL_ACCOUNT_ROLE_FILTER);

    const result = await pool.query(
      `SELECT user_account.id, user_account.name, user_account.email,
         user_account.role, user_account.is_active, user_account.created_at,
         user_account.gym_location_id,
         gym_location.name AS gym_location_name
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       WHERE ${filters.join(' AND ')}`,
      values,
    );

    return result.rows[0];
  },

  async isInternalAccount(id) {
    const result = await pool.query(
      `SELECT EXISTS (
         SELECT 1
         FROM users user_account
         WHERE user_account.id = $1
           AND ${INTERNAL_ACCOUNT_ROLE_FILTER}
       ) AS eligible`,
      [id],
    );

    return result.rows[0].eligible;
  },

  async findByEmail(email, excludeId) {
    const values = [email.toLowerCase()];
    const excludeClause = excludeId
      ? 'AND id <> $2'
      : '';

    if (excludeId) values.push(excludeId);

    const result = await pool.query(
      `SELECT id FROM users
       WHERE LOWER(email) = $1 ${excludeClause}
       LIMIT 1`,
      values,
    );

    return result.rows[0] || null;
  },

  async isActiveLocation(id) {
    const result = await pool.query(
      `SELECT EXISTS(
         SELECT 1 FROM gym_locations
         WHERE id = $1 AND status = 'active'
       ) AS eligible`,
      [id],
    );
    return result.rows[0].eligible;
  },

  async getPasswordHash(id) {
    const result = await pool.query(
      'SELECT password_hash FROM users WHERE id = $1 AND is_active = TRUE',
      [id],
    );
    return result.rows[0]?.password_hash || null;
  },

  async updateOwnProfile(id, {
    name,
    email,
    whatsappNumber,
    gender,
    address,
    emergency_contact_name: emergencyContactName,
    emergency_contact_phone: emergencyContactPhone,
  }) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const profileUpdates = {
        gender,
        address,
        emergency_contact_name: emergencyContactName,
        emergency_contact_phone: emergencyContactPhone,
      };
      const values = [name, email];
      const assignments = ['name = $1', 'email = $2'];
      for (const [field, value] of Object.entries(profileUpdates)) {
        if (value !== undefined) {
          values.push(value);
          assignments.push(`${field} = $${values.length}`);
        }
      }
      values.push(id);

      const updated = await client.query(
        `UPDATE users
         SET ${assignments.join(', ')}, updated_at = NOW()
         WHERE id = $${values.length} AND is_active = TRUE
         RETURNING id`,
        values,
      );
      if (!updated.rowCount) {
        await client.query('ROLLBACK');
        return null;
      }

      if (whatsappNumber !== undefined) {
        await client.query(
          'SELECT public.update_customer_whatsapp($1, $2)',
          [id, whatsappNumber],
        );
      }

      const result = await client.query(
        `SELECT user_account.id, user_account.name, user_account.email,
           user_account.role, user_account.is_active,
           user_account.gym_location_id,
           gym_location.name AS gym_location_name,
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
         WHERE user_account.id = $1`,
        [id],
      );
      await client.query('COMMIT');
      return result.rows[0] || null;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async updatePasswordHash(id, passwordHash) {
    const result = await pool.query(
      `UPDATE users
       SET password_hash = $1, updated_at = NOW()
       WHERE id = $2 AND is_active = TRUE
       RETURNING id`,
      [passwordHash, id],
    );
    return result.rowCount > 0;
  },

  async updateOwnProfilePhoto(id, buffer, mimeType) {
    const result = await pool.query(
      `UPDATE users
       SET profile_photo = $1, profile_photo_mime_type = $2, updated_at = NOW()
       WHERE id = $3 AND is_active = TRUE
       RETURNING id`,
      [buffer, mimeType, id],
    );
    return result.rowCount > 0;
  },

  async getOwnProfilePhoto(id) {
    const result = await pool.query(
      `SELECT profile_photo, profile_photo_mime_type
       FROM users
       WHERE id = $1 AND is_active = TRUE`,
      [id],
    );
    return result.rows[0] || null;
  },

  async getProfilePhoto(id, internalAccountsOnly = false) {
    const result = await pool.query(
      `SELECT profile_photo, profile_photo_mime_type
       FROM users
       WHERE id = $1
       ${internalAccountsOnly
    ? "AND role IN ('admin', 'spv', 'staff')"
    : ''}`,
      [id],
    );
    return result.rows[0] || null;
  },

  async deleteOwnProfilePhoto(id) {
    const result = await pool.query(
      `UPDATE users
       SET profile_photo = NULL, profile_photo_mime_type = NULL, updated_at = NOW()
       WHERE id = $1 AND is_active = TRUE
       RETURNING id`,
      [id],
    );
    return result.rowCount > 0;
  },

  async create(data) {
    const result = await getUserAdminPool().query(
      `INSERT INTO users
         (name, email, password_hash, role, gym_location_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, role, is_active, gym_location_id`,
      [
        data.name,
        data.email,
        data.password_hash,
        data.role,
        data.gym_location_id || null,
      ],
    );

    return result.rows[0];
  },

  async update(id, data) {
    if (data.is_active === false) {
      return deactivateInternalUser(id, data);
    }

    const fields = Object.keys(data).filter((field) => USER_UPDATE_FIELDS.has(field));

    const values = fields.map((field) => data[field]);

    const assignments = fields.map(
      (field, index) => `${field} = $${index + 1}`,
    );

    assignments.push('updated_at = NOW()');
    values.push(id);

    const client = await getUserAdminPool().connect();
    try {
      await client.query('BEGIN');
      if (fields.some((field) => ['role', 'is_active'].includes(field))) {
        await client.query(
          'SELECT pg_catalog.pg_advisory_xact_lock(183549, 1)',
        );
      }
      const result = await client.query(
        `UPDATE users SET ${assignments.join(', ')}
         WHERE id = $${values.length}
         RETURNING id, name, email, role, is_active`,
        values,
      );
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async deactivate(id) {
    return deactivateInternalUser(id);
  },

  async delete(id, actorId) {
    const result = await getUserAdminPool().query(
      'SELECT public.hard_delete_internal_user($1, $2) AS id',
      [id, actorId],
    );
    return result.rows[0]?.id ? { id: result.rows[0].id } : null;
  },
};

export default UserRepositories;