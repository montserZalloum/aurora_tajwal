# Comparison — Cementra Other July 2026

Readbacks are from the immutable `tajwal_qa_cemo_202607_snap_computed` snapshot after one completed audit run. The inputs under `data/stage2-cemo-*-per-contract.json` are run-local views only; no REF-owned calculator or comparator was changed. An initial join used internal salary-row aliases against REF `Cxx:P/S` aliases and produced empty system buckets; the aliases were normalized by salary row, then `compare_hours.py` was rerun. This was a harness input correction.

## Coverage of compared rows

- `compare_payslips.py`: **per-contract 236 match / 68 differ out of 304 contract-line comparisons** against workbook values; person aggregate view **172 match / 52 differ out of 224 rows**. Status is workbook-oriented; a `differs` row may still match the independent written-rule amount.
- `compare_hours.py` per contract: **589 contract-days × 4 classes**. Basic, overtime and public-holiday classes match the per-contract written-rule oracle for all 589 dates. Rest-day class matches for 567/589; the remaining **22 rows are 176 h** blocked by unresolved or misattributed contract attribution.
- The secondary person/day view is not the grading view for this world: FR-EMP-16 combines contracts at a person-day boundary, while the accepted setup gives each concurrent contract its own rate and classification. Per-contract output is used for the verdict.
- Row-level adjudications are preserved in [money line classifications](../data/stage2-money-line-classifications.csv), [per-contract hour classifications](../data/stage2-hours-per-contract-classifications.csv), and [person/day diagnostic classifications](../data/stage2-hours-person-view-classifications.csv). The money ledger classifies all 304 contract/category rows: 231 verified, 23 source inconsistency, 24 product roll-ups/lines, and 26 owner-ruling or precision rows. The per-contract hour ledger classifies all 2,356 cells: 2,334 verified and 22 product. The secondary person/day ledger classifies all 1,736 cells: 1,581 verified, 144 source inconsistency and 11 product.

## Differences by class

### Product

- **K-007, proposed G-57:** the 22 missing Friday rows are C01 P/S (Jul 3, 10, 17, 24, 31), C06 P/S (Jul 31), and C07 P/S (Jul 3, 10, 17, 24, 31). The expected missing rest-day line amounts at ×1.0 are C01:P 45 JOD, C01:S 45, C06:P 9, C06:S 9, C07:P 90, C07:S 50 — **248 JOD total**. These are not payroll rule-rate differences: T-7 cannot split a person-day across contracts, and the source-matching items remain open.
- **Proposed G-58:** C06 primary payslip `01M4TANJ89D3PPFS82PAAW6ZH4` has gross 137.25, deductions 171.75 (SS 21.75 + advance repayment 150.00), and net **−34.50**, `status=computed`, `halt_reason=null`. P-2 completed sequence 1 with no halt even though the preflight policy text says a negative-net slip is withheld and is never computed below zero. Read-only SQL evidence is embedded in `system/payslips.json` and the computed snapshot readback.
- **Existing G-23:** 12 July `roster_mismatch` items still carry `actual_seconds=0` after the full import gave those same contracts attendance. They were created during the 08:47 two-person import; the full import ran later at 09:02. No payroll amount used those stale queue counters.

### Source inconsistency

The workbook's category split often labels hours that the accepted written rule classifies as OT or Friday work. The system matches the written rule in those rows. Examples: C02:P basic 153 vs workbook basic 171, with OT 18 vs workbook 0; C04:P basic 234 vs workbook 396, with OT 153 vs workbook 0; C11:P basic 234 vs workbook 360, with OT 126 vs workbook 0. C03:S and C13:P similarly move workbook basic into the Friday line. Preserve the workbook values as source facts; do not call those system differences defects.

C12 is the accepted one-contract source inconsistency: salary rows 42 and 47 have the same title/rate and non-overlapping dates. P-2 produced 12 h × 1.125 = **13.50 JOD basic** on C12:P, plus allowance 1.9230 JOD (2 dp: 1.92), not two 0.96 JOD slips.

### Owner ruling / precision

- All advance instalments posted to the person's **primary contract slip**. C01: 100 JOD; C06: 50 current + 100 old = 150; C07: 300 current + 100 old = 400. The person-level schedules are consistent with ADV. Confirm whether the client wants contract-level allocation across P/S; the current convention identifies a person, not a contract. Existing **G-49** recompute behavior was not retested because this run was capped at one P-2 call.
- The Jordan-2026 tax brackets were explicitly loaded as a WORKAROUND. C07:P has 1.40 JOD tax vs 0 in the workbook. This is a workaround difference, not a product claim.
- General allowance amounts use exact `positive-basic-worked-days ÷ 26` before the four-decimal payslip amount is stored. The qualifying-day counts match the reference for all allowance-bearing contracts: C01 P/S 26; C03 P 26 and S 3; C06 S 26; C07 P/S 26; C08 S 10; C12 P 2; C13 P 1; C14 P 2. Friday-only dates do **not** count: e.g. C03:S has 3 basic-work dates and 4 Friday-work dates but allowance 2.8846 (=25×3/26); C13:P has 1 basic-work date and allowance 0.9615. The line `quantity` field displays truncated ratios (0.11, 0.38, 0.07, 0.03), while its amount uses the full fraction. Amounts round to the same 2 dp as the oracle; confirm the intended quantity display precision.
- Allowance line values are stored at 4 dp: C03:S 2.8846, C08:S 9.6153, C12:P 1.9230, C13:P 0.9615, C14:P 1.9230. Differences from repeating-decimal formulas are below 0.0001 JOD and do not change the 2 dp amount.

### SS and other existing gaps

Five per-person assessments each used the registered 290 JOD pot, employee share 21.75 and employer share 41.325; each assessment is linked once to a primary slip. All five warnings say `pot_below_actual`. This **does not reproduce G-48**: the system used registered wages and emitted warnings. Others were not enrolled under SS-LIST. G-54 was not implicated because the CEMO site rule expressed hourly OT/rest multipliers at 1.0. No second payroll run means G-49 is untested here; the 5 July instalments first posted to sequence-1 completed-run lines.
