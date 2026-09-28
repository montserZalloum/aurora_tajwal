-- 0738 · advance_schedule — the request-time instalment PLAN and reschedulable rows
--
-- Gap E2E-R02-007 (P-6). The advance lifecycle could price instalments only at
-- DISBURSEMENT (0507 / advances/service.ts: the `=1000/3` plan the disbursement carries),
-- and the P-6 «طلب سلفة» modal captured employee + amount only — no issue date, no first
-- deduction month, no schedule. The `advance` row therefore learned the PLAN the clerk
-- typed: the issue date, the first month, and the scheduling MODE — a NUMBER of
-- instalments (`count`) or a FIXED per-instalment amount (`amount`, the last instalment
-- carrying the remainder: 100 at 30/month ⇒ 30,30,30,10). The instalment ROWS are still
-- written at disbursement, which is the point the model's workflow expects them.
--
-- `advance_installment.cancelled_at` is what makes «reschedule the FUTURE open months»
-- possible WITHOUT a DELETE: 0002/INV-10 grants SELECT, INSERT, UPDATE and never DELETE,
-- so a plan that shrinks (3 → 2 instalments) cancels the tail in place and every reader
-- (`repaymentLines`, the installments read, `markPosted`'s completion check) filters
-- `cancelled_at IS NULL`. A posted instalment is never touched — the balance rule
-- `approved − Σ POSTED` (BR-12) is unaffected.
--
-- The plan is all-or-nothing AND internally consistent: no plan at all, or a first month
-- plus a mode carrying exactly its own figure. A half-plan (a first month with neither
-- count nor amount, or a count AND an amount together) is unrepresentable.

ALTER TABLE advance
  ADD COLUMN issue_date      DATE,
  -- The first month the plan deducts, yyyy-MM (the 0402/0302 period convention).
  ADD COLUMN first_due_period CHAR(7)
    CHECK (first_due_period IS NULL OR first_due_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- How the schedule was chosen (E2E-R02-007 review): a count, or a fixed instalment.
  ADD COLUMN instalment_mode TEXT
    CHECK (instalment_mode IS NULL OR instalment_mode IN ('count', 'amount')),
  ADD COLUMN instalment_count INTEGER CHECK (instalment_count IS NULL OR instalment_count >= 1),
  -- `amount` mode: every instalment is this, the last is the remainder (up to this).
  ADD COLUMN instalment_amount NUMERIC(18,4)
    CHECK (instalment_amount IS NULL OR instalment_amount > 0);

ALTER TABLE advance
  ADD CONSTRAINT advance_plan_is_complete CHECK (
    CASE
      WHEN first_due_period IS NULL AND instalment_mode IS NULL
           AND instalment_count IS NULL AND instalment_amount IS NULL THEN true
      WHEN first_due_period IS NOT NULL AND instalment_mode = 'count'
           AND instalment_count IS NOT NULL AND instalment_amount IS NULL THEN true
      WHEN first_due_period IS NOT NULL AND instalment_mode = 'amount'
           AND instalment_amount IS NOT NULL AND instalment_count IS NULL THEN true
      ELSE false
    END);

COMMENT ON COLUMN advance.issue_date IS
  'Gap E2E-R02-007: the day the advance is issued/paid. Pre-fills `disbursed_at` at '
  'disbursement when the caller supplies no instant.';
COMMENT ON COLUMN advance.first_due_period IS
  'Gap E2E-R02-007: the first deduction month of the planned schedule, yyyy-MM. Null '
  'with the mode means the pre-0507 default (one instalment, disbursement month).';
COMMENT ON COLUMN advance.instalment_mode IS
  'Gap E2E-R02-007 review: how the plan was chosen — `count` (equal split, last takes '
  'the remainder) or `amount` (every instalment the fixed figure, last the remainder).';
COMMENT ON COLUMN advance.instalment_count IS
  'Gap E2E-R02-007: the instalment count of a `count` plan.';
COMMENT ON COLUMN advance.instalment_amount IS
  'Gap E2E-R02-007 review: the fixed per-instalment amount of an `amount` plan.';
COMMENT ON CONSTRAINT advance_plan_is_complete ON advance IS
  'Gap E2E-R02-007: no plan, or a first month + mode + exactly that mode''s figure.';

ALTER TABLE advance_installment
  ADD COLUMN cancelled_at TIMESTAMPTZ;

COMMENT ON COLUMN advance_installment.cancelled_at IS
  'Gap E2E-R02-007: a reschedule that shrinks a plan cancels the tail here instead of '
  'DELETING it (INV-10 grants no DELETE). Every reader filters `cancelled_at IS NULL`; '
  'a posted instalment is never cancelled.';

