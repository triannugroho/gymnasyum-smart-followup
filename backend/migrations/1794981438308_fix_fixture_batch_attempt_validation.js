/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $fix_fixture_batch_validation$
    DECLARE
      function_definition text;
      old_condition text :=
        'OR batch_row.active_attempt_no IS DISTINCT FROM latest_attempt.attempt_no';
      new_condition text :=
        'OR (batch_row.source_type = ''scheduler'' AND batch_row.active_attempt_no IS DISTINCT FROM latest_attempt.attempt_no)';
    BEGIN
      IF current_user <> 'gymnasium_owner' THEN
        RAISE EXCEPTION
          'Fixture batch validation migration must run as gymnasium_owner';
      END IF;

      SELECT pg_catalog.pg_get_functiondef(
        'public.assert_ingestion_batch_consistency(uuid)'::pg_catalog.regprocedure
      )
      INTO function_definition;

      IF function_definition IS NULL
        OR pg_catalog.strpos(function_definition, old_condition) = 0 THEN
        RAISE EXCEPTION
          'Expected ingestion batch consistency condition was not found';
      END IF;

      IF pg_catalog.strpos(function_definition, new_condition) <> 0 THEN
        RAISE EXCEPTION
          'Ingestion batch consistency condition is already corrected';
      END IF;

      EXECUTE pg_catalog.replace(
        function_definition, old_condition, new_condition
      );

      SELECT pg_catalog.pg_get_functiondef(
        'public.assert_ingestion_batch_consistency(uuid)'::pg_catalog.regprocedure
      )
      INTO function_definition;

      IF pg_catalog.strpos(function_definition, new_condition) = 0 THEN
        RAISE EXCEPTION
          'Could not verify corrected ingestion batch consistency condition';
      END IF;
    END;
    $fix_fixture_batch_validation$;
  `);
};

export const down = () => {
  throw new Error(
    'Fixture batch validation repair is forward-only to preserve valid batch records.',
  );
};
