-- 0109 · allowance_type gains the kind that half the customer's own catalogue is
--
-- `ALLOWANCE_TYPES` in packages/seed-data is «البدلات والاستقطاعات» — five allowances
-- (AL-…) and five DEDUCTIONS (DD-…): social security, the advance instalment, absence,
-- an administrative deduction and health insurance. 0102 closed `allowance_type.kind`
-- to {allowance, reimbursement, bonus}, which phase-1 spec §1.4 copied from the PRD, so
-- the phase-1 seed had nowhere to put the five and wrote them as `allowance`.
--
-- That is wrong data, not a wrong label: A-6 shows this catalogue to the customer, and
-- phase 5 prices from `kind` — an «استقطاع ضمان اجتماعي» filed under «بدل» is a line
-- that will be added where it should be subtracted. The seed lane flagged it rather
-- than quietly widening it, which was right; this is the widening, in its own migration
-- because a merged one is never edited (CONVENTIONS §3).
--
-- `sign` is not added alongside: the kind IS the sign here (an allowance adds, a
-- deduction subtracts) and `settlement_category` already carries an explicit `sign`
-- for the place where the two genuinely vary. A second way to say the same thing is a
-- second thing to disagree with.

ALTER TABLE allowance_type DROP CONSTRAINT allowance_type_kind_check;
ALTER TABLE allowance_type ADD CONSTRAINT allowance_type_kind_check
  CHECK (kind IN ('allowance', 'reimbursement', 'bonus', 'deduction'));

COMMENT ON COLUMN allowance_type.kind IS
  'allowance | reimbursement | bonus | deduction. The customer''s catalogue carries both '
  'halves («البدلات والاستقطاعات») and phase 5 prices from this column, so a deduction '
  'filed as an allowance is a line added where it should be subtracted.';
