# Cementra Other May 2026 expected values

Build with:

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/calc/build_expected.py
```

`expected.json` follows the salary-family payslip schema consumed by `compare_payslips.py`. It contains per-contract rows and a person aggregate for O01–O10, per-day workbook and written-rule classifications, and workbook/system-by-written-rule lines with source cells. Inputs come only from the workbook reference, written requirements and the hand-reviewed corpus; no API, database or system payroll output is read.

## Reconciliation

| Measure | Value |
|---|---:|
| SALARY rows / people / contracts | 12 / 10 / 12 |
| Person-days / contract-hours | 310 / 2,314 h |
| Basic / OT hours | 1,912 / 402 h |
| Formula recomputations | 298/298 pass; 0 mismatches |
| Cross-sheet checks | 119/126 pass; 7 mismatches |
| Source inconsistencies | SI-002 through SI-008, seven records |
| Owner rulings | 18: 3 allowance, 4 SS, 9 advance, 1 tax, 1 payslip line split |

The seven cross-sheet mismatches are five `5_2026` summary metadata rows, the five daily-sheet ghosts as one population check, and the four unlisted 16-day SS cases as one default-rule check. Allowance exceptions, advance employee-number differences and the corpus twin interpretation are also recorded as SI items even though their formula or link check passes.

Workbook totals are gross **3,110.601766513056834 JOD**, deductions **565.25 JOD**, net **2,545.351766513056834 JOD**. Written-rule totals are gross **3,098.120967741935483870967742 JOD**, deductions **565.25 JOD**, net **2,532.870967741935483870967742 JOD**. The 12.480798771121350129032258 JOD gross/net difference is the three BA allowance exceptions: SALARY!BA29, BA31 and BA38. No social-security or advance total difference is assumed in the oracle; their owner inputs remain explicit.

## Classification and person-level treatment

- Each contract's daily classification follows its own KK 8-hour roster. OT is priced at the contract rate ×1.0. Friday work stays basic/OT; the separate Friday/rest line is 0.
- Official holiday dates are marked in the calendar metadata, but KK has no PH marker under requirements §4.4. The holiday-work line is therefore 0. G-64 documents the existing risk if a site calendar overlays PH onto a daily-wage pattern.
- INV-12 is calculated per person: the person net sums all concurrent contracts before any bank-net truncation. Social security is charged once/person on P only.
- SALARY AV includes all hours × rate on the basic line. System-by-written-rule splits that amount into basic and same-rate OT; gross is unchanged. The owner ruling asks which line presentation to retain.
- Allowances use exact `D × positive-basic dates ÷31` arithmetic without intermediate rounding. Workbook cache values remain intact beside written-rule candidates.
- System person bank net truncates the summed person net toward zero to 2 decimals. Workbook person bank net sums cached per-row BU values, each already truncated; all source rows label payment as cash.

## Owner-ruling groups

The detailed list and source citations are in `expected.json`:

- **Allowance:** O02 P / SALARY!BA29, O03 P / BA31, O09 P / BA38.
- **Social security:** O01, O05, O09 and O10 have 16+ attended dates but no BK entry; the candidate default is 21.75 JOD per person at 290 × 7.5%.
- **Advance schedule and identity:** SALARY BL/BM/BQ versus `سلف` for O01, O02, O03, O04, O06, O07, O08 and O09. Only posted BL/BM is deducted; ledger-only values are not treated as repayments without a voucher/period.
- **Tax:** zero under the labelled G-28 workaround pending the tax owner input.
- **Payslip line split:** workbook AV holds all row pay on basic; the written-rule oracle exposes basic and OT separately.

The official holiday dates and G-64 note are recorded in the expected calendar block and [setup inputs](../../reference/setup-inputs.md).
