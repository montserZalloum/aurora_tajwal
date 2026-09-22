-- 0705 · billing_correction — the detector's ledger — and the correction-policy vocabulary
--
-- Spec §1.2, §2.7, §5.7.1a, DD-18 and R-11 (orchestrator rulings v2, 22 Sep 2026).
--
-- THE DETECTOR'S LEDGER. One row per correction of an invoiced billing_line, so B-6 can
-- list «what changed after we invoiced, and where it went». Every row names its
-- `exception_ledger_entry` (§5.7.1a: «Every correction line appears in the exceptions
-- ledger (RP-3) with its source record») — the phase-0 entity, not a second one.
--
-- `policy_applied` is the resolved correction policy. R-11: the COLUMN answers when it is
-- NOT NULL, otherwise `resolve('correction_policy')` (DD-18 default
-- `next_period_adjustment`); the trace records which. The `commercial_contract` CHECK is
-- widened here to the same three policies.
--
-- The three policies (spec §2.7, §3):
--     credit_note            → a draft credit note against the issued invoice (B-6)
--     next_period_adjustment → the next DRAFT invoice of (contract, package)   [default]
--     client_choice          → `billing_correction.status = awaiting_choice` + a queue item

-- -------------------- R-11: replace 0101's inline correction_policy CHECK with a named one
-- 0101 created `correction_policy TEXT CHECK (correction_policy IS NULL OR correction_policy
-- IN ('credit_note','next_period_adjustment'))` as an INLINE column constraint, so its name
-- is Postgres's auto-generated one. R-11: «verify the name with pg_constraint in the
-- migration, do not guess» — the DO block finds it by its definition, not by a hard-coded
-- string, and drops it if it is there. A re-run finds nothing and is a no-op.
DO $$
DECLARE old_name text;
BEGIN
  SELECT conname INTO old_name
    FROM pg_constraint
   WHERE conrelid = 'commercial_contract'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) ILIKE '%correction_policy%';
  IF old_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE commercial_contract DROP CONSTRAINT %I', old_name);
  END IF;
END
$$;

-- The named constraint over the three policies (spec §3, DD-18, R-11). `client_choice`
-- joins because §2.7 makes the commercial owner choose at the queue, and the contract may
-- say «we always ask».
ALTER TABLE commercial_contract
  ADD CONSTRAINT commercial_contract_correction_policy_valid
  CHECK (correction_policy IS NULL OR correction_policy IN
    ('credit_note', 'next_period_adjustment', 'client_choice'));

COMMENT ON CONSTRAINT commercial_contract_correction_policy_valid ON commercial_contract IS
  'R-11: credit_note | next_period_adjustment | client_choice, or NULL = «fall back to the '
  'resolved correction_policy rule kind» (DD-18 default next_period_adjustment). Replaces '
  '0101''s inline two-value CHECK.';

-- --------------------------------------------------------------- billing_correction
CREATE TABLE billing_correction (
  id                        TEXT PRIMARY KEY,
  legal_entity_id           TEXT NOT NULL DEFAULT default_legal_entity_id()
                              REFERENCES legal_entity(id),
  commercial_contract_id    TEXT NOT NULL REFERENCES commercial_contract(id),
  work_package_id           TEXT REFERENCES work_package(id),
  -- §5.7.1a: profit posts A against the period the WORK belongs to, not the period the
  -- paperwork moved in.
  period_of_work            CHAR(7) NOT NULL
                              CHECK (period_of_work ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  original_billing_line_id  TEXT NOT NULL REFERENCES billing_line(id),
  -- E2: NULLABLE. `client_choice` is decided BEFORE any line is created («no line is
  -- created before the choice»); `routed`/`applied` are the states that must name one.
  adjusting_billing_line_id TEXT REFERENCES billing_line(id),
  -- E14: WHAT the Δ was computed against — the billing_classification id, or a rate/billable
  -- fingerprint. Together with the original it makes a second correction for the SAME basis
  -- impossible, because the frozen original still differs from its source after the first.
  basis_ref                 TEXT NOT NULL,
  -- §2.7's causes: what re-opened the work.
  cause                     TEXT NOT NULL CHECK (cause IN
                              ('attendance_reopened', 'day_rejected', 'classification_changed',
                               'rate_corrected', 'billable_changed', 'manual')),
  -- The record / override / flip that caused it.
  source_ref                JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- R-11: the resolved policy (the contract column when NOT NULL, else the rule kind).
  policy_applied            TEXT NOT NULL CHECK (policy_applied IN
                              ('credit_note', 'next_period_adjustment', 'client_choice')),
  target_credit_note_id     TEXT REFERENCES credit_note(id),
  target_invoice_id         TEXT REFERENCES invoice(id),
  status                    TEXT NOT NULL DEFAULT 'detected'
                              CHECK (status IN ('detected', 'awaiting_choice', 'routed',
                                                'applied', 'void')),
  decided_by                TEXT REFERENCES user_account(id),
  decided_at                TIMESTAMPTZ,
  -- §5.7.1a: every correction has its phase-0 ledger entry.
  exception_ledger_entry_id TEXT NOT NULL REFERENCES exception_ledger_entry(id),

  -- A decision is one act with a time; the two travel together.
  CONSTRAINT billing_correction_decided_complete CHECK (
    (decided_by IS NULL) = (decided_at IS NULL)),
  -- E2: a routed or applied correction names the adjusting line it posted; a detected or
  -- awaiting_choice one may not have created it yet.
  CONSTRAINT billing_correction_applied_has_line CHECK (
    status NOT IN ('routed', 'applied') OR adjusting_billing_line_id IS NOT NULL),
  -- A correction can never adjust itself.
  CONSTRAINT billing_correction_adjusts_nothing_self CHECK (
    original_billing_line_id <> adjusting_billing_line_id)
);

-- E14: one correction per (original, basis). The frozen original still differs from its
-- source after the first correction, so without this the detector would post the same Δ
-- again on every run; a void is exempt, so a corrected-then-withdrawn row can be re-posted.
CREATE UNIQUE INDEX billing_correction_once
  ON billing_correction (original_billing_line_id, basis_ref)
  WHERE status <> 'void';

CREATE INDEX billing_correction_contract_period
  ON billing_correction (commercial_contract_id, period_of_work);
CREATE INDEX billing_correction_status ON billing_correction (status, decided_at);
CREATE INDEX billing_correction_original ON billing_correction (original_billing_line_id);

COMMENT ON TABLE billing_correction IS
  'Spec §1.2, §2.7, §5.7.1a, R-11. The detector''s ledger: one row per correction of an '
  'invoiced billing_line, naming its cause, the resolved policy and where it went (a credit '
  'note, the next period''s invoice, or the commercial owner''s choice). Every row carries '
  'its phase-0 `exception_ledger_entry`, so RP-3 can list the correction beside its source.';
COMMENT ON COLUMN billing_correction.policy_applied IS
  'R-11: the contract column when NOT NULL, else `resolve(''correction_policy'')` (DD-18 '
  'default next_period_adjustment); the trace records which.';
COMMENT ON COLUMN billing_correction.basis_ref IS
  'E14: what the Δ was computed against (the billing_classification id, or a rate/billable '
  'fingerprint). `billing_correction_once` makes a second correction for the same basis '
  'impossible while the original is frozen and still differs from its source.';
COMMENT ON COLUMN billing_correction.exception_ledger_entry_id IS
  '§5.7.1a: «Every correction line appears in the exceptions ledger (RP-3) with its source '
  'record.» NOT NULL — a correction without its ledger entry is not representable.';

-- ------------------------------------------------- append-only, by privilege
-- R-13: SELECT / INSERT / UPDATE and NO DELETE (INV-10). A correction moves detected →
-- awaiting_choice → routed/applied and is voided by status, never removed.
REVOKE DELETE, TRUNCATE ON billing_correction FROM PUBLIC;

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('REVOKE DELETE, TRUNCATE ON billing_correction FROM %I', app);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON billing_correction TO %I', app);
END
$$;
