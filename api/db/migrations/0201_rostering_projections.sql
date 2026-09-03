-- 0201 · the rostering projections — المطلوب and roster_hours, computed, never stored
--
-- PRD §3.2.3 (v1.1), phase-2 spec §1.5, PRD-INV-2. This is the migration the previous
-- vendor's engagement died for want of. المطلوب was persisted while one Phosphate pattern
-- ranges 168–204 across a year (FR-ROS-3b), and a stored number that the roster can move
-- underneath is a number that is wrong for as long as nobody looks.
--
-- So `required_hours` appears in NO table. What lives here is a MATERIALISATION of a pure
-- function of (pattern_assignment, transition_day_override, pattern_day,
-- special_period_adjustment, holiday) — a cache, never a source. Enforcement is three
-- mechanisms, not one, and only the first is load-bearing:
--
--   1. NO WRITE PATH EXISTS. There is no PUT/POST on /required-hours, /roster-hours or
--      /transition-days, and no service method takes a projection value as an argument.
--      The trigger below is the database's half of that promise: a row may be written
--      only from inside refresh_rostering_projection(), which announces itself with a
--      transaction-local setting. An INSERT from anywhere else raises, and
--      invariants/inv-02-no-write-path.spec.ts attempts exactly that.
--   2. THE REFRESH RUNS INSIDE THE CALLER'S TRANSACTION. Phase 5's payroll run calls it
--      before reading, in its own snapshot, so a stale المطلوب can never reach money.
--      §7.1's < 2 s budget is for the INTERACTIVE preview; correctness does not depend on
--      the queue below ever draining.
--   3. A LINT rejecting the words required_hours|matloob|target_hours|mandatory_hours
--      outside the projection namespace (tools/lint-money.ts, rule `projection-column`).
--      Note the columns here are `required_seconds` and `roster_seconds`: durations are
--      integer seconds everywhere (CONVENTIONS §3) and the forbidden words do not appear
--      as identifiers in this file at all.
--
-- ⚠ ONE stored required-hours number survives by design: `all_or_prorate.threshold_hours`
-- in rule.parameters (PRD §4.3). It is a CONTRACTUAL threshold, not a derived roster
-- figure, and phase 2 adds a dry-run warning when it diverges from the computed number.
--
-- WHAT THIS MIGRATION DOES NOT CONTAIN. `refresh_rostering_projection()` itself arrives in
-- 0202, written by P2-T09 with its real set-oriented body. Shipping a signature with a
-- placeholder body here would put a control in the schema that is present, green and dead
-- — the failure mode phase 1 hit six times and wrote its whole handoff about. The guard,
-- the queue and the enqueue triggers below are complete and testable on their own, and
-- they are what make 0202's function the only door.

-- ------------------------------------------------------------ months_in_range

CREATE FUNCTION months_in_range(range_from DATE, range_to DATE) RETURNS SETOF CHAR(7)
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT to_char(month, 'YYYY-MM')::char(7)
      FROM generate_series(date_trunc('month', range_from),
                           date_trunc('month', LEAST(range_to, DATE '2100-12-31')),
                           INTERVAL '1 month') AS month
$$;

COMMENT ON FUNCTION months_in_range(DATE, DATE) IS
  'Every YYYY-MM a half-open date range touches, inclusive of both ends'' months. Used by '
  'the enqueue triggers: a segment opened on the 16th and closed on the 3rd of the month '
  'after it dirties TWO months'' projections, and a refresh that only knew about one of '
  'them would leave the other reading the roster that was replaced.';

-- ------------------------------------------------------ rostering_projection

CREATE TABLE rostering_projection (
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  period                 CHAR(7) NOT NULL,
  face                   TEXT NOT NULL CHECK (face IN ('payroll', 'billing')),
  required_seconds       INTEGER NOT NULL,
  roster_seconds         INTEGER NOT NULL,
  employed_days          INTEGER NOT NULL,
  breakdown              JSONB NOT NULL DEFAULT '[]'::jsonb,
  inputs_hash            TEXT NOT NULL,
  computed_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (employment_contract_id, period, face),
  CONSTRAINT rostering_projection_period_shape CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT rostering_projection_seconds_sane
    CHECK (required_seconds >= 0 AND roster_seconds >= 0 AND employed_days >= 0),
  -- The PH-inclusive quantity can never be the smaller of the two. PRD-INV-22 is about two
  -- quantities that v1.0 called by one name; this is the cheapest possible statement of the
  -- difference, and it fires the moment a walk starts skipping public holidays in both.
  CONSTRAINT rostering_projection_roster_covers_required
    CHECK (roster_seconds >= required_seconds),
  CONSTRAINT rostering_projection_breakdown_is_array
    CHECK (jsonb_typeof(breakdown) = 'array' AND jsonb_array_length(breakdown) <= 31)
);

CREATE INDEX rostering_projection_period ON rostering_projection (period);

COMMENT ON TABLE rostering_projection IS
  'The materialisation of spec §2.4''s two walks, per (contract, period, face). It is a '
  'CACHE OF A PURE FUNCTION, never a source: every column is recomputable from '
  'pattern_assignment ∪ transition_day_override ∪ pattern_day ∪ special_period_adjustment, '
  'and phase 5 recomputes it inside the payroll run''s own transaction rather than trusting '
  'what is here. Rows are replaced by upsert; DELETE is revoked (INV-10) and never needed, '
  'because a contract-month always HAS an answer even when that answer is zero.';
-- PD-67. spec §1.5 lists `person_id` and `department_id` on this row. They are not here.
-- Both are derivable from employment_contract in one join, and both would make this table
-- a place a person-merge has to reach — which `gates/p1/movers-registered.spec.ts` catches
-- immediately, and which nothing here could discharge, because the guard above forbids
-- writing a row from anywhere but the refresh. A cache that has to be repointed by hand
-- when two files turn out to be one man is a cache with its own version of the truth, and
-- the whole claim of this table is that it has none. R-7 and R-10 join.
COMMENT ON COLUMN rostering_projection.required_seconds IS
  'المطلوب. PUBLIC HOLIDAYS ARE EXCLUDED — a PH day demands nothing of the employee — and '
  'the ph_adjacent_absence_reduction of FR-ROS-4 (case E10: 168 → 160 around the Eid block) '
  'has been applied. Consumed by attendance completion, the `shifts` pay model, absence and '
  'all_or_prorate.';
COMMENT ON COLUMN rostering_projection.roster_seconds IS
  'PH-INCLUSIVE, at the day''s own pattern hours, and WITHOUT the absence reduction, which '
  'is an attendance-completion concession and not a change in what the pattern demanded. '
  'Consumed by BR-6a''s rest proration (PRD §5.5.2) and by nothing else. '
  'PRD-INV-22: this and required_seconds are DIFFERENT QUANTITIES. v1.0 had one word for '
  'both and that is how a PH day came to be counted twice in one report and not at all in '
  'the next. The domain gives them distinct branded types so the compiler refuses the swap.';
COMMENT ON COLUMN rostering_projection.employed_days IS
  'Days of the period the contract was actually live — PRD §5.5.2. A man hired on the 20th '
  'is not short 19 days'' work; both quantities are restricted to the days he was employed, '
  'and the denominator says so out loud instead of leaving the reader to infer it.';
COMMENT ON COLUMN rostering_projection.breakdown IS
  'One entry per employed date: {date, source: override|segment|none, pattern_code, '
  'day_kind, seconds, special_period?}. This is what R-7 renders through <WhyThisNumber> — '
  'the trace of a number the screen is forbidden to let anyone edit. Bounded at 31 entries '
  'by the CHECK above, so no partitioning is needed (spec §7).';
COMMENT ON COLUMN rostering_projection.inputs_hash IS
  'A content hash of everything the row was computed from. The flip''s confirm compares it '
  'against the hash its preview was built on and refuses (409 PreviewStale) when it has '
  'moved — and a reader can tell a stale cache from a fresh one without recomputing it.';

-- ----------------------------------------- written only by the refresh function

CREATE FUNCTION rostering_projection_only_by_refresh() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('tajwal.projection_refresh', true), 'off') <> 'on' THEN
    RAISE EXCEPTION
      'rostering_projection is written only by refresh_rostering_projection() (PRD-INV-2); '
      'contract %, period % was written from outside it',
      NEW.employment_contract_id, NEW.period
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER rostering_projection_refresh_guard
  BEFORE INSERT OR UPDATE ON rostering_projection
  FOR EACH ROW EXECUTE FUNCTION rostering_projection_only_by_refresh();

COMMENT ON FUNCTION rostering_projection_only_by_refresh() IS
  'PRD-INV-2 mechanism 1, in the database. The refusal is attemptable — a test can issue '
  'the INSERT as the application role and watch it raise — which a privilege that merely '
  '"stays false" could never demonstrate. The setting is transaction-local and the refresh '
  'function turns it off again before it returns, so one refresh does not license every '
  'later write in the same transaction.';

REVOKE DELETE, TRUNCATE ON rostering_projection FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON rostering_projection FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON rostering_projection TO %I', app);
END
$$;

-- ------------------------------------------------------------- the refresh queue
--
-- The interactive path awaits its own refresh inside the request that dirtied the roster;
-- this queue is for everything else — a holiday inserted in January that moves 240 people's
-- August, a special period edited on a Thursday. It is a WORK LIST, not a cache: nothing
-- reads a projection through it and nothing believes it. Correctness comes from mechanism 2
-- (phase 5 recomputes in its own transaction), so a queue that never drains loses freshness
-- and never loses money.

CREATE TABLE rostering_projection_refresh_queue (
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  period                 CHAR(7) NOT NULL,
  enqueued_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason                 TEXT NOT NULL,
  PRIMARY KEY (employment_contract_id, period),
  CONSTRAINT rostering_projection_refresh_queue_period_shape CHECK (period ~ '^[0-9]{4}-[0-9]{2}$')
);

CREATE INDEX rostering_projection_refresh_queue_enqueued
  ON rostering_projection_refresh_queue (enqueued_at);

COMMENT ON TABLE rostering_projection_refresh_queue IS
  'Dirty (contract, period) pairs, written by the triggers below. `reason` names the table '
  'whose change dirtied it, because "why is this month being recomputed" is the first '
  'question anybody asks of a queue and the answer is otherwise unrecoverable.';

-- Enqueue helpers. Each is a statement-level AFTER trigger over the transition tables, so
-- generating a 403-day plan fires ONE of them rather than 403.

CREATE FUNCTION rostering_enqueue_from_assignment() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT touched.employment_contract_id, m.period, 'pattern_assignment'
    FROM (
      SELECT employment_contract_id, valid_from, valid_to FROM changed_rows
    ) AS touched
    CROSS JOIN LATERAL months_in_range(
      touched.valid_from,
      COALESCE(touched.valid_to - 1, (touched.valid_from + INTERVAL '2 years')::date)
    ) AS m(period)
  ON CONFLICT (employment_contract_id, period) DO NOTHING;

  RETURN NULL;
END
$$;

CREATE TRIGGER pattern_assignment_enqueue_insert
  AFTER INSERT ON pattern_assignment
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_assignment();

CREATE TRIGGER pattern_assignment_enqueue_update
  AFTER UPDATE ON pattern_assignment
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_assignment();

CREATE FUNCTION rostering_enqueue_from_assignment_old() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT touched.employment_contract_id, m.period, 'pattern_assignment'
    FROM (
      SELECT employment_contract_id, valid_from, valid_to FROM changed_rows
    ) AS touched
    CROSS JOIN LATERAL months_in_range(
      touched.valid_from,
      COALESCE(touched.valid_to - 1, (touched.valid_from + INTERVAL '2 years')::date)
    ) AS m(period)
  ON CONFLICT (employment_contract_id, period) DO NOTHING;

  RETURN NULL;
END
$$;

-- Closing a segment shortens it, so the months it USED to cover are dirty too.
CREATE TRIGGER pattern_assignment_enqueue_update_old
  AFTER UPDATE ON pattern_assignment
  REFERENCING OLD TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_assignment_old();

CREATE FUNCTION rostering_enqueue_from_override() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT employment_contract_id, to_char(date, 'YYYY-MM')::char(7), 'transition_day_override'
    FROM changed_rows
  ON CONFLICT (employment_contract_id, period) DO NOTHING;

  RETURN NULL;
END
$$;

CREATE TRIGGER transition_day_override_enqueue
  AFTER INSERT ON transition_day_override
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_override();

CREATE FUNCTION rostering_enqueue_from_pattern_day() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT a.employment_contract_id, to_char(c.date, 'YYYY-MM')::char(7), 'pattern_day'
    FROM (SELECT DISTINCT roster_pattern_id, date FROM changed_rows) AS c
    JOIN pattern_assignment a
      ON a.roster_pattern_id = c.roster_pattern_id
     AND a.valid_from <= c.date
     AND (a.valid_to IS NULL OR c.date < a.valid_to)
  ON CONFLICT (employment_contract_id, period) DO NOTHING;

  RETURN NULL;
END
$$;

CREATE TRIGGER pattern_day_enqueue_insert
  AFTER INSERT ON pattern_day
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_pattern_day();

CREATE TRIGGER pattern_day_enqueue_update
  AFTER UPDATE ON pattern_day
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_pattern_day();

CREATE FUNCTION rostering_enqueue_from_special_period() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO rostering_projection_refresh_queue (employment_contract_id, period, reason)
  SELECT a.employment_contract_id, m.period, 'special_period_adjustment'
    FROM changed_rows w
    JOIN pattern_assignment a
      ON daterange(a.valid_from, a.valid_to, '[)') && daterange(w.valid_from, w.valid_to, '[)')
    JOIN roster_pattern p ON p.id = a.roster_pattern_id
    JOIN site s           ON s.id = p.scope_site_id
    CROSS JOIN LATERAL months_in_range(
      GREATEST(a.valid_from, w.valid_from),
      LEAST(COALESCE(a.valid_to - 1, DATE '2100-12-31'), w.valid_to - 1)
    ) AS m(period)
   WHERE (w.roster_pattern_id IS NULL OR w.roster_pattern_id = p.id)
     AND (w.scope_kind = 'legal_entity'
       OR (w.scope_kind = 'client'     AND s.client_id = w.scope_ref)
       OR (w.scope_kind = 'site'       AND s.id = w.scope_ref)
       OR (w.scope_kind = 'department' AND p.scope_department_id = w.scope_ref))
  ON CONFLICT (employment_contract_id, period) DO NOTHING;

  RETURN NULL;
END
$$;

CREATE TRIGGER special_period_adjustment_enqueue_insert
  AFTER INSERT ON special_period_adjustment
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_special_period();

CREATE TRIGGER special_period_adjustment_enqueue_update
  AFTER UPDATE ON special_period_adjustment
  REFERENCING NEW TABLE AS changed_rows
  FOR EACH STATEMENT EXECUTE FUNCTION rostering_enqueue_from_special_period();

COMMENT ON FUNCTION rostering_enqueue_from_pattern_day() IS
  'A holiday change reaches the projections through here rather than through a trigger of '
  'its own: adding a holiday regenerates the affected patterns'' day_kinds, which updates '
  'pattern_day, which dirties every contract assigned to those patterns on those dates. One '
  'path, so a holiday that changed nothing in any pattern dirties nothing.';
