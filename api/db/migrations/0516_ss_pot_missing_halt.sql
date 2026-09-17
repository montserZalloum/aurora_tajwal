-- 0516 · a covered person with no registered pot (or no wage bound for the month) halts
-- under its own name
--
-- Spec §2.9 / BR-9d: «pot := person.ss_registered_wage, validated against ss_wage_bound as
-- of the month». A NULL pot on a covered person is a data defect (spec §3's completeness
-- assertion), and BR-9e forbids a deduction that is silently not applied — so the run
-- halts the person. T10's lane recorded a zero share instead, and the run mapped the halt
-- onto `ss_reservation_pending`, which names a different fact. One value, one meaning.

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal',
  'ss_reservation_pending', 'denominator_inversion', 'ss_pot_missing'));

COMMENT ON COLUMN payslip.halt_reason IS
  'Spec §1.2 PLAN / §2.1. The per-contract halt reason; `denominator_inversion` (0515) is '
  'INV-16 refused at run time; `ss_pot_missing` (0516) is a covered person whose registered '
  'pot or wage bound is missing (BR-9d). The run stores the same vocabulary in '
  'payroll_run.halt_reasons.';
