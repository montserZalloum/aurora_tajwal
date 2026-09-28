-- Suspension is a non-payable slip state with a typed disposition and one open item per person-month.

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal', 'ss_reservation_pending',
  'denominator_inversion', 'ss_pot_missing', 'override_unmatched', 'negative_net_suspended'));

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_consistent;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_consistent CHECK (
  (status = 'halted' AND halt_reason IS NOT NULL) OR
  (status = 'suspended' AND halt_reason = 'negative_net_suspended') OR
  (status NOT IN ('halted', 'suspended') AND halt_reason IS NULL));

CREATE UNIQUE INDEX payroll_negative_net_suspension_one_open_idx
  ON payroll_negative_net_suspension (legal_entity_id, department_id, period_ref, person_id)
  WHERE status = 'open';

ALTER TABLE payroll_negative_net_decision
  ADD COLUMN suspension_id TEXT REFERENCES payroll_negative_net_suspension(id);
