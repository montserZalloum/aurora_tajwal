# JPMC & Shadeeh hour comparison

Period: `2026-05` · people: 17 · expected person-days: 527 · classified attendance rows: 138
Positive-hour person-days: 138 · zero-hour person-days: 389 · unmatched positive days: 0

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 527 | 512 | 15 | 512 | 15 |
| overtime | 527 | 517 | 10 | 517 | 10 |
| rest_day | 527 | 527 | 0 | 527 | 0 |
| public_holiday | 527 | 512 | 15 | 512 | 15 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| basic | 11 | -8.0000 | -8.0000 | uncertain (synthetic) | G02:P 2026-05-26, G02:P 2026-05-27, G02:P 2026-05-28, G02:P 2026-05-29, G02:P 2026-05-30, G06:P 2026-05-26, G06:P 2026-05-27, G06:P 2026-05-28 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| overtime | 9 | -4.0000 | -4.0000 | uncertain (synthetic) | G02:P 2026-05-26, G02:P 2026-05-27, G02:P 2026-05-28, G02:P 2026-05-29, G02:P 2026-05-30, G06:P 2026-05-27, G06:P 2026-05-28, G06:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 9 | 12.0000 | 12.0000 | uncertain (synthetic) | G02:P 2026-05-26, G02:P 2026-05-27, G02:P 2026-05-28, G02:P 2026-05-29, G02:P 2026-05-30, G06:P 2026-05-27, G06:P 2026-05-28, G06:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 1 | -4.0000 | -4.0000 | uncertain (synthetic) | G05:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 1 | 4.0000 | 4.0000 | uncertain (synthetic) | G08:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 1 | 7.4300 | 7.4300 | uncertain (synthetic) | G15:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| basic | 1 | 8.0000 | 8.0000 | uncertain (synthetic) | G04:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| overtime | 1 | -3.4800 | -3.4800 | uncertain (synthetic) | G06:P 2026-05-26 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | -4.0000 | -4.0000 | uncertain (synthetic) | G08:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | -7.4300 | -7.4300 | uncertain (synthetic) | G15:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | -8.0000 | -8.0000 | uncertain (synthetic) | G04:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | 11.4800 | 11.4800 | uncertain (synthetic) | G06:P 2026-05-26 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | 4.0000 | 4.0000 | uncertain (synthetic) | G05:P 2026-05-29 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 1 | 8.0000 | 8.0000 | uncertain (synthetic) | G12:P 2026-05-25 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 17 | 1288.0400 | 1229.1300 | 1229.1300 | 6 |
| overtime → overtime | 17 | 10.6400 | 50.1200 | 50.1200 | 3 |
| rest_day_work → rest_day | 17 | 83.4500 | 83.4500 | 83.4500 | 0 |
| holiday_work → public_holiday | 17 | 204.2200 | 223.6500 | 223.6500 | 3 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
