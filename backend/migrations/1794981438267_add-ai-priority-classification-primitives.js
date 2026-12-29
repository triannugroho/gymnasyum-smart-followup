/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    ALTER TABLE public.ml_example_labels
      DROP CONSTRAINT ml_example_labels_label_value_check;
    ALTER TABLE public.ml_example_labels
      ADD CONSTRAINT ml_example_labels_label_value_check
      CHECK (
        jsonb_typeof(label_value) IN ('number', 'boolean')
        OR (
          jsonb_typeof(label_value) = 'string'
          AND label_value #>> '{}' IN ('low', 'medium', 'high')
        )
      );

    CREATE FUNCTION public.get_followup_priority_features(
      p_customer_id UUID,
      p_gym_location_id UUID,
      p_prediction_at TIMESTAMPTZ
    )
    RETURNS JSONB
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public, pg_temp
    AS $function$
    DECLARE
      customer_status TEXT;
      membership_state JSONB;
      membership_start DATE;
      membership_end DATE;
      prediction_local_date DATE;
      attendance_counts RECORD;
      reminder_counts RECORD;
      followup_counts RECORD;
    BEGIN
      IF p_customer_id IS NULL
        OR p_gym_location_id IS NULL
        OR p_prediction_at IS NULL
        OR p_prediction_at > pg_catalog.clock_timestamp() THEN
        RAISE EXCEPTION 'Invalid priority feature extraction boundary'
          USING ERRCODE = '22023';
      END IF;

      prediction_local_date :=
        (p_prediction_at AT TIME ZONE 'Asia/Jakarta')::date;

      SELECT audit.after_state ->> 'status'
      INTO customer_status
      FROM public.customer_audit_events audit
      WHERE audit.customer_id = p_customer_id
        AND audit.recorded_at <= p_prediction_at
        AND audit.event_type <> 'delete'
        AND audit.source_type IN ('operational_api', 'manual_admin')
      ORDER BY audit.recorded_at DESC, audit.event_id DESC
      LIMIT 1;

      IF customer_status IS DISTINCT FROM 'active' THEN
        RETURN NULL;
      END IF;

      SELECT membership.after_state
      INTO membership_state
      FROM (
        SELECT DISTINCT ON (audit.membership_id)
          audit.membership_id,
          audit.event_type,
          audit.after_state
        FROM public.customer_membership_audit_events audit
        WHERE audit.recorded_at <= p_prediction_at
          AND audit.source_type IN ('operational_api', 'manual_admin')
        ORDER BY audit.membership_id,
          audit.recorded_at DESC, audit.event_id DESC
      ) membership
      WHERE membership.event_type <> 'delete'
        AND membership.after_state ->> 'customer_id' = p_customer_id::text
        AND membership.after_state ->> 'gym_location_id'
          = p_gym_location_id::text
        AND membership.after_state ->> 'status' = 'active'
        AND membership.after_state ->> 'contact_permission' = 'true'
        AND (
          NULLIF(membership.after_state ->> 'membership_start', '') IS NULL
          OR (membership.after_state ->> 'membership_start')::date
            <= prediction_local_date
        )
        AND (membership.after_state ->> 'membership_end')::date
          >= prediction_local_date
      ORDER BY
        (membership.after_state ->> 'membership_end')::date DESC,
        membership.membership_id
      LIMIT 1;

      IF membership_state IS NULL THEN
        RETURN NULL;
      END IF;

      membership_start :=
        NULLIF(membership_state ->> 'membership_start', '')::date;
      membership_end := (membership_state ->> 'membership_end')::date;

      SELECT
        COUNT(*)::integer AS total,
        COUNT(*) FILTER (WHERE attendance_state.status = 'present')::integer AS present,
        COUNT(*) FILTER (WHERE attendance_state.status = 'late')::integer AS late,
        COUNT(*) FILTER (WHERE attendance_state.status = 'absent')::integer AS absent,
        COUNT(*) FILTER (WHERE attendance_state.status = 'excused')::integer AS excused
      INTO attendance_counts
      FROM (
        SELECT checkin.attendance_id,
          (
            SELECT COALESCE(
              event.metadata ->> 'to_status',
              event.metadata ->> 'status'
            )
            FROM public.attendance_events event
            WHERE event.attendance_id = checkin.attendance_id
              AND event.customer_id = p_customer_id
              AND event.gym_location_id = p_gym_location_id
              AND event.recorded_at <= p_prediction_at
              AND event.event_at < p_prediction_at
            ORDER BY event.recorded_at DESC, event.event_id DESC
            LIMIT 1
          ) AS status
        FROM public.attendance_events checkin
        WHERE checkin.customer_id = p_customer_id
          AND checkin.gym_location_id = p_gym_location_id
          AND checkin.event_type = 'attendance.checked_in'
          AND checkin.recorded_at <= p_prediction_at
          AND checkin.event_at >= p_prediction_at - INTERVAL '30 days'
          AND checkin.event_at < p_prediction_at
      ) attendance_state;

      SELECT
        COUNT(*) FILTER (WHERE event.new_status = 'sent')::integer AS sent,
        COUNT(*) FILTER (WHERE event.new_status = 'responded')::integer AS responded,
        COUNT(*) FILTER (WHERE event.new_status = 'no_response')::integer AS no_response
      INTO reminder_counts
      FROM public.reminder_events event
      WHERE event.customer_id = p_customer_id
        AND event.gym_location_id = p_gym_location_id
        AND event.created_at >= p_prediction_at - INTERVAL '30 days'
        AND event.created_at < p_prediction_at
        AND event.event_type IN ('sent', 'responded', 'no_response')
        AND event.source_type = 'operational_api'
        AND event.actor_type = 'user'
        AND event.actor_role IN ('spv', 'staff');

      SELECT
        COUNT(*) FILTER (
          WHERE event.event_type = 'activity'
            AND event.channel = 'WhatsApp'
            AND event.result = ANY (ARRAY[
              'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.',
              'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [Promo]',
              'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [Reminder]',
              'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [purpose=promo]',
              'Pengiriman WhatsApp manual dikonfirmasi oleh PIC. [purpose=return_visit]'
            ]::text[])
        )::integer AS sent,
        COUNT(*) FILTER (
          WHERE event.event_type = 'status'
            AND event.new_status = 'completed'
            AND event.note = 'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.'
        )::integer AS replied,
        COUNT(*) FILTER (
          WHERE event.event_type = 'status'
            AND event.new_status = 'no_response'
        )::integer AS no_response
      INTO followup_counts
      FROM public.followup_events event
      WHERE event.customer_id = p_customer_id
        AND event.gym_location_id = p_gym_location_id
        AND event.created_at >= p_prediction_at - INTERVAL '30 days'
        AND event.created_at < p_prediction_at
        AND event.source_type = 'operational_api'
        AND event.actor_type = 'user'
        AND event.actor_role IN ('spv', 'staff');

      RETURN pg_catalog.jsonb_build_object(
        'observation_window_days', 30,
        'membership_days_remaining',
          (membership_end - prediction_local_date),
        'membership_started',
          membership_start IS NULL OR membership_start <= prediction_local_date,
        'attendance_total', COALESCE(attendance_counts.total, 0),
        'attendance_present', COALESCE(attendance_counts.present, 0),
        'attendance_late', COALESCE(attendance_counts.late, 0),
        'attendance_absent', COALESCE(attendance_counts.absent, 0),
        'attendance_excused', COALESCE(attendance_counts.excused, 0),
        'reminder_sent', COALESCE(reminder_counts.sent, 0),
        'reminder_responded', COALESCE(reminder_counts.responded, 0),
        'reminder_no_response', COALESCE(reminder_counts.no_response, 0),
        'followup_sent', COALESCE(followup_counts.sent, 0),
        'followup_replied', COALESCE(followup_counts.replied, 0),
        'followup_no_response', COALESCE(followup_counts.no_response, 0)
      );
    END;
    $function$;

    ALTER FUNCTION public.get_followup_priority_features(UUID, UUID, TIMESTAMPTZ)
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION
      public.get_followup_priority_features(UUID, UUID, TIMESTAMPTZ)
      FROM PUBLIC, gymnasium_scheduler, gymnasium_ml, gymnasium_user_admin,
        gymnasium_migrator;
    GRANT EXECUTE ON FUNCTION
      public.get_followup_priority_features(UUID, UUID, TIMESTAMPTZ)
      TO gymnasium_app;
  `);
};

export const down = () => {
  throw new Error('AI priority feature lineage is intentionally forward-only.');
};
