-- 0500 · payroll settings, and the six queue kinds phase 5 raises
--
-- Phase-5 spec §1.8 (PLAN) and §3 (the new queue kinds). Two concerns in one file
-- because both are the phase's opening move and neither references a phase-5 table:
-- a per-legal-entity settings row, and the review_queue_item.kind vocabulary that the
-- close reads (spec §2.17 — blocking items are listed BY KIND WITH OWNER).
--
-- PD-353 / R1 — `ot_authorization_gate_from` IS NOT DUPLICATED HERE. Migration 0303
-- put the column on `legal_entity` (PD-13, third meeting §5.1) and phase 4's
-- authorisation gate already reads it there (`resolvePolicy`, proven by
-- api/test/gates/p4/authorisation-gate-from.spec.ts). `GET/PUT /payroll/settings`
-- (T15) reads and writes the legal_entity column; `payroll_setting` carries only the
-- three settings phase 5's own behaviour needs. A second copy would be a second
-- place for «when does the gate apply» to disagree with itself.
--
-- `review_queue_item.kind` was TEXT + CHECK by 0302 — the phase-0 decision behind
-- CONVENTIONS §3 is exactly that a new kind is a migration, not an enum redeploy
-- (0302:22-26 says so). This is that migration: the twenty values 0302 shipped,
-- verbatim and in order, plus the six spec §3 registers.
--
-- Grants: both objects inherit 0002's default privileges — SELECT, INSERT, UPDATE,
-- REFERENCES and never DELETE (INV-10). `payroll_setting` is updated in place by the
-- settings endpoint, so UPDATE stays; `review_queue_item` is untouched here.

CREATE TABLE payroll_setting (
  -- PK IS the entity: the reserved «الشركة» dimension is the whole key (spec §1.8).
  legal_entity_id   TEXT PRIMARY KEY REFERENCES legal_entity(id),

  -- FR-PAY-10 / case H2: an open advance with no payslip for N consecutive periods
  -- becomes an `advance_recovery`. N is configurable (spec §2.12), default 2.
  advance_recovery_detect_after_periods INTEGER NOT NULL DEFAULT 2
                     CHECK (advance_recovery_detect_after_periods >= 1),
  -- §5.5.9: the accounting close target day is an ALERT, never a lock. 1–28 so every
  -- month has it (a 29–31 target is not a date every month).
  close_target_day  INTEGER NOT NULL DEFAULT 5
                     CHECK (close_target_day BETWEEN 1 AND 28),
  -- INV-12: a negative summed net HALTS the person. `halt` is the only policy this
  -- phase ships; a future 'carry_forward'/'absorb' is a migration that widens this
  -- CHECK, which is the point of TEXT + CHECK over a Postgres enum.
  negative_net_policy TEXT NOT NULL DEFAULT 'halt'
                     CHECK (negative_net_policy IN ('halt')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE payroll_setting IS
  'Spec §1.8 (PLAN). One row per legal entity; the PK IS the entity. Carries the '
  'thresholds the phase-5 runbook reads: advance-recovery detection periods, the close '
  'target day (an alert, not a lock — §5.5.9) and the negative-net policy (INV-12). '
  'PD-353: `ot_authorization_gate_from` is deliberately NOT here — it lives on '
  'legal_entity (0303, PD-13) and the payroll settings endpoint reads that column.';
COMMENT ON COLUMN payroll_setting.advance_recovery_detect_after_periods IS
  'FR-PAY-10 / case H2. An open advance with no payslip for this many consecutive '
  'periods raises `advance_recovery` (spec §2.12). Default 2.';

-- One row for the default entity, so `GET /payroll/settings` has a floor to return and
-- a PUT updates rather than insert-or-fail. ON CONFLICT keeps the migration safe on a
-- database where a later task has already written the row.
INSERT INTO payroll_setting (legal_entity_id)
SELECT default_legal_entity_id()
ON CONFLICT (legal_entity_id) DO NOTHING;

-- ---------------------------------------------------------------- queue kinds
--
-- The twenty 0302 values, verbatim and in order, then the six spec §3 registers:
--   negative_net              INV-12 — the person-level halt
--   tax_brackets_missing      §2.10 — an empty bracket set halts the tax line
--   roster_exceeds_nominal    §2.5  — the monthly model is wrong for this contract
--   cycle_window_breach       §2.14 — attendance outside a free-date cycle's window
--   ss_pot_divergence         §2.9  — pot ≠ actual pay; a warning REQUIRES a reason
--   advance_reconciliation_gap §2.12 — H3's withheld-vs-vouchered gap
ALTER TABLE review_queue_item DROP CONSTRAINT review_queue_item_kind_check;

ALTER TABLE review_queue_item ADD CONSTRAINT review_queue_item_kind_check
  CHECK (kind IN (
    'unpaired_punch', 'orphan_out', 'over_20h_span',
    'over_16h_person_day', 'over_24h_person_day',
    'attribution_ambiguous', 'unknown_badge', 'ambiguous_badge',
    'foreign_candidate', 'department_string_mismatch',
    'roster_mismatch', 'punch_state_breach',
    'geographic_implausibility',
    'sync_conflict', 'stale_reference_disagreement',
    'midnight_ph_choice', 'unauthorised_overtime',
    'cross_statement_duplicate',
    'negative_rest_gap', 'advance_recovery',
    -- phase 5 (spec §3, last paragraph)
    'negative_net', 'tax_brackets_missing', 'roster_exceeds_nominal',
    'cycle_window_breach', 'ss_pot_divergence', 'advance_reconciliation_gap'));

COMMENT ON CONSTRAINT review_queue_item_kind_check ON review_queue_item IS
  'The queue vocabulary. Twenty kinds landed by 0302; phase 5 appends six (spec §3): '
  'negative_net, tax_brackets_missing, roster_exceeds_nominal, cycle_window_breach, '
  'ss_pot_divergence and advance_reconciliation_gap. TEXT + CHECK by design '
  '(CONVENTIONS §3): a new kind is a migration, never a Postgres enum redeploy.';
