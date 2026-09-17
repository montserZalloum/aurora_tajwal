-- 0504 · payslip, payslip_line and person_month_deduction
--
-- Phase-5 spec §1.2. Two v1.1 corrections are schema here, and both are INV-6 / INV-20:
--
--   NO `net_payable` ON `payslip`. v1.1 removed it: TRUNC(net, 2) is applied ONCE, on
--   the `settlement` that aggregates the person's slips (0510). Truncating per slip
--   and again per settlement is two truncations, and a free-date cycle's two monthly
--   halves would have taken exactly that path. A column that does not exist cannot be
--   double-truncated.
--
--   `amount = trunc(exact_amount, 4)` IS A CHECK. `exact_amount NUMERIC(40,20)`
--   retains the full-precision value before the line's truncation (PD-355 / R3): a
--   rate like 600 ÷ 248 does not terminate at 4 dp, and storing it truncated would
--   make the stored formula lie about the stored amount. The corpus diff compares at
--   1e-9 (spec §6.4), so both the exact and the truncated value are kept and the
--   relationship between them is a database fact.
--
--   THE 22 LINE TYPES are spec §1.2 verbatim. `settlement_component` is the v1.1
--   rename (`settlement` is now an entity); the دو فروقات are typed and signed
--   (FR-PAY-8).
--
-- PD-354 / R2: `quantity` is TWO columns — `quantity_seconds INTEGER` for hour-class
-- lines and `quantity NUMERIC(18,4)` for the rest — with a shape CHECK. Spec §1.2's
-- «Hours (integer seconds) for hour-class lines and NUMERIC for the rest» cannot be
-- one column without violating INV-5 (durations are integer seconds, CONVENTIONS §3).
--
-- PD-356 / R4 (spec §1.2, last line): `is_override` may be set ONLY by the override
-- apply path. A BEFORE INSERT OR UPDATE trigger raises P5001 unless the transaction
-- set `tajwal.override_apply = 'on'` with `set_config(..., true)` — the 0009/0301
-- transaction-local GUC pattern, so the flag can never leak past the transaction.
-- The application code that sets it is T16's apply(); no other site may.
--
-- FK ORDERING. `transfer_id` names an `internal_transfer` created in 0511; the column
-- is nullable and the FK is added there with ALTER TABLE (0400/0402 pattern).
--
-- Grants: inherited from 0002 — SELECT, INSERT, UPDATE, never DELETE (INV-10). Slips
-- and lines move status/totals in place (a re-derive after an override), so UPDATE
-- stays on both.

CREATE TABLE payslip (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  payroll_run_id     TEXT NOT NULL REFERENCES payroll_run(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  employment_contract_id TEXT NOT NULL REFERENCES employment_contract(id),
  -- v1.1: the slip that carries the PERSON-level deductions (ss_employee,
  -- income_tax, advance_repayment, eos_accrual) — exactly one per person per month,
  -- which is person_month_deduction below.
  is_person_primary  BOOLEAN NOT NULL DEFAULT false,
  gross              NUMERIC(18, 4) NOT NULL DEFAULT 0,
  deductions         NUMERIC(18, 4) NOT NULL DEFAULT 0,
  -- INV-12: a negative net is a person-level HALT, so NO CHECK forbids a negative
  -- net here. The payment instruction (0510) is where >= 0 is enforced.
  net                NUMERIC(18, 4) NOT NULL DEFAULT 0,
  trace_id           TEXT,
  status             TEXT NOT NULL DEFAULT 'computed'
                       CHECK (status IN ('computed', 'halted', 'approved', 'settled', 'held')),
  -- The halt the slip's OWN evaluation raised. Person-level halts live on the run's
  -- halt_reasons; this is the per-contract one.
  halt_reason        TEXT CHECK (halt_reason IN (
                       'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
                       'tax_brackets_empty', 'roster_exceeds_nominal',
                       'ss_reservation_pending')),
  -- year_month, or the cycle half's year_month (spec §1.1 PLAN).
  period_ref         CHAR(7) NOT NULL
                       CHECK (period_ref ~ '^\d{4}-(0[1-9]|1[0-2])$'),

  -- A halted slip names its reason and a live one does not: the two are one fact.
  CONSTRAINT payslip_halt_consistent CHECK (
    (status = 'halted') = (halt_reason IS NOT NULL)),
  CONSTRAINT payslip_run_contract_unique UNIQUE (payroll_run_id, employment_contract_id)
);

COMMENT ON TABLE payslip IS
  'Spec §1.2, v1.1. One slip per (run, contract). NO `net_payable` column exists: '
  'TRUNC(net, 2) is applied ONCE on the settlement (0510) — that absence is the point '
  'of INV-6, not an omission. Person-level money (ss_employee, income_tax, '
  'advance_repayment, eos_accrual) posts to the `is_person_primary` slip through '
  'person_month_deduction, so two concurrent contracts cannot deduct SS twice.';
COMMENT ON COLUMN payslip.net IS
  'INV-12: no CHECK forbids a negative net — the person-level summed net is evaluated '
  'across sibling slips by the run and a negative sum HALTS the person (spec §2.19). '
  'The >= 0 rule lives on payment_instruction.amount, where money actually leaves.';

CREATE TABLE payslip_line (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  payslip_id         TEXT NOT NULL REFERENCES payslip(id),
  -- Spec §1.2, verbatim. A new line type is a migration (CONVENTIONS §3).
  line_type          TEXT NOT NULL CHECK (line_type IN (
                       'basic', 'rest_entitlement', 'holiday_allowance', 'overtime',
                       'rest_day_work', 'holiday_work', 'allowance_general',
                       'allowance_personal', 'allowance_purpose', 'bonus', 'leave_pay',
                       'difference_positive', 'difference_negative', 'advance_repayment',
                       'penalty', 'ss_employee', 'ss_employer_display', 'income_tax',
                       'eos_accrual', 'settlement_component', 'transfer_in', 'transfer_out')),
  -- Which hour bucket the line prices. NOT NULL exactly for the hour-class lines.
  hour_class         TEXT CHECK (hour_class IN (
                       'basic', 'overtime', 'unauthorised_overtime', 'rest_day',
                       'holiday', 'holiday_allowance', 'rest_entitlement', 'leave',
                       'transfer')),
  -- PD-354 / R2: two quantity columns, not one. Hour-class lines are integer seconds
  -- (INV-5); everything else is NUMERIC(18,4).
  quantity_seconds   INTEGER CHECK (quantity_seconds IS NULL OR quantity_seconds >= 0),
  quantity           NUMERIC(18, 4),
  -- PD-355 / R3: full precision, because e.g. 600 ÷ 248 does not terminate at 4 dp.
  unit_rate          NUMERIC(40, 20),
  exact_amount       NUMERIC(40, 20) NOT NULL,
  amount             NUMERIC(18, 4) NOT NULL,
  rule_id            TEXT REFERENCES rule(id),
  rule_set_id        TEXT REFERENCES rule_set(id),
  rule_set_version   INTEGER,
  trace_id           TEXT,
  is_override        BOOLEAN NOT NULL DEFAULT false,
  override_id        TEXT REFERENCES "override"(id),
  override_reason_code_id TEXT REFERENCES reason_code(id),
  override_actor_id  TEXT REFERENCES user_account(id),
  settlement_category_id TEXT REFERENCES settlement_category(id),
  -- FK added in 0511 once internal_transfer exists.
  transfer_id        TEXT,
  attendance_record_id TEXT REFERENCES attendance_record(id),
  -- Spec §2.15: the source line of a transfer keeps its row and its amount but is no
  -- longer payable; a transferred source line is payable = false and stays VISIBLE.
  payable            BOOLEAN NOT NULL DEFAULT true,
  source_status      TEXT CHECK (source_status IN ('transferred')),
  -- Line order on the slip.
  sequence           INTEGER NOT NULL,

  -- R2: an hour-class line carries seconds and no decimal quantity; the rest carry a
  -- decimal quantity and no seconds.
  CONSTRAINT payslip_line_quantity_shape CHECK (
    (hour_class IS NOT NULL AND quantity_seconds IS NOT NULL AND quantity IS NULL)
    OR (hour_class IS NULL AND quantity_seconds IS NULL)),
  -- INV-6's FIRST truncation site, as a schema fact (R3): the 4-dp amount is the
  -- full-precision exact_amount truncated toward zero, and nothing else.
  CONSTRAINT payslip_line_amount_is_truncated_exact CHECK (
    amount = trunc(exact_amount, 4)),
  -- An override flag and its override id travel together.
  CONSTRAINT payslip_line_override_consistent CHECK (
    is_override = (override_id IS NOT NULL)),
  -- §2.13: a settlement_component line names its A-6 category; free-text category is
  -- not representable.
  CONSTRAINT payslip_line_settlement_needs_category CHECK (
    line_type <> 'settlement_component' OR settlement_category_id IS NOT NULL),
  CONSTRAINT payslip_line_slip_sequence UNIQUE (payslip_id, sequence)
);

-- INV-4's preventive half (spec §2.20): one payable line per attendance record. A
-- transferred source line is payable = false and falls out of the index, so a
-- legitimate move (source + target, both linked by transfer_id) is not a duplicate.
-- The detector in review_queue_item stays the detective half.
CREATE UNIQUE INDEX payslip_line_one_payable_per_record
  ON payslip_line (attendance_record_id)
  WHERE attendance_record_id IS NOT NULL AND payable = true;

COMMENT ON TABLE payslip_line IS
  'Spec §1.2. One line per computed component. `exact_amount` keeps the pre-truncation '
  'value (PD-355); `amount = trunc(exact_amount, 4)` is INV-6''s first truncation site '
  'as a CHECK. `payable = false` is a transferred source line that stays visible '
  '(§2.15). The 22 line types are a CHECK, so a new one is a migration.';
COMMENT ON CONSTRAINT payslip_line_amount_is_truncated_exact ON payslip_line IS
  'INV-6, first of two sites. The corpus diff reads exact_amount at 1e-9 (§6.4); the '
  'stored 4-dp amount must be its truncation toward zero or the stored formula lies '
  'about the stored amount (PD-355). trunc(), never round().';
COMMENT ON COLUMN payslip_line.quantity_seconds IS
  'PD-354 / R2: integer SECONDS for hour-class lines (CONVENTIONS §3, INV-5). Paired '
  'with `quantity` by payslip_line_quantity_shape; never both set.';
COMMENT ON COLUMN payslip_line.payable IS
  'Spec §2.15: the source of an internal transfer keeps its amount and its row but is '
  'no longer payable — payable = false, visible, with source_status = ''transferred''. '
  'payslip_line_one_payable_per_record indexes only payable rows, so a move is not a '
  'duplicate while a genuine double payment still collides.';

-- ------------------------------------------------------------------- the guard
-- PD-356 / R4 (spec §1.2, last line). «is_override can be set ONLY by the override
-- apply path (trigger: reject direct UPDATE).» The apply path sets the flag
-- transaction-locally (set_config('tajwal.override_apply', 'on', true)); the trigger
-- raises P5001 otherwise, so a test asserts the SQLSTATE and not a message. The
-- condition is narrow on purpose: flagging a line, or re-pointing its override, is
-- the guarded act; a later update that leaves both unchanged is not.
CREATE FUNCTION payslip_line_override_guard() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.is_override THEN
    RETURN NEW;
  END IF;
  -- OLD is referenced ONLY in the UPDATE branch: in a BEFORE INSERT trigger OLD is
  -- unassigned and touching it raises «record "old" is not assigned yet».
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(current_setting('tajwal.override_apply', true), 'off') <> 'on' THEN
      RAISE EXCEPTION 'is_override can only be set by the override apply path'
        USING ERRCODE = 'P5001';
    END IF;
  ELSIF OLD.is_override IS DISTINCT FROM NEW.is_override
     OR OLD.override_id  IS DISTINCT FROM NEW.override_id
  THEN
    IF COALESCE(current_setting('tajwal.override_apply', true), 'off') <> 'on' THEN
      RAISE EXCEPTION 'is_override can only be set by the override apply path'
        USING ERRCODE = 'P5001';
    END IF;
  END IF;
  RETURN NEW;
END
$$;

COMMENT ON FUNCTION payslip_line_override_guard() IS
  'PD-356 / R4. Refuses to let `is_override` be set outside the override apply path. '
  'The path sets `tajwal.override_apply = ''on''` with set_config(..., true), so the '
  'flag is transaction-local and cannot leak (the 0009/0301 pattern). SQLSTATE P5001 is '
  'the assertable contract; the message is prose.';

CREATE TRIGGER payslip_line_override_guard
  BEFORE INSERT OR UPDATE ON payslip_line
  FOR EACH ROW EXECUTE FUNCTION payslip_line_override_guard();

-- --------------------------------------------- person_month_deduction (INV-20)
-- Spec §1.2. This table IS PRD-INV-20: one social-security deduction and one
-- income-tax line per person per month. A `reserved` row is the visible reservation
-- for a primary slip whose period has not run; it converts to `posted` when it does.
-- A second run in another department that tries to post the same (person, month,
-- type) hits the named UNIQUE and reads the reservation instead — the double
-- deduction becomes impossible.
CREATE TABLE person_month_deduction (
  id                 TEXT PRIMARY KEY,
  legal_entity_id    TEXT NOT NULL DEFAULT default_legal_entity_id()
                       REFERENCES legal_entity(id),
  person_id          TEXT NOT NULL REFERENCES person(id),
  year_month         CHAR(7) NOT NULL
                       CHECK (year_month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  line_type          TEXT NOT NULL
                       CHECK (line_type IN ('ss_employee', 'income_tax',
                                            'advance_repayment', 'eos_accrual')),
  payslip_line_id    TEXT REFERENCES payslip_line(id),
  payroll_run_id     TEXT NOT NULL REFERENCES payroll_run(id),
  status             TEXT NOT NULL DEFAULT 'reserved'
                       CHECK (status IN ('reserved', 'posted')),
  reserved_at        TIMESTAMPTZ,
  posted_at          TIMESTAMPTZ,

  -- The name INV-20 is asserted by (a test reads the constraint name in the error).
  CONSTRAINT person_month_deduction_one_per_person_month_type
    UNIQUE (person_id, year_month, line_type),
  -- `posted` and «has a slip line and a time» are one fact; a reservation has neither.
  CONSTRAINT person_month_deduction_posted_is_complete CHECK (
    (status = 'posted') = (posted_at IS NOT NULL AND payslip_line_id IS NOT NULL))
);

COMMENT ON TABLE person_month_deduction IS
  'PRD-INV-20, spec §1.2. One row per person-month-kind. The named UNIQUE '
  'person_month_deduction_one_per_person_month_type is the invariant; a `reserved` row '
  'is the visible reservation for a primary slip whose period has not run, converted '
  'to `posted` when it does. It is what makes the second department''s run read a '
  'reservation instead of deducting social security a second time (BR-9c).';
COMMENT ON COLUMN person_month_deduction.status IS
  'reserved = the primary slip''s period has not run yet; posted = the deduction is on '
  'a payslip_line. The CHECK makes `posted` imply both `posted_at` and a real line.';
