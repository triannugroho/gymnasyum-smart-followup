/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    SET LOCAL ROLE gymnasium_owner;

    DO $preflight$
    BEGIN
      IF current_user <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (
            SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            WHERE relation.oid = 'public.schedule_trainers'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_get_userbyid(
          (
            SELECT relation.relowner
            FROM pg_catalog.pg_class relation
            WHERE relation.oid = 'public.schedules'::regclass
          )
        ) <> 'gymnasium_owner'
        OR pg_catalog.pg_has_role(
          'gymnasium_app', 'gymnasium_owner', 'MEMBER'
        ) THEN
        RAISE EXCEPTION
          'Branch-bound trainer migration requires separated, owner-owned tables';
      END IF;
    END;
    $preflight$;

    ALTER TABLE public.schedule_trainers
      ADD COLUMN gym_location_id uuid;
    ALTER TABLE public.schedules
      ADD COLUMN capacity integer NOT NULL DEFAULT 1;

    DO $audit_configuration$
    DECLARE
      function_definition text;
      trainer_trigger_definition text;
      schedule_trigger_definition text;
      old_trainer_entry text :=
        $old_trainer$('schedule_trainers', 'schedule_trainer_audit_events', 'id', 'trainer_id', 'archived_at')$old_trainer$;
      new_trainer_entry text :=
        $new_trainer$('schedule_trainers', 'schedule_trainer_audit_events', 'id', 'trainer_id', 'gym_location_id,archived_at')$new_trainer$;
      old_schedule_entry text :=
        $old_schedule$('schedules', 'schedule_audit_events', 'id', 'schedule_id', 'type,customer_id,starts_at,ends_at,status,class_id,package_id,trainer_id,location_id,gym_location_id,deleted_at')$old_schedule$;
      new_schedule_entry text :=
        $new_schedule$('schedules', 'schedule_audit_events', 'id', 'schedule_id', 'type,customer_id,starts_at,ends_at,status,class_id,package_id,trainer_id,location_id,gym_location_id,deleted_at,capacity')$new_schedule$;
    BEGIN
      SELECT pg_catalog.pg_get_functiondef(
        'public.capture_entity_provenance_event()'::pg_catalog.regprocedure
      )
      INTO function_definition;
      IF function_definition IS NULL
        OR pg_catalog.strpos(function_definition, old_trainer_entry) = 0
        OR pg_catalog.strpos(function_definition, old_schedule_entry) = 0
        OR pg_catalog.strpos(function_definition, new_trainer_entry) <> 0
        OR pg_catalog.strpos(function_definition, new_schedule_entry) <> 0 THEN
        RAISE EXCEPTION 'Schedule audit allowlist precondition failed';
      END IF;

      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO trainer_trigger_definition
      FROM pg_catalog.pg_trigger trigger_row
      WHERE trigger_row.tgrelid = 'public.schedule_trainers'::regclass
        AND trigger_row.tgname = 'schedule_trainers_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';
      SELECT pg_catalog.pg_get_triggerdef(trigger_row.oid, TRUE)
      INTO schedule_trigger_definition
      FROM pg_catalog.pg_trigger trigger_row
      WHERE trigger_row.tgrelid = 'public.schedules'::regclass
        AND trigger_row.tgname = 'schedules_audit_after'
        AND NOT trigger_row.tgisinternal
        AND trigger_row.tgenabled = 'O';

      IF trainer_trigger_definition IS NULL
        OR pg_catalog.strpos(trainer_trigger_definition, '''archived_at''') = 0
        OR schedule_trigger_definition IS NULL
        OR pg_catalog.strpos(schedule_trigger_definition, 'deleted_at') = 0
        OR pg_catalog.strpos(schedule_trigger_definition, 'capacity') <> 0 THEN
        RAISE EXCEPTION 'Schedule audit trigger precondition failed';
      END IF;

      function_definition := pg_catalog.replace(
        function_definition, old_trainer_entry, new_trainer_entry
      );
      function_definition := pg_catalog.replace(
        function_definition, old_schedule_entry, new_schedule_entry
      );
      EXECUTE function_definition;

      EXECUTE 'DROP TRIGGER schedule_trainers_audit_after '
        || 'ON public.schedule_trainers';
      EXECUTE $trainer_trigger$
        CREATE TRIGGER schedule_trainers_audit_after
        AFTER INSERT OR UPDATE ON public.schedule_trainers
        FOR EACH ROW
        EXECUTE FUNCTION public.capture_entity_provenance_event(
          'schedule_trainer_audit_events',
          'id',
          'trainer_id',
          'gym_location_id,archived_at'
        )
      $trainer_trigger$;

      EXECUTE 'DROP TRIGGER schedules_audit_after ON public.schedules';
      EXECUTE $schedule_trigger$
        CREATE TRIGGER schedules_audit_after
        AFTER INSERT OR UPDATE ON public.schedules
        FOR EACH ROW
        EXECUTE FUNCTION public.capture_entity_provenance_event(
          'schedule_audit_events',
          'id',
          'schedule_id',
          'type,customer_id,starts_at,ends_at,status,class_id,package_id,trainer_id,location_id,gym_location_id,deleted_at,capacity'
        )
      $schedule_trigger$;
    END;
    $audit_configuration$;

    WITH branch_usage AS (
      SELECT trainer_id, gym_location_id, COUNT(*) AS assignment_count
      FROM (
        SELECT schedule.trainer_id, schedule.gym_location_id
        FROM public.schedules schedule
        WHERE schedule.trainer_id IS NOT NULL
          AND schedule.gym_location_id IS NOT NULL
        UNION ALL
        SELECT membership.trainer_id, membership.gym_location_id
        FROM public.customer_memberships membership
        WHERE membership.trainer_id IS NOT NULL
          AND membership.gym_location_id IS NOT NULL
      ) assignments
      GROUP BY trainer_id, gym_location_id
    ),
    ranked_branches AS (
      SELECT trainer_id, gym_location_id,
        ROW_NUMBER() OVER (
          PARTITION BY trainer_id
          ORDER BY assignment_count DESC, gym_location_id
        ) AS branch_rank
      FROM branch_usage
    )
    UPDATE public.schedule_trainers trainer
    SET gym_location_id = COALESCE(
      (
        SELECT ranked.gym_location_id
        FROM ranked_branches ranked
        WHERE ranked.trainer_id = trainer.id
          AND ranked.branch_rank = 1
      ),
      (
        SELECT mapping.gym_location_id
        FROM public.gym_location_trainers mapping
        WHERE mapping.trainer_id = trainer.id
        ORDER BY mapping.is_available DESC, mapping.gym_location_id
        LIMIT 1
      )
    );

    DO $verify_trainer_owners$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM public.schedule_trainers trainer
        WHERE trainer.gym_location_id IS NULL
      ) THEN
        RAISE EXCEPTION
          'Every trainer must have an existing branch assignment before migration';
      END IF;
    END;
    $verify_trainer_owners$;

    ALTER TABLE public.schedule_trainers
      ALTER COLUMN gym_location_id SET NOT NULL,
      ADD CONSTRAINT schedule_trainers_gym_location_fk
        FOREIGN KEY (gym_location_id)
        REFERENCES public.gym_locations(id)
        ON DELETE RESTRICT;
    CREATE INDEX schedule_trainers_gym_location_active_idx
      ON public.schedule_trainers (gym_location_id, is_active)
      WHERE archived_at IS NULL;

    UPDATE public.gym_location_trainers mapping
    SET is_available = FALSE, updated_at = NOW()
    FROM public.schedule_trainers trainer
    WHERE trainer.id = mapping.trainer_id
      AND trainer.gym_location_id <> mapping.gym_location_id
      AND mapping.is_available = TRUE;

    UPDATE public.customer_memberships membership
    SET trainer_id = (
      SELECT trainer.id
      FROM public.schedule_trainers trainer
      JOIN public.gym_location_trainers mapping
        ON mapping.trainer_id = trainer.id
        AND mapping.gym_location_id = membership.gym_location_id
        AND mapping.is_available = TRUE
      WHERE trainer.gym_location_id = membership.gym_location_id
        AND trainer.is_active = TRUE
        AND trainer.archived_at IS NULL
      ORDER BY trainer.id
      LIMIT 1
    )
    WHERE membership.trainer_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.schedule_trainers assigned_trainer
        WHERE assigned_trainer.id = membership.trainer_id
          AND assigned_trainer.gym_location_id <> membership.gym_location_id
      );

    DO $repair_schedule_trainers$
    DECLARE
      schedule_row record;
      replacement record;
    BEGIN
      FOR schedule_row IN
        SELECT schedule.id, schedule.gym_location_id,
          schedule.starts_at, schedule.ends_at
        FROM public.schedules schedule
        JOIN public.schedule_trainers assigned_trainer
          ON assigned_trainer.id = schedule.trainer_id
        WHERE schedule.status = 'scheduled'
          AND schedule.deleted_at IS NULL
          AND schedule.trainer_id IS NOT NULL
          AND assigned_trainer.gym_location_id <> schedule.gym_location_id
        ORDER BY schedule.starts_at, schedule.id
        FOR UPDATE OF schedule
      LOOP
        SELECT trainer.id, trainer.name
        INTO replacement
        FROM public.schedule_trainers trainer
        JOIN public.gym_location_trainers mapping
          ON mapping.trainer_id = trainer.id
          AND mapping.gym_location_id = schedule_row.gym_location_id
          AND mapping.is_available = TRUE
        WHERE trainer.gym_location_id = schedule_row.gym_location_id
          AND trainer.is_active = TRUE
          AND trainer.archived_at IS NULL
          AND NOT EXISTS (
            SELECT 1
            FROM public.schedules occupied
            WHERE occupied.id <> schedule_row.id
              AND occupied.trainer_id = trainer.id
              AND occupied.status = 'scheduled'
              AND occupied.deleted_at IS NULL
              AND occupied.starts_at < schedule_row.ends_at
              AND occupied.ends_at > schedule_row.starts_at
          )
        ORDER BY trainer.id
        LIMIT 1;

        IF replacement.id IS NULL THEN
          RAISE EXCEPTION
            'No branch-local trainer is available for schedule %',
            schedule_row.id;
        END IF;

        UPDATE public.schedules
        SET trainer_id = replacement.id,
          trainer_name = replacement.name,
          updated_at = NOW()
        WHERE id = schedule_row.id;
      END LOOP;
    END;
    $repair_schedule_trainers$;

    WITH participants AS (
      SELECT member.schedule_id, member.customer_id
      FROM public.schedule_members member
      WHERE member.removed_at IS NULL
      UNION
      SELECT schedule.id, schedule.customer_id
      FROM public.schedules schedule
      WHERE schedule.customer_id IS NOT NULL
    ),
    participant_counts AS (
      SELECT schedule_id, COUNT(*) AS member_count
      FROM participants
      GROUP BY schedule_id
    )
    UPDATE public.schedules schedule
    SET capacity = GREATEST(
      CASE WHEN schedule.type = 'group_class' THEN 12 ELSE 1 END,
      COALESCE((
        SELECT participant_counts.member_count
        FROM participant_counts
        WHERE participant_counts.schedule_id = schedule.id
      ), 0)
    );

    ALTER TABLE public.schedules
      ADD CONSTRAINT schedules_capacity_positive
        CHECK (capacity BETWEEN 1 AND 100);

    CREATE FUNCTION public.enforce_schedule_trainer_branch()
    RETURNS trigger
    LANGUAGE plpgsql
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS $function$
    DECLARE
      trainer_location_id uuid;
    BEGIN
      SELECT trainer.gym_location_id
      INTO trainer_location_id
      FROM public.schedule_trainers trainer
      WHERE trainer.id = NEW.trainer_id;

      IF trainer_location_id IS NULL
        OR trainer_location_id <> NEW.gym_location_id THEN
        RAISE EXCEPTION 'Trainer is assigned to a different branch'
          USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END;
    $function$;
    ALTER FUNCTION public.enforce_schedule_trainer_branch()
      OWNER TO gymnasium_owner;
    REVOKE ALL ON FUNCTION public.enforce_schedule_trainer_branch()
      FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.enforce_schedule_trainer_branch()
      TO gymnasium_app, gymnasium_owner;
    CREATE TRIGGER gym_location_trainers_branch_guard
      BEFORE INSERT OR UPDATE ON public.gym_location_trainers
      FOR EACH ROW EXECUTE FUNCTION public.enforce_schedule_trainer_branch();

    GRANT SELECT (gym_location_id), INSERT (gym_location_id)
      ON TABLE public.schedule_trainers TO gymnasium_app;
    GRANT SELECT (capacity), INSERT (capacity), UPDATE (capacity)
      ON TABLE public.schedules TO gymnasium_app;

    DO $postflight$
    BEGIN
      IF pg_catalog.has_column_privilege(
           'gymnasium_app', 'public.schedule_trainers',
           'gym_location_id', 'UPDATE'
         )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_trainers',
          'gym_location_id', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedule_trainers',
          'gym_location_id', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedules', 'capacity', 'SELECT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedules', 'capacity', 'INSERT'
        )
        OR NOT pg_catalog.has_column_privilege(
          'gymnasium_app', 'public.schedules', 'capacity', 'UPDATE'
        )
        OR EXISTS (
          SELECT 1
          FROM public.schedule_trainers trainer
          JOIN public.gym_location_trainers mapping
            ON mapping.trainer_id = trainer.id
            AND mapping.is_available = TRUE
          WHERE trainer.gym_location_id <> mapping.gym_location_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.schedules schedule
          JOIN public.schedule_trainers trainer
            ON trainer.id = schedule.trainer_id
          WHERE schedule.status = 'scheduled'
            AND schedule.deleted_at IS NULL
            AND schedule.gym_location_id <> trainer.gym_location_id
        )
        OR EXISTS (
          SELECT 1
          FROM public.customer_memberships membership
          JOIN public.schedule_trainers trainer
            ON trainer.id = membership.trainer_id
          WHERE membership.trainer_id IS NOT NULL
            AND membership.gym_location_id <> trainer.gym_location_id
        ) THEN
        RAISE EXCEPTION
          'Branch-bound trainer or schedule capacity postflight failed';
      END IF;
    END;
    $postflight$;
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @returns {Promise<void> | void}
 */
export const down = () => {
  throw new Error('Branch-bound trainer ownership is forward-only.');
};
