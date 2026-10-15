# Shutdown expected values

Run from repository root:

rtk /Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/calc/build_expected.py

Expected values cover 446 distinct people (452 active rows, six twin merges) and 41 subset people; four ghosts have no person or punches.

One P-9 free-date cycle and one P-2 run create April 13–30 and May 1–17 half slips. P-12 settles once per person at cycle end. Expected verdict net is both gross halves less AR, AS and monthly TAX-JO2026 tax; truncate once per person to 2 decimals.
Roster convention: 52 SHUT-12D assignment segments cover selected positive-work runs and internal zero-day gaps; 15 expected 12 h shortfalls and 31 authorized >12 h dates.

System tax stays on using the Maint/Golden TAX-JO2026 convention; SS is 0 for no-enrolment input SS-NONE. ADV-AR recovers each person's AR at settlement. MANUAL-OVERRIDES/P-7 reproduces AS after first compute; reason/evidence OR-SHUT-AS. Per-person advance differences are SI-519 onward; the cohort 6,470 gap remains SI-505.

Comparator support: `compare_payslips.py` matches free-date half slips by period_ref and compares one P-12 settlement. The extension is gated by monthly_close.cycle_mode=free_date. Schema self-check (written-rule fixture): 9,812 half/category rows and 2,676 settlement/category rows matched; Maint's earlier comparator JSON stayed byte-identical. This validates comparator wiring, not a real system run.

Money uses exact Decimal strings, no per-day/line/half rounding. All system amounts are strings; null count 0. Expected values use the workbook and written rules only; system/UI code is used solely for cycle step and field names.

## Totals

### Subset

| Period | Basis | Gross | Advances | Deductions | Tax | Net |
|---|---|---:|---:|---:|---:|---:|
| 2026-04 half | workbook | 10190.66666666666666666666667 | 0 | 0 | 0 | 10190.66666666666666666666667 |
| 2026-04 half | system_by_written_rule | 10267.66666666666666666666667 | 0 | 0 | 13.5 | 10254.16666666666666666666667 |
| 2026-05 half | workbook | 14652.16666666666666666666667 | 0 | 0 | 0 | 14652.16666666666666666666667 |
| 2026-05 half | system_by_written_rule | 14764.83333333333333333333334 | 0 | 0 | 10.16666666666666666666666668 | 14754.66666666666666666666667 |
| P-12 settlement | workbook | 24842.83333333333413 | 3540 | 35 | 0 | 21267.83333333333413 |
| P-12 settlement | system_by_written_rule | 25032.5 | 3540 | 35 | 23.66666666666666666666666667 | 21433.76 |

### Cohort

| Period | Basis | Gross | Advances | Deductions | Tax | Net |
|---|---|---:|---:|---:|---:|---:|
| 2026-04 half | workbook | 74137.20833333333333333333333 | 0 | 0 | 0 | 74137.20833333333333333333333 |
| 2026-04 half | system_by_written_rule | 74214.20833333333333333333333 | 0 | 0 | 27 | 74187.20833333333333333333333 |
| 2026-05 half | workbook | 117721.9999999999999999999998 | 0 | 0 | 0 | 117721.9999999999999999999998 |
| 2026-05 half | system_by_written_rule | 117834.6666666666666666666665 | 0 | 0 | 74.83333333333333333333333334 | 117759.8333333333333333333332 |
| P-12 settlement | workbook | 191859.20833333333927 | 25750 | 505 | 0 | 165604.20833333333913 |
| P-12 settlement | system_by_written_rule | 192048.8749999999999999999998 | 25750 | 505 | 101.8333333333333333333333334 | 165691.28 |
