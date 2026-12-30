/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    ALTER TABLE public.customer_membership_requests
      ALTER COLUMN package_id DROP NOT NULL,
      ADD COLUMN target_class_id uuid
        REFERENCES public.schedule_classes(id) ON DELETE RESTRICT,
      ADD COLUMN target_schedule_id uuid
        REFERENCES public.schedules(id) ON DELETE RESTRICT;

    REVOKE SELECT (target_class_id, target_schedule_id),
      INSERT (target_class_id, target_schedule_id)
      ON TABLE public.customer_membership_requests
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler, gymnasium_user_admin;
    GRANT SELECT (target_class_id, target_schedule_id),
      INSERT (target_class_id, target_schedule_id)
      ON TABLE public.customer_membership_requests TO gymnasium_app;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    ALTER TABLE public.customer_membership_requests
      DROP COLUMN target_schedule_id,
      DROP COLUMN target_class_id,
      ALTER COLUMN package_id SET NOT NULL;
  `);
};
