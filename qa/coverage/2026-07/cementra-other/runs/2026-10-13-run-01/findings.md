# Findings — Cementra Other July 2026, attempt 2

## F-01 — Work code is not settable from a contract screen

**Class:** product · **Case:** K-007 partial · **Existing run gap:** G-57, re-scoped.

FR-EMP-15 step 1 works in the engine: a punch `work_code` matches `employment_contract.device_work_code`. PRD §5.1 names this attribution path for عطوه and the «سلامة عامة صباحي/مسائي» contracts. In attempt 2, 62/62 C07 segments were attributed by `step_1_work_code`; Jul 3 and Jul 10 morning segments landed on P at 2.25 JOD/h and evening segments on S at 1.25 JOD/h. Each segment has its own `entry_date`, contract ID and attendance read-back. This confirms engine coverage when the field is populated.

The field cannot be set through a UI. `app/src/pages/employee/E03/logic.ts:248` writes `device_work_code: null`; a complete `rg` over `app/src` found only that write (the other match is an audit label). Onboarding also writes null at `api/src/operations/mobilization/mobilization.service.ts:482`. The API's normal HR amendment accepts the field. With two same-day contracts and no roster window, the T-7 detail for C07 on Jul 10 reads `إسناد ملتبس بين قسمين`, offers `assigned_contract` only, and says `اختر عقداً ... لهذا اليوم`; its rendered action creates attendance after choosing one contract for the day. That route cannot split the morning/evening segments. [T-7 read-back](data/stage2-t7-cemo-item-details.json) · [E-3 source](../../../../../../app/src/pages/employee/E03/logic.ts) · [WC-API and API results](data/stage3-work-code-api.json) · [C07 gate](data/stage3-c07-attribution-gate.json).

Attempt 2 used a labelled HR API workaround: `POST /api/contracts/{id}/amend`, setting only `device_work_code` on 19 dated successors effective 2026-07-02. Rates, allowance coverage, pattern coverage, SS enrollment and advance schedules were read back unchanged. This proves the attribution engine but does not remove the UI gap. No new gap is proposed beyond the re-scoped G-57.

## F-02 — Roster queue evidence remains stale after state changes

**Class:** product · **Existing:** G-23 (recurrence).

Twelve July roster mismatches were captured with zero actual seconds during the 2-person import. The full-file import later added the other July attendance, but the open queue values remained zero. Four additional C01/C07 rows were captured while sequential Friday acceptances were still running: each row showed 232 hours, while final contract attendance totals read 248 hours. The item timestamps fall between the last-of-five Friday acceptances; the queue rows remain open in the computed snapshot. None changed pay or blocked the final approvals/P-2. [Per-item read-back](data/stage3-queue-classification.csv) · [queue SQL](sql/1791890291964-stage3-cemo-queue-detail-readback.txt) · [final attendance](system/attendance.json).

The four 232-hour counters were created at 11:03:57–11:04:24 UTC during the 34-row acceptance loop. The final accepted attendance read-back includes five Friday rows per C01/C07 contract and 248 h per contract. This report does not treat a mid-transition counter as a payroll difference.

## F-03 — C12's second SALARY row is a duplicate, not a concurrent contract

**Class:** source_inconsistency (workbook).

C12's rows 42 and 47 have the same title and rate and do not overlap: Jul 23 has 4 h; Jul 27 has 8 h. E-3 refused the duplicate title/period contract with `يوجد عقد آخر لنفس الشخص على نفس الموقع والقسم والمسمى في نفس الفترة`. The refusal is a reasonable duplicate guard, not a product finding. C12 therefore keeps one contract. Its Jul 27 evening segment remains on that contract under the accepted `C12 single contract (input)` T-7 resolution. Read-back: 12 h × 1.125 = 13.50 JOD basic; allowance 25 × 2/26 = 1.9230 JOD (1.92 at 2 dp), instead of treating the two workbook row amounts as two payslips. [Probe](data/c12-same-post-probe.json) · [resolution](data/stage3-cemo-c12-mismatch-resolution.json) · [payslip](system/payslips.json).

## F-04 — C02 absence and C06 cross-contract hours need source input

**Class:** our input; not a product claim.

C02's Jul-02 successor has 144 h against a 200 h roster; the predecessor retains Jul 1's 8 h. The logical actual is 152 h against 208 h expected. The workbook contains no leave/absence reason, so the queue item is left open. C06 Jul 1 combines P 2 h with S 16 h, totaling 18 h over the person-day's 16 h threshold. No reason or override is present, so that item is also left open. [Queue classification](data/stage3-queue-classification.csv) · [C02 attendance](system/attendance.json) · [source hours](calc/expected.json).

## F-05 — Jordan-2026 tax remains a workaround

**Class:** environment/workaround.

The tax bracket table was seeded as an explicitly unconfirmed Jordan-2026 workaround. C07 has a combined taxable base of 917.9998 JOD. Person-level annualization yields `max(0, 917.9998 × 12 − 9,000) = 2,015.9976`; at 5%, annual tax is 100.79988 and monthly tax is 8.39999, persisted as 8.3999 on the primary slip. Attempt 1's 1.40 was based on the earlier C07 amount before the missing Friday work was recovered. This is not a statutory tax result. [Tax trace](sql/1791890239818-stage3-cemo-c07-primary-income-tax-trace.txt) · [brackets](data/workaround-tax-brackets.json).

## F-06 — Advance deductions use primary slips; source-contract split needs an owner ruling

**Class:** owner_ruling_needed.

Five scheduled installments posted in the single P-2 run. C01's 100 JOD is on its primary slip. C06's total 150 JOD (old 100 + current 50) and C07's total 400 JOD (old 100 + current 300) are also on primary slips. In the workbook the latter current amounts are associated with second contracts (C06 50, C07 old instalment 100); the person-level amount is correct but the per-contract allocation differs. The accepted ADV convention did not decide whether a slip should follow person or originating contract. No product defect is claimed; ask the owner before changing this mapping. [Instalment schedule and slip lines](system/payslips.json) · [comparison](compare/comparison.md).

## F-07 — C06 negative primary net does not reproduce a person-level halt

**Class:** observation · **G-58 withdrawn.**

C06's logical P net is −25.50 JOD after 21.75 SS and 150 advance recovery; logical S net is 371.4999. The person aggregate, including Jul-1 predecessor slips, is 345.9999 JOD (346 at 2 dp). INV-12/BR-9e evaluates each person's summed net last; the person is positive and no halt is expected. The primary slip is a useful observation, but delta 2's proposed negative-net defect was based on the wrong evaluation grain. No close/settlement/payment ran, so any payment row is unverified. [P-2 read-back](data/stage3-cemo-p2-run.json) · [payslips](system/payslips.json).

## Existing checks and comparison differences

- **G-48 not reproduced:** five SS assessments use each person's registered 290 JOD wage and 21.75 JOD employee share, once per person on the primary slip; the stored warning is `pot_below_actual`. [SS read-back](system/payslips.json).
- **G-49 not tested:** attempt 2 was limited to one P-2 invocation; there was no recompute. [Run record](data/stage3-cemo-p2-run.json).
- **G-54 not implicated:** hourly OT and rest-day multipliers are expressible at 1.0000; this cohort has no flat JOD/hour rest-rate requirement. [Rule read-back](data/stage1-site-rules.json).
- Basic/OT/Friday money differences are source category allocation differences where the system matches the written per-contract rules. Fraction-derived allowance differences below one cent are marked uncertain/synthetic precision, not a product claim. All line-by-line comparison classifications and top amounts are in [comparison](compare/comparison.md).

## Gap references

Existing: G-23 stale queue evidence (recurred), G-48 not reproduced, G-49 not exercised, G-54 not implicated. G-57 is re-scoped as the missing UI input for `device_work_code`; engine attribution succeeds by step 1 with the API workaround. G-58 is withdrawn. No new G-id is proposed; `qa/coverage/GAPS.md` was not edited.
