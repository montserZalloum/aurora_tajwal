-- 1134 · keep period write protection independent of retired attendance projections
--
-- 1133 removes attendance_record.status and its station projection. The proposed/closed
-- period trigger predates that retirement and compared NEW.status explicitly; replace it
-- before the next attendance write can invoke that stale record-field reference.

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
  'RE-012/PD-565: closed and proposed department-month attendance inputs are frozen. Proposed updates check both old and new month; PD-110 zero-payable captures and 0301 derived out-of-roster refreshes remain allowed. Attendance approval state lives on daily_sheet and approval_instance, not attendance_record.';
