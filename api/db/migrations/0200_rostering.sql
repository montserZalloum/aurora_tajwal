-- 0200 · rostering — shift types, cycles, patterns, dated assignments, flips, holidays
--
-- PRD §3.2.3, phase-2 spec §1.1–1.4. This is the module where the previous vendor's
-- engagement ended, and it ended on a storage decision: المطلوب was persisted while one
-- Phosphate pattern ranges 168–204 across a year (FR-ROS-3b, PRD §5.2). Nothing here
-- stores it. المطلوب is a walk over the four tables below and lives in 0201's projection,
-- which is a cache of a pure function and never a source (PRD-INV-2).
--
-- The shape that makes the walk possible, in one sentence each:
--
--   shift_type              a window and a HANDOVER MOMENT. 06:00–18:00 handed over at
--                           12:00 splits the boundary day 6 + 6; 18:00–06:00 handed over
--                           at 18:00 is on the edge and transfers whole. The 6-hour day
--                           is generated from these two columns and is never a flag
--                           (FR-ROS-3a).
--   cycle_definition        a length, an ANCHOR DATE and a sequence of (shift, days)
--                           segments. Phosphate's fixed crews are [morning 7, rest 7]
--                           on a 14-day cycle; the flipping crews are
--                           [morning 7, rest 7, evening 7, rest 7] on 28. Crews are the
--                           SAME cycle at different offsets.
--   roster_pattern          BR-14 identity: (code, site/department, period). M is 200 h
--                           at GAS and 168 h at Cementra in the same May; KK is
--                           31 d/248 h in May and 26 d/208 h in July at the same site.
--                           A bare pattern name is not a key and never was.
--   pattern_day             one row per (pattern, date) with the seconds that pattern
--                           demands. A public_holiday day CARRIES its hours: excluded
--                           from المطلوب, included in roster_hours (PRD-INV-22).
--   pattern_assignment      a DATED SEGMENT per employment contract, open-ended and
--                           department-level (third meeting §3.1). The only model in
--                           which a mid-month flip for ONE employee is representable.
--   transition_day_override the flip's own row for the day the roster turns over.
--                           Without it the EXCLUDE below gives that date to exactly one
--                           segment and the outgoing 6 h vanish from المطلوب at every
--                           flip (PRD §5.2.2 v1.1). Written only by the flip; §"the
--                           transition day is a fact" below is how that is enforced.
--
-- Durations are INTEGER seconds (CONVENTIONS §3, PRD-INV-5); the domain exposes `Hours`.
-- Validity is half-open `[valid_from, valid_to)` with `valid_to NULL` open-ended, and
-- overlaps are prevented with EXCLUDE USING gist, which 0001 installed btree_gist for.
-- Phase 0's ALTER DEFAULT PRIVILEGES (0002) already grants SELECT/INSERT/UPDATE on
-- everything created here, so this file issues no GRANT except where it must take
-- something AWAY — the two append-only tables at the end.
--
-- PLAN deviations from spec §1, each recorded in DECISIONS.md rather than left in the
-- code: PD-58 (anchor_date), PD-59 (boundary_day is an ISO weekday, validated),
-- PD-60 (no `flipping` flag — flipping lives in the sequence), PD-61 (crew_offset on the
-- generated pattern), PD-63 (affected_contract_ids is TEXT[], not uuid[] — ids are ULIDs),
-- PD-64 (special-period windows are half-open like every other dated table),
-- PD-65 (transition_day_override is guarded by a transaction-local flag and a trigger,
-- not by a SECURITY DEFINER function, which INV-10 forbids outright), PD-66 (a holiday
-- converts a `work` day only; a rest day stays rest).

-- ------------------------------------------------------- shift-window arithmetic
--
-- Two immutable helpers, used by the CHECKs below and by nothing else. They exist in
-- the database rather than only in TypeScript because the closure they enforce —
-- outgoing + incoming = nominal — is what makes the 403-day plan add up to 84 h a
-- block whichever end of the block a crew is standing at, and a shift row that
-- violated it would produce a plan that is wrong by exactly the handover offset,
-- silently, for a year.

CREATE FUNCTION shift_offset_seconds(window_start TIME, at TIME) RETURNS INTEGER
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (EXTRACT(EPOCH FROM at) - EXTRACT(EPOCH FROM window_start))::int
         + CASE WHEN at < window_start THEN 86400 ELSE 0 END
$$;

COMMENT ON FUNCTION shift_offset_seconds(TIME, TIME) IS
  'Seconds from a shift window''s start to a moment inside it, unrolled across midnight: '
  'an evening shift starting 18:00 puts 06:00 at 43,200 s, not at −43,200. Used by the '
  'handover and nominal-length CHECKs on shift_type.';

CREATE FUNCTION cycle_sequence_days(sequence JSONB) RETURNS INTEGER
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT COALESCE(SUM((segment ->> 'days')::int), 0)::int
      FROM jsonb_array_elements(sequence) AS segment
$$;

CREATE FUNCTION cycle_boundaries_aligned(sequence JSONB, boundary_day INTEGER) RETURNS BOOLEAN
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT boundary_day IS NULL
        OR (cycle_sequence_days(sequence) % 7 = 0
            AND NOT EXISTS (
                  SELECT 1
                    FROM jsonb_array_elements(sequence) WITH ORDINALITY AS s(segment, ord)
                   WHERE (SELECT COALESCE(SUM((e ->> 'days')::int), 0)
                            FROM jsonb_array_elements(sequence) WITH ORDINALITY AS p(e, o)
                           WHERE o < s.ord) % 7 <> 0
                ))
$$;

COMMENT ON FUNCTION cycle_boundaries_aligned(JSONB, INTEGER) IS
  'True when every segment of the cycle starts a whole number of weeks after the anchor. '
  'A cycle that declares a boundary_day is claiming its blocks turn over on that weekday, '
  'and Phosphate''s whole 403-day plan rests on that claim: EVERY six-hour day in the '
  'corpus is a Sunday, all 58 of them, and a cycle whose segments were 7 and 6 days long '
  'would put half-shifts on a different weekday every fortnight while every total still '
  'looked plausible. NULL boundary_day means the cycle makes no such claim (a 4×4 does not).';

-- ------------------------------------------------------------------ shift_type

CREATE TABLE shift_type (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  site_id         TEXT REFERENCES site(id),
  code            TEXT NOT NULL,
  name_ar         TEXT NOT NULL,
  name_en         TEXT,
  window_start    TIME NOT NULL,
  window_end      TIME NOT NULL,
  crosses_midnight BOOLEAN NOT NULL,
  nominal_seconds INTEGER NOT NULL,
  handover_moment TIME,
  retired_at      TIMESTAMPTZ,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT shift_type_nominal_positive CHECK (nominal_seconds > 0 AND nominal_seconds <= 86400),
  CONSTRAINT shift_type_crosses_midnight_agrees
    CHECK (crosses_midnight = (window_end <= window_start)),
  -- The window's length IS the nominal length. Without this, outgoing + incoming stops
  -- summing to a day's hours and the boundary arithmetic drifts by the difference.
  CONSTRAINT shift_type_nominal_matches_window
    CHECK (nominal_seconds = CASE WHEN window_end = window_start
                                  THEN 86400
                                  ELSE shift_offset_seconds(window_start, window_end) END),
  -- A handover is inside the window or on one of its edges; anywhere else is a shift
  -- handed over to a crew that is not there.
  CONSTRAINT shift_type_handover_inside_window
    CHECK (handover_moment IS NULL
           OR shift_offset_seconds(window_start, handover_moment) BETWEEN 0 AND nominal_seconds)
);

CREATE UNIQUE INDEX shift_type_code_live ON shift_type
  (legal_entity_id, COALESCE(site_id, ''), code) WHERE retired_at IS NULL;

COMMENT ON TABLE shift_type IS
  'FR-ROS-3a. A shift is a window and a handover moment, and those two columns generate '
  'the boundary day: Phosphate morning 06:00–18:00 @ 12:00 ⇒ 6 + 6; evening 18:00–06:00 '
  '@ 18:00 is on the edge ⇒ the whole 12 h transfers; a site declaring 10:00 gets 4 + 8 '
  'with no code change. The 6-hour day is a property of the block boundary, not of the '
  'pattern — a site that moves its handover needs a configuration change, not a data '
  'migration.';
COMMENT ON COLUMN shift_type.site_id IS
  'NULL = a catalogue entry usable by every site (FR-ROS-1, "maximally configurable"). '
  'The live-uniqueness index COALESCEs it because in SQL two NULL scopes are not equal, '
  'and one unscoped code duplicated across the estate is exactly what must be caught.';
COMMENT ON COLUMN shift_type.handover_moment IS
  'NULL = this shift always transfers whole (an 8-hour office day has no handover). '
  'Otherwise: outgoing_seconds = handover − window_start, incoming_seconds = window_end − '
  'handover, and they sum to nominal_seconds by the CHECK above.';

-- ------------------------------------------------------------ cycle_definition

CREATE TABLE cycle_definition (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  scope_site_id       TEXT NOT NULL REFERENCES site(id),
  scope_department_id TEXT REFERENCES department(id),
  code                TEXT NOT NULL,
  name_ar             TEXT NOT NULL,
  cycle_length_days   INTEGER NOT NULL,
  boundary_day        INTEGER,
  anchor_date         DATE NOT NULL,
  shift_sequence      JSONB NOT NULL,
  transition_day_rule TEXT NOT NULL DEFAULT 'split_at_handover'
                        CHECK (transition_day_rule IN ('double_shift', 'enforced_rest', 'split_at_handover')),
  retired_at          TIMESTAMPTZ,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT cycle_definition_length CHECK (cycle_length_days BETWEEN 1 AND 366),
  CONSTRAINT cycle_definition_boundary_day CHECK (boundary_day IS NULL OR boundary_day BETWEEN 1 AND 7),
  CONSTRAINT cycle_definition_anchor_on_boundary
    CHECK (boundary_day IS NULL OR EXTRACT(ISODOW FROM anchor_date) = boundary_day),
  CONSTRAINT cycle_definition_sequence_is_array
    CHECK (jsonb_typeof(shift_sequence) = 'array' AND jsonb_array_length(shift_sequence) >= 1),
  CONSTRAINT cycle_definition_sequence_covers_cycle
    CHECK (cycle_sequence_days(shift_sequence) = cycle_length_days),
  CONSTRAINT cycle_definition_boundaries_aligned
    CHECK (cycle_boundaries_aligned(shift_sequence, boundary_day))
);

CREATE UNIQUE INDEX cycle_definition_code_live ON cycle_definition
  (legal_entity_id, scope_site_id, COALESCE(scope_department_id, ''), code) WHERE retired_at IS NULL;

COMMENT ON TABLE cycle_definition IS
  'FR-ROS-3a. `shift_sequence` is an ordered array of {shift_type_id | null, days} segments '
  'summing to cycle_length_days; a null shift_type_id is rest. Phosphate''s fixed crews are '
  '[{morning,7},{rest,7}] over 14 days and its flipping crews [{morning,7},{rest,7},'
  '{evening,7},{rest,7}] over 28 — A and B are the SAME cycle read at different crew '
  'offsets (A1 offset 0, B1 offset 7; A3 0, B4 7, A4 14, B3 21). '
  'PD-60: there is no `flipping` boolean. Flipping is the sequence naming two work shifts, '
  'and a flag beside the sequence would be a second place for the same fact to be wrong — '
  'and an under-determined one, since a flag cannot say WHICH shift a shift flips to. '
  'R-2''s flipping toggle is an editor affordance that writes the doubled sequence.';
COMMENT ON COLUMN cycle_definition.anchor_date IS
  'PD-58. The cycle''s phase. `boundary_day` says WHICH WEEKDAY blocks turn over on; it '
  'cannot say WHICH Sunday crew A''s block starts, and with a 14-day cycle that is a '
  'coin-flip the generator has to be told. Phosphate 2026 anchors at 2026-01-04, the first '
  'Sunday of the corpus range; the plan''s first three days (1–3 January) are the tail of '
  'the block that started 2025-12-28 and the generator produces them correctly precisely '
  'because the phase is anchored outside the requested range.';
COMMENT ON COLUMN cycle_definition.boundary_day IS
  'PD-59. ISO weekday 1=Monday…7=Sunday on which every block boundary falls, validated '
  'against anchor_date and against the segment lengths. NULL for a cycle that is not '
  'weekday-aligned (a 4-on/4-off is not). Phosphate declares 7, which is why "every '
  'six-hour day is a Sunday" is a property of the schema and not a coincidence of the data.';
COMMENT ON COLUMN cycle_definition.transition_day_rule IS
  'FR-ROS-6b, the cycle''s DEFAULT when a flip does not state one. All three write a '
  'transition_day_override row; س6 ships split_at_handover and the flip records which rule '
  'was applied, so a different answer from the customer is a change of parameter, not a '
  'redesign.';

-- ---------------------------------------------------------------- roster_pattern

CREATE TABLE roster_pattern (
  id                      TEXT PRIMARY KEY,
  legal_entity_id         TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  scope_site_id           TEXT NOT NULL REFERENCES site(id),
  scope_department_id     TEXT REFERENCES department(id),
  code                    TEXT NOT NULL,
  name_ar                 TEXT NOT NULL,
  period_kind             TEXT NOT NULL
                            CHECK (period_kind IN ('monthly_slice', 'date_range', 'yearly_plan')),
  period_start            DATE NOT NULL,
  period_end              DATE NOT NULL,
  generated_from_cycle_id TEXT REFERENCES cycle_definition(id),
  generator_version       INTEGER,
  crew_offset             INTEGER,
  sliced_from_pattern_id  TEXT REFERENCES roster_pattern(id),
  authored                BOOLEAN GENERATED ALWAYS AS (generated_from_cycle_id IS NULL) STORED,
  person_id               TEXT REFERENCES person(id),
  dedup_of_pattern_id     TEXT REFERENCES roster_pattern(id),
  retired_at              TIMESTAMPTZ,
  created_by              TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT roster_pattern_period_ordered CHECK (period_start <= period_end),
  CONSTRAINT roster_pattern_generation_complete
    CHECK ((generated_from_cycle_id IS NULL) = (generator_version IS NULL)
           AND (generated_from_cycle_id IS NULL) = (crew_offset IS NULL)),
  CONSTRAINT roster_pattern_not_its_own_duplicate CHECK (dedup_of_pattern_id IS DISTINCT FROM id)
);

CREATE UNIQUE INDEX roster_pattern_identity_live ON roster_pattern
  (legal_entity_id, scope_site_id, COALESCE(scope_department_id, ''), code, period_start)
  WHERE retired_at IS NULL;
CREATE INDEX roster_pattern_scope_period ON roster_pattern (scope_site_id, period_start, period_end);
CREATE INDEX roster_pattern_person ON roster_pattern (person_id) WHERE person_id IS NOT NULL;

COMMENT ON TABLE roster_pattern IS
  'BR-14: pattern identity is (code, site/department, period) — never the bare code. The '
  'corpus is unambiguous about the cost of getting this wrong: M is 200 h at GAS and 168 h '
  'at Cementra and Maint in the SAME May 2026 (case B1); KK is 31 days/248 h in May and '
  '26 days/208 h in July at the same Cementra department with substantially the same crew '
  '(case B2); K is 8 h × 31 = 248 at JPMC and 12 h × 27 = 324 at Golden. A cross-file join '
  'on a pattern name is invalid and the unique index is what says so.';
COMMENT ON COLUMN roster_pattern.crew_offset IS
  'PD-61. Days into the cycle at which this pattern''s crew stands. Recorded on the row '
  'because the generation is idempotent per (cycle, range, generator_version, crew_offset) '
  'and a pattern that cannot say which crew it is cannot be regenerated.';
COMMENT ON COLUMN roster_pattern.person_id IS
  'A PERSONAL pattern (case B4): Phosphate July''s KK «ناجح» (22 days × 12 h = 264 h) and '
  'F «طاعي» (228 h, six-hour days on 2026-07-05 and 2026-07-19), Tadamon''s BB (10 h × 21 '
  '= 210 h). Same identity rules as any other pattern; assignable only to that person.';
COMMENT ON COLUMN roster_pattern.dedup_of_pattern_id IS
  'FR-ROS-9. Set by the finder on R-3 when two patterns in the same scope and period are '
  'identical cell for cell (M ≡ MHD4, MHD1 ≡ MHD12). Nothing is merged automatically and '
  'no assignment is rewritten — the mark is a note for a human, not an action.';

-- -------------------------------------------------------------------- pattern_day

CREATE TABLE pattern_day (
  roster_pattern_id TEXT NOT NULL REFERENCES roster_pattern(id),
  date              DATE NOT NULL,
  day_kind          TEXT NOT NULL CHECK (day_kind IN ('work', 'rest', 'public_holiday')),
  seconds           INTEGER NOT NULL,
  shift_type_id     TEXT REFERENCES shift_type(id),
  boundary_split    BOOLEAN NOT NULL DEFAULT false,
  boundary_role     TEXT CHECK (boundary_role IN ('incoming', 'outgoing', 'both')),
  PRIMARY KEY (roster_pattern_id, date),
  CONSTRAINT pattern_day_seconds_sane CHECK (seconds >= 0 AND seconds <= 86400),
  CONSTRAINT pattern_day_rest_is_empty
    CHECK ((day_kind = 'rest' AND seconds = 0) OR (day_kind <> 'rest' AND seconds > 0)),
  CONSTRAINT pattern_day_split_has_a_role
    CHECK (boundary_split = (boundary_role IS NOT NULL))
);

CREATE INDEX pattern_day_date ON pattern_day (date);

COMMENT ON TABLE pattern_day IS
  'One row per (pattern, date) holding the seconds that pattern DEMANDS that day. '
  'A public_holiday day CARRIES ITS HOURS — the hours the pattern would have demanded. '
  'They are excluded from المطلوب (spec §2.4) and INCLUDED in roster_hours (BR-6a, '
  'PRD §5.5.2). The two are DIFFERENT QUANTITIES and v1.0 used one word for both; that is '
  'the defect PRD-INV-22 exists to prevent recurring. '
  'PD-66: a holiday converts a `work` day only. A rest day that happens to fall inside the '
  'Eid block stays rest, because the pattern demanded nothing of that day and crediting it '
  'with hours would inflate roster_hours — Cementra''s Friday 29 May 2026 is exactly this '
  'case, blank in the roster and stamped PH in the corpus''s helper row, and it must not '
  'become eight hours nobody was ever asked to work.';
COMMENT ON COLUMN pattern_day.boundary_split IS
  'A generated half-day: the crew arriving at the handover moment or leaving at it. R-4 '
  'renders it as a half-cell reading 6, and the generator''s closure test counts the 58/58 '
  'boundary Sundays from these rows rather than from a rule.';
COMMENT ON COLUMN pattern_day.boundary_role IS
  '`incoming` = the crew took over at the handover and works to the window''s end; '
  '`outgoing` = it worked from the window''s start and handed over. `both` is the '
  'degenerate case of a cycle with no rest between blocks, where one crew does both halves '
  'of the same day and the day is whole again. "Six hours because he is arriving" and '
  '"six hours because he is leaving" are different facts about the same number.';

-- --------------------------------------------------------------------- flip_event
--
-- Declared before pattern_assignment because the segment a flip opens points back at it.

CREATE TABLE flip_event (
  id                             TEXT PRIMARY KEY,
  legal_entity_id                TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  actor_id                       TEXT NOT NULL,
  authorised_role                TEXT NOT NULL,
  decided_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  effective_from                 DATE NOT NULL,
  scope_kind                     TEXT NOT NULL CHECK (scope_kind IN ('site', 'department', 'contract')),
  scope_ref                      TEXT NOT NULL,
  new_pattern_id                 TEXT NOT NULL REFERENCES roster_pattern(id),
  transition_day_rule_applied    TEXT NOT NULL
                                   CHECK (transition_day_rule_applied IN ('double_shift', 'enforced_rest', 'split_at_handover')),
  reason                         TEXT NOT NULL,
  cutover_moment                 TIME,
  preview_report                 JSONB NOT NULL,
  preview_inputs_hash            TEXT NOT NULL,
  affected_contract_ids          TEXT[] NOT NULL DEFAULT '{}',
  compensation_allowance_rule_id TEXT,
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT flip_event_reason_present CHECK (btrim(reason) <> '')
);

CREATE INDEX flip_event_scope ON flip_event (scope_kind, scope_ref, effective_from DESC);
CREATE INDEX flip_event_effective ON flip_event (effective_from DESC);

COMMENT ON TABLE flip_event IS
  'FR-ROS-6/6a/6b. One row per confirmed flip, carrying the PREVIEW THE ACTOR SAW. '
  'س6 — «وين بوقفه ووين بخليه؟» (third meeting §5.6) — is answered by cutover_moment and '
  'by preview_report being stored rather than recomputed: the question the customer asked '
  'is where the cut falls, and the answer has to survive the flip so it can be shown again '
  'in six months when somebody asks why that month was short.';
COMMENT ON COLUMN flip_event.preview_inputs_hash IS
  'The hash of everything the preview was computed from. Confirm refuses (409 PreviewStale) '
  'when it has moved — a holiday inserted between preview and confirm changes المطلوب, and '
  'applying something other than what was previewed is worse than failing.';
COMMENT ON COLUMN flip_event.affected_contract_ids IS
  'PD-63: TEXT[], not uuid[] as spec §1.3 writes. Ids in this schema are application ULIDs '
  'in TEXT columns (0001); a uuid[] would not compare equal to employment_contract.id.';
COMMENT ON COLUMN flip_event.compensation_allowance_rule_id IS
  'FR-PAY-14, NULL = off, which is the default. Phase 5 grants the allowance; this column '
  'is the hook and the record that the choice was made.';

-- ------------------------------------------------------------- pattern_assignment

CREATE TABLE pattern_assignment (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  person_id              TEXT NOT NULL REFERENCES person(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  department_id          TEXT REFERENCES department(id),
  roster_pattern_id      TEXT NOT NULL REFERENCES roster_pattern(id),
  valid_from             DATE NOT NULL,
  valid_to               DATE,
  reason                 TEXT,
  flip_event_id          TEXT REFERENCES flip_event(id),
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pattern_assignment_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

ALTER TABLE pattern_assignment ADD CONSTRAINT pattern_assignment_no_overlap
  EXCLUDE USING gist (
    employment_contract_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX pattern_assignment_contract ON pattern_assignment (employment_contract_id, valid_from DESC);
CREATE INDEX pattern_assignment_pattern ON pattern_assignment (roster_pattern_id);
CREATE INDEX pattern_assignment_department ON pattern_assignment (department_id, valid_from DESC)
  WHERE department_id IS NOT NULL;

COMMENT ON TABLE pattern_assignment IS
  'FR-ROS-3c. A DATED SEGMENT, never an (employee, month) field. An employee''s month is '
  'the SUM of his segments, which is the only model in which a mid-month flip for one '
  'employee is representable at all — and representing that is the whole of goal G4. '
  'valid_to NULL is open-ended: «يضل ماشي عليه لحد ما أجي أغيّره» (third meeting §3.1). '
  'daterange(valid_from, NULL) is unbounded above, so the EXCLUDE still holds and one '
  'open-ended segment blocks every later start until it is closed.';
COMMENT ON COLUMN pattern_assignment.department_id IS
  'The assignment is PER DEPARTMENT (third meeting §3.1): the same person in two '
  'departments has two contracts, two segments, two rosters and two independent '
  'computations. The trigger below holds it equal to the contract''s own department, '
  'because a segment filed against a department the contract does not belong to is a '
  'roster nobody will ever look for in the right place.';

-- -------------------------------------------------- the transition day is a fact
--
-- WITHOUT THIS TABLE THE TRANSITION DAY IS UNREPRESENTABLE. The EXCLUDE above gives the
-- flip date to exactly ONE segment, and the walk in spec §2.4 reads pattern_day from
-- that one segment — so a split_at_handover day (6 outgoing + 6 incoming) silently loses
-- the outgoing 6 h from المطلوب at every flip, and a double_shift day (18 h) belongs to
-- no pattern at all. The walk therefore reads THIS TABLE FIRST and falls back to the
-- segment, in that order, and gates/p2/projection-reads-override-first.spec.ts fails if
-- the order is swapped.

CREATE TABLE transition_day_override (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  date                   DATE NOT NULL,
  seconds                INTEGER NOT NULL,
  day_kind               TEXT NOT NULL CHECK (day_kind IN ('work', 'rest', 'public_holiday')),
  rule_applied           TEXT NOT NULL
                           CHECK (rule_applied IN ('double_shift', 'enforced_rest', 'split_at_handover')),
  outgoing_pattern_id    TEXT REFERENCES roster_pattern(id),
  incoming_pattern_id    TEXT NOT NULL REFERENCES roster_pattern(id),
  outgoing_seconds       INTEGER NOT NULL,
  incoming_seconds       INTEGER NOT NULL,
  flip_event_id          TEXT NOT NULL REFERENCES flip_event(id),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT transition_day_override_one_per_day UNIQUE (employment_contract_id, date),
  CONSTRAINT transition_day_override_halves_sum
    CHECK (outgoing_seconds + incoming_seconds = seconds),
  CONSTRAINT transition_day_override_halves_sane
    CHECK (outgoing_seconds >= 0 AND incoming_seconds >= 0 AND seconds BETWEEN 0 AND 172800),
  CONSTRAINT transition_day_override_rest_is_empty
    CHECK ((day_kind = 'rest') = (seconds = 0))
);

CREATE INDEX transition_day_override_contract_date ON transition_day_override (employment_contract_id, date);
CREATE INDEX transition_day_override_flip ON transition_day_override (flip_event_id);

COMMENT ON TABLE transition_day_override IS
  'v1.1, FR-ROS-6b. The hours the flip decided for the day the roster turned over, stored '
  'as a FACT and read FIRST by both projections. outgoing_seconds and incoming_seconds are '
  'the 6 + 6 that R-11 shows; the CHECK that they sum to `seconds` is what stops a '
  'transition day quietly losing half of itself. Never edited by hand: no API endpoint '
  'writes it, the application role has no UPDATE or DELETE on it, and the trigger below '
  'refuses an INSERT that did not come from the flip service.';

CREATE FUNCTION transition_day_override_only_by_flip() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(current_setting('tajwal.flip_confirm', true), 'off') <> 'on' THEN
    RAISE EXCEPTION
      'transition_day_override is written only by the flip confirm (FR-ROS-6b, PRD-INV-2); '
      'contract %, date % was inserted outside rostering flip confirm()',
      NEW.employment_contract_id, NEW.date
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER transition_day_override_flip_guard
  BEFORE INSERT ON transition_day_override
  FOR EACH ROW EXECUTE FUNCTION transition_day_override_only_by_flip();

COMMENT ON FUNCTION transition_day_override_only_by_flip() IS
  'PD-65. spec §1.3 asked for a SECURITY DEFINER rostering.flip_confirm() holding the only '
  'INSERT privilege. INV-10''s test forbids any prosecdef routine in this schema outright, '
  'and moving one into a `rostering` schema would have passed only by dodging the test''s '
  'nspname filter — the exact gap between what an invariant MEANS and what its test '
  'MEASURES that P1-FIX-02 refused to open. So the control is the 0009 idiom instead: a '
  'transaction-local setting that only the flip service sets, checked here on every row. '
  'It is attemptable, and inv-02/g4 attempt it: an INSERT as the application role outside '
  'a flip raises, which a privilege check that "stays false" could never have shown.';

-- ---------------------------------------- a segment belongs to its own contract

CREATE FUNCTION pattern_assignment_matches_contract() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  contract_person     TEXT;
  contract_department TEXT;
  pattern_person      TEXT;
BEGIN
  SELECT person_id, department_id INTO contract_person, contract_department
    FROM employment_contract WHERE id = NEW.employment_contract_id;

  IF contract_person IS NULL THEN
    RAISE EXCEPTION 'employment contract % does not exist', NEW.employment_contract_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF NEW.person_id <> contract_person THEN
    RAISE EXCEPTION
      'assignment names person % but contract % belongs to person % (FR-ROS-3c)',
      NEW.person_id, NEW.employment_contract_id, contract_person
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.department_id IS DISTINCT FROM contract_department THEN
    RAISE EXCEPTION
      'assignment names department % but contract % belongs to department % '
      '(third meeting §3.1: one contract, one department, one roster)',
      COALESCE(NEW.department_id, '∅'), NEW.employment_contract_id,
      COALESCE(contract_department, '∅')
      USING ERRCODE = 'restrict_violation';
  END IF;

  SELECT person_id INTO pattern_person FROM roster_pattern WHERE id = NEW.roster_pattern_id;
  IF pattern_person IS NOT NULL AND pattern_person <> NEW.person_id THEN
    RAISE EXCEPTION
      'pattern % is personal to % and cannot be assigned to % (case B4)',
      NEW.roster_pattern_id, pattern_person, NEW.person_id
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END
$$;

CREATE TRIGGER pattern_assignment_contract_guard
  BEFORE INSERT OR UPDATE OF person_id, employment_contract_id, department_id, roster_pattern_id
  ON pattern_assignment
  FOR EACH ROW EXECUTE FUNCTION pattern_assignment_matches_contract();

-- ------------------------------------------------- special_period_adjustment

CREATE TABLE special_period_adjustment (
  id                  TEXT PRIMARY KEY,
  legal_entity_id     TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  scope_kind          TEXT NOT NULL CHECK (scope_kind IN ('legal_entity', 'client', 'site', 'department')),
  scope_ref           TEXT NOT NULL,
  valid_from          DATE NOT NULL,
  valid_to            DATE NOT NULL,
  roster_pattern_id   TEXT REFERENCES roster_pattern(id),
  adjust_kind         TEXT NOT NULL CHECK (adjust_kind IN ('explicit_hours', 'ratio')),
  adjust_value        NUMERIC(10,4) NOT NULL,
  billing_adjust_kind TEXT CHECK (billing_adjust_kind IN ('explicit_hours', 'ratio')),
  billing_adjust_value NUMERIC(10,4),
  name_ar             TEXT NOT NULL,
  reason              TEXT,
  unconfirmed         BOOLEAN NOT NULL DEFAULT false,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at         TIMESTAMPTZ,
  CONSTRAINT special_period_adjustment_range CHECK (valid_from < valid_to),
  CONSTRAINT special_period_adjustment_value_sane CHECK (adjust_value >= 0),
  CONSTRAINT special_period_adjustment_billing_pair
    CHECK ((billing_adjust_kind IS NULL) = (billing_adjust_value IS NULL)),
  CONSTRAINT special_period_adjustment_billing_value_sane
    CHECK (billing_adjust_value IS NULL OR billing_adjust_value >= 0)
);

ALTER TABLE special_period_adjustment ADD CONSTRAINT special_period_adjustment_no_overlap
  EXCLUDE USING gist (
    scope_kind WITH =, scope_ref WITH =,
    COALESCE(roster_pattern_id, '') WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  ) WHERE (archived_at IS NULL);

CREATE INDEX special_period_adjustment_window ON special_period_adjustment (valid_from, valid_to)
  WHERE archived_at IS NULL;

COMMENT ON TABLE special_period_adjustment IS
  'FR-ROS-5a, BR-17, PD-9. Special treatment is a dated WINDOW, not a month: '
  '«رمضان بيبلّش عندي في منتصف شهر وبينتهي في منتصف الذي يليه» (third meeting §3.2). A '
  'calendar month may therefore carry two regimes and المطلوب is derived DAY BY DAY from '
  'the window in force on that day. Two independent faces: the payroll face is '
  '(adjust_kind, adjust_value); the billing face resolves through '
  'commercial_contract.special_month_billing_face unless the billing_* pair overrides it '
  'for this one window. The gap between them posts as its own profitability line in '
  'phase 7 — «لا دخل لي، أنا أحاسبكم على العشر ساعات» is a real thing a client said. '
  'PD-64: the range is half-open [valid_from, valid_to) like every other dated table in '
  'this schema (CONVENTIONS §3, PD-23), NOT the ''[]'' spec §1.4 wrote. One convention with '
  'no exceptions is worth more than a window whose end date reads naturally, and R-8 '
  'renders the inclusive last day by subtracting one, the way R-5 already does for segments.';
COMMENT ON COLUMN special_period_adjustment.roster_pattern_id IS
  'NULL = every pattern in scope. The EXCLUDE COALESCEs it so that an all-patterns window '
  'and a per-pattern window over the same days collide rather than both applying.';
COMMENT ON COLUMN special_period_adjustment.unconfirmed IS
  'س7. Only two mappings are confirmed by the corpus — 12 h → 9 h and 8 h → 6 h, both '
  'ratio 0.75. Every window seeded for any other pattern length carries this flag, because '
  'a plausible number nobody confirmed is how ×0.75 becomes a rule the customer never agreed to.';

-- ------------------------------------------------------- holidays (BR-22, FR-FRI-11)

CREATE TABLE holiday_calendar (
  id              TEXT PRIMARY KEY,
  legal_entity_id TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  year            INTEGER NOT NULL,
  unconfirmed     BOOLEAN NOT NULL DEFAULT false,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT holiday_calendar_year_sane CHECK (year BETWEEN 2000 AND 2100),
  CONSTRAINT holiday_calendar_one_per_year UNIQUE (legal_entity_id, year)
);

CREATE TABLE holiday (
  id          TEXT PRIMARY KEY,
  calendar_id TEXT NOT NULL REFERENCES holiday_calendar(id),
  date        DATE NOT NULL,
  name_ar     TEXT NOT NULL,
  block_id    TEXT,
  length_days INTEGER NOT NULL DEFAULT 1,
  day_index   INTEGER NOT NULL DEFAULT 1,
  unconfirmed BOOLEAN NOT NULL DEFAULT false,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  archived_at TIMESTAMPTZ,
  CONSTRAINT holiday_one_per_date UNIQUE (calendar_id, date),
  CONSTRAINT holiday_block_shape
    CHECK (length_days >= 1 AND day_index BETWEEN 1 AND length_days
           AND (length_days = 1) = (block_id IS NULL))
);

CREATE INDEX holiday_date ON holiday (date) WHERE archived_at IS NULL;
CREATE INDEX holiday_block ON holiday (block_id) WHERE block_id IS NOT NULL;

CREATE TABLE client_holiday_recognition (
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  holiday_id             TEXT NOT NULL REFERENCES holiday(id),
  recognised             BOOLEAN NOT NULL,
  billing_treatment      TEXT NOT NULL
                           CHECK (billing_treatment IN ('as_worked', 'as_holiday', 'not_billed')),
  created_by             TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (commercial_contract_id, holiday_id)
);

COMMENT ON TABLE holiday IS
  'BR-22: a holiday is DATA, not a rule. ONE ROW PER DAY — a four-day Eid block is four '
  'rows sharing a block_id, each carrying its day_index and the block''s length — because '
  'UNIQUE (calendar_id, date) is what stops two blocks overlapping, and a single row with '
  'a length would have to be expanded by every reader that touches it. '
  'The 2026 calendar is seeded from HOLIDAYS_2026 and flagged unconfirmed end to end: '
  '«أنا ما حدّدت العطل بالسنة» (third meeting §9). What the corpus DOES show is one '
  'contiguous six-day block 2026-05-25 → 2026-05-30, marked PH in every PH-marking pattern '
  'of every May workbook — GAS (3 patterns), Cementra, Cementra Other and Maint (20). It '
  'does not name the days, and the split between عيد الاستقلال and عيد الأضحى inside the '
  'block is an inference from the analysis layer, not an observation.';
COMMENT ON TABLE client_holiday_recognition IS
  'FR-FRI-11. Every holiday on two levels: the internal payroll effect is binding, and the '
  'per-client BILLING recognition is a contract option. Case B7 is Golden treating the Eid '
  'block as plain rest while Maint and Cementra mark it — two conventions on ONE calendar, '
  'not two calendars. A missing row resolves through the billing_recognition rule kind '
  '(phase 7, DD-8 default) and reports a warning rather than defaulting silently.';

-- ------------------------------- the billing FACE of a special period (FR-ROS-5a(c))
--
-- PD-62. spec §1.4 says the billing face resolves through
-- `commercial_contract.special_month_billing_face ∈ {accept_adjustment, bill_original}`
-- and calls it a phase-1 column. The column exists — 0101 created it — but its vocabulary
-- is {value, ratio}: it was seeded from CLIENTS[].specialMonthFace («قيمة» / «نسبة»), and
-- it says which ADJUSTMENT MODE that client's contract is written in, not whether the
-- client accepts the adjustment at all. Those are two different facts about the same
-- window and one column cannot hold both, so the accept/refuse face gets its own column
-- here rather than a widened CHECK that would leave `value` meaning "accept" by accident.

ALTER TABLE commercial_contract
  ADD COLUMN special_period_billing_face TEXT NOT NULL DEFAULT 'accept_adjustment'
    CHECK (special_period_billing_face IN ('accept_adjustment', 'bill_original'));

COMMENT ON COLUMN commercial_contract.special_period_billing_face IS
  'FR-ROS-5a(c), PD-62. Whether this client accepts a special-period adjustment on its '
  'invoice. `bill_original` is «لا دخل لي، أنا أحاسبكم على العشر ساعات» — the client that '
  'refuses the Ramadan reduction — and the gap between the two faces posts as its own '
  'profitability line in phase 7. A special_period_adjustment row may override it for one '
  'window through its billing_adjust_* pair.';

-- ------------------------------------------------- client roster declaration (BR-24)

CREATE TABLE client_roster_declaration (
  id                     TEXT PRIMARY KEY,
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  commercial_contract_id TEXT NOT NULL REFERENCES commercial_contract(id),
  department_id          TEXT NOT NULL REFERENCES department(id),
  period                 CHAR(7) NOT NULL,
  declared_shift_code    TEXT NOT NULL,
  duty_string            TEXT,
  declared_headcount     INTEGER NOT NULL,
  raw_source             JSONB NOT NULL DEFAULT '{}'::jsonb,
  mapped_pattern_id      TEXT REFERENCES roster_pattern(id),
  import_batch_ref       TEXT,
  imported_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  imported_by            TEXT,
  CONSTRAINT client_roster_declaration_period_shape CHECK (period ~ '^[0-9]{4}-[0-9]{2}$'),
  CONSTRAINT client_roster_declaration_heads_sane CHECK (declared_headcount >= 0),
  CONSTRAINT client_roster_declaration_one_per_code
    UNIQUE (commercial_contract_id, department_id, period, declared_shift_code)
);

CREATE INDEX client_roster_declaration_period ON client_roster_declaration (department_id, period);

COMMENT ON TABLE client_roster_declaration IS
  'BR-24, FR-ROS-8. What the CLIENT says it is buying: D/N/OFF calendars and duty strings '
  'like "12*2" and "6*1". Maint''s client declares 24 of 39 workers on 12×2 while payroll '
  'computes all 39 as monthly 8 h + 1.25 OT, and BOTH ARE CORRECT — one is a coverage '
  'commitment, the other an employment agreement. This is a mapping with an intentional '
  'gap, not a reconciliation, and the gap is the margin (phase 7 prices it).';

-- ------------------------------------------------ append-only, by privilege
--
-- A flip is a decision somebody made on a date with a reason, and a transition day is
-- what that decision did to one man's month. A row that can be edited afterwards is not
-- a record of what happened. Neither table is ever DELETEd (INV-10) and neither is ever
-- UPDATEd — a flip that was wrong is corrected by a later flip, which is also the only
-- thing that leaves the first one visible.

REVOKE UPDATE, DELETE, TRUNCATE ON flip_event              FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE ON transition_day_override FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON flip_event FROM %I', app);
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON transition_day_override FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON flip_event TO %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON transition_day_override TO %I', app);
END
$$;
