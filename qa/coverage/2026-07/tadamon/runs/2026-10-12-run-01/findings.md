# Tadamon July 2026 — r2 findings

## Findings

### F-01 — Attempt-1 roster halts came from our site-rule input

**Class:** input. The 35 attempt-1 `roster_exceeds_nominal` halts occurred because the site inherited enabled BR-6a rest proration with an 8-hour nominal day. Tadamon's unit specifies `rest_proration=none`; PD-432 / PRD §4.3 uses `all_or_prorate` with the employee pattern as the required-hours threshold. R2 corrected the site-only profile before import. OR-02 remains only for T18's rest-pay question. The historical attempt-1 comparison remains [`comparison-attempt1.md`](compare/comparison-attempt1.md); no attempt-1 recompute was made. R2's P-2 did not reproduce the roster halts.

### F-02 — E-2 hire-date placeholders and E-9 advances were completed

**Class:** input / labelled CONVENTION. At the user's authorization, U-133 used E-2 `e2.setHireDate` to set `2026-01-01` for T03, T07, T09 and T36 only, with reason `QA placeholder — hire date is a client input (Tadamon July 2026 coverage)`. All four actions returned HTTP 200 and the dates read back correctly. The placeholder is not client-confirmed and does not replace missing actual dates for K-032 aliases. U-104 verified and posted the four E-9 advance plans and reconciled all ten controls. Principal = July recovery + Aug–Dec scheduled recoveries; July installments are 50/100/100/250 JOD. See [`stage1-r2-e2-hire-dates.json`](data/stage1-r2-e2-hire-dates.json) and [`stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json).

### F-03 — The T-7 zero-row observation was a harness interpretation

**Class:** harness, fixed. The initial no-kind response carries the rail; the UI then selects its first kind for the list request. The site-filter request was `kind=unpaired_punch`, so 0 rows/total correctly coexisted with 37 `roster_mismatch` rows on the all-kind rail. `readQueueOverview` now returns the actual rows and total and exposes `requestKind`. The retest passed; no T-7 product finding remains. Evidence: [`stage1-r2-t7-queue-overview-retake.json`](data/stage1-r2-t7-queue-overview-retake.json) and [`smoke-results.md`](smoke-results.md).

### F-04 — The 34 resolved July roster mismatches were partial-import states

**Class:** input/setup sequence. One r2 readback shows 14 T-pattern rows, 19 TT rows and T18's BB row as `condition_cleared` after the full import. Their earlier evidence was zero actual seconds during the two-person format check. Current punches, shifts and patterns match. T13 is the only open July mismatch: source-backed zero punches against the 310-hour TT pattern. The 36 September mismatches have no September attendance and remain outside July scope. Evidence: [`stage1-r2-t7-roster-deviation-readback.json`](data/stage1-r2-t7-roster-deviation-readback.json).

### F-05 — Hire-date convention is limited to the four advance recipients

**Class:** client input. The source does not establish actual hire dates. The user authorized a labelled `2026-01-01` placeholder for T03/T07/T09/T36 so their older July advances could be posted; the E-2 reason explicitly says hire date is a client input. Actual dates remain missing for T08, T18 and T32–T35 in K-032. The general contract-start placeholder `2026-07-01` remains separate and is not treated as a real hire date. See [`needs-register.md`](needs-register.md).

### F-06 — Attempt-1 SS halts came from our missing bound setup

**Class:** input; corrected before final P-2. The first r2 P-2 run halted nine covered slips because no effective July `ss_wage_bound` existed. The user ruled this as our setup input and authorized the P-8 bound entry. Delta 4 set the bound before the single final recompute; sequence 2 completed 36/36 slips with no halts. The older missing-bound readback is retained as attempt-1 history. Evidence: [`stage1-r2-ss-assessment-and-bounds-readback.json`](data/stage1-r2-ss-assessment-and-bounds-readback.json), [`stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json), [`stage1-r2-p2-run.json`](data/stage1-r2-p2-run.json).

### F-07 — P-2 assessed SS on earned pay instead of the registered wage

**Class:** product; G-48 (orchestrator-verified: `ss_assessment.pot` = salary, e.g. T09 650 vs `person.ss_registered_wage` 300; `pot_warning = none`; PRD §1820/§1842). The P-8 bound is effective and the person records retain the nine SALARY BJ values, but final `ss_assessment.pot` matches earned pay rather than those registered wages. Eight of nine SS lines differ; T27 matches. All nine have 26 counted days, above both the workbook's 14-day condition and BR-9a's 16-day first-month requirement. Therefore the threshold contrast does not explain the amount differences. The final read-only DB artifact includes the bound, person enrollment/wage, assessment pot/shares and payslip lines. Evidence: [`stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json), [`system/payslips.json`](system/payslips.json), [`compare/comparison.md`](compare/comparison.md).

### F-08 — Posted E-9 July installments were absent from the final payslips

**Class:** product; G-49. **Orchestrator read-back:** the July instalments are posted to `advance_repayment` lines of the halted first run 01M4QRMN…, not left scheduled; the completed recompute skips them. Lane text below kept for history. The four plans were posted with the authorized principals and July installments (T03 300/50, T07 600/100, T09 750/100, T36 1,500/250 JOD). The final read-only DB readback still shows July installment rows as `scheduled`, while the completed P-2 slips contain no `advance_recovery` lines and recover zero for all four. The plans and batch controls are present, so this is not an input omission. Existing G-01 concerns the already-fixed E-9 post path; this is a separate P-2 calculation behavior. Evidence: [`stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json), [`stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json), [`system/payslips.json`](system/payslips.json).

### F-09 — Remaining r2 money differences are classified by cause

**Class:** mixed. The comparator reports 34 differing rows: 20 product rows (advance, SS and their derivative net rows), 12 `owner_ruling_needed` rows (the four unentered OR-01 manual OT amounts in overtime/gross/net), and two mixed product/source-inconsistency net rows (T24/T36). The workbook provides no income-tax amount; the labelled tax workaround therefore produces 36 `no_workbook_amount` statuses, not independent tax differences. T29's net matches because tax offsets its JOD 7.50 SS-line difference. All 1,116 payroll person-days match hours; billing regular is out of scope. Full row classification is in [`compare/comparison.md`](compare/comparison.md).

## Existing gap references and new gaps

- **G-01:** E-9 opening-balance post failure fixed by PD-695/696; this run posted the four plans successfully.
- **G-28:** tax-bracket seed gap; Jordan-2026 brackets were loaded as a labelled workaround.
- **G-40:** A-10 scalar-array handling remains an existing shared gap.
- **G-45:** precedent for client inputs such as pay, SS and employment dates.
- **Proposed G-48:** P-2 assessed SS on earned-pay pot despite the saved BJ registered wage and effective bound; seed-data/configuration is present.
- **Proposed G-49:** P-2 omitted due July installments on posted E-9 opening-balance plans.

`GAPS.md`, `COVERAGE` and `CASE-CATALOGUE` were not edited.
