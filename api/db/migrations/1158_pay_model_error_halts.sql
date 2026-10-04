-- PD-676: a zero BR-3 denominator with no paid attendance computes a zero basic line;
-- the same denominator with paid attendance halts only the affected contract slip. An
-- unexpected evaluator/pricer error also halts only that contract, never payroll start.
ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal', 'ss_reservation_pending',
  'denominator_inversion', 'ss_pot_missing', 'override_unmatched',
  'negative_net_suspended', 'segment_conflict', 'required_seconds_zero', 'pay_model_error'));

COMMENT ON COLUMN payslip.halt_reason IS
  'The per-contract halt reason. required_seconds_zero means paid attendance exists for a '
  'monthly shifts slice with no BR-3 denominator; a zero-attendance slice computes zero '
  'without a halt (PD-676). pay_model_error means its evaluator or pricer raised an '
  'unexpected error. The run stores the same vocabulary in payroll_run.halt_reasons.';
