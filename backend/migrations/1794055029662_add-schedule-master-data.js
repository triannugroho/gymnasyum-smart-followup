/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  const masterTable = () => ({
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

  pgm.createTable('schedule_classes', masterTable());
  pgm.createTable('schedule_packages', masterTable());
  pgm.createTable('schedule_trainers', masterTable());
  pgm.createTable('schedule_locations', masterTable());

  pgm.addColumns('schedules', {
    class_id: {
      type: 'uuid',
      references: 'schedule_classes',
      onDelete: 'RESTRICT',
    },
    package_id: {
      type: 'uuid',
      references: 'schedule_packages',
      onDelete: 'RESTRICT',
    },
    trainer_id: {
      type: 'uuid',
      references: 'schedule_trainers',
      onDelete: 'RESTRICT',
    },
    location_id: {
      type: 'uuid',
      references: 'schedule_locations',
      onDelete: 'RESTRICT',
    },
  });

  pgm.createIndex('schedules', 'class_id');
  pgm.createIndex('schedules', 'package_id');
  pgm.createIndex('schedules', 'trainer_id');
  pgm.createIndex('schedules', 'location_id');

  pgm.sql(`
    INSERT INTO schedule_classes (name) VALUES
      ('Push Day'),
      ('Upper Body & Core Sculpt (Woman Only)'),
      ('Calisthenic Night'),
      ('Suspension Class'),
      ('Boxing for Beginner'),
      ('Calisthenic Flow'),
      ('Bubble Butt'),
      ('Pull Day'),
      ('Full Body Workout (Women Only)')
    ON CONFLICT (name) DO NOTHING;

    INSERT INTO schedule_packages (name) VALUES
      ('Group Class Regular 4 sesi'),
      ('Group Class Regular 8 sesi'),
      ('Group Class Regular 12 sesi'),
      ('Personal Training 8 sesi Junior Coach'),
      ('Trial Personal Training 1 sesi Junior Coach'),
      ('Open Gym 4 sesi')
    ON CONFLICT (name) DO NOTHING;

    INSERT INTO schedule_trainers (name)
    SELECT DISTINCT BTRIM(trainer_name)
    FROM schedules
    WHERE trainer_name IS NOT NULL AND BTRIM(trainer_name) <> ''
    ON CONFLICT (name) DO NOTHING;

    UPDATE schedules schedule
    SET trainer_id = trainer.id
    FROM schedule_trainers trainer
    WHERE schedule.trainer_id IS NULL
      AND BTRIM(schedule.trainer_name) = trainer.name;

    INSERT INTO schedule_locations (name)
    SELECT DISTINCT BTRIM(location)
    FROM schedules
    WHERE location IS NOT NULL AND BTRIM(location) <> ''
    ON CONFLICT (name) DO NOTHING;

    UPDATE schedules schedule
    SET location_id = location.id
    FROM schedule_locations location
    WHERE schedule.location_id IS NULL
      AND BTRIM(schedule.location) = location.name;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.dropColumns('schedules', [
    'class_id',
    'package_id',
    'trainer_id',
    'location_id',
  ]);
  pgm.dropTable('schedule_locations');
  pgm.dropTable('schedule_trainers');
  pgm.dropTable('schedule_packages');
  pgm.dropTable('schedule_classes');
};
