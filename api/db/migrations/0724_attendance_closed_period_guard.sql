-- 0724 · RE-012/PD-565 — a closed month's attendance/classification inputs are frozen at
-- the database, not only at the service layer
--
-- The service-layer guards this lane added (import rerun's upfront refusal and
-- `attributeAndPay`'s per-record backstop in import.service.ts; the up-front
-- `PeriodClosed` checks in grid/manual-entry.service.ts and offline/offline-capture.ts;
-- the classification runner's own pre-existing `periodLock.isLocked` gates) are the
-- FIRST line, not the only one — a service this lane did not touch, a future writer, or
-- a hand-run SQL script would otherwise still be able to move a closed month's numbers
-- with nothing in the database to say no. These two triggers are that backstop.
--
-- SCOPE. `attendance_record` (the device/payable-seconds layer, spec §2.8) and
-- `day_classification` (the classification layer, spec §2.9) — the two tables every write
-- path this lane inventoried eventually lands on. `punch_pair` is deliberately NOT
-- guarded here: it is pre-attribution evidence (PD-12/PD-108), not a payable number, and
-- `attributeAndPay`'s own backstop already lets a closed-month PAIR exist while refusing
-- to PAY the record it produces (a captured, zero-payable row, PD-110's own precedent) —
-- blocking the pair itself would break that deliberate "quarantine, do not pay" shape.
--
-- WHAT COUNTS AS A MUTATING WRITE on `attendance_record`. An INSERT of a captured row
-- with `payable_seconds = 0` is let through even into a closed month, unchanged from
-- today (PD-110's "a record may be inserted with payable_seconds = 0 outside the layer —
-- that is a captured row with nothing payable yet") — it is evidence landing, not money
-- moving. Every OTHER insert (a nonzero `payable_seconds`, i.e. something already paid it
-- on the way in) and every UPDATE that moves one of `attendance_record_touch()`'s own
-- seven watched columns (0301: `device_seconds`, `entry_date`, `employment_contract_id`,
-- `manual_in_at`, `manual_out_at`, `source_flag`, `status`) or `payable_seconds`,
-- `out_of_roster_accepted_by`/`_at` or `suggested_seconds` is refused. `day_classification`
-- has no such exception — every row is computed, never captured, so any INSERT or UPDATE
-- for a closed contract-day is refused outright.
--
-- SANCTIONED EXCEPTIONS: NONE FOUND. `PeriodClosed`'s own message is unconditional
-- ("بعد الإقفال المسار هو الفروقات، لا تعديل" — after close the path is فروقات, never an
-- edit) and فروقات (settlement components) is a SEPARATE ledger (`money/payroll`'s own
-- override/settlement tables) that never writes `attendance_record` or
-- `day_classification` — confirmed by reading `close/periods.service.ts`'s `approve()`:
-- the payroll-run freeze happens BEFORE the status flip to `closed`, and the
-- `after_approve` close hooks that run after it write audit/notification rows, never
-- these two tables. `reopen()` moves `status` away from `closed` (`'reopened'`), which
-- un-blocks both triggers with no escape hatch needed — the same fact `closedMonthDays`
-- (grid/closed-month-days.ts) and `createAccountingPeriodLock` (money/payroll/close/
-- lock.ts) already key on. The `tajwal.closed_period_write` session flag below exists
-- only as `tajwal.payable_recompute`'s (0301, PD-110) own already-landed shape for a
-- FUTURE sanctioned exception, if one is ever built; no writer sets it today, and a test
-- proves that no ordinary write can set it (it is never read from user input).
--
-- SEARCH PATH (RE-014). `pg_dump`/`pg_restore` runs a trigger's CHECK/function body under
-- a hardened empty `search_path`; an unqualified table or function name inside one then
-- fails only on restore, never on the live database where `search_path` is set normally.
-- Every reference below is schema-qualified (`public.<table>`) and both functions carry
-- `SET search_path = public` of their own, so this migration does not repeat RE-014's
-- mistake.

CREATE FUNCTION public.attendance_record_closed_period_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE
  closed_id text;
  closed_ym text;
BEGIN
  IF COALESCE(current_setting('tajwal.closed_period_write', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.department_id IS NULL THEN
    -- No department, no accounting_period, nothing to close against.
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.payable_seconds = 0 THEN
    -- PD-110's own exception, restated: a captured-but-unpaid row is evidence landing,
    -- not money moving, and may land even in a closed month (`attributeAndPay`'s
    -- quarantine relies on this).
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
  THEN
    -- Bookkeeping only (version/updated_at/synced_at, or a column this guard does not
    -- watch) — nothing an accounting close would call an input moved.
    RETURN NEW;
  END IF;

  SELECT ap.id, trim(ap.year_month) INTO closed_id, closed_ym
    FROM public.accounting_period ap
   WHERE ap.department_id = NEW.department_id
     AND ap.status = 'closed'
     AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM')
   LIMIT 1;

  IF closed_id IS NOT NULL THEN
    RAISE EXCEPTION
      'attendance_record % (entry_date %, department %) is in accounting period % '
      '(closed) — inputs are frozen after close; the path is settlement components '
      '(فروقات), never a direct %',
      NEW.id, NEW.entry_date, NEW.department_id, closed_ym, lower(TG_OP)
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER attendance_record_closed_period_guard
  BEFORE INSERT OR UPDATE ON attendance_record
  FOR EACH ROW EXECUTE FUNCTION public.attendance_record_closed_period_guard();

COMMENT ON FUNCTION public.attendance_record_closed_period_guard() IS
  'RE-012/PD-565. The database-level backstop behind every service-layer PeriodClosed '
  'guard: a closed department-month''s attendance_record inputs cannot move, from any '
  'writer, ever, except the one PD-110 already carved out (a zero-payable capture).';

-- ------------------------------------------------------- day_classification

CREATE FUNCTION public.day_classification_closed_period_guard() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
  AS $$
DECLARE
  closed_id text;
  closed_ym text;
BEGIN
  IF COALESCE(current_setting('tajwal.closed_period_write', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;

  -- `day_classification` carries no department_id of its own — the same one-hop join
  -- `money/payroll/close/lock.ts`'s `createAccountingPeriodLock` already uses.
  SELECT ap.id, trim(ap.year_month) INTO closed_id, closed_ym
    FROM public.employment_contract ec
    JOIN public.accounting_period ap ON ap.department_id = ec.department_id
   WHERE ec.id = NEW.employment_contract_id
     AND ap.status = 'closed'
     AND ap.year_month = to_char(NEW.entry_date, 'YYYY-MM')
   LIMIT 1;

  IF closed_id IS NOT NULL THEN
    -- Every row here is COMPUTED, never captured (contrast attendance_record's PD-110
    -- exception) — there is no "zero-value, not yet classified" shape to let through.
    RAISE EXCEPTION
      'day_classification for contract % (entry_date %) is in accounting period % '
      '(closed) — classification is frozen after close; the path is settlement '
      'components (فروقات), never a direct %',
      NEW.employment_contract_id, NEW.entry_date, closed_ym, lower(TG_OP)
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER day_classification_closed_period_guard
  BEFORE INSERT OR UPDATE ON day_classification
  FOR EACH ROW EXECUTE FUNCTION public.day_classification_closed_period_guard();

COMMENT ON FUNCTION public.day_classification_closed_period_guard() IS
  'RE-012/PD-565. The database-level backstop behind the classification runner''s own '
  '`periodLock.isLocked` gate: a closed department-month''s day_classification rows '
  'cannot move, from any writer, ever — every row is computed, so there is no '
  'zero-value capture exception to carve out.';
