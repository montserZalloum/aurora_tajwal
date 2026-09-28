-- An applied override whose stable line key disappears on a re-run must halt the person.

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal',
  'ss_reservation_pending', 'denominator_inversion', 'ss_pot_missing',
  'override_unmatched'));

COMMENT ON COLUMN payslip.halt_reason IS
  'Spec §1.2 PLAN / §2.1. The per-contract halt reason; `override_unmatched` means an '
  'applied override no longer has a matching stable line key in the fresh run. The run '
  'stores the same vocabulary in payroll_run.halt_reasons.';
