-- 0517 · one payslip per (run, contract, HALF)
--
-- Spec §1.1 (BR-19(1)): «a free-date cycle's half for that month closes with the month like
-- any other input», and §1.2 keys the slip's `period_ref` as «year_month, or the cycle
-- half's year_month». A cycle run over 13 Apr–17 May therefore prices TWO halves per
-- contract — one slip per month — while 0504's `payslip_run_contract_unique` allowed one
-- slip per (run, contract) and a two-half cycle run collided on the second (P5-T17's
-- finding, PD-399). The half is part of the slip's identity: the key gains `period_ref`.
-- A monthly accounting-period run keeps exactly one slip per contract, as before.

ALTER TABLE payslip DROP CONSTRAINT payslip_run_contract_unique;
ALTER TABLE payslip ADD CONSTRAINT payslip_run_contract_unique
  UNIQUE (payroll_run_id, employment_contract_id, period_ref);

COMMENT ON CONSTRAINT payslip_run_contract_unique ON payslip IS
  'PD-399: one slip per (run, contract, half). A monthly run has one period_ref, so one '
  'slip per contract; a free-date cycle run has one slip per contract per calendar-month '
  'half (spec §1.1 BR-19(1), §1.2 period_ref).';
