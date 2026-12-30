/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.dropIndex(
    'customer_memberships',
    ['customer_id', 'gym_location_id'],
    {
      name: 'customer_memberships_one_active_per_location',
      ifExists: true,
    },
  );
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.createIndex(
    'customer_memberships',
    ['customer_id', 'gym_location_id'],
    {
      name: 'customer_memberships_one_active_per_location',
      unique: true,
      where: "status = 'active'",
    },
  );
};
