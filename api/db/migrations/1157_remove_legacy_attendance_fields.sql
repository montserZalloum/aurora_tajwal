-- PD-673 WS-G · remove the retired hours-only attendance shape (study §22).
--
-- PD-674 made the segment cut-over immediate (1156 sets 2000-01-01). Every attendance
-- record is now backed by at least one effective segment, and the columns that represented
-- hours or clocks outside that segment set have no live reader or writer. Keep the cut-over
-- singleton as migration provenance; the product trigger no longer has a nullable/pre-cutover
-- branch.

-- Fail closed before discarding any scalar facts. An un-reseeded database may still contain
-- a legacy assertion whose matching segment was never written; it needs an explicit repair,
-- not a silent migration that erases the only copy.
DO $$
DECLARE unmatched_clock_rows bigint;
BEGIN
  IF EXISTS (
    SELECT 1 FROM attendance_record WHERE times_unknown IS TRUE
  ) THEN
    RAISE EXCEPTION
      '1157 preflight: attendance_record.times_unknown is still true; repair legacy rows before dropping it'
      USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO unmatched_clock_rows
    FROM attendance_record ar
   WHERE (ar.manual_in_at IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM punch_pair p
             WHERE p.person_id = ar.person_id
               AND p.employment_contract_id = ar.employment_contract_id
               AND p.entry_date = ar.entry_date
               AND p.superseded_by_pair_id IS NULL
               AND p.held_by_item_id IS NULL
               AND p.out_at IS NOT NULL
               AND p.in_at = ar.manual_in_at
          ))
      OR (ar.manual_out_at IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM punch_pair p
             WHERE p.person_id = ar.person_id
               AND p.employment_contract_id = ar.employment_contract_id
               AND p.entry_date = ar.entry_date
               AND p.superseded_by_pair_id IS NULL
               AND p.held_by_item_id IS NULL
               AND p.out_at IS NOT NULL
               AND p.out_at = ar.manual_out_at
          ));
  IF unmatched_clock_rows > 0 THEN
    RAISE EXCEPTION
      '1157 preflight: % attendance row(s) have non-null manual attendance clocks with no matching effective segment; repair legacy rows before dropping them',
      unmatched_clock_rows
      USING ERRCODE = '23514';
  END IF;
END $$;

-- The R4 test escape and its transition-only guard existed only for `times_unknown`.
DROP TRIGGER IF EXISTS attendance_record_refuses_times_unknown ON attendance_record;
DROP FUNCTION IF EXISTS public.attendance_record_refuses_times_unknown();

-- The R1 constraint remains authoritative for every attendance record. A re-attribution
-- shell is still allowed without segments; all other rows need one complete, active segment.
CREATE OR REPLACE FUNCTION public.attendance_record_has_effective_segment() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE segments INTEGER;
BEGIN
  IF NEW.voided_by_reattribution THEN
    RETURN NULL;
  END IF;
  SELECT count(*) INTO segments
    FROM punch_pair p
   WHERE p.employment_contract_id = NEW.employment_contract_id
     AND p.entry_date = NEW.entry_date
     AND p.superseded_by_pair_id IS NULL
     AND p.held_by_item_id IS NULL
     AND p.out_at IS NOT NULL;
  IF segments < 1 THEN
    RAISE EXCEPTION
      'attendance_record %: an attended day needs at least one effective segment (PD-673 R1)',
      NEW.id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

COMMENT ON FUNCTION public.attendance_record_has_effective_segment() IS
  'PD-673 R1, PD-674: every attendance record except a re-attribution shell has at least one complete, active, unheld segment. The cut-over is immediate and has no nullable gate.';

-- R5 is unconditional too: a human-asserted segment always identifies who accepted it.
CREATE OR REPLACE FUNCTION public.punch_pair_acceptance_is_recorded() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
BEGIN
  IF NEW.origin IN ('roster_suggestion_accepted', 'supervisor_typed')
     AND (NEW.accepted_by IS NULL OR NEW.accepted_at IS NULL) THEN
    RAISE EXCEPTION
      'punch_pair %: origin % must record accepted_by and accepted_at',
      NEW.id, NEW.origin
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION public.punch_pair_acceptance_is_recorded() IS
  'PD-673 R5/PD-674: every new human-asserted segment records who accepted it and when; there is no nullable cut-over branch.';
COMMENT ON COLUMN punch_pair.accepted_by IS
  'The supervisor who vouched for a supervisor_typed or roster_suggestion_accepted segment (D2). Mandatory for those two origins on every date, enforced by punch_pair_acceptance_is_recorded. NULL for device and device_repaired: a machine does not have a supervisor behind it.';

-- Preserve optimistic versioning for facts still stored on attendance_record. Segment clocks
-- are versioned by punch_pair; the retired scalar clock fields no longer participate here.
CREATE OR REPLACE FUNCTION public.attendance_record_touch() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.device_seconds IS DISTINCT FROM OLD.device_seconds
     OR NEW.entry_date IS DISTINCT FROM OLD.entry_date
     OR NEW.employment_contract_id IS DISTINCT FROM OLD.employment_contract_id
     OR NEW.source_flag IS DISTINCT FROM OLD.source_flag
  THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.attendance_record_touch() IS
  'PD-111/PD-673: bumps version only when the attendance record''s remaining source facts change. Segment clocks and approval state live on their own rows.';

-- Keep proposed/closed-period protection, removing only the comparisons for the retired
-- attendance_record columns. The unchanged-input list below still includes punch_pair_id and
-- voided_by_reattribution, so changing the segment pointer or turning a shell on/off is guarded.
-- JSON snapshots continue to guard all other proposed-period edits.
CREATE OR REPLACE FUNCTION public.attendance_record_closed_period_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE
  frozen_id text;
  frozen_ym text;
  frozen_status text;
BEGIN
  IF COALESCE(current_setting('tajwal.closed_period_write', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    SELECT ap.id, trim(ap.year_month), ap.status
      INTO frozen_id, frozen_ym, frozen_status
      FROM public.accounting_period ap
     WHERE ap.status = 'proposed'
       AND ((ap.department_id = OLD.department_id
             AND ap.year_month = to_char(OLD.entry_date, 'YYYY-MM'))
         OR (ap.department_id = NEW.department_id
             AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM')))
     ORDER BY trim(ap.year_month), ap.department_id
     LIMIT 1;

    IF frozen_id IS NOT NULL AND frozen_status = 'proposed' THEN
      IF (to_jsonb(NEW) - ARRAY['updated_at', 'version']::text[])
          IS NOT DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['updated_at', 'version']::text[])
      THEN
        RETURN NEW;
      END IF;

      IF COALESCE(current_setting('tajwal.out_of_roster_refresh', true), 'off') = 'on'
         AND (to_jsonb(NEW) - ARRAY['out_of_roster', 'out_of_roster_accepted_by', 'out_of_roster_accepted_at', 'updated_at', 'version']::text[])
             IS NOT DISTINCT FROM
             (to_jsonb(OLD) - ARRAY['out_of_roster', 'out_of_roster_accepted_by', 'out_of_roster_accepted_at', 'updated_at', 'version']::text[])
      THEN
        RETURN NEW;
      END IF;

      RAISE EXCEPTION
        'attendance_record % touches accounting period % (proposed) — withdraw the close proposal first (اسحب اقتراح الإقفال أولاً) before changing attendance inputs',
        NEW.id, frozen_ym
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  IF NEW.department_id IS NULL AND (TG_OP = 'INSERT' OR OLD.department_id IS NULL) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.device_seconds              IS NOT DISTINCT FROM OLD.device_seconds
     AND NEW.entry_date                  IS NOT DISTINCT FROM OLD.entry_date
     AND NEW.employment_contract_id      IS NOT DISTINCT FROM OLD.employment_contract_id
     AND NEW.source_flag                 IS NOT DISTINCT FROM OLD.source_flag
     AND NEW.payable_seconds             IS NOT DISTINCT FROM OLD.payable_seconds
     AND NEW.out_of_roster_accepted_by   IS NOT DISTINCT FROM OLD.out_of_roster_accepted_by
     AND NEW.out_of_roster_accepted_at   IS NOT DISTINCT FROM OLD.out_of_roster_accepted_at
     AND NEW.punch_pair_id               IS NOT DISTINCT FROM OLD.punch_pair_id
     AND NEW.voided_by_reattribution     IS NOT DISTINCT FROM OLD.voided_by_reattribution
     AND NEW.department_id               IS NOT DISTINCT FROM OLD.department_id
  THEN
    RETURN NEW;
  END IF;

  SELECT ap.id, trim(ap.year_month), ap.status
    INTO frozen_id, frozen_ym, frozen_status
    FROM public.accounting_period ap
   WHERE ap.status IN ('closed', 'proposed')
     AND ((ap.department_id = NEW.department_id
           AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM'))
       OR (TG_OP = 'UPDATE' AND ap.department_id = OLD.department_id
           AND ap.year_month = to_char(OLD.entry_date, 'YYYY-MM')))
   ORDER BY CASE ap.status WHEN 'closed' THEN 0 ELSE 1 END
   LIMIT 1;

  IF frozen_id IS NOT NULL AND frozen_status = 'proposed' AND TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - ARRAY['updated_at', 'version']::text[])
         IS NOT DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['updated_at', 'version']::text[])
  THEN
    RETURN NEW;
  END IF;

  IF frozen_id IS NOT NULL AND frozen_status = 'proposed' THEN
    RAISE EXCEPTION
      'attendance_record % (entry_date %, department %) is in accounting period % '
      '(proposed) — withdraw the close proposal first (اسحب اقتراح الإقفال أولاً) before changing attendance inputs',
      NEW.id, NEW.entry_date, NEW.department_id, frozen_ym
      USING ERRCODE = 'restrict_violation';
  ELSIF frozen_id IS NOT NULL THEN
    RAISE EXCEPTION
      'attendance_record % (entry_date %, department %) is in accounting period % '
      '(closed) — inputs are frozen after close; the path is settlement components '
      '(فروقات), never a direct %',
      NEW.id, NEW.entry_date, NEW.department_id, frozen_ym, lower(TG_OP)
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.attendance_record_closed_period_guard() IS
  'RE-012/PD-565/PD-673/PD-674: closed and proposed department-month attendance inputs are frozen. Proposed updates check both old and new month; only out-of-roster refreshes and writes carrying tajwal.closed_period_write remain allowed.';

-- Segment clocks and effective/superseded state are their own attendance inputs. Guard them
-- at the database boundary as well as in services; unattributed late device evidence remains
-- admissible under PD-565 because it is not yet assigned to a frozen contract-month.
CREATE OR REPLACE FUNCTION public.punch_pair_closed_period_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE
  frozen_id text;
  frozen_ym text;
  frozen_status text;
BEGIN
  IF COALESCE(current_setting('tajwal.closed_period_write', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.in_at                       IS NOT DISTINCT FROM OLD.in_at
     AND NEW.out_at                      IS NOT DISTINCT FROM OLD.out_at
     AND NEW.duration_seconds            IS NOT DISTINCT FROM OLD.duration_seconds
     AND NEW.employment_contract_id      IS NOT DISTINCT FROM OLD.employment_contract_id
     AND NEW.entry_date                  IS NOT DISTINCT FROM OLD.entry_date
     AND NEW.superseded_by_pair_id       IS NOT DISTINCT FROM OLD.superseded_by_pair_id
     AND NEW.held_by_item_id             IS NOT DISTINCT FROM OLD.held_by_item_id
     AND NEW.origin                      IS NOT DISTINCT FROM OLD.origin
     AND NEW.accepted_by                 IS NOT DISTINCT FROM OLD.accepted_by
     AND NEW.pairing_method              IS NOT DISTINCT FROM OLD.pairing_method
  THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.employment_contract_id IS NULL THEN
      RETURN NEW;
    END IF;

    SELECT ap.id, trim(ap.year_month), ap.status
      INTO frozen_id, frozen_ym, frozen_status
      FROM public.employment_contract ec
      JOIN public.accounting_period ap ON ap.department_id = ec.department_id
     WHERE ec.id = NEW.employment_contract_id
       AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM')
       AND ap.status IN ('proposed', 'closed')
     ORDER BY CASE ap.status WHEN 'closed' THEN 0 ELSE 1 END
     LIMIT 1;
  ELSE
    SELECT ap.id, trim(ap.year_month), ap.status
      INTO frozen_id, frozen_ym, frozen_status
      FROM (
        SELECT ec.department_id, NEW.entry_date AS entry_date
          FROM public.employment_contract ec
         WHERE NEW.employment_contract_id IS NOT NULL
           AND ec.id = NEW.employment_contract_id
        UNION ALL
        SELECT ec.department_id, OLD.entry_date AS entry_date
          FROM public.employment_contract ec
         WHERE OLD.employment_contract_id IS NOT NULL
           AND ec.id = OLD.employment_contract_id
      ) targets
      JOIN public.accounting_period ap ON ap.department_id = targets.department_id
     WHERE ap.year_month = to_char(targets.entry_date, 'YYYY-MM')
       AND ap.status IN ('proposed', 'closed')
     ORDER BY CASE ap.status WHEN 'closed' THEN 0 ELSE 1 END
     LIMIT 1;
  END IF;

  IF frozen_id IS NOT NULL AND frozen_status = 'proposed' THEN
    RAISE EXCEPTION
      'punch_pair % touches accounting period % (proposed) — withdraw the close proposal first (اسحب اقتراح الإقفال أولاً) before changing segment inputs',
      NEW.id, frozen_ym
      USING ERRCODE = 'restrict_violation';
  ELSIF frozen_id IS NOT NULL THEN
    RAISE EXCEPTION
      'punch_pair % touches accounting period % (closed) — segment inputs are frozen after close',
      NEW.id, frozen_ym
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.punch_pair_closed_period_guard() IS
  'RE-012/PD-565/PD-673/PD-674: attributed segment inserts and clock, attribution, date, hold, supersession, origin, acceptance, or pairing-method edits are blocked in proposed/closed department-months. Guarded no-ops, unattributed late evidence, and explicit tajwal.closed_period_write bypasses remain allowed.';

DROP TRIGGER IF EXISTS punch_pair_closed_period_guard ON punch_pair;
CREATE TRIGGER punch_pair_closed_period_guard
  BEFORE INSERT OR UPDATE OF in_at, out_at, duration_seconds,
    employment_contract_id, entry_date, superseded_by_pair_id, held_by_item_id,
    origin, accepted_by, pairing_method
  ON punch_pair
  FOR EACH ROW EXECUTE FUNCTION public.punch_pair_closed_period_guard();

ALTER TABLE attendance_record
  DROP CONSTRAINT IF EXISTS attendance_record_manual_pair,
  DROP CONSTRAINT IF EXISTS attendance_record_times_unknown_has_no_times,
  DROP CONSTRAINT IF EXISTS attendance_record_suggested_seconds_check,
  DROP COLUMN IF EXISTS times_unknown,
  DROP COLUMN IF EXISTS manual_in_at,
  DROP COLUMN IF EXISTS manual_out_at,
  DROP COLUMN IF EXISTS suggested_seconds;

COMMENT ON TABLE attendance_segment_cutover IS
  'Retained migration provenance for PD-673. PD-674 fixed the singleton date to 2000-01-01; product readers and triggers no longer branch on NULL or on the date.';
COMMENT ON COLUMN attendance_segment_cutover.segments_required_from IS
  'Fixed by migration 1156 to 2000-01-01 under PD-674. Retained as cut-over provenance; it is not a runtime feature flag.';

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE ALL PRIVILEGES ON attendance_segment_cutover FROM %I', app);
END
$$;
