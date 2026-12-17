/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.createTable('gym_locations', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: pgm.func('gen_random_uuid()'),
    },
    name: {
      type: 'varchar(150)',
      notNull: true,
      unique: true,
    },
    status: {
      type: 'varchar(20)',
      notNull: true,
      default: 'active',
    },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  });
  pgm.addConstraint('gym_locations', 'gym_locations_status_check', {
    check: "status IN ('active', 'inactive')",
  });

  pgm.sql(`
    INSERT INTO gym_locations (name)
    VALUES ('Gymnasium Bintaro')
    ON CONFLICT (name) DO NOTHING;
  `);

  pgm.addColumn('users', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.createIndex('users', 'gym_location_id');

  const locationMasterTable = (masterColumn) => ({
    gym_location_id: {
      type: 'uuid',
      notNull: true,
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
    [masterColumn]: {
      type: 'uuid',
      notNull: true,
      references: masterColumn === 'package_id'
        ? 'schedule_packages'
        : masterColumn === 'class_id'
          ? 'schedule_classes'
          : 'schedule_trainers',
      onDelete: 'RESTRICT',
    },
    is_available: {
      type: 'boolean',
      notNull: true,
      default: true,
    },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  });

  pgm.createTable(
    'gym_location_packages',
    locationMasterTable('package_id'),
  );
  pgm.createTable(
    'gym_location_classes',
    locationMasterTable('class_id'),
  );
  pgm.createTable(
    'gym_location_trainers',
    locationMasterTable('trainer_id'),
  );
  pgm.addConstraint(
    'gym_location_packages',
    'gym_location_packages_unique',
    { unique: ['gym_location_id', 'package_id'] },
  );
  pgm.addConstraint(
    'gym_location_classes',
    'gym_location_classes_unique',
    { unique: ['gym_location_id', 'class_id'] },
  );
  pgm.addConstraint(
    'gym_location_trainers',
    'gym_location_trainers_unique',
    { unique: ['gym_location_id', 'trainer_id'] },
  );

  pgm.createTable('customer_memberships', {
    id: {
      type: 'uuid',
      primaryKey: true,
      default: pgm.func('gen_random_uuid()'),
    },
    customer_id: {
      type: 'uuid',
      notNull: true,
      references: 'customers',
      onDelete: 'RESTRICT',
    },
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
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
    package_name_snapshot: {
      type: 'varchar(150)',
    },
    membership_start: {
      type: 'date',
    },
    membership_end: {
      type: 'date',
      notNull: true,
    },
    contact_permission: {
      type: 'boolean',
      notNull: true,
      default: true,
    },
    pic_id: {
      type: 'uuid',
      references: 'users',
      onDelete: 'SET NULL',
    },
    notes: {
      type: 'text',
    },
    status: {
      type: 'varchar(20)',
      notNull: true,
      default: 'active',
    },
    created_by: {
      type: 'uuid',
      references: 'users',
      onDelete: 'SET NULL',
    },
    purchased_at: {
      type: 'timestamptz',
    },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('current_timestamp'),
    },
  });
  pgm.addConstraint(
    'customer_memberships',
    'customer_memberships_package_or_class_check',
    {
      check: `
        membership_package_id IS NOT NULL
        OR membership_class_id IS NOT NULL
        OR NULLIF(BTRIM(package_name_snapshot), '') IS NOT NULL
      `,
    },
  );
  pgm.addConstraint(
    'customer_memberships',
    'customer_memberships_status_check',
    { check: "status IN ('active', 'inactive')" },
  );
  pgm.addConstraint(
    'customer_memberships',
    'customer_memberships_dates_check',
    {
      check: 'membership_start IS NULL OR membership_start <= membership_end',
    },
  );
  pgm.createIndex(
    'customer_memberships',
    ['customer_id', 'gym_location_id', 'membership_end'],
  );
  pgm.createIndex(
    'customer_memberships',
    ['gym_location_id', 'membership_package_id'],
  );
  pgm.createIndex(
    'customer_memberships',
    ['gym_location_id', 'membership_class_id'],
  );
  pgm.createIndex(
    'customer_memberships',
    ['customer_id', 'gym_location_id'],
    {
      name: 'customer_memberships_one_active_per_location',
      unique: true,
      where: "status = 'active'",
    },
  );

  pgm.addColumn('schedules', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.createIndex('schedules', 'gym_location_id');

  pgm.addColumn('followups', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addColumn('followup_recommendations', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addColumn('reminders', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addColumn('followup_events', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addColumn('reminder_events', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addColumn('staff_notifications', {
    gym_location_id: {
      type: 'uuid',
      references: 'gym_locations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.createIndex('followups', 'gym_location_id');
  pgm.createIndex('followup_recommendations', 'gym_location_id');
  pgm.createIndex('reminders', 'gym_location_id');
  pgm.createIndex('followup_events', ['gym_location_id', 'created_at']);
  pgm.createIndex('reminder_events', ['gym_location_id', 'created_at']);
  pgm.createIndex('staff_notifications', ['gym_location_id', 'created_at']);
  pgm.dropIndex(
    'followup_recommendations',
    ['customer_id'],
    {
      name: 'followup_recommendations_pending_customer_unique',
    },
  );
  pgm.createIndex(
    'followup_recommendations',
    ['customer_id', 'gym_location_id'],
    {
      name: 'followup_recommendations_pending_customer_location_unique',
      unique: true,
      where: "status = 'pending'",
    },
  );

  pgm.sql(`
    INSERT INTO gym_location_packages (gym_location_id, package_id)
    SELECT location.id, package.id
    FROM gym_locations location
    CROSS JOIN schedule_packages package
    WHERE location.name = 'Gymnasium Bintaro'
    ON CONFLICT (gym_location_id, package_id) DO NOTHING;

    INSERT INTO gym_location_classes (gym_location_id, class_id)
    SELECT location.id, class.id
    FROM gym_locations location
    CROSS JOIN schedule_classes class
    WHERE location.name = 'Gymnasium Bintaro'
    ON CONFLICT (gym_location_id, class_id) DO NOTHING;

    INSERT INTO gym_location_trainers (gym_location_id, trainer_id)
    SELECT location.id, trainer.id
    FROM gym_locations location
    CROSS JOIN schedule_trainers trainer
    WHERE location.name = 'Gymnasium Bintaro'
    ON CONFLICT (gym_location_id, trainer_id) DO NOTHING;

    INSERT INTO customer_memberships
      (customer_id, gym_location_id, membership_package_id,
       membership_class_id, package_name_snapshot, membership_start,
       membership_end, contact_permission, pic_id, notes, status, created_by,
       created_at, updated_at)
    SELECT customer.id, NULL::uuid, customer.membership_package_id,
      customer.membership_class_id,
      CASE
        WHEN customer.membership_package_id IS NULL
          AND NULLIF(BTRIM(customer.membership_package), '') IS NOT NULL
          THEN customer.membership_package
        ELSE NULL
      END,
      customer.membership_start, customer.membership_end,
      customer.contact_permission, customer.pic_id, customer.notes,
      customer.status, customer.created_by, customer.created_at,
      customer.updated_at
    FROM customers customer
    WHERE (
        customer.membership_package_id IS NOT NULL
        OR customer.membership_class_id IS NOT NULL
        OR NULLIF(BTRIM(customer.membership_package), '') IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1
        FROM customer_memberships existing
        WHERE existing.customer_id = customer.id
          AND existing.gym_location_id IS NULL
      );

    UPDATE schedules schedule
    SET gym_location_id = location.id
    FROM gym_locations location
    JOIN schedule_locations venue
      ON LOWER(BTRIM(venue.name)) IN (
        'gymnasium bintaro',
        'gymnasyum bintaro'
      )
    WHERE location.name = 'Gymnasium Bintaro'
      AND schedule.location_id = venue.id;

    UPDATE reminders reminder
    SET gym_location_id = schedule.gym_location_id
    FROM schedules schedule
    WHERE reminder.schedule_id = schedule.id;

    UPDATE followups followup
    SET gym_location_id = reminder.gym_location_id
    FROM reminders reminder
    WHERE followup.reminder_id = reminder.id;

    UPDATE reminder_events event
    SET gym_location_id = reminder.gym_location_id
    FROM reminders reminder
    WHERE event.reminder_id = reminder.id;

    UPDATE followup_events event
    SET gym_location_id = followup.gym_location_id
    FROM followups followup
    WHERE event.followup_id = followup.id;

    UPDATE reminder_events event
    SET gym_location_id = reminder.gym_location_id
    FROM reminders reminder
    WHERE event.reminder_id = reminder.id;
  `);
};

/**
 * Schema and data are deliberately retained on rollback to avoid losing
 * customer membership and activity history.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {};
