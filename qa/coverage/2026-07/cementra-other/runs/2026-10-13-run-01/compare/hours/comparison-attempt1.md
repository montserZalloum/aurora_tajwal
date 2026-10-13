# JPMC & Shadeeh hour comparison

Period: `2026-07` · people: 14 · expected person-days: 434 · classified attendance rows: 232
Positive-hour person-days: 242 · zero-hour person-days: 192 · unmatched positive days: 10

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 434 | 434 | 0 | 362 | 72 |
| overtime | 434 | 434 | 0 | 362 | 72 |
| rest_day | 434 | 423 | 11 | 423 | 11 |
| public_holiday | 434 | 434 | 0 | 434 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| basic | 71 | 0.0000 | 8.0000 | source_inconsistency | C01 2026-07-01, C01 2026-07-02, C01 2026-07-04, C01 2026-07-05, C01 2026-07-06, C01 2026-07-07, C01 2026-07-08, C01 2026-07-09 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| overtime | 71 | 0.0000 | -8.0000 | source_inconsistency | C01 2026-07-01, C01 2026-07-02, C01 2026-07-04, C01 2026-07-05, C01 2026-07-06, C01 2026-07-07, C01 2026-07-08, C01 2026-07-09 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 11 | -16.0000 | -16.0000 | uncertain (synthetic) | C01 2026-07-03, C01 2026-07-10, C01 2026-07-17, C01 2026-07-24, C01 2026-07-31, C06 2026-07-31, C07 2026-07-03, C07 2026-07-10 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 1 | 0.0000 | 2.0000 | source_inconsistency | C06 2026-07-01 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| overtime | 1 | 0.0000 | -2.0000 | source_inconsistency | C06 2026-07-01 | Workbook classification differs from the independent BR-1 written-rule oracle. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 14 | 2318.0000 | 2318.0000 | 1748.0000 | 5 |
| overtime → overtime | 14 | 420.0000 | 420.0000 | 990.0000 | 5 |
| rest_day_work → rest_day | 14 | 112.0000 | 288.0000 | 288.0000 | 3 |
| holiday_work → public_holiday | 14 | 0.0000 | 0.0000 | 0.0000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
