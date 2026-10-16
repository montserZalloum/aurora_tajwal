-- 1291 · G-84 owner decisions (2026-10-16)
--
-- Keep accrual policy on each leave type (and therefore legal entity). Existing rows
-- retain their current rule and all ledger values; the new request/payroll/balance
-- fields default to zero so old history reads without reinterpretation.

ALTER TABLE leave_type
  DROP CONSTRAINT leave_type_accrual_rule_check;

ALTER TABLE leave_type
  ADD CONSTRAINT leave_type_accrual_rule_check
  CHECK (accrual_rule IN (
    'monthly_pro_rata',
    'annual_grant',
    'annual_grant_prorated_first_year',
    'none'
  ));

ALTER TABLE leave_balance
  ADD COLUMN unpaid_days NUMERIC(8, 2) NOT NULL DEFAULT 0
    CHECK (unpaid_days >= 0);

COMMENT ON COLUMN leave_balance.unpaid_days IS
  'G-84: non-balance-consuming sick absence days priced at 0%; this does not affect available arithmetic.';

ALTER TABLE leave_request
  ADD COLUMN entitlement_days_taken NUMERIC(6, 2) NOT NULL DEFAULT 0
    CHECK (entitlement_days_taken >= 0),
  ADD COLUMN unpaid_days NUMERIC(6, 2) NOT NULL DEFAULT 0
    CHECK (unpaid_days >= 0);

COMMENT ON COLUMN leave_request.entitlement_days_taken IS
  'G-84: paid entitlement days consumed from this request; never greater than the available balance.';
COMMENT ON COLUMN leave_request.unpaid_days IS
  'G-84: sick absence days recorded at 0% pay beyond available entitlement.';

ALTER TABLE payslip_line
  ADD COLUMN unpaid_days NUMERIC(8, 2) NOT NULL DEFAULT 0
    CHECK (unpaid_days >= 0),
  ADD COLUMN description_ar TEXT,
  ADD COLUMN leave_request_id TEXT REFERENCES leave_request(id);

COMMENT ON COLUMN payslip_line.unpaid_days IS
  'G-84: unpaid sick absence days included in the leave-pay line''s audited request period.';
COMMENT ON COLUMN payslip_line.description_ar IS
  'Human-readable Arabic explanation for an audited leave-pay line.';
COMMENT ON COLUMN payslip_line.leave_request_id IS
  'G-84: source leave request for this leave-pay line.';
