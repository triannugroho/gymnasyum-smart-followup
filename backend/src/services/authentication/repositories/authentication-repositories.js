import pool from '../../../config/database.js';
import { setLocalProvenanceContext } from '../../../utils/provenance-context.js';

const AuthenticationRepositories = {
  async isCustomerRoleEnabled() {
    const result = await pool.query(
      `SELECT pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conrelid = 'users'::regclass
         AND conname = 'users_role_check'
         AND contype = 'c'`,
    );

    return result.rows[0]?.definition.includes("'customer'") || false;
  },

  async isCustomerRegistrationEnabled() {
    const result = await pool.query(
      `SELECT
         EXISTS (
           SELECT 1
           FROM pg_constraint
           WHERE conrelid = 'users'::regclass
             AND conname = 'users_role_check'
             AND contype = 'c'
             AND pg_get_constraintdef(oid) LIKE '%customer%'
         )
         AND EXISTS (
           SELECT 1
           FROM pg_catalog.pg_attribute
           WHERE attrelid = pg_catalog.to_regclass('public.users')
             AND attname = 'whatsapp_number'
             AND attnum > 0
             AND NOT attisdropped
         )
         AND pg_catalog.to_regprocedure(
           'public.register_customer_account(text,text,text,text,uuid)'
         ) IS NOT NULL
         AS enabled`,
    );

    return result.rows[0].enabled;
  },

  async findUserByEmail(email) {
    const result = await pool.query(
      `SELECT id, email, password_hash, role, is_active
       FROM users
       WHERE LOWER(email) = $1`,
      [email],
    );

    return result.rows[0];
  },

  async reserveAuthenticationLoginAttempt(fingerprint, attemptId) {
    const result = await pool.query(
      `SELECT public.reserve_authentication_login_attempt(
         $1::bytea, $2::uuid
       ) AS allowed`,
      [`\\x${fingerprint.toString('hex')}`, attemptId],
    );
    return result.rows[0].allowed;
  },

  async completeAuthenticationLoginAttempt(
    fingerprint,
    attemptId,
    outcome,
  ) {
    await pool.query(
      `SELECT public.complete_authentication_login_attempt(
         $1::bytea, $2::uuid, $3::text
       )`,
      [`\\x${fingerprint.toString('hex')}`, attemptId, outcome],
    );
  },

  async findAccountForCustomerRegistration(email) {
    const result = await pool.query(
      `SELECT id, name, email, role, password_hash, is_active
       FROM users
       WHERE LOWER(email) = $1`,
      [email],
    );

    return result.rows[0];
  },

  async consumeCustomerRegistrationAttempt(fingerprint) {
    const result = await pool.query(
      `SELECT public.consume_customer_portal_registration_attempt($1::bytea)
         AS allowed`,
      [`\\x${fingerprint.toString('hex')}`],
    );
    return result.rows[0].allowed;
  },

  async isActiveGymLocation(id) {
    const result = await pool.query(
      `SELECT EXISTS(
         SELECT 1
         FROM gym_locations
         WHERE id = $1 AND status = 'active'
       ) AS eligible`,
      [id],
    );
    return result.rows[0].eligible;
  },

  async createCustomerAccountAndLink({
    name,
    email,
    passwordHash,
    whatsappNumber,
    gymLocationId,
    existingAccount,
    keyVersions,
    codeHmacs,
  }) {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
      await client.query('BEGIN');
      transactionStarted = true;
      let userId;
      if (existingAccount) {
        const existing = await client.query(
          `SELECT id, role, is_active, password_hash
           FROM users
           WHERE id = $1
           FOR UPDATE`,
          [existingAccount.id],
        );
        const account = existing.rows[0];
        if (
          !account
          || account.role !== 'customer'
          || !account.is_active
          || account.password_hash !== existingAccount.password_hash
        ) {
          await client.query('ROLLBACK');
          transactionStarted = false;
          return { linked: false };
        }
        userId = account.id;
      } else {
        const result = await client.query(
          `SELECT * FROM public.register_customer_user($1, $2, $3, $4)`,
          [name, email, passwordHash, whatsappNumber],
        );
        userId = result.rows[0].id;
      }

      await setLocalProvenanceContext(client, {
        source_type: 'operational_api',
        actor_type: 'user',
        actor_id: userId,
        actor_role: 'customer',
        provenance_contract_version: 2,
      });

      const claimResult = await client.query(
        `SELECT result
         FROM public.claim_customer_portal_link_code(
           $1::uuid, $2::smallint[], $3::bytea[]
         )`,
        [
          userId,
          keyVersions,
          codeHmacs.map((digest) => `\\x${digest.toString('hex')}`),
        ],
      );
      if (claimResult.rows[0]?.result !== 'linked') {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return { linked: false };
      }

      const locationResult = await client.query(
        `SELECT public.set_customer_registration_location($1, $2) AS updated`,
        [userId, gymLocationId],
      );
      if (!locationResult.rows[0]?.updated) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return { linked: false };
      }

      await client.query(
        'SELECT public.update_customer_whatsapp($1, $2)',
        [userId, whatsappNumber],
      );

      await client.query('COMMIT');
      transactionStarted = false;
      return { linked: true, userId };
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async createCustomerAccount({
    name,
    email,
    passwordHash,
    whatsappNumber,
    gymLocationId,
  }) {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
      await client.query('BEGIN');
      transactionStarted = true;
      const result = await client.query(
        `SELECT *
         FROM public.register_customer_account($1, $2, $3, $4, $5)`,
        [name, email, passwordHash, whatsappNumber, gymLocationId],
      );
      await client.query('COMMIT');
      transactionStarted = false;
      return result.rows[0] || null;
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async saveSession(userId, tokenHash, expiresAt) {
    const result = await pool.query(
      `INSERT INTO sessions
       (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [userId, tokenHash, expiresAt],
    );

    return result.rows[0];
  },

  async rotateSession(userId, currentTokenHash, nextTokenHash, expiresAt) {
    const client = await pool.connect();
    let transactionStarted = false;

    try {
      await client.query('BEGIN');
      transactionStarted = true;

      const currentSession = await client.query(
        `UPDATE sessions
         SET revoked_at = clock_timestamp()
         WHERE user_id = $1
           AND refresh_token_hash = $2
           AND revoked_at IS NULL
           AND expires_at > clock_timestamp()
         RETURNING id`,
        [userId, currentTokenHash],
      );

      if (!currentSession.rowCount) {
        await client.query('ROLLBACK');
        transactionStarted = false;
        return false;
      }

      await client.query(
        `INSERT INTO sessions
         (user_id, refresh_token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [userId, nextTokenHash, expiresAt],
      );

      await client.query('COMMIT');
      transactionStarted = false;
      return true;
    } catch (error) {
      if (transactionStarted) await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async findSession(tokenHash) {
    const result = await pool.query(
      `SELECT id, user_id, refresh_token_hash, expires_at, revoked_at
       FROM sessions
       WHERE refresh_token_hash = $1
       AND revoked_at IS NULL
       AND expires_at > NOW()`,
      [tokenHash],
    );

    return result.rows[0];
  },

  async revokeSession(userId, tokenHash) {
    return pool.query(
      `UPDATE sessions SET revoked_at = clock_timestamp()
       WHERE user_id = $1
       AND refresh_token_hash = $2
       AND revoked_at IS NULL`,
      [userId, tokenHash],
    );
  },

  async findUserById(id) {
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
         ) AS whatsapp_number,
         EXISTS (
           SELECT 1
           FROM customers customer
           WHERE customer.user_id = user_account.id
             AND customer.status = 'active'
         ) AS has_active_customer_profile
       FROM users user_account
       LEFT JOIN gym_locations gym_location
         ON gym_location.id = user_account.gym_location_id
       WHERE user_account.id = $1`,
      [id],
    );

    return result.rows[0];
  },
};

export default AuthenticationRepositories;