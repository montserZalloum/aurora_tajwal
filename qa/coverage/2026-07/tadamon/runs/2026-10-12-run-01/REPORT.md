# Tadamon July 2026 — TAD-UI r2 report

**P-2 result:** r2 sequence 1 (`01M4QRMN4MYQPWMZ4RHWBJ6BRW`) halted with nine BR-9d halts because our setup had no effective July wage-bound row. Delta 4 entered the authorized 2026 bound through P-8, then ran exactly one normal July recompute: sequence 2, `01M4QVA3HPKPEMS236GM2RNEMD`, status `completed`, 36 slips and zero halts. The first run remains history; the final result is sequence 2. No close or payment action occurred. Attempt 1 is retained in [`compare/comparison-attempt1.md`](compare/comparison-attempt1.md).

## Scope and stack

- Client «شركة مناجم الفوسفات الأردنية»; site and department «تضامن». Payroll only: no sale rate or price list appears in the source, so there is no work package, A-4 price list, B-1 or invoice.
- Database `tajwal_qa_tadamon_202607_r2`, API 3570, app 4743; cloned from `_snap_world` before import; branch HEAD `0286b361`. Live API-session verification returned the r2 database before UI actions.
- R2 imported 2,010/2,010 rows (1,896 inserted, 114 already present; 948 punch pairs). All 31 July sheets completed four owned approval stages; 1,116/1,116 person-days were prepared.
- Snapshots: [`_r2_snap_imported`](snapshots/tajwal_qa_tadamon_202607_r2_snap_imported.json), [`_r2_snap_sheets_approved`](snapshots/tajwal_qa_tadamon_202607_r2_snap_sheets_approved.json), [`_r2_snap_computed`](snapshots/tajwal_qa_tadamon_202607_r2_snap_computed.json), and final [`_r2_snap_final`](snapshots/tajwal_qa_tadamon_202607_r2_snap_final.json). The final P-2 readback has 36 people/contracts, 2,010 punches, 1,005 classified attendance records, 36 sequence-2 payslips, 90 sequence-2 lines, one effective SS bound, four posted advances and six tax brackets; the database retains both audit runs.
- The stack was restarted on r2 for delta 4, then stopped by `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/snapshot-stage-r2.sh final`; ports 3570 and 4743 are clear. No commit was made.

## Rules, hire dates and advances

1. **Pay-rule correction (site scope only):** `rest_proration` changed from inherited enabled / 8 nominal hours to disabled / `none`; the site `all_or_prorate` rule uses `threshold_source=pattern`; holiday allowance changed from enabled to disabled. Classification remains roster-based with no July holiday weekdays; the 1.25 OT multiplier remains unchanged. Completeness, dry run, activation preview and activation completed before import. No system rule set was edited. The 35 attempt-1 `roster_exceeds_nominal` halts are reclassified as our input error. OR-02 remains only for T18's rest-pay question. Evidence: [`stage1-r2-site-rules.json`](data/stage1-r2-site-rules.json).
2. **Hire-date CONVENTION:** at the user's authorization, U-133/HR set `2026-01-01` through E-2 `e2.setHireDate` for T03, T07, T09 and T36 only. The reason was `QA placeholder — hire date is a client input (Tadamon July 2026 coverage)`. Each action returned HTTP 200 and each date read back as `2026-01-01`; this is labelled and is not client-confirmed. Other employees retain the separate contract-start placeholder; actual dates remain client inputs. Evidence: [`stage1-r2-e2-hire-dates.json`](data/stage1-r2-e2-hire-dates.json).
3. **E-9 advances:** U-133 created the plans; U-104 independently verified, reconciled and posted the batch. Principals and July installment lines: T03 300/50, T07 600/100, T09 750/100, T36 1,500/250 JOD. Principal is July recovery plus scheduled Aug–Dec amounts; each plan has six July–December installments. All ten QA-derived batch controls matched. The final P-2 DB readback shows all four plans still `posted`, July installments still `scheduled`, and no `advance_recovery` payslip lines; the expected recoveries are missing from P-2. This is reported as a product finding, not an input error. Synthetic voucher IDs and the default bank channel remain labelled. Evidence: [`stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json), [`stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json).
4. **Other rulings:** manual OT amounts T02 25 / T20 25 / T26 87 / T28 25 JOD were not entered (OR-01). Blank BJ means not enrolled and zero SS; SS thresholds were compared, not set by hand. Jordan-2026 tax brackets were loaded as the labelled G-28 workaround before P-2. The daily-sheet approval chain used owning roles. T-7 zero-row/rail-37 was a harness interpretation and `readQueueOverview` was fixed. Of the 34 July roster mismatches, 14 T rows, 19 TT rows and T18's BB row cleared after full import; T13 remains open with source-backed zero punches. The 36 September rows have no September attendance and remain out of July scope.

## Comparison summary

- The final run compared 504 payslip alias/category rows: 398 match, 34 differ, 36 tax rows have no workbook amount, and 36 remaining-balance rows are not represented by payslip lines.
- Difference rows by class: 20 `product` (four advance recoveries, eight SS amounts, and eight derivative net rows), 12 `owner_ruling_needed` (four manual OT amounts reflected in overtime/gross/net), and two mixed `product + source_inconsistency` net rows (T24/T36). No remaining difference is solely input, environment, harness, or uncertain (synthetic times). The full 34-row classification is in [`compare/comparison.md`](compare/comparison.md).
- **SS wage base — product, proposed G-48:** all nine BJ-enrolled aliases have 26 assessment days. That exceeds the workbook's 14-day formula threshold and BR-9a's first-month 16-day threshold, so threshold differences do not explain the money deltas. The DB readback retains each BJ wage on the person row, while `ss_assessment.pot` equals earned pay; e.g. T09 BJ 300 / assessed pot 650 / SS line 48.75 JOD vs expected 22.50. Eight of nine SS rows differ; T27 matches. T33–T36 remain unenrolled with blank BJ and zero SS, matching the convention. K-017's 8-day formulas apply to those blank-BJ rows; K-027's day-30 formula range was observed but does not change the 26-day count in this cohort.
- **Opening-balance repayments — product, G-49 (orchestrator-verified on `_r2_snap_final`):** the four July instalments were bound (`advance_installment.posted_payslip_line_id`) to `advance_repayment` lines of the FIRST, halted run `01M4QRMN4MYQPWMZ4RHWBJ6BRW` — including T09, whose slip in that run was itself halted. The completed recompute `01M4QVA3HPKPEMS236GM2RNEMD` then skips them as already posted, so 500 JOD of July recoveries is lost on recompute (wrong money). Lane wording that the instalments stayed «scheduled» was wrong.
- **`owner_ruling_needed`:** T02 25, T20 25, T26 87 and T28 25 JOD of manual OT remain unentered under OR-01 (JOD 162 total). Their gross/net differences trace to those same amounts.
- **`source_inconsistency`:** the workbook contains no income-tax amounts. The labelled Jordan-2026 workaround produced T24 34.1666, T29 7.50 and T36 12.50 JOD; all 36 tax rows are `no_workbook_amount`. T24 and T36 net differences combine tax and SS/advance product components. T29's net matches even though its SS line is 7.50 JOD below the workbook because the 7.50 JOD tax line offsets it.
- Payroll hours match for 1,116/1,116 person-days in regular, OT and OT-holiday classes. Billing regular's 1,005 missing rows are `environment`/out of scope under the payroll-only convention; no client billing setup or invoice was created. Synthetic clock placement caused no payroll-hour difference.

## Case verdicts

`COV` = covered by r2 evidence; `PART` = partially observed or blocked by an unresolved input/owner ruling; `GAP` = expected behavior not met; `N-E` = not exercised/not observable. Evidence paths are relative to this run folder.

| Case | Verdict | Class | Evidence / disposition |
|---|---|---|---|
| K-001 | COV | input | [hours comparison](compare/hours/comparison.md); [attendance](system/attendance.json); [punch convention](../../punches/README.md) |
| K-009 | COV | input | [T13 roster readback](data/stage1-r2-t7-roster-deviation-readback.json); [case](../../reference/cases.md) |
| K-015 | GAP | product | [posted E-9 plans and schedules](data/stage1-r2-e9-advances.json); [final P-2 DB readback: zero recovery lines](data/stage1-r2-ss-assessment-and-bounds-final.json); [comparison](compare/comparison.md) |
| K-017 | PART | product | [final SS assessment and bounds DB readback](data/stage1-r2-ss-assessment-and-bounds-final.json); blank-BJ T33–T36 remain unenrolled with zero SS per convention | Orchestrator review: G-48: pot = earned pay, not person.ss_registered_wage (PRD §1820); 8 of 9 SS lines wrong; no pot_warning (PRD §1842). |
| K-018 | PART | environment | [world setup](data/world-setup-readback.json); channels are configured, but the stop point excludes close/payment |
| K-023 | COV | input | [payslips](system/payslips.json); T13 basic and net are zero |
| K-027 | N-E | workbook-only | [final SS assessment and bounds DB readback](data/stage1-r2-ss-assessment-and-bounds-final.json); workbook day-30 formula and system 26-day assessments are compared; all nine exceed both relevant thresholds | Orchestrator review: workbook quirk (day-30 count range); all nine exceed every threshold, so not exercised. |
| K-028 | PART | product | [final E-9 schedule and P-2 readback](data/stage1-r2-ss-assessment-and-bounds-final.json); all six installments persist, but P-2 leaves July scheduled and balance is not represented by payslip lines |
| K-032 | PART | client-input | [needs register](needs-register.md); actual dates for T08, T18, T32–T35 remain unconfirmed; the four advance-only placeholders do not cover these aliases |
| K-033 | COV | input | [T13 payslip and attendance](system/payslips.json); [attendance readback](system/attendance.json) |
| K-035 | COV | input | [world setup](data/world-setup-readback.json); normalized department and trimmed job titles |
| K-037 | N-E | workbook-only | [roster deviation readback](data/stage1-r2-t7-roster-deviation-readback.json); 34 July rows cleared; T13 remains source-backed | Orchestrator review: SITE vs SALARY roster conflict is workbook-internal; the run used the SALARY roster (CONVENTION). |
| K-038 | PART | owner_ruling_needed | [comparison](compare/comparison.md); OR-01 amounts remain unentered |
| K-039 | COV | input | [final SS readback](data/stage1-r2-ss-assessment-and-bounds-final.json); blank BJ is unenrolled, with zero SS |
| K-040 | N-E | workbook-only | [REF self-check](../../reference/self-check.json); 112 wrong-person formula links retained as source evidence | Orchestrator review: wrong-person formula links are workbook-internal; all July targets are zero. |
| K-041 | COV | input | [E-3 options](data/stage1-r2-e3-contract-options.json); `شهري` selected as labelled convention |
| K-042 | COV | input | [world setup](data/world-setup-readback.json); T06 keeps 9 and T27 has a labelled QA number |
| K-043 | N-E | workbook-only | [comparison](compare/comparison.md); July BH values are zero, so no current amount effect | Orchestrator review: annual pay omitted from gross is a workbook defect; July BH is zero. |
| K-044 | PART | owner_ruling_needed | [site rules](data/stage1-r2-site-rules.json); `rest_proration=none`; OR-02 remains for T18 only |
| K-201 | N-E | environment | [case source](../../reference/cases.md); July 2026 has no public holiday |
| K-202 | N-E | input | [expected check](calc/expected.json); no nonzero allowance source rows | Orchestrator review: every allowance source is zero — nothing exercised. |
| K-101 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-102 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-103 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-104 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-105 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-106 | N-E | environment | [synthetic punch scope](../../punches/README.md); device-only behavior absent |
| K-014 | N-E | input | [case source](../../reference/cases.md); no July advance grant exists |
| K-019 | N-E | environment | [case source](../../reference/cases.md); no fingerprint/device export is supplied |
| K-020 | N-E | source_inconsistency | [case source](../../reference/cases.md); attendance type is blank and Friday AU is zero |

**Verdict counts (recounted from this table and `coverage-matrix.csv`): 8 COV, 6 PART, 1 GAP, 15 N-E — after orchestrator review (was 14/5/1/10; K-017 → PART, K-027/K-037/K-040/K-043/K-202 → N-E) (30 total).**

## Actions, smokes and gaps

- Added shared action `tools/e2e/actions/p8.ts` (`p8.setWageBound`), exported it from `actions/index.ts`, registered `p8-wage-bounds` in `smoke.ts`, added `smoke-p8.ts`, and documented the contract in `tools/e2e/ACTIONS.md`. The disposable-clone smoke passed 1/1 on build `0286b361`; it verified HTTP 200, the P-8 list response and a read-only DB row. Evidence: [`smoke-results.md`](smoke-results.md), [`stage1-r2-p8-wage-bound-smoke.json`](data/stage1-r2-p8-wage-bound-smoke.json). The direct r2 list readback was empty because U-152 had no active legal-entity `data_scope`; the write and SQL readback persisted. This is an environment scope issue, not a product finding.
- Shared comparator: `qa/coverage/tools/compare_payslips.py` handles salary-family expected/payslip JSON. `compare_hours.py` behavior is unchanged. The final shared money and hours outputs are linked in [`compare/comparison.md`](compare/comparison.md).
- Existing G-IDs referenced: G-01 (E-9 opening-balance posting path fixed), G-28 (tax seed workaround), G-40 (A-10 scalar-array behavior), and G-45 (client-input precedent). Filed **G-48** for P-2 assessing SS against earned-pay pot instead of saved registered wage, and **G-49** for P-2 omitting a posted E-9 July installment. `GAPS.md`, `COVERAGE` and `CASE-CATALOGUE` were not edited.
- Verdicts were recounted against all 30 cases: 8 COV, 6 PART, 1 GAP, 15 N-E. Evidence: [`coverage-matrix.csv`](coverage-matrix.csv).
- Final lane metrics: [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json).
- Delta 4 created the r2 final snapshot and disposable P-8 smoke clone; the clone was dropped after the smoke. Retained r2 DBs: `tajwal_qa_tadamon_202607_r2`, `tajwal_qa_tadamon_202607_r2_snap_imported`, `tajwal_qa_tadamon_202607_r2_snap_sheets_approved`, `tajwal_qa_tadamon_202607_r2_snap_computed`, and `tajwal_qa_tadamon_202607_r2_snap_final`. The disposable clone `tajwal_qa_tadamon_202607_r2_snap_smoke_p8` was created for the smoke and dropped after it passed. Attempt-1 DBs were not changed. No commit was made.
