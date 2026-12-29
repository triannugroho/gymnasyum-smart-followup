const auditTables = [
  'attendance_audit_events',
  'customer_membership_audit_events',
  'customer_audit_events',
  'followup_recommendation_audit_events',
  'followup_audit_events',
  'gym_location_class_audit_events',
  'gym_location_package_audit_events',
  'gym_location_trainer_audit_events',
  'gym_location_audit_events',
  'reminder_audit_events',
  'schedule_class_audit_events',
  'schedule_location_audit_events',
  'schedule_member_audit_events',
  'schedule_package_audit_events',
  'schedule_trainer_audit_events',
  'schedule_audit_events',
  'staff_notification_audit_events',
];

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  const values = auditTables.map((table) => `'${table}'`).join(', ');

  pgm.sql(`
    DO $migration$
    DECLARE
      table_name text;
      column_names text;
    BEGIN
      FOREACH table_name IN ARRAY ARRAY[${values}] LOOP
        SELECT string_agg(quote_ident(attribute.attname), ', ')
        INTO column_names
        FROM pg_attribute AS attribute
        WHERE attribute.attrelid = format('public.%I', table_name)::regclass
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped;

        EXECUTE format(
          'REVOKE INSERT (%s) ON TABLE public.%I '
            || 'FROM PUBLIC, gymnasium_app, gymnasium_scheduler',
          column_names, table_name
        );
        EXECUTE format(
          'REVOKE INSERT ON TABLE public.%I FROM PUBLIC, gymnasium_app, gymnasium_scheduler',
          table_name
        );
      END LOOP;
    END;
    $migration$;
  `);
};

export const down = () => {
  throw new Error('This migration is forward-only');
};
