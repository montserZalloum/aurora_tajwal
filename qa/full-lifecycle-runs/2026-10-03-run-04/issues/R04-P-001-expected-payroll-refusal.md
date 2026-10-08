# R04-P-001 — expected refusal of an unresolved workday

- Class: product behavior exercised as a passing negative control
- Scenario verdict: PASS
- Product defect: no.

Payroll returned HTTP 409 while QA-E02's 2026-07-29 workday remained unassessed. The response was actionable Arabic: لا يمكن بدء الرواتب قبل اكتمال تصنيف أيام الدوام: أيام دوام لم تُحسم بعد، سجّل الحضور أو احسم اليوم من سياسة الغياب. Evidence: data/pending-gate-refusals.json, screenshots/r04-pending-payroll-refusal.png, and journey-log.md rows 128 and 132.

The absence policy then resolved the date to absent with no attendance record, no pending reasons, and the payroll retry completed (data/pending-day-resolution-payroll.json; journey-log.md row 134). This matches PD-674's finished-workday gate; it is an expected refusal followed by the expected unblock, not a failing product case.

In the original 6dba02f0 run, the billing-side refusal was not reached because B-1 had zero candidates: cohort contracts lacked work-package associations. This was the R04-E-001 product gap (later fixed by PD-675), not a harness/setup issue. Delta 3 on 314f2517 reproduced the billing refusal on the linked r04b cohort: HTTP 409 `unassessed_day` with an actionable Arabic message; after U-140 resolved the day to absent/no record, B-1 ran. Evidence: data/pending-gate-refusals.json, data/pending-day-resolution-payroll.json, screenshots/r04-pending-billing-refusal.png and data/billing-run-after-approval.json. The separate fresh-r04b payroll retry HTTP 500 is uncertain R04-U-003.
