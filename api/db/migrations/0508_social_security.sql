-- 0508 · ss_wage_bound and ss_assessment — the pot, the threshold and the warning
--
-- Phase-5 spec §1.6, BR-9a…BR-9e, PRD §5.5.6. Two facts the run must be able to state:
--
--   THE STATUTORY BOUND IS EFFECTIVE-DATED. BR-9d: 3,668 JOD for 2025, 3,733 for 2026;
--   7.5 % employee / 14.25 % employer. The EXCLUDE (`btree_gist` from 0001, 0406's
--   pattern) makes two overlapping bounds in one legal entity impossible, so «the
--   bound as of the month» always has one answer.
--
--   THE ASSESSMENT IS ONE PER PERSON PER MONTH (BR-9c). `aggregated_days` is
--   COUNT(DISTINCT entry_date) across EVERY site, statement and cycle in the calendar
--   month BEFORE any threshold (BR-9b) — v1.1 corrected v1.0's sum, which scored 62
--   days in a 31-day month for a man on two concurrent contracts. The PRIMARY KEY is
--   (person_id, year_month): one subscription per person, regardless of contracts.
--
-- A pot that differs from actual pay raises a warning that REQUIRES a reason
-- (`pot_warning` + `warning_reason_code_id`, §5.5.6) — a warning without one is not a
-- row this schema can hold silently.
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10).

CREATE TABLE ss_wage_bound (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  valid_from         DATE NOT NULL,
  -- NULL = open-ended (CONVENTIONS §3 validity time).
  valid_to           DATE,
  ceiling            NUMERIC(18, 4) NOT NULL CHECK (ceiling > 0),
  floor              NUMERIC(18, 4),
  employee_rate      NUMERIC(8, 6) NOT NULL,
  employer_rate      NUMERIC(8, 6) NOT NULL,
  -- requirements §17: named secondary source, because the figures are not from the law
  -- text yet.
  source             TEXT NOT NULL,
  -- false until the owner confirms; a run reads it and SAYS the bound is unconfirmed.
  confirmed          BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT ss_wage_bound_valid_range CHECK (valid_to IS NULL OR valid_to > valid_from),
  -- BR-9d: one bound governs any date, per legal entity. 0406's EXCLUDE pattern.
  CONSTRAINT ss_wage_bound_no_overlap EXCLUDE USING gist (
    legal_entity_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  )
);

COMMENT ON TABLE ss_wage_bound IS
  'Spec §1.6, BR-9d. Effective-dated statutory bounds: 2025 = 3,668, 2026 = 3,733; '
  '7.5 % / 14.25 %. `confirmed = false` on the seed because the source is secondary '
  '(requirements §17). The EXCLUDE is the same rail as 0406: one bound per legal entity '
  'per date, so «the bound as of the month» has exactly one answer.';

CREATE TABLE ss_assessment (
  person_id              TEXT NOT NULL REFERENCES person(id),
  -- BR-9c: one subscription per person per calendar month.
  year_month             CHAR(7) NOT NULL
                           CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  legal_entity_id        TEXT NOT NULL DEFAULT default_legal_entity_id()
                           REFERENCES legal_entity(id),
  employment_types       TEXT[] NOT NULL,
  -- BR-9b / v1.1: COUNT(DISTINCT entry_date) across every site, statement and cycle —
  -- never a sum of per-contract day counts.
  aggregated_days        INTEGER NOT NULL CHECK (aggregated_days BETWEEN 0 AND 31),
  contributing_contract_ids  TEXT[] NOT NULL DEFAULT '{}',
  contributing_statement_ids TEXT[] NOT NULL DEFAULT '{}',
  covered                BOOLEAN NOT NULL,
  coverage_basis         TEXT NOT NULL
                           CHECK (coverage_basis IN (
                             'monthly_salaried', 'daily_threshold_met',
                             'first_month_below_16', 'below_threshold',
                             'not_enrolled', 'enrolled_override')),
  pot                    NUMERIC(18, 4),
  employee_share         NUMERIC(18, 4),
  employer_share         NUMERIC(18, 4),
  -- v1.1: WHICH slip carries the deduction (the person-level target, spec §2.9).
  posting_payslip_id     TEXT REFERENCES payslip(id),
  override_id            TEXT REFERENCES "override"(id),
  trace_id               TEXT,
  pot_warning            TEXT NOT NULL DEFAULT 'none'
                           CHECK (pot_warning IN ('none', 'pot_below_actual',
                                                  'pot_above_actual', 'pot_above_ceiling')),
  -- §5.5.6: the reason belongs to the ACKNOWLEDGEMENT, not to the detection — the run
  -- writes the warning and a human acknowledges it with a reason.
  warning_reason_code_id TEXT REFERENCES reason_code(id),
  -- FK so «who acknowledged» is checkable rather than typed (0303's phrasing).
  warning_acknowledged_by TEXT REFERENCES user_account(id),
  warning_acknowledged_at TIMESTAMPTZ,
  ceiling_applied        NUMERIC(18, 4),
  payroll_run_id         TEXT REFERENCES payroll_run(id),

  -- BR-9c: one assessment per person per month. The PK is the subscription.
  CONSTRAINT ss_assessment_person_month PRIMARY KEY (person_id, year_month),
  -- THE REASON BELONGS TO THE ACKNOWLEDGEMENT, NOT TO THE DETECTION. The run writes
  -- `pot_warning` with no reason (spec §2.9) — forcing one here would make P-8's
  -- «warning → acknowledge with a reason» flow (spec §2.16, gate §3 item 5)
  -- impossible, because the run could not write the warning at all. The three
  -- acknowledgement columns move together, and only on a real warning.
  CONSTRAINT ss_assessment_acknowledgement_is_reasoned CHECK (
    (warning_acknowledged_at IS NULL AND warning_acknowledged_by IS NULL
       AND warning_reason_code_id IS NULL)
    OR (warning_acknowledged_at IS NOT NULL AND warning_acknowledged_by IS NOT NULL
        AND warning_reason_code_id IS NOT NULL AND pot_warning <> 'none'))
);

COMMENT ON TABLE ss_assessment IS
  'Spec §1.6, BR-9b/BR-9c/BR-9e. PRIMARY KEY (person_id, year_month) is BR-9c: exactly '
  'one social-security subscription per person per month, whatever the contract count. '
  'aggregated_days is COUNT(DISTINCT entry_date) across the whole estate (v1.1 — v1.0 '
  'summed and double-counted concurrent contracts). A pot that diverges from actual pay '
  'sets `pot_warning`; the RUN writes the warning and a human acknowledges it with a '
  'reason (§5.5.6, spec §2.16), so the reason is a column of the acknowledgement, not of '
  'the detection.';
COMMENT ON COLUMN ss_assessment.aggregated_days IS
  'BR-9b, v1.1: COUNT(DISTINCT (person, entry_date)) over attendance_record across '
  'every site, statement and cycle in the calendar month, BEFORE any threshold. Not a '
  'SUM of per-contract counts — a man on two contracts scoring 62 days in a 31-day '
  'month is the defect this column type answers.';
COMMENT ON COLUMN ss_assessment.pot_warning IS
  'none | pot_below_actual | pot_above_actual | pot_above_ceiling (§2.9). The RUN writes '
  'this; the reason arrives later, with the acknowledgement. Any value other than none '
  'requires warning_reason_code_id AT ACKNOWLEDGEMENT — a warning a person can dismiss '
  'without a reason is not a control.';
COMMENT ON COLUMN ss_assessment.warning_acknowledged_by IS
  'Who acknowledged the warning. The FK is what makes «who» checkable rather than typed '
  '(0303''s phrasing); it moves together with warning_acknowledged_at and '
  'warning_reason_code_id.';
COMMENT ON CONSTRAINT ss_assessment_acknowledgement_is_reasoned ON ss_assessment IS
  'The reason belongs to the ACKNOWLEDGEMENT, not the detection: the run writes '
  '`pot_warning` with no reason, and only a human acknowledgement carries all three of '
  'time, actor and reason code — only when there is a real warning to acknowledge. '
  'Forcing a reason at detection would make the run unable to write the warning.';
