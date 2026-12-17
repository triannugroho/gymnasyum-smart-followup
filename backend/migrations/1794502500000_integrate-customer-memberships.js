/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.addColumns('schedule_packages', {
    usage_type: {
      type: 'varchar(32)',
    },
  });

  pgm.sql(`
    UPDATE schedule_packages
    SET usage_type = CASE
      WHEN name IN (
        'Group Class Regular 4 sesi',
        'Group Class Regular 8 sesi',
        'Group Class Regular 12 sesi'
      ) THEN 'group_class'
      WHEN name IN (
        'Personal Training 8 sesi Junior Coach',
        'Trial Personal Training 1 sesi Junior Coach'
      ) THEN 'personal_training'
      WHEN name = 'Open Gym 4 sesi' THEN 'open_gym'
      ELSE NULL
    END;

    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM schedule_packages WHERE usage_type IS NULL
      ) THEN
        RAISE EXCEPTION
          'Every existing schedule package must be assigned a usage type before migration.';
      END IF;
    END
    $$;

    ALTER TABLE schedule_packages
      ALTER COLUMN usage_type SET NOT NULL;
  `);

  pgm.addConstraint('schedule_packages', 'schedule_packages_usage_type_check', {
    check: "usage_type IN ('group_class', 'personal_training', 'open_gym')",
  });

  pgm.addColumns('customers', {
    membership_package_id: {
      type: 'uuid',
      references: 'schedule_packages',
      onDelete: 'RESTRICT',
    },
    membership_class_id: {
      type: 'uuid',
      references: 'schedule_classes',
      onDelete: 'RESTRICT',
    },
  });

  pgm.addConstraint('customers', 'customers_membership_class_requires_package_check', {
    check: 'membership_class_id IS NULL OR membership_package_id IS NOT NULL',
  });

  pgm.createIndex('customers', 'membership_package_id');
  pgm.createIndex('customers', 'membership_class_id');
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropIndex('customers', 'membership_class_id');
  pgm.dropIndex('customers', 'membership_package_id');
  pgm.dropConstraint('customers', 'customers_membership_class_requires_package_check');
  pgm.dropColumns('customers', [
    'membership_class_id',
    'membership_package_id',
  ]);
  pgm.dropConstraint('schedule_packages', 'schedule_packages_usage_type_check');
  pgm.dropColumns('schedule_packages', 'usage_type');
};
