/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE
      ON TABLE public.schedule_classes,
        public.schedule_packages,
        public.schedule_trainers,
        public.schedule_locations
      FROM PUBLIC, gymnasium_app;
  `);
};

/**
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('This migration is forward-only');
};
