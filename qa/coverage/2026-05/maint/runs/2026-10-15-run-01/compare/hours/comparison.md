# JPMC & Shadeeh hour comparison

Period: `2026-05` · people: 42 · expected person-days: 1302 · classified attendance rows: 952
Positive-hour person-days: 952 · zero-hour person-days: 350 · unmatched positive days: 0

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 1302 | 1302 | 0 | 1302 | 0 |
| overtime | 1302 | 1302 | 0 | 1302 | 0 |
| rest_day | 1302 | 1295 | 7 | 1302 | 0 |
| public_holiday | 1302 | 1295 | 7 | 1302 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| public_holiday | 5 | -11.0000 | 0.0000 | source_inconsistency | N22 2026-05-30, N23 2026-05-30, N32 2026-05-30, N35 2026-05-26, N36 2026-05-29 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 5 | 11.0000 | 0.0000 | source_inconsistency | N22 2026-05-30, N23 2026-05-30, N32 2026-05-30, N35 2026-05-26, N36 2026-05-29 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 1 | -10.5000 | 0.0000 | source_inconsistency | N35 2026-05-25 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 1 | -8.0000 | 0.0000 | source_inconsistency | N29 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 1 | 10.5000 | 0.0000 | source_inconsistency | N35 2026-05-25 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 1 | 8.0000 | 0.0000 | source_inconsistency | N29 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 42 | 6238.0000 | 6238.0000 | 6238.0000 | 0 |
| overtime → overtime | 42 | 1267.0000 | 1267.0000 | 1267.0000 | 0 |
| rest_day_work → rest_day | 42 | 242.0000 | 168.5000 | 242.0000 | 0 |
| holiday_work → public_holiday | 42 | 1215.5000 | 1289.0000 | 1215.5000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
