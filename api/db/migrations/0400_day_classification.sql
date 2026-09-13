-- 0400 · day_classification — the BR-1 identity, persisted per contract-day
--
-- PRD v1.1 §3.2.5 and §5.4.1, phase-4 spec §1.1, FR-ATT-6 / PRD-INV-21 (the split),
-- BR-5a (the midnight source), BR-20 (the declared standard day), PD-11 (the source
-- is a parameter). Durations are INTEGER SECONDS everywhere (CONVENTIONS §3,
-- PRD-INV-5); the PRD's `*_hours` columns land with a `_seconds` suffix (spec §8).
--
-- THE CONTINUITY INVARIANT IS A DATABASE CHECK, NOT A SPREADSHEET COLUMN. In the
-- corpus the identity lived as a column nobody read and was the only witness to
-- 1,185 JOD (AD-3); here a row whose buckets do not sum to `actual_seconds` is a
-- 23514, not a warning (PRD-INV-1, §7-1 hard block). The same holds for the v1.1
-- authorisation split: both halves are classified so BR-1 keeps holding and the
-- hours stay visible; only the authorised half is ever priced at a premium.
--
-- FK ORDERING. `midnight_decision_id` and `computed_by_run_id` reference tables
-- created in 0402; both constraints are added there with ALTER TABLE — the pattern
-- 0006 established for the `rule_set ↔ dry_run_report` cycle. Neither relation is
-- weakened to make the ordering work: `midnight_decision_id` is NULL because a day
-- that never crossed into a holiday has no decision (spec §1.1 marks it NULL), and
-- `computed_by_run_id` is NOT NULL because every classification is produced by a
-- run (spec §2.9 — the synchronous single-record path opens one too).
--
-- `rule_set_id` + `rule_set_version` follow `resolution_trace`'s pair (0006): there
-- is no `rule_set_version` table to reference, and the PRD's `rule_version_id`
-- lands as those two columns (spec §1.1's sketch name reconciled to the schema
-- that exists).

CREATE TABLE day_classification (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  -- One row per attendance record, updated in place on reclassification (spec §2.9).
  attendance_record_id     TEXT NOT NULL REFERENCES attendance_record(id),
  employment_contract_id   TEXT NOT NULL REFERENCES employment_contract(id),
  person_id                TEXT NOT NULL REFERENCES person(id),
  -- BR-5: the day the shift STARTED, Asia/Amman. Never the out-punch's day.
  entry_date               DATE NOT NULL,

  -- The pattern_day's hours for this contract-day, transition_day_override read
  -- FIRST (§5.2.3). NULL — not zero — when no work-day covers the date (rest, PH,
  -- unassigned): «no roster» and «a roster of zero hours» are different facts.
  roster_seconds     INTEGER
                       CHECK (roster_seconds IS NULL OR roster_seconds >= 0),
  roster_day_kind    TEXT NOT NULL
                       CHECK (roster_day_kind IN ('work', 'rest', 'public_holiday', 'unassigned')),

  -- = attendance_record.payable_seconds, already rounded at station D (DD-16);
  -- classification never rounds.
  actual_seconds     INTEGER NOT NULL CHECK (actual_seconds >= 0),
  basic_seconds            INTEGER NOT NULL DEFAULT 0 CHECK (basic_seconds >= 0),
  overtime_seconds         INTEGER NOT NULL DEFAULT 0 CHECK (overtime_seconds >= 0),
  rest_day_seconds         INTEGER NOT NULL DEFAULT 0 CHECK (rest_day_seconds >= 0),
  holiday_seconds          INTEGER NOT NULL DEFAULT 0 CHECK (holiday_seconds >= 0),
  -- The day's own pattern hours when it is an UNWORKED public holiday (input to
  -- holiday_allowance, phase 5); 0 otherwise, and 0 is the value — never NULL.
  ph_allowance_seconds     INTEGER NOT NULL DEFAULT 0 CHECK (ph_allowance_seconds >= 0),

  -- v1.1, FR-ATT-6: overtime is SPLIT at classification time by authorisation
  -- cover. Unauthorised overtime is a queue item, never a silent zero and never a
  -- silent payment (spec §1.1).
  authorised_overtime_seconds   INTEGER NOT NULL DEFAULT 0
                                  CHECK (authorised_overtime_seconds >= 0),
  unauthorised_overtime_seconds INTEGER NOT NULL DEFAULT 0
                                  CHECK (unauthorised_overtime_seconds >= 0),

  -- v1.1, BR-5a: which bucket the PH hours were drawn from when a shift crossed
  -- into a holiday (§5.4.3). Recorded per record because it changes the money and
  -- v1.0 left it unstated.
  midnight_split_applied BOOLEAN NOT NULL DEFAULT false,
  midnight_split_source  TEXT
                           CHECK (midnight_split_source IN ('overtime_first', 'basic_first')),

  rule_set_id        TEXT NOT NULL REFERENCES rule_set(id),
  rule_set_version   INTEGER NOT NULL,
  -- Plain TEXT, no FK: `resolution_trace` is partitioned with a composite
  -- PRIMARY KEY (id, computed_at), and `attendance_record.trace_id` (0301) set
  -- the convention.
  trace_id           TEXT,

  -- ------------------------------------------------------- PLAN additions (spec §1.1)
  -- PD-11, third meeting §2.2: WHICH source produced this row. Only
  -- roster_comparison exists in this phase; the CHECK lists all three so phase 7
  -- adds rows, not columns.
  classification_source    TEXT NOT NULL
                             CHECK (classification_source IN
                               ('roster_comparison', 'checkout_threshold', 'calendar')),
  -- BR-20: TRUE when no pattern covered the day and the cohort's declared
  -- standard day stood in for the roster.
  standard_day_applied     BOOLEAN NOT NULL DEFAULT false,
  -- The `qualifying_day` rule's verdict for this day (input to rest_proration
  -- and allowance_proration in phase 5).
  qualifies_as_worked_day  BOOLEAN NOT NULL,
  -- {ot: {rule_id, kind, value}, rest_day: {...}, ph: {...}} — INFORMATIVE.
  -- Payroll re-resolves inside its own rule snapshot and re-runs classification
  -- in its transaction (§2.9); stored here for the trace and the T-7 preview.
  resolved_multipliers     JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- The recorded per-occurrence midnight choice (spec §1.3). FK in 0402.
  midnight_decision_id     TEXT,
  -- Hash of every §2.1 input plus the resolved rule ids: equal hash ⇒ no write,
  -- no new trace (§2.9 idempotency).
  input_hash               TEXT NOT NULL,
  computed_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The run that produced this row. NOT NULL: every write path opens one
  -- (§2.9). FK in 0402.
  computed_by_run_id       TEXT NOT NULL,

  -- BR-1 + the continuity invariant. Violations are impossible to persist, not
  -- merely warned about (PRD-INV-1).
  CONSTRAINT day_classification_continuity CHECK (
    basic_seconds + overtime_seconds + rest_day_seconds + holiday_seconds
      = actual_seconds),
  -- FR-ATT-6 / PRD-INV-21: the two halves always sum to the overtime.
  CONSTRAINT day_classification_authorisation CHECK (
    authorised_overtime_seconds + unauthorised_overtime_seconds = overtime_seconds),
  -- A recorded split names its source; an unsplit day carries none.
  CONSTRAINT day_classification_split_source_consistent CHECK (
    midnight_split_applied = (midnight_split_source IS NOT NULL)),
  CONSTRAINT day_classification_record_unique UNIQUE (attendance_record_id)
);

-- The person-day pass (§2.7) groups by (person, date); the summary (§4) and the
-- T-1 totals group by (contract, period); the scope predicate leads with the
-- legal entity.
CREATE INDEX day_classification_person_day
  ON day_classification (person_id, entry_date);
CREATE INDEX day_classification_contract_period
  ON day_classification (employment_contract_id, entry_date);
CREATE INDEX day_classification_entity_period
  ON day_classification (legal_entity_id, entry_date);

COMMENT ON TABLE day_classification IS
  'PRD §3.2.5, §5.4.1. The BR-1 identity persisted per contract-day: actual seconds '
  'split into basic / overtime / rest-day / holiday, with the v1.1 authorised split '
  'of overtime (FR-ATT-6) and the midnight crossing source (BR-5a) recorded on the '
  'row. The two CHECK constraints are PRD-INV-1 and INV-21 as schema facts — in the '
  'corpus the identity was a column and the only witness to 1,185 JOD (AD-3). One '
  'row per attendance_record, updated in place when the input hash changes (§2.9). '
  'A = 0 on a work day is a recorded zero-hour day (INV-7): the row exists and the '
  'day_kind carries the meaning.';
COMMENT ON COLUMN day_classification.roster_seconds IS
  'The one day''s pattern hours — never a projection sum (INV-2, INV-22). NULL = no '
  'work-day covers the date (rest, PH, unassigned); the null-vs-zero distinction is '
  'load-bearing.';
COMMENT ON COLUMN day_classification.ph_allowance_seconds IS
  'The day''s own pattern hours when it is an UNWORKED public holiday — the input '
  'phase 5''s holiday_allowance prices. 0 (not NULL) on every other day.';
COMMENT ON COLUMN day_classification.resolved_multipliers IS
  'INFORMATIVE (§2.6): {ot, rest_day, ph} each with rule_id, kind and the '
  'multiplier value — which rule won, never a JOD amount. The authoritative '
  'resolution is payroll''s own snapshot re-run (§2.9).';
COMMENT ON COLUMN day_classification.input_hash IS
  '§2.9: hash of every §2.1 input plus the resolved rule ids. Equal hash ⇒ no '
  'write and no new trace; the run counts the row unchanged.';

-- Grants: inherited from 0002's default privileges — the application role gets
-- SELECT, INSERT, UPDATE, REFERENCES and never DELETE (INV-10). Rows are updated
-- in place on reclassification (§2.9), so UPDATE stays.
