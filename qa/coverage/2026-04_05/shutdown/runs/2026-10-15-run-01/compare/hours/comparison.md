# JPMC & Shadeeh hour comparison

Period: `2026-04-13/2026-05-17` · people: 41 · expected person-days: 1435 · classified attendance rows: 640
Positive-hour person-days: 640 · zero-hour person-days: 795 · unmatched positive days: 0

Payroll class source: `persisted attendance_record + day_classification readback` · P-2 status: `payment version sequence 1 frozen; audit sequence 3 completed` · runs: `['01M4ZZZ4DNDK6VVYGE8CWSKQTR', '01M500CXC3AYJQH6HN4SY0MCH5', '01M503SDMNTE23Y6J2G16P0CAF', '01M5044ACEQZQ240TN8E8JTT1B']`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 1435 | 1435 | 0 | 1435 | 0 |
| overtime | 1435 | 1435 | 0 | 1435 | 0 |
| rest_day | 1435 | 1435 | 0 | 1435 | 0 |
| public_holiday | 1435 | 1435 | 0 | 1435 | 0 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
