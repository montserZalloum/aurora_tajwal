-- 0502 · accounting_period — the close is per department per calendar month
--
-- Phase-5 spec §1.1, BR-19(1): «the accounting close is ALWAYS per calendar month, per
-- department». A free-date cycle's half for that month closes with the month like any
-- other input; nothing waits except disbursement (spec §2.14). The UNIQUE
-- (department_id, year_month) is that sentence as a schema fact — it is what makes
-- «the same month» a thing that can be proposed, approved and reopened exactly once.
--
-- SEGREGATION (§7.3, spec §1.1 PLAN). The PRD writes
-- `CHECK (proposed_by IS DISTINCT FROM approved_by)`, but on two NULLs that expression
-- is FALSE — and both columns start NULL — so the literal reading would make every
-- newly-inserted period violate its own constraint. It is written as
-- `proposed_by IS NULL OR approved_by IS NULL OR proposed_by <> approved_by`, which is
-- the same rule for the two non-NULL actors and explicitly permits the open state.
-- The close path then requires both non-NULL at `closed` (below).
--
-- FK ORDERING. `snapshot_run_id` names the payment-version `payroll_run` frozen at
-- close; `payroll_run` is created in 0503, so the column is nullable here and the FK
-- is added there with ALTER TABLE (the 0400/0402 pattern).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10). A
-- period moves open → proposed → closed → reopened in place, so UPDATE stays.

CREATE TABLE accounting_period (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  department_id      TEXT NOT NULL REFERENCES department(id),
  -- BR-19(1): the grain is the calendar month, always. CHAR(7) + the regex is the
  -- 0402/0302 period convention.
  year_month         CHAR(7) NOT NULL
                       CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status             TEXT NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open', 'proposed', 'closed', 'reopened')),
  proposed_by        TEXT REFERENCES user_account(id),
  approved_by        TEXT REFERENCES user_account(id),
  reopened_by        TEXT REFERENCES user_account(id),
  -- §5.5.9: the target day is an ALERT on P-1, never a lock. 1–28 so it exists in
  -- every calendar month.
  target_day_of_month INTEGER CHECK (target_day_of_month BETWEEN 1 AND 28),
  proposed_at        TIMESTAMPTZ,
  approved_at        TIMESTAMPTZ,
  closed_at          TIMESTAMPTZ,
  reopened_at        TIMESTAMPTZ,
  reopen_reason_code_id TEXT REFERENCES reason_code(id),
  reopened_count     INTEGER NOT NULL DEFAULT 0 CHECK (reopened_count >= 0),
  -- The payment-version run frozen at close. FK added in 0503.
  snapshot_run_id    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- §7.3 segregation. Written as an OR over NULLs (see the header) so the open state
  -- is legal and only the two actors are compared when both exist.
  CONSTRAINT accounting_period_segregation CHECK (
    proposed_by IS NULL OR approved_by IS NULL OR proposed_by <> approved_by),
  -- BR-19: one close per department per calendar month.
  CONSTRAINT accounting_period_department_month UNIQUE (department_id, year_month),
  -- A closed month names the approver and the moment. Without both, «closed» is a
  -- status with nobody behind it, which is how a lock stops being accountable.
  CONSTRAINT accounting_period_closed_is_attributed CHECK (
    status <> 'closed' OR (approved_by IS NOT NULL AND closed_at IS NOT NULL))
);

COMMENT ON TABLE accounting_period IS
  'Spec §1.1, BR-19(1). The accounting close is per calendar month, per department: '
  'UNIQUE (department_id, year_month) is that rule as schema. Status moves open → '
  'proposed → closed → reopened; the close freezes the payment-version run '
  '(`snapshot_run_id`), and reopen names a reason code and increments '
  '`reopened_count` (§2.17, PRD-INV-19).';
COMMENT ON CONSTRAINT accounting_period_segregation ON accounting_period IS
  '§7.3: the proposer of a close is never its approver. Written as an OR over NULLs '
  'because the PRD''s IS DISTINCT FROM is FALSE on two NULLs and both columns start '
  'NULL — the literal form would reject every open period. `closed` requires both, so '
  'the comparison is always over two real actors by the time it matters.';
COMMENT ON COLUMN accounting_period.snapshot_run_id IS
  'Spec §1.1 PLAN: the payment-version payroll_run frozen at close. FK added in 0503 '
  'once payroll_run exists; the 0400/0402 ALTER TABLE ordering pattern.';
