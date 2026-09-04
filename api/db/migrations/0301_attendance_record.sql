-- 0301 · the attendance record and its two layers (device seconds, payable seconds)
--
-- PRD §3.2.4, phase-3 spec §1.2 and §2.7–§2.8. Stations C and D of the pipeline: a pair is
-- attributed to (person, contract, entry day) and becomes ONE record with what the machine
-- said, and separately what is payable after rounding and adjustments.
--
-- THE TWO NUMBERS ARE NOT THE SAME NUMBER, and keeping them apart is the whole point:
--   device_seconds   what the machine said, EXACT, never rounded, never adjusted. Court
--                    evidence (FR-ATT-14, AD-3).
--   payable_seconds  device_seconds → rounding rule → Σ adjustments. A function, recomputed
--                    whenever an input changes, never edited directly.
-- The customer's current practice conflates the two, and conflating them is how a 15-minute
-- grace and a 45-minute discretionary gift become the same untraceable «11.5».
--
-- PRD-INV-7 IS A SCHEMA FACT HERE. No row = no record. A row with payable_seconds = 0 is a
-- recorded zero-hour day, and the two are different answers to «did this man work?». The
-- grid renders blank for the first and `0` for the second; a count predicate reads row
-- existence and day kind, never the numeric value.
--
-- PLAN deviations from spec §1.2, recorded in DECISIONS.md:
-- PD-109 (`out_of_roster` is a stored boolean maintained by statement triggers over
-- 0299's `rostering_out_of_roster`, because a Postgres GENERATED column cannot read another
-- table — the spec says so and this is the mechanism),
-- PD-110 (`payable_seconds` carries a CHECK that it is never negative and a trigger that
-- refuses a direct write which does not come from the payable layer — «recomputed, never
-- edited» is otherwise a comment),
-- PD-111 (`version` is bumped by a trigger, not by the service, because offline replay's
-- conflict detection (§2.15) is only as good as the weakest writer).

-- ------------------------------------------------------------- attendance_record

CREATE TABLE attendance_record (
  id                            TEXT PRIMARY KEY,
  legal_entity_id               TEXT NOT NULL DEFAULT default_legal_entity_id()
                                  REFERENCES legal_entity(id),
  person_id                     TEXT NOT NULL REFERENCES person(id),
  employment_contract_id        TEXT NOT NULL REFERENCES employment_contract(id),
  site_id                       TEXT NOT NULL REFERENCES site(id),
  department_id                 TEXT REFERENCES department(id),
  work_package_id               TEXT REFERENCES work_package(id),
  -- BR-5. The day the shift STARTED, in Asia/Amman, across midnight and across month end.
  entry_date                    DATE NOT NULL,

  device_seconds                INTEGER NOT NULL DEFAULT 0
                                  CHECK (device_seconds >= 0),
  payable_seconds               INTEGER NOT NULL DEFAULT 0
                                  CHECK (payable_seconds >= 0),
  -- FR-ATT-11. The Arabic literals are the vocabulary the screens already render and the
  -- underline styles already key on (`SOURCE_UNDERLINE`, packages/seed-data/src/attendance.ts).
  source_flag                   TEXT NOT NULL
                                  CHECK (source_flag IN ('آلي', 'يدوي', 'مقترح', 'مرحّل')),

  billable                      BOOLEAN NOT NULL DEFAULT true,
  cost_charged_to_department_id TEXT REFERENCES department(id),

  -- v1.1, FR-ATT-6. Maintained by the triggers below; never written by a service.
  out_of_roster                 BOOLEAN NOT NULL DEFAULT false,
  -- §5.3.8(1): a POSITIVE supervisor decision. Until it is set, the record is evidence and
  -- not payable hours — «captured, visible, and not accepted» is a third state, and the
  -- absence of these two columns is what makes it indistinguishable from «accepted».
  out_of_roster_accepted_by     TEXT,
  out_of_roster_accepted_at     TIMESTAMPTZ,

  -- What the roster suggested for the day, kept for the diff and the corner mark even
  -- after the value is edited (§2.10).
  suggested_seconds             INTEGER CHECK (suggested_seconds IS NULL OR suggested_seconds >= 0),

  punch_pair_id                 TEXT REFERENCES punch_pair(id),
  -- PD-12 / third meeting §2.1: manual entry is FROM-TO, like BioTime, never total hours.
  manual_in_at                  TIMESTAMPTZ,
  manual_out_at                 TIMESTAMPTZ,
  -- Spec §8: Cementra records daily totals with no times. The concurrency check degrades to
  -- the day sum on these rows, and the UI says which check ran.
  times_unknown                 BOOLEAN NOT NULL DEFAULT false,

  -- §7.2. captured_at is when the supervisor typed it; synced_at is when the server took it.
  -- A record captured on a tablet on Tuesday and synced on Friday is one row with both
  -- facts, and the audit event records both.
  captured_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  synced_at                     TIMESTAMPTZ,
  captured_offline              BOOLEAN NOT NULL DEFAULT false,
  reference_slice_id            TEXT,
  stale_reference               BOOLEAN NOT NULL DEFAULT false,

  status                        TEXT NOT NULL DEFAULT 'captured'
                                  CHECK (status IN ('captured', 'supervisor_signed',
                                                    'client_approved', 'hr_approved',
                                                    'payroll_intake', 'rejected')),
  current_station_id            TEXT,
  -- §2.15's conflict detection. Bumped by a trigger so that no writer can forget.
  version                       INTEGER NOT NULL DEFAULT 1,
  trace_id                      TEXT,
  created_by                    TEXT,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- FR-ATT-5: bound to four keys — employee, site, contract/title, entry date. The unique
  -- key is three of them; the site travels with the contract.
  UNIQUE (person_id, employment_contract_id, entry_date),

  CONSTRAINT attendance_record_manual_pair CHECK (
    (manual_in_at IS NULL AND manual_out_at IS NULL)
    OR (manual_in_at IS NOT NULL AND manual_out_at IS NOT NULL AND manual_out_at > manual_in_at)),
  -- A totals-only row has no times by definition; a row with times is not totals-only.
  CONSTRAINT attendance_record_times_unknown_has_no_times CHECK (
    NOT times_unknown OR (manual_in_at IS NULL AND punch_pair_id IS NULL)),
  CONSTRAINT attendance_record_acceptance_complete CHECK (
    (out_of_roster_accepted_by IS NULL) = (out_of_roster_accepted_at IS NULL)),
  -- Accepting a day that is not out of roster is a no-op that would read as a decision. The
  -- refresh below CLEARS the acceptance when the roster later covers the date, in the same
  -- statement — without that, a supervisor accepting day 12 and ops then assigning a pattern
  -- that covers day 12 would make the refresh raise a check violation and take the whole
  -- batch with it. The clearing is the honest half besides: the decision was «this day is
  -- outside the roster and should count anyway», and it is not a decision about a day that
  -- turned out to be rostered.
  CONSTRAINT attendance_record_acceptance_only_out_of_roster CHECK (
    out_of_roster_accepted_by IS NULL OR out_of_roster),
  CONSTRAINT attendance_record_offline_has_capture CHECK (
    NOT captured_offline OR captured_at IS NOT NULL)
);

CREATE INDEX attendance_record_grid
  ON attendance_record (department_id, entry_date, person_id);
CREATE INDEX attendance_record_person_day
  ON attendance_record (person_id, entry_date);
CREATE INDEX attendance_record_site_period
  ON attendance_record (site_id, entry_date);
CREATE INDEX attendance_record_contract_period
  ON attendance_record (employment_contract_id, entry_date);
CREATE INDEX attendance_record_out_of_roster_unaccepted
  ON attendance_record (department_id, entry_date)
  WHERE out_of_roster AND out_of_roster_accepted_by IS NULL;
CREATE INDEX attendance_record_pair ON attendance_record (punch_pair_id)
  WHERE punch_pair_id IS NOT NULL;

COMMENT ON TABLE attendance_record IS
  'PRD §3.2.4, FR-ATT-5. One row per (person, contract, entry day). PRD-INV-7: NO ROW = no '
  'record, and a row with payable_seconds = 0 is a RECORDED zero-hour day. The grid draws '
  'blank for the first and «0» for the second, and every count predicate in this system '
  'reads row existence and day kind, never the number.';
COMMENT ON COLUMN attendance_record.device_seconds IS
  'What the machine said, exact, in seconds. Σ of the entry day''s pairs — two pairs on one '
  'day sum. Never rounded and never adjusted: rounding is station D and lives in '
  'payable_seconds alone (§2.1, FR-ATT-14).';
COMMENT ON COLUMN attendance_record.payable_seconds IS
  'device_seconds → the resolved `rounding` rule → Σ attendance_adjustment. A FUNCTION of '
  'its inputs, recomputed whenever one changes and written only by the payable layer '
  '(§2.8). The trigger below refuses a write that does not come from it.';
COMMENT ON COLUMN attendance_record.out_of_roster IS
  'v1.1 FR-ATT-6: no `work` day of this contract''s roster covers this date. Maintained by '
  'the triggers below over 0299''s rostering_out_of_roster(), because a Postgres GENERATED '
  'column cannot read another table (PD-109). It is EVIDENCE the moment it is captured and '
  'payable hours only once a supervisor accepts it.';
COMMENT ON COLUMN attendance_record.times_unknown IS
  'Spec §8: a totals-only site (Cementra today) records a day sum with no clock times. The '
  'concurrency and geographic checks degrade to the day sum on these rows AND SAY SO — a '
  'check that silently does less is worse than one that refuses.';
COMMENT ON COLUMN attendance_record.version IS
  '§2.15. Offline replay refuses to apply a command captured against an older version and '
  'queues a sync_conflict instead — never last-writer-wins on money-bearing data. Bumped '
  'by a trigger rather than by each writer (PD-111).';

-- --------------------------------------------------------- attendance_adjustment

CREATE TABLE attendance_adjustment (
  id                   TEXT PRIMARY KEY,
  attendance_record_id TEXT NOT NULL REFERENCES attendance_record(id),
  kind                 TEXT NOT NULL
                         CHECK (kind IN ('grace', 'discretion', 'correction', 'repair')),
  from_seconds         INTEGER NOT NULL CHECK (from_seconds >= 0),
  to_seconds           INTEGER NOT NULL CHECK (to_seconds >= 0),
  -- §2.8 iterates «adjustments ordered by `at`», and `at DEFAULT now()` is the TRANSACTION
  -- timestamp: one payable recompute writing a grace row and a correction row in the same
  -- transaction gives them the same instant and no defined order. `seq` breaks the tie, and
  -- the payable trace's step numbers are this column.
  seq                  INTEGER NOT NULL DEFAULT 0,
  reason_code_id       TEXT REFERENCES reason_code(id),
  note                 TEXT,
  -- A discretion above the resolved ceiling is refused unless it hangs off an approved
  -- override (BR-16, phase 0's entity). The column is how «unless» is checkable.
  override_id          TEXT REFERENCES "override"(id),
  rule_id              TEXT REFERENCES rule(id),
  trace_id             TEXT,
  actor_id             TEXT,
  approved_by          TEXT,
  at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- FR-ATT-14. Grace is AUTOMATIC and rule-based and ADDS NO HOURS: it is written as an
  -- adjustment so the trace shows it applied, and from = to is what «adds no hours» means
  -- as a constraint rather than as a comment. The customer's practice conflates grace with
  -- discretion; this row is where the system refuses to.
  CONSTRAINT attendance_adjustment_grace_adds_nothing CHECK (
    kind <> 'grace' OR from_seconds = to_seconds),
  -- A human act carries a reason. A machine one carries a rule.
  CONSTRAINT attendance_adjustment_discretion_has_reason CHECK (
    kind <> 'discretion' OR (reason_code_id IS NOT NULL AND note IS NOT NULL)),
  CONSTRAINT attendance_adjustment_correction_has_reason CHECK (
    kind NOT IN ('correction', 'repair') OR reason_code_id IS NOT NULL)
);

CREATE INDEX attendance_adjustment_record
  ON attendance_adjustment (attendance_record_id, at, seq);

-- Grace is written by the payable layer on every recompute and never moves a number
-- (`from = to`), so without this a month of rule activations appends an unbounded run of
-- identical rows that are invisible in the arithmetic and drown the trace a person reads.
CREATE UNIQUE INDEX attendance_adjustment_one_grace_per_rule
  ON attendance_adjustment (attendance_record_id, rule_id)
  WHERE kind = 'grace';
CREATE INDEX attendance_adjustment_kind ON attendance_adjustment (kind, at DESC);

COMMENT ON TABLE attendance_adjustment IS
  'FR-ATT-14. Grace is automatic, rule-based, and adds no hours (the CHECK above); '
  'discretion is a human act under BR-16 with a reason, a note and a configurable ceiling; '
  'correction fixes a capture error; repair records a manual pairing. The corner mark on '
  'T-1 renders when any adjustment of kind <> grace exists.';

-- ------------------------------------------------ out_of_roster, kept in step
--
-- Two directions, and both are needed. THIS FILE handles the record side: a row inserted or
-- re-attributed gets its flag from the roster as it stands. The ROSTER side — a flip, an
-- override, a holiday moving under records that already exist — is 0298's consumer cursor,
-- drained by the attendance module. A test asserts the flag is never stale after either.
--
-- Statement-level, over the transition table, so importing 14,136 records fires ONE
-- statement rather than 14,136 — and ONE roster walk inside it, not one per row.
--
-- The obvious guard against the trigger re-entering itself — `AFTER UPDATE OF
-- (employment_contract_id, entry_date)`, so the flag-setting UPDATE writes nothing the
-- trigger listens for — is not available: Postgres refuses a column list on a trigger that
-- carries a transition table («transition tables cannot be specified for triggers with
-- column lists»). So the guard is a transaction-local flag, 0201's own mechanism. It has to
-- be a guard rather than nothing: a statement affecting ZERO rows still fires a statement
-- trigger, so an unguarded one does not converge, it recurses until the stack ends.

CREATE FUNCTION attendance_set_out_of_roster() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  -- The UPDATE below writes `attendance_record`, so it re-enters this very trigger. Postgres
  -- will not let a statement trigger carry BOTH a transition table and a column list, so
  -- «fire only when the contract or the date moved» is not expressible in the CREATE TRIGGER;
  -- and an unguarded statement trigger recurses forever, because a statement affecting ZERO
  -- rows still fires one. This is the same transaction-local flag 0201 uses on the projection
  -- guard, read as «I am already inside the refresh».
  IF COALESCE(current_setting('tajwal.out_of_roster_refresh', true), 'off') = 'on' THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('tajwal.out_of_roster_refresh', 'on', true);

  -- ONE roster walk for the whole statement, not one per row. The perf dataset inserts
  -- 14,136 records in a single statement (456 contracts × 31 days) and `rostering_day()`
  -- computes a MONTH per call, so a row-by-row `rostering_out_of_roster()` here would run
  -- 14,136 monthly walks to answer one month's question 14,136 times.
  WITH scope AS (
    SELECT array_agg(DISTINCT c.employment_contract_id) AS contract_ids,
           min(c.entry_date) AS from_date,
           max(c.entry_date) AS to_date
      FROM changed_rows c
  ),
  roster AS (
    SELECT d.employment_contract_id, d.date
      FROM scope s
      CROSS JOIN LATERAL rostering_day(s.contract_ids, s.from_date, s.to_date) d
     WHERE d.day_kind = 'work'
  ),
  target AS (
    SELECT c.id,
           NOT EXISTS (
             SELECT 1 FROM roster r
              WHERE r.employment_contract_id = c.employment_contract_id
                AND r.date = c.entry_date
           ) AS flag
      FROM changed_rows c
  )
  UPDATE attendance_record ar
     SET out_of_roster = t.flag,
         -- A day that stops being out of roster stops carrying an acceptance of being out of
         -- roster. Without this the CHECK above raises and kills the whole refresh statement.
         out_of_roster_accepted_by = CASE WHEN t.flag THEN ar.out_of_roster_accepted_by END,
         out_of_roster_accepted_at = CASE WHEN t.flag THEN ar.out_of_roster_accepted_at END
    FROM target t
   WHERE ar.id = t.id
     AND ar.out_of_roster IS DISTINCT FROM t.flag;

  PERFORM set_config('tajwal.out_of_roster_refresh', 'off', true);
  RETURN NULL;
END
$$;

CREATE TRIGGER attendance_record_out_of_roster_insert
  AFTER INSERT ON attendance_record
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION attendance_set_out_of_roster();

CREATE TRIGGER attendance_record_out_of_roster_update
  AFTER UPDATE ON attendance_record
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION attendance_set_out_of_roster();

COMMENT ON FUNCTION attendance_set_out_of_roster() IS
  'PD-109. Sets out_of_roster from 0299''s rostering_day() for the rows a statement just '
  'wrote, in ONE walk over the whole set — the perf dataset inserts 14,136 records in one '
  'statement and a row-by-row call would run 14,136 monthly walks. Guarded by a '
  'transaction-local flag because the UPDATE re-enters the trigger and Postgres forbids a '
  'column list on a trigger that carries a transition table.';

-- --------------------------------------------------- version, and the payable guard

CREATE FUNCTION attendance_record_touch() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  -- Only a change to what the record SAYS bumps the version. A version that moved because
  -- somebody re-ran the payable layer would queue a sync_conflict for a tablet that had
  -- nothing to conflict with, and a conflict queue that cries wolf is a queue nobody reads.
  -- `payable_seconds` is deliberately NOT in this list. It is the DERIVED value: a rounding
  -- rule activating, or an automatic grace adjustment, re-runs the payable layer across a
  -- whole month and would bump every version — turning every command queued on every offline
  -- tablet into a `sync_conflict` about a change nobody made. `device_seconds` is the fact
  -- underneath it and is here.
  IF NEW.device_seconds  IS DISTINCT FROM OLD.device_seconds
     OR NEW.entry_date     IS DISTINCT FROM OLD.entry_date
     OR NEW.employment_contract_id IS DISTINCT FROM OLD.employment_contract_id
     OR NEW.manual_in_at   IS DISTINCT FROM OLD.manual_in_at
     OR NEW.manual_out_at  IS DISTINCT FROM OLD.manual_out_at
     OR NEW.source_flag    IS DISTINCT FROM OLD.source_flag
     OR NEW.status         IS DISTINCT FROM OLD.status
  THEN
    NEW.version := OLD.version + 1;
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER attendance_record_touch
  BEFORE UPDATE ON attendance_record
  FOR EACH ROW EXECUTE FUNCTION attendance_record_touch();

COMMENT ON FUNCTION attendance_record_touch() IS
  'PD-111. updated_at and the optimistic-concurrency version, in the database, so that no '
  'writer — a controller, a job, an offline replay — can forget to move one.';

-- PD-110. «payable_seconds is recomputed by the payable layer, never edited directly»
-- (§2.8) is a sentence until something refuses the edit. This is 0201's mechanism, narrowed
-- to one column: the value may move only inside a transaction that has declared it is
-- running the payable layer, and the layer clears the flag before it returns, so one
-- recompute does not license every later write in the same transaction.
--
-- Narrowed to the COLUMN and not the row on purpose. Six services write this table —
-- import, manual entry, paste, suggest, sign-off, offline replay — and every one of them
-- has a legitimate reason to touch a record. Exactly one of them has a reason to move the
-- number that reaches payroll.

CREATE FUNCTION attendance_payable_only_by_layer() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('tajwal.payable_recompute', true), 'off') = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.payable_seconds <> 0 THEN
    RAISE EXCEPTION
      'attendance_record.payable_seconds is written only by the payable layer (spec §2.8); '
      'contract %, entry day % was inserted with % seconds from outside it',
      NEW.employment_contract_id, NEW.entry_date, NEW.payable_seconds
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.payable_seconds IS DISTINCT FROM OLD.payable_seconds THEN
    RAISE EXCEPTION
      'attendance_record.payable_seconds is written only by the payable layer (spec §2.8); '
      'contract %, entry day % was moved from % to % from outside it',
      NEW.employment_contract_id, NEW.entry_date, OLD.payable_seconds, NEW.payable_seconds
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER attendance_record_payable_guard
  BEFORE INSERT OR UPDATE ON attendance_record
  FOR EACH ROW EXECUTE FUNCTION attendance_payable_only_by_layer();

COMMENT ON FUNCTION attendance_payable_only_by_layer() IS
  'PD-110. The refusal is ATTEMPTABLE: a test issues the UPDATE as the application role and '
  'watches it raise, which a convention could never demonstrate. A record may be inserted '
  'with payable_seconds = 0 outside the layer — that is a captured row with nothing payable '
  'yet, and the layer sets the number in the same transaction.';

-- INV-10: no hard delete anywhere. Both tables inherit SELECT/INSERT/UPDATE from 0002's
-- default privileges and neither gets DELETE. attendance_adjustment additionally never
-- takes an UPDATE: an adjustment that was wrong is corrected by another adjustment, which
-- is also the only thing that leaves the first one visible.
REVOKE UPDATE, DELETE, TRUNCATE ON attendance_adjustment FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON attendance_adjustment FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON attendance_adjustment TO %I', app);
END
$$;
