# Coverage index

One row per client-month. Update the row in the same commit as the run.
Status: NOT STARTED → IN PROGRESS → DONE (a REPORT exists) → RETESTED (after fixes).
Verdicts are per case: COVERED / PARTIAL / GAP / NOT_EXERCISED.

| Month | Client | Workbook (`docs/files-sent-from-them/`) | People | Punches | Status | Latest run | COV / PART / GAP / N-E | New K-ids | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 2026-07 | [phosphate](2026-07/phosphate/source.md) | `Phosphate_Salary_7_2026.xlsx` | 40 | **REAL** (`Transaction_July_2026.xlsx`) | DONE, rerun prepared | [run-01](2026-07/phosphate/runs/2026-10-04-run-01/REPORT.md) | 12 / 9 / 4 / 1 | K-001…K-028 | Retests: [fix-retest-01](2026-07/phosphate/runs/2026-10-06-fix-retest-01/REPORT.md), [oc-s2](2026-07/phosphate/runs/2026-10-07-oc-s2/REPORT.md). Rerun prepared: [run-02-prep](2026-07/phosphate/runs/2026-10-10-run-02-prep/PREP.md) (GO from snapshot `tajwal_qa_phos_run02_setup`). E20 reproduction still at `qa/phosphate-coverage-runs/2026-10-09-e20-july/` (untracked, unreviewed). |
| 2026-07 | [amco](2026-07/amco/source.md) | `AMCO Housekeeping 7-2026.xlsx` (+ `.pdf`) | 51 | SYNTHETIC | DONE | [run-01](2026-07/amco/runs/2026-10-11-run-01/REPORT.md) | 4 / 4 / 0 / 2 (+6 device N-E) | K-029…K-036 | Hours-only invoice sheet: payroll hours 100 % (8,655.5 / 2,071 / 1,759); billing short by the 42 July 1 records (G-43). Money is CONVENTION (no rates in the workbook, G-45). New gaps G-40…G-47; open rulings G-42 (Friday paid as public holiday ×1.5), G-46, G-47. |
| 2026-07 | [tadamon](2026-07/tadamon/source.md) | `Tadamon_Salary 7 2026.xlsx` | 36 | SYNTHETIC | DONE | [run-01](2026-07/tadamon/runs/2026-10-12-run-01/REPORT.md) | 8 / 6 / 1 / 15 (incl. 6 device + 4 workbook-only N-E) | K-037…K-044 | Payroll only (no billing evidence). Hours 1,116/1,116 person-days exact; basic pay exact for all 36. Attempt 1 halted on our input (BR-6a rest proration; Tadamon = `rest_proration none`); r2 computed 36/36 after SS bounds entered on P-8. Product: G-48 SS on earned pay not registered wage, G-49 advance recovery lost on recompute (500 JOD). G-50 seed (no SS bound), G-51 client inputs, rulings G-52 (manual OT 162 JOD), G-53 (T18 BB rest). |
| 2026-07 | [jpmc-shadeeh](2026-07/jpmc-shadeeh/source.md) | `JPMC & Shadeeh Salary_7_2026.xlsx` | 27 | SYNTHETIC | DONE | [run-01](2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/REPORT.md) | 6 / 10 / 0 / 11 (incl. 6 device N-E) | K-045, K-046 | Payroll only (no billing evidence). 18 daily-wage (14 JOD/8 h, OT 1 JOD/h) + 9 monthly; two sites (الأبيض / الشيدية) = two P-2 runs. Hours 3,348/3,348 cells exact. Product: G-55 BR-6a weekly paid rest (worked counts accepted rest work, available doesn't; Fridays), G-49 widened (recompute of a COMPLETED run loses 995 JOD of advances), G-54 no flat JOD/h rest rate on A-10, G-23 stale seconds on `roster_mismatch`. G-48 not reproduced. Inputs/rulings G-56. |
| 2026-07 | [cementra-other](2026-07/cementra-other/source.md) | `Cementra Other Salary_7_2026.xlsx` | 14 (20 SALARY rows) | SYNTHETIC | DONE | [run-01](2026-07/cementra-other/runs/2026-10-13-run-01/REPORT.md) | 5 / 4 / 0 / 6 (incl. 6 device + 4 workbook-only N-E) | K-047…K-054 (K-050 withdrawn) | Payroll only. 14 people on 19 contracts: the «1» twin rows are concurrent second contracts (double shift, K-007), C12's duplicate row refused as a second contract (correct). Personal hourly daily wage, OT/Friday ×1.0. Attempt 1: Friday double-shift segments unattributed (248 JOD) because no screen sets a contract's device work code (G-62); attempt 2 with the code set through the API (labelled): hours 589/589 contract-days, person gross = workbook for all 14, net equal except the tax workaround (C07 8.40). G-58 allowance 4-dp rounding per contract version (0.01 on a mid-month split). Inputs/rulings G-59. |
| 2026-05 | [cementra](2026-05/cementra/source.md) | `Cementra Salary_5_2026.xlsx` | ~61 | SYNTHETIC | NOT STARTED | — | — | — | 16-hour days (double shifts) common. |
| 2026-05 | [cementra-other](2026-05/cementra-other/source.md) | `Cementra Other Salary_5_2026.xlsx` | ~12 | SYNTHETIC | NOT STARTED | — | — | — | |
| 2026-05 | [gas](2026-05/gas/source.md) | `GAS_Salary_5_2026.xlsx` | ~17 | SYNTHETIC | NOT STARTED | — | — | — | |
| 2026-05 | [golden](2026-05/golden/source.md) | `Golden Salry_5_2026.xlsx` | ~14 | SYNTHETIC | NOT STARTED | — | — | — | Separate `Annual`, `SICK`, `الخصمات` sheets. |
| 2026-05 | [maint](2026-05/maint/source.md) | `Maint_Salary_5_2026.xlsx` | ~42 | SYNTHETIC | NOT STARTED | — | — | — | Extra sheet `May 2026 MHD Maint. MP (2)`. Earlier lifecycle runs used Maint May (`qa/full-lifecycle-runs/`). |
| 2026-04_05 | [shutdown](2026-04_05/shutdown/source.md) | `Shutdown Salray 4_5 2026.xlsx` | ~456 | SYNTHETIC | NOT STARTED | — | — | — | Shutdown project spanning April–May; different layout (`DATA`, `المباشرات`, `All (Salary)`, two advance sheets). Largest file. |

People counts marked ~ are rows in the attendance sheet, not yet reconciled with the salary sheet.

## Other source files

- `FILO_20260815-101013.xls` — a real first-in/last-out export, ITI Contractors – MH Maintenance,
  14–15 Aug 2026 only. Matches no salary month; usable only to test the FILO import path.
- `roster (1).xlsx` — a roster sheet (11 rows); same shape as Phosphate's `Roster` sheet.
- `old hr system.docx` — the client's previous system description.

## Totals

11 client-months · 5 done (Phosphate REAL; AMCO, Tadamon, JPMC & Shadeeh, Cementra Other July SYNTHETIC) · 6 not started (SYNTHETIC punches).
Gaps (13 Oct): 59. Phosphate 39 (18 fixed and verified, 7 fixed not yet re-verified, 4 open, 5 owner rulings, 5 client inputs); AMCO added 8 (G-40…G-47: 1 product, 1 product to confirm, 2 missing features, 3 owner rulings, 1 client input) and affects G-28, G-29; Tadamon (12 Oct) added 6 (G-48…G-53: 2 product, 1 seed-data, 1 client input, 2 owner rulings) and affects G-01, G-28; JPMC & Shadeeh (12 Oct) added 3 (G-54…G-56: 1 missing feature, 1 product, 1 client input/rulings) and affects G-01, G-23 (seen on `roster_mismatch`), G-28, G-49 (widened to completed-run recompute), G-50. See [GAPS.md](GAPS.md). Situations: see [CASE-CATALOGUE.md](CASE-CATALOGUE.md). Cementra Other July (13 Oct) added 3 (G-58, G-59, G-62: 1 missing feature, 1 product, 1 client input/rulings; G-60, G-61 from the G-58/G-59 follow-up) and affects G-23, G-28, G-50.
