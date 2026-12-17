/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.dropConstraint(
    'customers',
    'customers_membership_class_requires_package_check',
  );
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.addConstraint(
    'customers',
    'customers_membership_class_requires_package_check',
    {
      check: 'membership_class_id IS NULL OR membership_package_id IS NOT NULL',
    },
  );
};
