-- G-19: proposals retain the last approved monetary effect until a second actor approves.
-- NULL status denotes historical components entered before this workflow; their money
-- and frozen history are preserved. New proposals start with a zero monetary effect.
ALTER TABLE payslip_line
  ADD COLUMN adjustment_id TEXT,
  ADD COLUMN adjustment_status TEXT CHECK (adjustment_status IN ('pending', 'approved', 'cancelled')),
  ADD COLUMN adjustment_request JSONB,
  ADD COLUMN adjustment_proposed_by TEXT,
  ADD COLUMN adjustment_approved_by TEXT,
  ADD COLUMN adjustment_reason TEXT,
  ADD COLUMN adjustment_suspense_balance_id TEXT REFERENCES suspense_balance(id),
  ADD CONSTRAINT payslip_line_adjustment_sod CHECK (
    adjustment_status IS DISTINCT FROM 'approved' OR
    (adjustment_proposed_by IS NOT NULL AND adjustment_approved_by IS NOT NULL
     AND adjustment_proposed_by <> adjustment_approved_by)),
  ADD CONSTRAINT payslip_line_adjustment_kind CHECK (
    adjustment_status IS NULL OR (line_type = 'settlement_component' AND adjustment_id IS NOT NULL));

CREATE UNIQUE INDEX payslip_line_adjustment_once ON payslip_line (payslip_id, adjustment_id)
  WHERE adjustment_id IS NOT NULL;

COMMENT ON COLUMN payslip_line.adjustment_request IS
  'Pending amount/category/target/reason. amount/exact_amount remain the last approved effect; new proposals are zero.';
