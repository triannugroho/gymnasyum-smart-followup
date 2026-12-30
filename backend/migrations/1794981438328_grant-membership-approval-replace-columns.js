/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    GRANT SELECT (
      id, customer_id, gym_location_id, membership_package_id,
      membership_class_id, package_name_snapshot, membership_start,
      membership_end, contact_permission, pic_id, notes, status,
      created_by, purchased_at, created_at, updated_at, trainer_id,
      session_quota, session_usage_started_at
    ) ON TABLE public.customer_memberships TO gymnasium_app;

    GRANT SELECT (
      id, customer_id, gym_location_id, package_id, trainer_id,
      request_mode, target_membership_id, target_class_id,
      target_schedule_id, status, created_at, updated_at
    ) ON TABLE public.customer_membership_requests TO gymnasium_app;

    GRANT INSERT (
      customer_id, gym_location_id, membership_package_id,
      membership_class_id, trainer_id, membership_start,
      membership_end, session_quota, contact_permission, status,
      created_by, session_usage_started_at
    ) ON TABLE public.customer_memberships TO gymnasium_app;

    GRANT UPDATE (
      gym_location_id, membership_package_id, membership_class_id,
      trainer_id, membership_start, membership_end, session_quota,
      status, updated_at, created_by, session_usage_started_at,
      package_name_snapshot
    ) ON TABLE public.customer_memberships TO gymnasium_app;

    GRANT UPDATE (status, updated_at)
      ON TABLE public.customer_membership_requests TO gymnasium_app;

    GRANT INSERT (schedule_id, customer_id, membership_id)
      ON TABLE public.schedule_members TO gymnasium_app;
    GRANT UPDATE (membership_id, removed_at)
      ON TABLE public.schedule_members TO gymnasium_app;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    REVOKE SELECT (
      id, customer_id, gym_location_id, membership_package_id,
      membership_class_id, package_name_snapshot, membership_start,
      membership_end, contact_permission, pic_id, notes, status,
      created_by, purchased_at, created_at, updated_at, trainer_id,
      session_quota, session_usage_started_at
    ) ON TABLE public.customer_memberships FROM gymnasium_app;

    REVOKE SELECT (
      id, customer_id, gym_location_id, package_id, trainer_id,
      request_mode, target_membership_id, target_class_id,
      target_schedule_id, status, created_at, updated_at
    ) ON TABLE public.customer_membership_requests FROM gymnasium_app;

    REVOKE UPDATE (
      gym_location_id, membership_package_id, membership_class_id,
      trainer_id, membership_start, membership_end, session_quota,
      created_by, session_usage_started_at, package_name_snapshot
    ) ON TABLE public.customer_memberships FROM gymnasium_app;

    REVOKE INSERT (membership_id)
      ON TABLE public.schedule_members FROM gymnasium_app;
    REVOKE UPDATE (membership_id)
      ON TABLE public.schedule_members FROM gymnasium_app;
  `);
};
