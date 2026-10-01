-- 1110 · Classification freshness (30 Sep 2026) — a PROPOSED month is frozen at the database
-- boundary too, beside 0724's closed-month backstop.
--
-- Rules (owner, 30 Sep 2026): CLOSED = frozen forever (0724, wording and behaviour kept
-- byte-for-byte); PROPOSED = frozen until the close proposal is withdrawn; OPEN/REOPENED =
-- live. The service-layer `PeriodProposed` refusals are the first line; these triggers are the
-- backstop for any writer that forgets.
--
-- PROPOSED-ONLY EXCEPTIONS on attendance_record:
--   * workflow/approval bookkeeping — `status`, `current_station_id`, `current_station_since`,
--     `escalated_at` (approval.service / batch.service / escalation.job) and the row's own
--     `updated_at`/`version`: a proposed month still has its approval chain move. `status`
--     is part of the classification input hash, but approval transitions never re-trigger
--     classification (they do not run attendanceRecordWriteHooks, before or after this
--     change), so the frozen result is not moved by them;
--   * 0301's own derived out-of-roster refresh (`tajwal.out_of_roster_refresh` = on);
--   * PD-110's zero-payable capture (both frozen states, as in 0724).
-- An UPDATE is checked against BOTH its old and new month, so a row cannot be moved out of
-- (or into) a proposed month.
--
-- TRIGGER ORDER MATTERS. BEFORE triggers fire in name order: `…_closed_period_guard` runs
-- before `attendance_record_touch` (updated_at/version) and the out-of-roster triggers, so
-- the row comparisons below see NEW before those derived columns move. `payroll_eligible`
-- is generated and differs between OLD and NEW inside a BEFORE UPDATE, so it is excluded
-- from the comparisons. Renaming either trigger requires revisiting this function.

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
      IF (to_jsonb(NEW) - ARRAY['status', 'current_station_id', 'current_station_since', 'escalated_at', 'payroll_eligible', 'updated_at', 'version']::text[])
          IS NOT DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status', 'current_station_id', 'current_station_since', 'escalated_at', 'payroll_eligible', 'updated_at', 'version']::text[])
      THEN
        -- Approval/escalation transitions do not change attendance or classification inputs.
        RETURN NEW;
      END IF;

      IF COALESCE(current_setting('tajwal.out_of_roster_refresh', true), 'off') = 'on'
         AND (to_jsonb(NEW) - ARRAY['out_of_roster', 'out_of_roster_accepted_by', 'out_of_roster_accepted_at', 'payroll_eligible', 'updated_at', 'version']::text[])
             IS NOT DISTINCT FROM
             (to_jsonb(OLD) - ARRAY['out_of_roster', 'out_of_roster_accepted_by', 'out_of_roster_accepted_at', 'payroll_eligible', 'updated_at', 'version']::text[])
      THEN
        -- 0301 derives these values after an attendance INSERT/UPDATE; it is not a second
        -- caller changing captured or classified attendance facts. payroll_eligible is
        -- generated and PostgreSQL reports it differently in OLD/NEW during this trigger.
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

  IF TG_OP = 'INSERT' AND NEW.payable_seconds = 0 THEN
    -- PD-110: a captured, unpaid row is evidence landing, not money moving.
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.device_seconds              IS NOT DISTINCT FROM OLD.device_seconds
     AND NEW.entry_date                  IS NOT DISTINCT FROM OLD.entry_date
     AND NEW.employment_contract_id      IS NOT DISTINCT FROM OLD.employment_contract_id
     AND NEW.manual_in_at                IS NOT DISTINCT FROM OLD.manual_in_at
     AND NEW.manual_out_at               IS NOT DISTINCT FROM OLD.manual_out_at
     AND NEW.source_flag                 IS NOT DISTINCT FROM OLD.source_flag
     AND NEW.status                      IS NOT DISTINCT FROM OLD.status
     AND NEW.payable_seconds             IS NOT DISTINCT FROM OLD.payable_seconds
     AND NEW.out_of_roster_accepted_by   IS NOT DISTINCT FROM OLD.out_of_roster_accepted_by
     AND NEW.out_of_roster_accepted_at   IS NOT DISTINCT FROM OLD.out_of_roster_accepted_at
     AND NEW.suggested_seconds           IS NOT DISTINCT FROM OLD.suggested_seconds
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
   -- closed before proposed: a move out of a closed month keeps 0724's wording.
   ORDER BY CASE ap.status WHEN 'closed' THEN 0 ELSE 1 END
   LIMIT 1;

  IF frozen_id IS NOT NULL AND frozen_status = 'proposed' AND TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - ARRAY['status', 'current_station_id', 'current_station_since', 'escalated_at', 'payroll_eligible', 'updated_at', 'version']::text[])
         IS NOT DISTINCT FROM
         (to_jsonb(OLD) - ARRAY['status', 'current_station_id', 'current_station_since', 'escalated_at', 'payroll_eligible', 'updated_at', 'version']::text[])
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
    -- Keep 0724's closed-month refusal byte-for-byte: after close the path is settlement.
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
  'RE-012/PD-565 + classification freshness (30 Sep 2026). Closed and proposed '
  'department-month attendance inputs are frozen. Proposed updates check both the old and '
  'new month; PD-110 zero-payable captures and 0301 derived out-of-roster refreshes remain '
  'allowed; proposed workflow transitions remain allowed. The generated payroll_eligible '
  'projection differs between OLD and NEW during a BEFORE UPDATE and is excluded from these '
  'narrow proposed-period comparisons.';

-- ------------------------------------------------------- day_classification

CREATE OR REPLACE FUNCTION public.day_classification_closed_period_guard() RETURNS trigger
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
      FROM public.employment_contract ec
      JOIN public.accounting_period ap ON ap.department_id = ec.department_id
     WHERE ap.status = 'proposed'
       AND ((ec.id = OLD.employment_contract_id
             AND ap.year_month = to_char(OLD.entry_date, 'YYYY-MM'))
         OR (ec.id = NEW.employment_contract_id
             AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM')))
     ORDER BY trim(ap.year_month), ap.department_id
     LIMIT 1;

    IF frozen_id IS NOT NULL AND frozen_status = 'proposed' THEN
      RAISE EXCEPTION
        'day_classification touches accounting period % (proposed) — withdraw the close proposal first (اسحب اقتراح الإقفال أولاً) before changing classification',
        frozen_ym
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;

  SELECT ap.id, trim(ap.year_month), ap.status
    INTO frozen_id, frozen_ym, frozen_status
    FROM public.employment_contract ec
    JOIN public.accounting_period ap ON ap.department_id = ec.department_id
   WHERE ap.status IN ('closed', 'proposed')
     AND ((ec.id = NEW.employment_contract_id
           AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM'))
       OR (TG_OP = 'UPDATE' AND ec.id = OLD.employment_contract_id
           AND ap.year_month = to_char(OLD.entry_date, 'YYYY-MM')))
   -- closed before proposed; the OLD side stops a closed month losing a row by a move.
   ORDER BY CASE ap.status WHEN 'closed' THEN 0 ELSE 1 END
   LIMIT 1;

  IF frozen_id IS NOT NULL AND frozen_status = 'proposed' THEN
    RAISE EXCEPTION
      'day_classification for contract % (entry_date %) is in accounting period % '
      '(proposed) — withdraw the close proposal first (اسحب اقتراح الإقفال أولاً) before changing classification',
      NEW.employment_contract_id, NEW.entry_date, frozen_ym
      USING ERRCODE = 'restrict_violation';
  ELSIF frozen_id IS NOT NULL THEN
    RAISE EXCEPTION
      'day_classification for contract % (entry_date %) is in accounting period % '
      '(closed) — classification is frozen after close; the path is settlement '
      'components (فروقات), never a direct %',
      NEW.employment_contract_id, NEW.entry_date, frozen_ym, lower(TG_OP)
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION public.day_classification_closed_period_guard() IS
  'RE-012/PD-565 + classification freshness (30 Sep 2026). Closed and proposed '
  'department-month day_classification rows cannot move; proposed updates check both the old '
  'and new month; every row is computed.';
