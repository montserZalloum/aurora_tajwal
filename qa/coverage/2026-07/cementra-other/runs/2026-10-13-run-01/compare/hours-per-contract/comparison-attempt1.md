# JPMC & Shadeeh hour comparison

Period: `2026-07` · people: 19 · expected person-days: 589 · classified attendance rows: 304
Positive-hour person-days: 325 · zero-hour person-days: 264 · unmatched positive days: 21

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 589 | 589 | 0 | 589 | 0 |
| overtime | 589 | 589 | 0 | 589 | 0 |
| rest_day | 589 | 567 | 22 | 567 | 22 |
| public_holiday | 589 | 589 | 0 | 589 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| rest_day | 22 | -8.0000 | -8.0000 | uncertain (synthetic) | C01:P 2026-07-03, C01:P 2026-07-10, C01:P 2026-07-17, C01:P 2026-07-24, C01:P 2026-07-31, C01:S 2026-07-03, C01:S 2026-07-10, C01:S 2026-07-17 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 19 | 2318.0000 | 2318.0000 | 2318.0000 | 0 |
| overtime → overtime | 19 | 420.0000 | 420.0000 | 420.0000 | 0 |
| rest_day_work → rest_day | 19 | 112.0000 | 288.0000 | 288.0000 | 6 |
| holiday_work → public_holiday | 19 | 0.0000 | 0.0000 | 0.0000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
