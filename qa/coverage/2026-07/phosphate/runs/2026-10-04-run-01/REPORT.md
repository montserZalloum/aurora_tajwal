# Phosphate July 2026 — UI coverage run 01 — REPORT

**Dates:** 4–5 Oct 2026. **Scope:** 26 cases (C01–C26) from the client's July payroll workbook, 11 aliased employees (calc/ui-cohort.json), entered only through the UI with the owning roles.
**Run build:** worktree wt-phos @ 314f2517. **Stack:** DB tajwal_qa_phosphate, API 3500, app 4673.
**Final payroll:** run 01M46DQA3TNC2326GW1HYCKAND (payment version 4). **July:** closed through P-11.
**Post-run implementation:** issues/pf-integration at b3abd7b1. The live UI retest in qa/coverage/2026-07/phosphate/runs/2026-10-06-fix-retest-01/ is pending. No retest results are included here.
**Historical ruling source:** calc/owner-rulings-2026-10-05.md. Its quarter-hour default is superseded by PD-697.

## Summary

| Historical Run-01 verdict | Cases |
|---|---|
| **COVERED** — UI path works and money matches the reference or a rule applied | **12**: C01 C02 C03 C04 C05 C09 C13 C14 C17 C19 C23 C24 |
| **PARTIAL** — UI path works but part of the case is wrong, blocked or unexplained | **9**: C06 C07 C10 C11 C12 C18 C20 C21 C26 |
| **GAP** — not completed in the original run | **4**: C08 C15 C22 C25 |
| **NOT_EXERCISED** — setup missed a designed path | **1**: C16 |

The original run exercised setup, import, sheet approval, overtime authorisation, advances, payroll calculation, payslips and month close. Of 143 compared payslip lines, 99 matched the reference exactly. These are historical results; the 6 Oct implementation has not yet been verified in the live UI retest.

## Historical Phase D labels

The class labels and amounts below are the original comparison output: 143 line rows over 11 employees. The difference sums are absolute row differences and are not a reconciled product-impact total.

| Historical class | Rows | Σ |difference| JOD |
|---|---:|---:|
| match | 99 | — |
| owner_ruling | 6 | 111.27 |
| product | 11 | 2,724.41 |
| input | 3 | 2,451.94 |
| uncertain | 2 | 100.95 |
| derived (gross / deductions / net) | 22 | — |

**2,724.4141 JOD is unreconciled and overstated as a confirmed product-impact total.** It double-counts or mislabels accepted/setup/open effects. See the separated arithmetic below and OWNER-DISCUSSION.md.

## Reconciled money evidence

The comparison supports a **937.6030 JOD historical product-attributable subtotal** for the components that can be separated without resolving open items:

- F-01 opening-balance recovery: 400.0000 JOD.
- F-04 E18 basic: 30 h × (945.60 ÷ 204) = 139.0588 JOD; missing authorized overtime: 6.75 h × ((945.60 ÷ 204) × 1.25) = 39.1103 JOD.
- Missing pre-sign rest-day pay: E04 311.4339 JOD plus E12 48.0000 JOD under the decided ×1.0 daily-wage rule. The E12 workbook row is 72.0000 JOD, so 24.0000 JOD is the ×1.5-vs-×1.0 ruled difference.
- Arithmetic: 400.0000 + 139.0588 + 39.1103 + 311.4339 + 48.0000 = **937.6030 JOD**.

The subtotal excludes E18 rest-day pay: 181.1129 JOD against the workbook versus 220.1764 JOD under the written-rule calculation; this remains open. It also excludes E40 C22 basic pay of 1,131.0000 JOD pending client source approval for the 8 h × 31 attendance. E40's 84.8250 JOD SS line follows the no-qualifying-days rule in PD-673 and is not a separate defect. The F-03 returned-grid impact overlaps the rest-day evidence and is not added twice.

Other separable amounts:

- **F-11 / unexplained:** E04 38.0847 + E05 62.8627 + E12 28.0700 + E18 residual (272.3236 − 139.0588) 133.2648 = **262.2822 JOD**. Keep these amounts open pending source evidence.
- **Input / setup:** daily-rate entry error 2,378.0211 + empty A-7 leave tiers 271.7187 + missing C16 A-6 category 102.0000 = **2,751.7398 JOD**. C16 treatment remains OD-8.
- **E18 overtime row:** the old −17.5226 JOD total combines a 6.75 h F-04 shortfall (−39.1103 JOD) and the rate divergence on 21 h (+21.5877 JOD under PD-383/429); −39.1103 + 21.5877 = −17.5226, subject to displayed rounding.
- **Other non-rounding rule comparisons:** E12’s ×1.5 workbook versus ×1.0 rule is 24.0000 JOD; E18’s OT rate difference under PD-383/429 is +21.5877 JOD for 21 h. These absolute effects total 45.5877 JOD. C24’s −59.6250 JOD follows PD-673, but OD-7 business confirmation remains open.
- **Rounding:** the old 111.27 JOD owner_ruling absolute sum is not a current accepted divergence. PD-697 makes exact punch-derived duration the default; rounding-only differences should disappear on a rerun. Exact-second results are not available in Run-01. C24 separately followed PD-673 and remains COVERED; its −59.6250 JOD business confirmation is open as OD-7.

These components do not form a complete current-period total: the exact-duration rerun, live retest, E18 rest-day expectation, and identified client inputs remain open.

## Owner decisions recorded 6 Oct 2026

- **F-02:** client-final approval is immutable. The replacement is the T-2 department/day readiness gate before signing (PD-681–685) and client-final protection for attendance and recomputations (PD-701–705). No post-final correction or return.
- **F-03:** confirmed returned-state T-2 grid bug fixed under PD-684.
- **F-04:** site-wide badge mapping default, explicit device-specific override, device precedence, same-tier collisions held for human resolution (PD-686–688).
- **F-05:** approved leave is final. Empty A-7 schedule is refused and blocks P-5 approval; explicit 0% remains valid unpaid leave (PD-698).
- **F-07:** final payment run → P-2 Freeze → P-12 Settlement → P-10 Disbursement → P-11 Close; freeze is not month close (PD-689–691).
- **F-10 / N-6:** audited same-start-date correction while open; proposed or closed periods use the differences workflow (PD-692–694).
- **F-01:** MIG-OPENING-POST was missing on installations not seeded by the P-8 loader, causing a raw Error / HTTP 500. Posting is fixed and retry is atomic/idempotent (PD-695–696).
- **OD-6:** exact punch-derived seconds by default; rounding only as an explicit configuration (PD-697), superseding the 5 Oct ruling.

## Per-case verdicts (original Run-01)

| Case | Verdict | Difference / finding | Run-01 evidence / note |
|---|---|---|---|
| C01 shifts day crew | COVERED | Historical punch-vs-typed difference | E20 basic −1.75 h in the old run; quarter-hour default superseded by PD-697 |
| C02 night crew across midnight | COVERED | Historical punch-vs-typed difference | E39; two reversed spans corrected on T-6 |
| C03 rotating crew day/night blocks | COVERED | Historical punch-vs-typed difference | E25 +0.5 h in the old run |
| C04 crews A 168 / B 204 | COVERED | match | Required hours and rates match both crews |
| C05 6 h handover days | COVERED | F-11 | E18 5 Jul held 12 h vs 6 typed |
| C06 OT on a rostered day | PARTIAL | F-04;F-11; PD-383/429 | E18 paid 14.25 of 21 h; F-04 days affect this case |
| C07 double shift | PARTIAL | F-04;F-11;F-12 | E18 16 Jul +4.75 h, 26 Jul −6.25 h; F-04 affects the cohort hours and T-7 decision receipts are incomplete |
| C08 rest-day work | GAP (historical) | F-02;F-03 | Unresolved rows survived to signing. Readiness now belongs before final sign; no post-final correction |
| C09 shortfall | COVERED | Written rule | |
| C10 annual leave within balance | PARTIAL (historical) | F-05 setup/configuration | Empty A-7 schedule created a 0% snapshot |
| C11 annual leave beyond balance | PARTIAL (historical) | F-05 setup/configuration | Cap not observable with the 0% snapshot |
| C12 sick leave | PARTIAL (historical) | F-05 setup/configuration | Empty schedule created the 0% snapshot |
| C13 personal allowance | COVERED | match | 50; 485 |
| C14 advance + instalment | COVERED | match | 333.3333 |
| C15 older-advance recovery | GAP (historical) | F-01 | E-9 post returned 500 twice |
| C16 other deduction 102 | NOT_EXERCISED | F-09 input/setup; OD-8 open | A-6 category + P-7 path not exercised |
| C17 SS 7.5% | COVERED (provisional inputs) | Client hire dates | Four hire dates used the 30 Jun workaround; confirm actual dates |
| C18 cash payment | PARTIAL | F-07 | Settlement/payment file unreachable in the old build |
| C19 fingerprint vs sheet | COVERED | Historical rule application | Missing IN completed on T-6 |
| C20 monthly with Friday ratio | PARTIAL | F-11;F-02 | Basic identity correct; 27 Jul empty; attendance decisions belong before final sign |
| C21 يوميات fixed patterns T/F/KK | PARTIAL | F-10;F-11 | 1 Jul rate residue; E05 22 Jul and E12 3 Jul empty |
| C22 MM, no fingerprint | GAP (historical) | F-02; client source confirmation | 0 h in Run-01; confirm source attendance before a future final sign |
| C23 zero hours blank → net 0 | COVERED | match | Net 0 |
| C24 zero hours typed → SS → negative net | COVERED | PD-673; OD-7 open | System follows written rule: net 0 vs workbook −59.625 |
| C25 يوميات rest ×1.5 | GAP (historical, not exercised) | F-02; ×1.0 written rule | Resolve attendance before final sign; no post-final edit |
| C26 sick + annual same day | PARTIAL (historical) | F-05 setup/configuration | Conflict handling not observed with empty-tier snapshots |

Full matrix: coverage-matrix.csv. Line comparison: compare/comparison.md. Day-level hours: compare/attendance-days.md.

## Rulings and input errors

- Daily-wage rest-day work remains ×1.0 under the written rule. The workbook's E12/E16 amounts use ×1.5.
- The 5 Oct quarter-hour default is superseded by PD-697. Exact punch-derived seconds are default; a site/customer may explicitly configure a rounding policy.
- Income tax remains out of scope under R-INCOME-TAX; no tax lines were produced.
- Run-01 recorded seven input/setup errors, but the prior statement that five were caught before close did not enumerate them and is withdrawn. The run’s items were: monthly salary entered as daily rate; unauthorised OT initially acknowledged as unauthorised; E04 reversed spans accepted before correction; empty leave tiers; signing before attendance decisions; hire dates set to 1 Jul by convention; no A-6 settlement category. The former P-12-before-freeze attempt is explained by the old UI’s missing freeze action and is not presented as a user error.
- Payroll was recomputed four times (v1 halted on missing SS bounds, then v2 → v3 → v4). DB snapshots per stage are in snapshots/: setup, setup_done, attendance_imported, sheets_approved, payroll_computed, payroll_rerun, payroll_rerun_final, closed.

## What Run-01 did not verify

- Post-fix UI behavior for E-9, badge mapping, T-2 readiness and returned-grid edit rights, leave configuration guard, freeze/settlement/disbursement order, same-start rate correction, and exact-duration default. Live UI retest is pending.
- Settlement, payment file and cash-payment output in the original build.
- Leave balance cap / consumption and accepted C25 rest-day attendance.
- The cause of the F-11 typed-vs-punch differences.
- E18’s rest-day amount under the competing workbook and written-rule expectations.
- C16 BM treatment and P-7 carry-over to later payroll versions.
- Actual client hire dates and the C17 SS calculation from those dates.
- Billing, outside this run’s scope.

## Lane metrics

UI lane: gpt-6-luna / max, 1,207 min wall in 6 segments, 2,955 commands (407 failed), 89 shared actions used, 15 selector calls left in run scripts, 114 commands/case. Row added to qa/QA-PERFORMANCE-BENCHMARK.md.
