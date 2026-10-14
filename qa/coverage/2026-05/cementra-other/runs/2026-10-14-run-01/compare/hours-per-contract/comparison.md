# JPMC & Shadeeh hour comparison

Period: `2026-05` · people: 12 · expected person-days: 372 · classified attendance rows: 239
Positive-hour person-days: 239 · zero-hour person-days: 133 · unmatched positive days: 0

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 372 | 372 | 0 | 372 | 0 |
| overtime | 372 | 372 | 0 | 372 | 0 |
| rest_day | 372 | 372 | 0 | 372 | 0 |
| public_holiday | 372 | 372 | 0 | 372 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 12 | 1912.0000 | 1912.0000 | 1912.0000 | 0 |
| overtime → overtime | 12 | 402.0000 | 402.0000 | 402.0000 | 0 |
| rest_day_work → rest_day | 12 | 0.0000 | 0.0000 | 0.0000 | 0 |
| holiday_work → public_holiday | 12 | 0.0000 | 0.0000 | 0.0000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
