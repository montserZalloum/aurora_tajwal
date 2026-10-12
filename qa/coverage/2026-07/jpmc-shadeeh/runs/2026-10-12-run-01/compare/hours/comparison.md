# JPMC & Shadeeh hour comparison

Period: `2026-07` · people: 27 · expected person-days: 837 · classified attendance rows: 731
Positive-hour person-days: 731 · zero-hour person-days: 106 · unmatched positive days: 0

Payroll class source: `read-only stored day_classification + attendance_record DB readback after both sequence-2 audit runs; P-2 does not create classifications` · P-2 status: `completed` · runs: `['01M4RHTHMDW8NSHKK3185TERZN', '01M4RHTRRCYS004561S7YN8P4Y']`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 837 | 837 | 0 | 837 | 0 |
| overtime | 837 | 837 | 0 | 837 | 0 |
| rest_day | 837 | 837 | 0 | 837 | 0 |
| public_holiday | 837 | 837 | 0 | 837 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 27 | 5629.0000 | 5629.0000 | 5629.0000 | 0 |
| overtime → overtime | 27 | 2031.5000 | 2031.5000 | 2031.5000 | 0 |
| rest_day_work → rest_day | 27 | 225.0000 | 225.0000 | 225.0000 | 0 |
| holiday_work → public_holiday | 27 | 0.0000 | 0.0000 | 0.0000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
