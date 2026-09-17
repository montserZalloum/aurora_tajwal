-- 0515 · two review findings of wave 1 (P5-T05/T08 review)
--
-- (1) INV-16 at run time is its OWN halt reason. Spec §2.4: «at run time a premium
--     denominator above the basic denominator is a halt». The run mapped the pricer's
--     `PremiumDenominatorInversion` onto `continuity`, which names a different fact (the
--     classification identity, INV-1). A halt reason is what P-3 shows and what a fix
--     link targets, so the vocabulary gains `denominator_inversion` — the rule is the
--     subject, and the fix is on the rule set, never on the attendance.
--
-- (2) `leave_tier` is replaced as a SET (A-7 saves the ladder whole) and the application
--     role has no DELETE anywhere (PRD-INV-10: «archival is a status»). The lane parked
--     replaced sequences under a `__retired__` sentinel condition; a sentinel is data
--     pretending to be absence. `archived_at` is the status, the live set is unique per
--     (leave_type_id, sequence) through a partial index, and every reader filters
--     `archived_at IS NULL`.

ALTER TABLE payslip DROP CONSTRAINT payslip_halt_reason_check;
ALTER TABLE payslip ADD CONSTRAINT payslip_halt_reason_check CHECK (halt_reason IN (
  'negative_net', 'continuity', 'no_rule', 'ambiguous_rule',
  'tax_brackets_empty', 'roster_exceeds_nominal',
  'ss_reservation_pending', 'denominator_inversion'));

COMMENT ON COLUMN payslip.halt_reason IS
  'Spec §1.2 PLAN / §2.1. The per-contract halt reason; `denominator_inversion` (0515) is '
  'INV-16 refused at run time — a premium denominator above the basic one on the resolved '
  'ot_rule (spec §2.4). The run stores the same vocabulary in payroll_run.halt_reasons.';

ALTER TABLE leave_tier ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE leave_tier DROP CONSTRAINT leave_tier_type_sequence;
CREATE UNIQUE INDEX leave_tier_type_sequence_live
  ON leave_tier (leave_type_id, sequence)
  WHERE archived_at IS NULL;

COMMENT ON COLUMN leave_tier.archived_at IS
  'PRD-INV-10: a replaced tier is archived, never deleted. The live ladder of a type is '
  'the rows with archived_at IS NULL, unique per sequence (leave_tier_type_sequence_live); '
  'an archived row keeps what a past approval priced against.';
