/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    UPDATE schedule_packages package
    SET session_quota = built_in.session_quota
    FROM (
      VALUES
        ('Group Class Regular 4 sesi', 4),
        ('Group Class Regular 8 sesi', 8),
        ('Group Class Regular 12 sesi', 12),
        ('Personal Training 8 sesi Junior Coach', 8),
        ('Trial Personal Training 1 sesi Junior Coach', 1),
        ('Open Gym 4 sesi', 4)
    ) AS built_in(package_name, session_quota)
    WHERE package.name = built_in.package_name
      AND package.session_quota IS NULL
  `);

  pgm.sql(`
    WITH built_in_packages(package_name, default_session_quota) AS (
      VALUES
        ('Group Class Regular 4 sesi', 4),
        ('Group Class Regular 8 sesi', 8),
        ('Group Class Regular 12 sesi', 12),
        ('Personal Training 8 sesi Junior Coach', 8),
        ('Trial Personal Training 1 sesi Junior Coach', 1),
        ('Open Gym 4 sesi', 4)
    ),
    package_quotas AS (
      SELECT package.id, package.name, package.session_quota
      FROM schedule_packages package
      JOIN built_in_packages built_in
        ON built_in.package_name = package.name
    )
    UPDATE customer_memberships membership
    SET session_quota = package_quotas.session_quota
    FROM package_quotas
    WHERE membership.session_quota IS NULL
      AND package_quotas.session_quota IS NOT NULL
      AND (
        membership.membership_package_id = package_quotas.id
        OR (
          membership.membership_package_id IS NULL
          AND membership.package_name_snapshot = package_quotas.name
        )
      )
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  // Keep backfilled quota data; resetting it could erase later package edits.
};
