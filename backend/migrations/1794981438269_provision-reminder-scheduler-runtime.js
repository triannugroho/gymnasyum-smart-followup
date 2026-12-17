/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_roles
        WHERE rolname = 'gymnasium_scheduler'
          AND rolcanlogin
      ) THEN
        RAISE EXCEPTION 'A LOGIN role named gymnasium_scheduler is required';
      END IF;

      IF pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_owner', 'MEMBER'
        )
        OR pg_catalog.pg_has_role(
          'gymnasium_scheduler', 'gymnasium_app', 'MEMBER'
        ) THEN
        RAISE EXCEPTION 'Scheduler role must be separate from owner and API roles';
      END IF;
    END;
    $preflight$;

    REVOKE ALL ON TABLE
      public.provenance_source_types,
      public.provenance_writer_role_map,
      public.provenance_write_gaps,
      public.data_ingestion_batches,
      public.data_ingestion_batch_attempts,
      public.data_ingestion_batch_effects
      FROM PUBLIC, gymnasium_app, gymnasium_scheduler;

    GRANT USAGE ON SCHEMA public TO gymnasium_scheduler;
    GRANT SELECT ON TABLE
      public.provenance_source_types,
      public.provenance_writer_role_map
      TO gymnasium_scheduler, gymnasium_app;
    GRANT INSERT ON TABLE public.provenance_write_gaps TO gymnasium_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE
      public.data_ingestion_batches,
      public.data_ingestion_batch_attempts,
      public.data_ingestion_batch_effects
      TO gymnasium_scheduler;

    REVOKE ALL ON TABLE
      public.schedules,
      public.schedule_members,
      public.customers,
      public.customer_memberships,
      public.attendances,
      public.reminders,
      public.reminder_events,
      public.followups,
      public.followup_events,
      public.followup_recommendations,
      public.gym_locations,
      public.staff_notifications
      FROM gymnasium_scheduler;

    GRANT SELECT ON TABLE
      public.schedules,
      public.schedule_members,
      public.customers,
      public.customer_memberships,
      public.attendances,
      public.followups,
      public.followup_events,
      public.gym_locations
      TO gymnasium_scheduler;
    GRANT SELECT, INSERT, UPDATE ON TABLE
      public.reminders
      TO gymnasium_scheduler;
    GRANT INSERT ON TABLE
      public.reminder_events,
      public.staff_notifications
      TO gymnasium_scheduler;
    GRANT SELECT (id, role, is_active, gym_location_id)
      ON TABLE public.users TO gymnasium_scheduler;
    GRANT SELECT (
      customer_id, gym_location_id, created_at, status, source_snapshot
    ) ON TABLE public.followup_recommendations TO gymnasium_scheduler;
    GRANT INSERT (
      customer_id, status, priority, reason, recommended_action,
      source_snapshot, assigned_to, gym_location_id
    ) ON TABLE public.followup_recommendations TO gymnasium_scheduler;
    GRANT UPDATE (
      priority, reason, recommended_action, source_snapshot, draft_message,
      updated_at
    ) ON TABLE public.followup_recommendations TO gymnasium_scheduler;

    INSERT INTO public.provenance_writer_role_map (
      login_role, source_type, contract_version, is_active
    )
    VALUES ('gymnasium_scheduler', 'scheduler', 2, TRUE)
    ON CONFLICT (login_role) DO NOTHING;

    DO $verify_mapping$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM public.provenance_writer_role_map
        WHERE login_role = 'gymnasium_scheduler'
          AND source_type = 'scheduler'
          AND contract_version = 2
          AND is_active = TRUE
      ) THEN
        RAISE EXCEPTION 'gymnasium_scheduler has a conflicting provenance mapping';
      END IF;
    END;
    $verify_mapping$;
  `);
};

export const down = () => {
  throw new Error('Scheduler runtime provisioning is intentionally forward-only.');
};
