export const up = (pgm) => {
  pgm.dropConstraint('reminder_events', 'reminder_events_type_check');
  pgm.addConstraint('reminder_events', 'reminder_events_type_check', {
    check: `event_type IN (
      'created', 'draft_updated', 'draft_generated', 'approved', 'rejected',
      'assigned', 'staff_approved', 'sent', 'responded', 'no_response',
      'cancelled', 'rescheduled', 'correction'
    )`,
  });
  pgm.dropConstraint('followup_events', 'followup_events_type_check');
  pgm.addConstraint('followup_events', 'followup_events_type_check', {
    check: `event_type IN (
      'status', 'activity', 'recommendation', 'approved', 'assigned',
      'draft_generated', 'correction'
    )`,
  });
  pgm.addColumns('reminder_events', {
    genai_provider: { type: 'text' },
    genai_model: { type: 'text' },
    genai_prompt_version: { type: 'text' },
  });
  pgm.addColumns('followup_events', {
    genai_provider: { type: 'text' },
    genai_model: { type: 'text' },
    genai_prompt_version: { type: 'text' },
    recommendation_id: {
      type: 'uuid',
      references: 'followup_recommendations',
      onDelete: 'RESTRICT',
    },
  });
  pgm.addConstraint('reminder_events', 'reminder_events_genai_metadata_check', {
    check: `(
      event_type = 'draft_generated'
      AND genai_provider IS NOT NULL
      AND genai_model IS NOT NULL
      AND genai_prompt_version IS NOT NULL
      AND message_snapshot IS NOT NULL
    ) OR (
      event_type <> 'draft_generated'
      AND genai_provider IS NULL
      AND genai_model IS NULL
      AND genai_prompt_version IS NULL
    )`,
  });
  pgm.addConstraint('followup_events', 'followup_events_genai_metadata_check', {
    check: `(
      event_type = 'draft_generated'
      AND genai_provider IS NOT NULL
      AND genai_model IS NOT NULL
      AND genai_prompt_version IS NOT NULL
      AND note IS NOT NULL
      AND recommendation_id IS NOT NULL
    ) OR (
      event_type <> 'draft_generated'
      AND genai_provider IS NULL
      AND genai_model IS NULL
      AND genai_prompt_version IS NULL
    )`,
  });
};

export const down = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM reminder_events WHERE event_type = 'draft_generated'
      ) OR EXISTS (
        SELECT 1 FROM followup_events WHERE event_type = 'draft_generated'
      ) THEN
        RAISE EXCEPTION 'Cannot remove GenAI draft audit events';
      END IF;
    END;
    $$;
  `);
  pgm.dropConstraint('reminder_events', 'reminder_events_genai_metadata_check');
  pgm.dropConstraint('followup_events', 'followup_events_genai_metadata_check');
  pgm.dropColumns('reminder_events', [
    'genai_provider',
    'genai_model',
    'genai_prompt_version',
  ]);
  pgm.dropColumns('followup_events', [
    'genai_provider',
    'genai_model',
    'genai_prompt_version',
    'recommendation_id',
  ]);
  pgm.dropConstraint('reminder_events', 'reminder_events_type_check');
  pgm.addConstraint('reminder_events', 'reminder_events_type_check', {
    check: `event_type IN (
      'created', 'draft_updated', 'approved', 'rejected', 'assigned',
      'staff_approved', 'sent', 'responded', 'no_response', 'cancelled',
      'rescheduled', 'correction'
    )`,
  });
  pgm.dropConstraint('followup_events', 'followup_events_type_check');
  pgm.addConstraint('followup_events', 'followup_events_type_check', {
    check: `event_type IN (
      'status', 'activity', 'recommendation', 'approved', 'assigned', 'correction'
    )`,
  });
};
