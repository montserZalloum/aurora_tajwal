# QP1-090 — P-10 «hold» on a zero-amount bank instruction fails with HTTP 500

**Severity:** P3 (server error on an edge case; a positive-amount hold works) · **Status:** Open · **Class:** product
**Found by:** action-library lane L1 while smoke-testing `p10.hold` (29 Sep, build `e4e84ab0`), DB `tajwal_qa_e2elib_pay` (clone of `tajwal_qa_amend_rt01_after_step3`), actor U-104.

## Steps
1. P-10, August 2026, a bank instruction whose amount is 0.00.
2. Choose hold.

## Observed
HTTP 500; the response names the DB check `suspense_balance_amount_check` (hold opens a suspense balance of 0, which the check rejects).

## Expected
Either hold is refused with a clear Arabic message for a zero-amount instruction (nothing to hold), or the control is not offered — never a 500. A zero-net instruction is already never exported (#018 / PD-590 area).

## Evidence
L1 lane report (`tajwal-qa-work/lanes-qp1/l1b/result.json`); smoke in `tools/e2e/actions/smoke.ts` (p10). Not re-driven with screenshots in this run — reproduce before fixing.

## Resolution — QP-1 fix programme, 30 Sep 2026

**FIXED — verified through the UI.** Root cause: hold opened a zero suspense balance and hit the CHECK `suspense_balance_amount_check` → 500. Expected: refuse (nothing to hold). Fix `29a0e797` (BD-B12, PD-591): 409 `ZeroAmountInstruction` with an Arabic message. Specs: `api/test/cases/i/i3-mawqoof-actually-holds.spec.ts`, `app/test/pages/p10.spec.tsx`. Retest RT-090 on `702aea5b` (U-104): 409 + «لا يمكن حجز تعليمات دفع بصافي صفري…»; SQL: no suspense row, instruction unchanged; a positive hold still 201.
