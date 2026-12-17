import pool from '../../../config/database.js';

const masterTables = Object.freeze({
  packages: {
    table: 'gym_location_packages',
    idColumn: 'package_id',
    source: 'schedule_packages',
    idsField: 'packageIds',
    selectColumns: `master.id, master.name, master.usage_type AS "usageType",
      master.session_quota AS "sessionQuota",
      master.archived_at AS "archivedAt"`,
  },
  classes: {
    table: 'gym_location_classes',
    idColumn: 'class_id',
    source: 'schedule_classes',
    idsField: 'classIds',
    selectColumns: 'master.id, master.name, master.archived_at AS "archivedAt"',
  },
  trainers: {
    table: 'gym_location_trainers',
    idColumn: 'trainer_id',
    source: 'schedule_trainers',
    idsField: 'trainerIds',
    selectColumns: `master.id, master.name, master.tier,
      master.specialization, master.whatsapp_number AS "whatsappNumber",
      master.is_active AS "isActive",
      master.archived_at AS "archivedAt"`,
  },
});

const findAll = async () => {
  const result = await pool.query(
    `SELECT location.id, location.name, location.status,
       (SELECT COUNT(*)::int FROM schedules schedule
        WHERE schedule.gym_location_id IS NULL AND schedule.deleted_at IS NULL)
          AS "unmappedScheduleCount",
       (SELECT COUNT(*)::int FROM customer_memberships membership
        WHERE membership.gym_location_id IS NULL
          OR (
            membership.membership_package_id IS NULL
            AND membership.package_name_snapshot IS NOT NULL
          ))
         AS "unmappedMembershipCount"
     FROM gym_locations location
     ORDER BY location.name`,
  );
  return result.rows;
};

const findActiveForRegistration = async () => {
  const result = await pool.query(
    `SELECT id, name
     FROM gym_locations
     WHERE status = 'active'
     ORDER BY name`,
  );
  return result.rows;
};

const create = async (name) => {
  try {
    const result = await pool.query(
      `INSERT INTO gym_locations (name)
       VALUES ($1)
       RETURNING id, name, status`,
      [name],
    );
    return { location: result.rows[0] };
  } catch (error) {
    if (error.code === '23505') return { duplicate: true };
    throw error;
  }
};

const update = async (id, data) => {
  const fields = Object.keys(data).filter(
    (field) => ['name', 'status'].includes(field),
  );
  const values = fields.map((field) => data[field]);
  const assignments = fields.map(
    (field, index) => `${field} = $${index + 1}`,
  );
  assignments.push('updated_at = NOW()');
  values.push(id);

  try {
    const result = await pool.query(
      `UPDATE gym_locations
       SET ${assignments.join(', ')}
       WHERE id = $${values.length}
       RETURNING id, name, status`,
      values,
    );
    return result.rowCount
      ? { location: result.rows[0] }
      : { notFound: true };
  } catch (error) {
    if (error.code === '23505') return { duplicate: true };
    throw error;
  }
};

const findMasterData = async (locationId, includeArchived = false) => {
  const entries = await Promise.all(
    Object.entries(masterTables).map(async ([resource, config]) => {
      const result = await pool.query(
        `SELECT ${config.selectColumns},
           COALESCE(mapping.is_available, FALSE) AS "isAvailable"
         FROM ${config.source} master
         LEFT JOIN ${config.table} mapping
           ON mapping.${config.idColumn} = master.id
           AND mapping.gym_location_id = $1
         WHERE ($2::boolean OR master.archived_at IS NULL)
         ORDER BY master.name`,
        [locationId, includeArchived],
      );
      return [resource, result.rows];
    }),
  );
  return Object.fromEntries(entries);
};

const updateMasterData = async (locationId, data) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locationResult = await client.query(
      'SELECT id FROM gym_locations WHERE id = $1 FOR UPDATE',
      [locationId],
    );
    if (!locationResult.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    for (const config of Object.values(masterTables)) {
      const ids = data[config.idsField];
      const existing = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM ${config.source}
           WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`,
        [ids],
      );
      if (existing.rows[0].count !== ids.length) {
        await client.query('ROLLBACK');
        return { invalidMaster: true };
      }

      await client.query(
        `UPDATE ${config.table}
         SET is_available = FALSE, updated_at = NOW()
         WHERE gym_location_id = $1`,
        [locationId],
      );
      for (const masterId of ids) {
        await client.query(
          `INSERT INTO ${config.table}
             (gym_location_id, ${config.idColumn}, is_available)
           VALUES ($1, $2, TRUE)
           ON CONFLICT (gym_location_id, ${config.idColumn})
           DO UPDATE SET is_available = TRUE, updated_at = NOW()`,
          [locationId, masterId],
        );
      }
    }

    await client.query('COMMIT');
    return { data: await findMasterData(locationId) };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const findPendingMappings = async () => {
  const [schedules, membershipSummary] = await Promise.all([
    pool.query(
      `SELECT schedule.id,
         COUNT(DISTINCT attendance.id)::int AS "attendanceCount",
         COUNT(DISTINCT reminder.id)::int AS "reminderCount"
       FROM schedules schedule
       LEFT JOIN attendances attendance ON attendance.schedule_id = schedule.id
       LEFT JOIN reminders reminder ON reminder.schedule_id = schedule.id
       WHERE schedule.gym_location_id IS NULL
         AND schedule.deleted_at IS NULL
       GROUP BY schedule.id
       ORDER BY MAX(schedule.starts_at) DESC`,
    ),
    pool.query(
      `SELECT
         COUNT(*)::int AS "totalPending",
         COUNT(*) FILTER (
           WHERE gym_location_id IS NULL
         )::int AS "needsLocationMapping",
         COUNT(*) FILTER (
           WHERE membership_package_id IS NULL
             AND package_name_snapshot IS NOT NULL
         )::int AS "needsPackageMapping"
       FROM customer_memberships
       WHERE gym_location_id IS NULL
         OR (
           membership_package_id IS NULL
           AND package_name_snapshot IS NOT NULL
         )`,
    ),
  ]);
  return {
    schedules: schedules.rows,
    memberships: membershipSummary.rows[0],
  };
};

const locationExists = async (locationId) => {
  const result = await pool.query(
    'SELECT EXISTS(SELECT 1 FROM gym_locations WHERE id = $1) AS exists',
    [locationId],
  );
  return result.rows[0].exists;
};

const mapSchedule = async (locationId, scheduleId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `SELECT id, gym_location_id
       FROM schedules
       WHERE id = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [scheduleId],
    );
    if (!result.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }
    if (
      result.rows[0].gym_location_id
      && result.rows[0].gym_location_id !== locationId
    ) {
      await client.query('ROLLBACK');
      return { mappingConflict: true };
    }

    const relatedLocationConflict = await client.query(
      `SELECT EXISTS(
         SELECT 1 FROM reminders
         WHERE schedule_id = $1
           AND gym_location_id IS NOT NULL
           AND gym_location_id <> $2
       ) AS has_conflict`,
      [scheduleId, locationId],
    );
    if (relatedLocationConflict.rows[0].has_conflict) {
      await client.query('ROLLBACK');
      return { mappingConflict: true };
    }

    const branch = await client.query(
      'SELECT id FROM gym_locations WHERE id = $1',
      [locationId],
    );
    if (!branch.rowCount) {
      await client.query('ROLLBACK');
      return { invalidLocation: true };
    }

    await client.query(
      `UPDATE schedules
       SET gym_location_id = $1, updated_at = NOW()
       WHERE id = $2`,
      [locationId, scheduleId],
    );
    await client.query(
      `UPDATE reminders
       SET gym_location_id = $1, updated_at = NOW()
       WHERE schedule_id = $2 AND gym_location_id IS NULL`,
      [locationId, scheduleId],
    );
    await client.query(
      `UPDATE followups followup
       SET gym_location_id = $1, updated_at = NOW()
       WHERE followup.gym_location_id IS NULL
         AND followup.reminder_id IN (
           SELECT id FROM reminders
           WHERE schedule_id = $2 AND gym_location_id = $1
         )`,
      [locationId, scheduleId],
    );
    await client.query('COMMIT');
    return { mapped: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const mapMembershipPackage = async (locationId, membershipId, packageId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const membership = await client.query(
      `SELECT id, membership_package_id
       FROM customer_memberships
       WHERE id = $1 AND gym_location_id = $2
       FOR UPDATE`,
      [membershipId, locationId],
    );
    if (!membership.rowCount) {
      await client.query('ROLLBACK');
      return { notFoundOrInvalid: true };
    }

    if (membership.rows[0].membership_package_id) {
      await client.query('ROLLBACK');
      return membership.rows[0].membership_package_id === packageId
        ? { mapped: true }
        : { mappingConflict: true };
    }

    const availablePackage = await client.query(
      `SELECT 1
       FROM gym_location_packages
       WHERE gym_location_id = $1
         AND package_id = $2
         AND is_available = TRUE`,
      [locationId, packageId],
    );
    if (!availablePackage.rowCount) {
      await client.query('ROLLBACK');
      return { notFoundOrInvalid: true };
    }

    await client.query(
      `UPDATE customer_memberships
       SET membership_package_id = $1, updated_at = NOW()
       WHERE id = $2`,
      [packageId, membershipId],
    );
    await client.query('COMMIT');
    return { mapped: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const mapMembershipLocation = async (locationId, membershipId) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const branch = await client.query(
      'SELECT id FROM gym_locations WHERE id = $1 FOR SHARE',
      [locationId],
    );
    if (!branch.rowCount) {
      await client.query('ROLLBACK');
      return { invalidLocation: true };
    }

    const membership = await client.query(
      `SELECT id, customer_id, status, gym_location_id
       FROM customer_memberships
       WHERE id = $1
       FOR UPDATE`,
      [membershipId],
    );
    if (!membership.rowCount) {
      await client.query('ROLLBACK');
      return { notFound: true };
    }

    const currentLocationId = membership.rows[0].gym_location_id;
    if (currentLocationId && currentLocationId !== locationId) {
      await client.query('ROLLBACK');
      return { mappingConflict: true };
    }

    if (!currentLocationId) {
      if (membership.rows[0].status === 'active') {
        const activeMembership = await client.query(
          `SELECT EXISTS(
             SELECT 1
             FROM customer_memberships
             WHERE customer_id = $1
               AND gym_location_id = $2
               AND status = 'active'
               AND id <> $3
           ) AS exists`,
          [
            membership.rows[0].customer_id,
            locationId,
            membershipId,
          ],
        );
        if (activeMembership.rows[0].exists) {
          await client.query('ROLLBACK');
          return { activeMembershipConflict: true };
        }
      }

      await client.query(
        `UPDATE customer_memberships
         SET gym_location_id = $1, updated_at = NOW()
         WHERE id = $2 AND gym_location_id IS NULL`,
        [locationId, membershipId],
      );
    }

    await client.query('COMMIT');
    return { mapped: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

const LocationRepositories = {
  findAll,
  findActiveForRegistration,
  create,
  update,
  findMasterData,
  updateMasterData,
  findPendingMappings,
  locationExists,
  mapSchedule,
  mapMembershipLocation,
  mapMembershipPackage,
};

export default LocationRepositories;
