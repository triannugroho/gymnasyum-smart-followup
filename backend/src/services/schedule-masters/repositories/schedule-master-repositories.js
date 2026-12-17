import pool from '../../../config/database.js';

const tables = Object.freeze({
  classes: 'schedule_classes',
  packages: 'schedule_packages',
  trainers: 'schedule_trainers',
  locations: 'schedule_locations',
});

const editableMasters = Object.freeze({
  classes: {
    table: 'schedule_classes',
    fields: ['name'],
    returning: 'id, name',
  },
  packages: {
    table: 'schedule_packages',
    fields: ['name', 'usage_type', 'session_quota'],
    returning: `id, name, usage_type AS "usageType",
      session_quota AS "sessionQuota"`,
  },
  trainers: {
    table: 'schedule_trainers',
    fields: [
      'name',
      'tier',
      'specialization',
      'whatsapp_number',
      'is_active',
    ],
    returning: `id, name, tier, specialization,
      whatsapp_number AS "whatsappNumber", is_active AS "isActive"`,
  },
});

const findAll = async (locationId) => {
  const entries = await Promise.all(
    Object.entries(tables).map(async ([resource, table]) => {
      const columns = resource === 'packages'
        ? `master.id, master.name, master.usage_type AS "usageType",
          master.session_quota AS "sessionQuota"`
        : resource === 'trainers'
          ? 'master.id, master.name, master.is_active AS "isActive"'
          : 'master.id, master.name';
      const locationMapping = {
        classes: ['gym_location_classes', 'class_id'],
        packages: ['gym_location_packages', 'package_id'],
        trainers: ['gym_location_trainers', 'trainer_id'],
      }[resource];
      const result = await pool.query(
        locationMapping
          ? `SELECT ${columns}
             FROM ${table} master
             JOIN ${locationMapping[0]} mapping
               ON mapping.${locationMapping[1]} = master.id
               AND mapping.gym_location_id = $1
               AND mapping.is_available = TRUE
               WHERE master.archived_at IS NULL
                 ${resource === 'trainers' ? 'AND master.is_active = TRUE' : ''}
             ORDER BY master.name`
          : `SELECT ${columns}
             FROM ${table} master
             WHERE master.archived_at IS NULL
             ORDER BY master.name`,
        locationMapping ? [locationId] : [],
      );
      return [resource, result.rows];
    }),
  );
  return Object.fromEntries(entries);
};

const masterColumns = (resource) => {
  const config = editableMasters[resource];
  if (!config) throw new Error('Unsupported schedule master resource');
  return config;
};

const createMaster = async (resource, data) => {
  const config = masterColumns(resource);
  const fields = config.fields.filter((field) => Object.hasOwn(data, field));
  const values = fields.map((field) => data[field]);
  const placeholders = values.map((value, index) => `$${index + 1}`);

  try {
    const result = await pool.query(
      `INSERT INTO ${config.table} (${fields.join(', ')})
       VALUES (${placeholders.join(', ')})
       RETURNING ${config.returning}`,
      values,
    );
    return { master: result.rows[0] };
  } catch (error) {
    if (error.code === '23505') return { duplicate: true };
    throw error;
  }
};

const updatePackageMaster = async (id, data) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await client.query(
      `SELECT usage_type, session_quota
       FROM schedule_packages
       WHERE id = $1 AND archived_at IS NULL
       FOR UPDATE`,
      [id],
    );
    if (!existing.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    if (existing.rows[0].usage_type !== data.usage_type) {
      const usage = await client.query(
        `SELECT EXISTS (
           SELECT 1 FROM schedules WHERE package_id = $1
           UNION ALL
           SELECT 1
           FROM customer_memberships
           WHERE membership_package_id = $1
         ) AS is_used`,
        [id],
      );
      if (usage.rows[0].is_used) {
        await client.query('ROLLBACK');
        return { usageTypeInUse: true };
      }
    }

    const result = await client.query(
      `UPDATE schedule_packages
       SET name = $1, usage_type = $2, session_quota = $3, updated_at = NOW()
       WHERE id = $4 AND archived_at IS NULL
       RETURNING id, name, usage_type AS "usageType",
         session_quota AS "sessionQuota"`,
      [
        data.name,
        data.usage_type,
        Object.hasOwn(data, 'session_quota')
          ? data.session_quota
          : existing.rows[0].session_quota,
        id,
      ],
    );
    await client.query('COMMIT');
    return { master: result.rows[0] };
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') return { duplicate: true };
    throw error;
  } finally {
    client.release();
  }
};

const updateMaster = async (resource, id, data) => {
  if (resource === 'packages') return updatePackageMaster(id, data);

  const config = masterColumns(resource);
  const fields = config.fields.filter((field) => Object.hasOwn(data, field));
  const values = fields.map((field) => data[field]);
  const assignments = fields.map(
    (field, index) => `${field} = $${index + 1}`,
  );
  assignments.push('updated_at = NOW()');
  values.push(id);

  try {
    const result = await pool.query(
      `UPDATE ${config.table}
       SET ${assignments.join(', ')}
       WHERE id = $${values.length} AND archived_at IS NULL
       RETURNING ${config.returning}`,
      values,
    );
    return result.rowCount
      ? { master: result.rows[0] }
      : { notFound: true };
  } catch (error) {
    if (error.code === '23505') return { duplicate: true };
    throw error;
  }
};

const deleteMaster = async (resource, id) => {
  const config = masterColumns(resource);
  try {
    const result = await pool.query(
      `DELETE FROM ${config.table}
       WHERE id = $1 AND archived_at IS NULL
       RETURNING id`,
      [id],
    );
    return result.rowCount
      ? { deleted: true }
      : { notFound: true };
  } catch (error) {
    if (error.code === '23503') return { inUse: true };
    throw error;
  }
};

const archiveMaster = async (resource, id) => {
  const config = masterColumns(resource);
  const trainerUpdate = resource === 'trainers'
    ? ', is_active = FALSE'
    : '';
  const result = await pool.query(
    `UPDATE ${config.table}
     SET archived_at = NOW(), updated_at = NOW()${trainerUpdate}
     WHERE id = $1 AND archived_at IS NULL
     RETURNING id`,
    [id],
  );
  return result.rowCount
    ? { archived: true }
    : { notFound: true };
};

const restoreMaster = async (resource, id) => {
  const config = masterColumns(resource);
  try {
    const result = await pool.query(
      `UPDATE ${config.table}
       SET archived_at = NULL, updated_at = NOW()
       WHERE id = $1 AND archived_at IS NOT NULL
       RETURNING id`,
      [id],
    );
    return result.rowCount
      ? { restored: true }
      : { notFound: true };
  } catch (error) {
    if (error.code === '23505') return { duplicate: true };
    throw error;
  }
};

const ScheduleMasterRepositories = {
  findAll,
  createMaster,
  updateMaster,
  deleteMaster,
  archiveMaster,
  restoreMaster,
};

export default ScheduleMasterRepositories;
