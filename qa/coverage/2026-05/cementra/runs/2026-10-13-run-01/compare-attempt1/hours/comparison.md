# Cementra main — May 2026 hour comparison

Period: `2026-05` · people: 61 · expected person-days: 1891 · classified attendance rows: 1104
Positive-hour person-days: 1104 · zero-hour person-days: 787 · unmatched positive days: 0

Payroll class source: `Read-only attendance_record and day_classification rows from immutable _snap_computed; aliases and contract facts join to the accepted stage-1 world.` · P-2 status: `completed` · runs: `['01M4V5YVBAV47TWFC1S4NDE8G2']`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 1891 | 1838 | 53 | 1857 | 34 |
| overtime | 1891 | 1867 | 24 | 1876 | 15 |
| rest_day | 1891 | 1891 | 0 | 1891 | 0 |
| public_holiday | 1891 | 1850 | 41 | 1853 | 38 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| basic | 34 | -8.0000 | -8.0000 | uncertain (synthetic) | M01 2026-05-25, M01 2026-05-26, M01 2026-05-30, M02 2026-05-30, M03 2026-05-30, M07 2026-05-30, M08 2026-05-25, M08 2026-05-26 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 21 | -16.0000 | -16.0000 | uncertain (synthetic) | M04 2026-05-30, M05 2026-05-30, M12 2026-05-25, M12 2026-05-30, M15 2026-05-30, M20 2026-05-25, M20 2026-05-30, M23 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 19 | -8.0000 | 0.0000 | source_inconsistency | M61 2026-05-04, M61 2026-05-05, M61 2026-05-06, M61 2026-05-07, M61 2026-05-09, M61 2026-05-10, M61 2026-05-11, M61 2026-05-12 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 17 | -8.0000 | -8.0000 | uncertain (synthetic) | M06 2026-05-30, M09 2026-05-30, M12 2026-05-26, M20 2026-05-26, M25 2026-05-30, M28 2026-05-26, M30 2026-05-30, M31 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| overtime | 11 | -8.0000 | -8.0000 | uncertain (synthetic) | M03 2026-05-30, M07 2026-05-30, M08 2026-05-30, M10 2026-05-30, M27 2026-05-25, M27 2026-05-30, M29 2026-05-30, M40 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| overtime | 9 | -8.0000 | 0.0000 | source_inconsistency | M61 2026-05-05, M61 2026-05-06, M61 2026-05-09, M61 2026-05-11, M61 2026-05-13, M61 2026-05-16, M61 2026-05-18, M61 2026-05-20 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| overtime | 4 | -16.0000 | -16.0000 | uncertain (synthetic) | M01 2026-05-30, M18 2026-05-30, M46 2026-05-30, M48 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 2 | -16.0000 | 0.0000 | source_inconsistency | M61 2026-05-25, M61 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 1 | -8.0000 | 0.0000 | source_inconsistency | M61 2026-05-26 | Workbook classification differs from the independent BR-1 written-rule oracle. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only. Cementra contracts are 9 JOD per 8-hour day (1.125 JOD/hour); P-2 readback shows basic and same-rate OT at 1.125 JOD/hour. Amounts are compared in `compare/payslips/comparison.md`.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 61 | 8167.0000 | 8591.0000 | 8439.0000 | 19 |
| overtime → overtime | 61 | 4183.0000 | 4407.0000 | 4335.0000 | 14 |
| rest_day_work → rest_day | 61 | 104.0000 | 104.0000 | 104.0000 | 0 |
| holiday_work → public_holiday | 61 | 0.0000 | 512.0000 | 472.0000 | 28 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
