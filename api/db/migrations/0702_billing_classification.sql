-- 0702 · billing_classification — the billing-side classification output
--
-- Spec §1.1, third meeting §2.2, R-1 and R-13 (orchestrator rulings v2, 22 Sep 2026).
--
-- «السجل واحد، والمصدر معامل، والسعران يقرآن من نفس المخرَج» — one record, the source is a
-- parameter, both prices read the SAME output. The phase-4 runner already resolves
-- `classification_source` per subject and calls `registry.forKey(source).firstPass(...)`;
-- payroll reads `day_classification` (run/inputs.ts). This table IS the billing-side
-- output: `kernel/money/billing` writes it as a MAPPING of the persisted
-- `day_classification` row for EVERY source (spec §1.1:26 says exactly this for the
-- default source) and NEVER re-runs firstPass (R-1). The invoice therefore has no second
-- code path, and `billing_classification_continuity` restates PRD-INV-1 on the billing
-- side — «the guard that keeps flexibility from becoming a loophole» (third meeting §2.2).
--
-- The BUCKET mapping (R-1) is fixed and lives in the writer, not in this table:
--     regular_seconds          := day_classification.basic_seconds
--     overtime_seconds         := authorised_overtime_seconds
--     held_overtime_seconds    := unauthorised_overtime_seconds
--     overtime_holiday_seconds := holiday_seconds + rest_day_seconds
-- so that regular + overtime + overtime_holiday + held = actual is exact, because 0400's
-- `day_classification_continuity` and `day_classification_authorisation` already make
-- basic + ot + rest + holiday = actual and authorised + unauthorised = ot.
--
-- `face` is the billing face (R-8): the payroll face lives in `day_classification`. The
-- column exists in wave 0 even though only billing writes this table, because B-5 and the
-- special-period gap read it; it is CHECKed to the one value billing uses.
--
-- ONE LIVE ROW PER RECORD (R-13). A re-run STAMPS `superseded_at` on the old row — the
-- ONLY UPDATE the application role may make on this table, a column-level grant at the
-- foot — and inserts a new one. The partial UNIQUE index is on the live row, so the
-- history of every classification a record ever carried stays visible and explicable.
--
-- `rule_set_id` + `rule_set_version` are 0400's pair: there is no `rule_set_version`
-- table to reference, and spec §1.1's sketch name `rule_version_id` reconciles to the two
-- columns the schema actually has (0400:23-26). Nullable, because the mapping writer may
-- copy the day's pair or leave it; a source that resolved no rule is not an error here.

CREATE TABLE billing_classification (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id()
                          REFERENCES legal_entity(id),
  attendance_record_id  TEXT NOT NULL REFERENCES attendance_record(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  person_id             TEXT NOT NULL REFERENCES person(id),
  -- BR-5: the day the shift STARTED, Asia/Amman. Never the out-punch's day.
  entry_date            DATE NOT NULL,

  -- The resolved source CODE (R-1, spec §8 line 468): roster_comparison is the default;
  -- checkout_threshold and calendar are the two sources this phase adds. No client name.
  source_code           TEXT NOT NULL
                          CHECK (source_code IN
                            ('roster_comparison', 'checkout_threshold', 'calendar')),
  -- R-8: the billing face. The payroll face is `day_classification`; one value today.
  face                  TEXT NOT NULL DEFAULT 'billing' CHECK (face IN ('billing')),

  -- Durations are INTEGER SECONDS, NAMED `*_seconds` (CONVENTIONS §3, INV-5, R-13).
  actual_seconds            INTEGER NOT NULL CHECK (actual_seconds >= 0),
  regular_seconds           INTEGER NOT NULL DEFAULT 0 CHECK (regular_seconds >= 0),
  overtime_seconds          INTEGER NOT NULL DEFAULT 0 CHECK (overtime_seconds >= 0),
  overtime_holiday_seconds  INTEGER NOT NULL DEFAULT 0 CHECK (overtime_holiday_seconds >= 0),
  -- R-2: the HELD quantity — unauthorised OT, priced nowhere until resolved (INV-21). It
  -- is READ from `day_classification.unauthorised_overtime_seconds`, never re-derived;
  -- billing never calls `createAuthorisationSplitService`.
  held_overtime_seconds     INTEGER NOT NULL DEFAULT 0 CHECK (held_overtime_seconds >= 0),

  -- 0400's pair; the sketch's `rule_version_id` (see the header).
  rule_set_id           TEXT REFERENCES rule_set(id),
  rule_set_version      INTEGER,
  trace_id              TEXT,
  -- R-13: the live row. A re-run stamps this and inserts a new row.
  superseded_at         TIMESTAMPTZ,
  computed_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- PRD-INV-1 restated on the billing side (spec §1.1:24-26). A row whose buckets do not
  -- sum to `actual_seconds` is impossible to persist, not merely warned about.
  CONSTRAINT billing_classification_continuity CHECK (
    regular_seconds + overtime_seconds + overtime_holiday_seconds + held_overtime_seconds
      = actual_seconds)
);

-- R-13: one LIVE row per record; the history is the superseded rows, which are outside the
-- index and stay visible.
CREATE UNIQUE INDEX billing_classification_one_live
  ON billing_classification (attendance_record_id)
  WHERE superseded_at IS NULL;

CREATE INDEX billing_classification_contract_period
  ON billing_classification (employment_contract_id, entry_date);
CREATE INDEX billing_classification_entity_period
  ON billing_classification (legal_entity_id, entry_date);

COMMENT ON TABLE billing_classification IS
  'Spec §1.1, third meeting §2.2, R-1. The billing-side classification OUTPUT, written by '
  'money/billing as a MAPPING of `day_classification` for every source — the invoice never '
  'has a second code path and billing never re-runs firstPass. `billing_classification_'
  'continuity` is PRD-INV-1 restated on the billing side: whatever the source, the classes '
  'sum to the actual seconds. One LIVE row per record (`superseded_at IS NULL`); a re-run '
  'stamps the old row and inserts a new one.';
COMMENT ON COLUMN billing_classification.source_code IS
  'R-1: the resolved `classification_source` CODE (roster_comparison | checkout_threshold | '
  'calendar). A resolvable rule kind, never a client name (PD-11, spec §8).';
COMMENT ON COLUMN billing_classification.face IS
  'R-8: the billing face. The payroll face lives in `day_classification`; this table is '
  'built on the billing face so the special-period face difference is explicit.';
COMMENT ON COLUMN billing_classification.held_overtime_seconds IS
  'R-2, INV-21: the unauthorised OT, read from `day_classification.unauthorised_overtime_'
  'seconds`, held out of the invoice but kept visible. Billing holds it as its own '
  'billing_line with `status = held`; it is never silently dropped and never priced.';
COMMENT ON COLUMN billing_classification.superseded_at IS
  'R-13: the ONLY column the application role may UPDATE on this table (column-level grant '
  'at the foot). A re-run stamps it on the live row and inserts a new one, so every output '
  'a record ever carried remains explicable.';
COMMENT ON COLUMN billing_classification.rule_set_id IS
  '0400''s pair; spec §1.1''s `rule_version_id` reconciled to the two columns the schema '
  'has (there is no `rule_set_version` table). Nullable: a mapping may carry the day''s '
  'pair or none.';

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT, INSERT, and COLUMN-LEVEL UPDATE on the two columns a later write may touch
-- — the 0402 `midnight_ph_decision` / 0300 `punch_event` idiom (PD-348, PD-107). A service
-- that tried to rewrite a bucket is refused by the database; only the supersession stamp
-- and the person pointer are writable.
--
-- `superseded_at` is the re-run's stamp (R-13). `person_id` is on the list because the
-- phase-7 Mover (movers.ts, FR-EMP-5) repoints it in a merge, and the landed precedent is
-- explicit: `punch_event` is append-only AND moves, and 0300:238-240 grants UPDATE on its
-- `person_id` for exactly that reason — «WHO IT BELONGS TO is a conclusion, revisable when
-- two files turn out to be one man». A classification left pointing at an archived person is
-- a day of billed work that disappears from his file (movers.ts:267-272). R-13's «superseded_at
-- only» predates that mover and is widened here by the one column the merge needs.
REVOKE UPDATE, DELETE, TRUNCATE ON billing_classification FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON billing_classification FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT ON billing_classification TO %I', app);
  EXECUTE format('GRANT UPDATE (superseded_at, person_id) ON billing_classification TO %I', app);
END
$$;
