# R04-U-003 — Payroll retry after pending-day resolution returned HTTP 500

- Class: **uncertain** (the failing contract is outside the four-person cohort and was not isolated in this B-1-only replay).
- Expected: after the pending QA-E02 workday is resolved as absent, a payroll retry completes or returns a named actionable business refusal.
- Actual: the resolution script's payroll retry returned HTTP 500 `InternalServerError`; response details name a different contract and say its required shift seconds are zero / basic denominator missing (BR-3). The Arabic message is the generic unexpected-server-error message.
- Evidence: `data/pending-day-resolution-payroll.json` → `payrollAttempt`; `journey-log.md` pending-day resolution entry.

This did not block B-1 after the orphan-out item was discarded and the day state became absent. It needs a focused payroll reproduction before product classification.

## Owner resolution — fixed by PD-676; not rechecked on r04d

Owner ruling PD-676 (4 Oct 2026; main `42f216f3`, included in the r04d build) resolves this behavior: a zero-required `shifts` predecessor slice now pays a zero basic amount and does not halt payroll. This confirms the original 500 was a product defect rather than an unresolved environment failure. Delta 5 did not rerun payroll, consistent with the billing-only scope; the fix is present in the build but has no new r04d runtime result.

Source evidence: `api/src/money/payroll/templates/pay-model/shifts.ts:20-38`. Original failure evidence remains `data/pending-day-resolution-payroll.json`; no new payroll run was started for Delta 5.
