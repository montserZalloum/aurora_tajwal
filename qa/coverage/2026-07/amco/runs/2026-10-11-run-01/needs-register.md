# Needs register — AMCO Housekeeping July 2026, run 01

What must be true before Tajwal can be called to cover AMCO's month. Each item: who decides, what it blocks.

## Owner rulings

| # | Question | Competing rules (sources) | Blocks | Gap |
|---|---|---|---|---|
| OR-1 | Does the contract's `classification_source` (AMCO `checkout_threshold`) drive payroll too, or billing only? Today Friday rest-day work is paid as public-holiday work ×1.5. | PRD v1.1 (phase-7 spec §1.1 comment: AMCO hour class from a billing-side rule set; payroll stays on day_classification) vs spec §2.4 (one kind per contract, `classify(input, {face})`); third meeting reversed the named exception | AMCO payroll money for every Friday (1,759 h in July) | G-42 |
| OR-2 | What does "OT Holiday" mean for AMCO — weekly rest, public holiday, or a commercial billing bucket? | FR-BIL-6 ("Holiday means Friday on the billing side"), FR-BIL-3, glossary §3.2, DD-8 (open) | Payroll treatment of Friday (with OR-1) | G-42 |
| OR-3 | OT threshold for a day ending before 19:00 (A25 4 Jul, 9 h): checkout bands (9 + 0) or 8-hour roster threshold (8 + 1, = workbook and = system)? | phase-7 spec §2.4 pseudo-code; FR-BIL-6; requirements §4.4 | Edge-day billing hours | G-46 |
| OR-4 | Invoice basis: signed daily sheets 12,484.9 h or the workbook 12,485.5 h? | FR-BIL-6 (confirm under س61) vs the decisions summary (س61 dropped) | Invoice total | G-47 |
| OR-5 | Is the G-41 behaviour (activation skips client-final days, payroll then deadlocked) intended? If yes, the preview must say so and offer a path. | PD-631 freshness (frozen = closed/proposed periods), PD-681 client-final immutability | Any rule change after client approval | G-41 |

## Missing features / product defects

| # | Need | Screen | Blocks | Gap |
|---|---|---|---|---|
| P-1 | A-10 must save scalar-array parameters (`weekday_as_holiday`, any `[...]` parameter) | A-10 | AMCO Friday billing class from the UI | G-40 |
| P-2 | E-3 first-day correction must carry the work package (and grade), not only the rate | E-3 | Billing of days before a successor contract | G-43 |
| P-3 | Bulk accept / acknowledge: Friday rest-day work (177), roster mismatches (138), sheet decisions (348 actions) | T-1, T-7, C-1/T-2 | Operator time for every 50-person month | G-44 |
| P-4 | A recovery path (or a refusing preview) for rule activation over client-final days; T-1 retry must say it skipped finals | A-9, T-1 | See OR-5 | G-41 |

## Seed / reference data

| # | Need | Blocks | Gap |
|---|---|---|---|
| S-1 | Income-tax brackets (or the income-tax rule off) in a fresh p0 world — P-2 halts every slip otherwise | Any first payroll | G-28 |
| S-2 | `data_scope` rows for staff (scopes are granted by hand) | Setup | G-29 |

## Client inputs (AMCO / Tajwal HR)

| # | Input | Blocks | Gap |
|---|---|---|---|
| C-1 | Worker pay model (شفتات / يوميات / شهري), rate, rate unit, effective dates | All payroll money (run used 300 JOD monthly CONVENTION) | G-45 |
| C-2 | SS enrolment, registered wage, eligibility dates | SS lines | G-45 |
| C-3 | AMCO sale rates per billing title (HK/SV) and hour class | Invoice money (run used 1.0000 JOD/h CONVENTION) | G-45 |
| C-4 | Hire / leaving dates for mid-month first/last appearances (A15, A16, A26, A28, A29, A50 …) | Correct roster and mismatch queues (run used 2026-07-01 placeholder) | G-45 |
| C-5 | A27's five SV days: billed as SV? | Billing title override | G-45 |
| C-6 | AMCO legal name, client-representative identity/contact | Client record, chain station link | G-45 |
| C-7 | A real device export (owner, 11 Oct: will not come) | K-101…K-106 stay N-E | — |

## Missing data-testids

None blocking. Added in this run: `a10-parameter-table-{key}`.
