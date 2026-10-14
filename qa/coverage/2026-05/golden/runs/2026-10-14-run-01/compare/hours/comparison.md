# JPMC & Shadeeh hour comparison

Period: `2026-05` · people: 14 · expected person-days: 434 · classified attendance rows: 278
Positive-hour person-days: 278 · zero-hour person-days: 156 · unmatched positive days: 0

Payroll class source: `None` · P-2 status: `not_recorded` · runs: `[]`
Billing: `not_applicable: payroll-only convention; no work package, sale rate, B-1, or invoice evidence`.

The four classes are compared directly: basic, overtime, rest-day work and public-holiday work. Payroll-only scope has no billing comparison. `class` is filled with the row's suggested adjudication; money is excluded.

## Payroll classification

| Class | Person-day cells | Match workbook | Differ from workbook | Match written rule | Differ from written rule |
|---|---:|---:|---:|---:|---:|
| basic | 434 | 416 | 18 | 422 | 12 |
| overtime | 434 | 428 | 6 | 428 | 6 |
| rest_day | 434 | 418 | 16 | 434 | 0 |
| public_holiday | 434 | 400 | 34 | 422 | 12 |

## Difference patterns

| Class | Cells | Δ vs workbook (h) | Δ vs written rule (h) | Adjudication | Examples | Reason |
|---|---:|---:|---:|---|---|---|
| basic | 12 | -12.0000 | -12.0000 | uncertain (synthetic) | D11 2026-05-25, D11 2026-05-26, D11 2026-05-28, D11 2026-05-30, D12 2026-05-25, D12 2026-05-26, D12 2026-05-28, D12 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 9 | 16.0000 | 0.0000 | source_inconsistency | D05 2026-05-25, D05 2026-05-26, D05 2026-05-27, D05 2026-05-28, D05 2026-05-29, D05 2026-05-30, D06 2026-05-30, D08 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| basic | 6 | -16.0000 | 0.0000 | source_inconsistency | D05 2026-05-25, D05 2026-05-26, D05 2026-05-27, D05 2026-05-28, D05 2026-05-29, D05 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 6 | 12.0000 | 12.0000 | uncertain (synthetic) | D11 2026-05-26, D11 2026-05-28, D12 2026-05-26, D12 2026-05-28, D13 2026-05-26, D13 2026-05-28 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 4 | 13.0000 | 0.0000 | source_inconsistency | D06 2026-05-25, D07 2026-05-25, D08 2026-05-25, D09 2026-05-25 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 4 | 9.5000 | 0.0000 | source_inconsistency | D06 2026-05-28, D07 2026-05-28, D08 2026-05-28, D09 2026-05-28 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 4 | -13.0000 | 0.0000 | source_inconsistency | D06 2026-05-25, D07 2026-05-25, D08 2026-05-25, D09 2026-05-25 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 4 | -9.5000 | 0.0000 | source_inconsistency | D06 2026-05-28, D07 2026-05-28, D08 2026-05-28, D09 2026-05-28 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| overtime | 3 | -1.0000 | -1.0000 | uncertain (synthetic) | D11 2026-05-25, D12 2026-05-25, D13 2026-05-25 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| overtime | 3 | -2.0000 | -2.0000 | uncertain (synthetic) | D11 2026-05-30, D12 2026-05-30, D13 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 3 | 12.0000 | 0.0000 | source_inconsistency | D06 2026-05-26, D07 2026-05-26, D09 2026-05-26 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 3 | 13.0000 | 13.0000 | uncertain (synthetic) | D11 2026-05-25, D12 2026-05-25, D13 2026-05-25 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| public_holiday | 3 | 14.0000 | 14.0000 | uncertain (synthetic) | D11 2026-05-30, D12 2026-05-30, D13 2026-05-30 | Synthetic clock pairs can affect classification; the source provides hours, not real clock times. |
| rest_day | 3 | -12.0000 | 0.0000 | source_inconsistency | D06 2026-05-26, D07 2026-05-26, D09 2026-05-26 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 3 | -16.0000 | 0.0000 | source_inconsistency | D06 2026-05-30, D08 2026-05-30, D09 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 1 | 6.0000 | 0.0000 | source_inconsistency | D08 2026-05-26 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| public_holiday | 1 | 9.0000 | 0.0000 | source_inconsistency | D07 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 1 | -6.0000 | 0.0000 | source_inconsistency | D08 2026-05-26 | Workbook classification differs from the independent BR-1 written-rule oracle. |
| rest_day | 1 | -9.0000 | 0.0000 | source_inconsistency | D07 2026-05-30 | Workbook classification differs from the independent BR-1 written-rule oracle. |

## Payslip line quantities

The line names stay shared across monthly and daily-wage slips. For daily-wage workers, this checks hours only; `compare_payslips.py` compares the JOD 1.75/h basic and JOD 1/h OT/rest-day amounts separately.

| Line | Aliases | System h | Workbook h | Written-rule h | Different from rule |
|---|---:|---:|---:|---:|---:|
| basic → basic | 14 | 2389.0000 | 2476.0000 | 2380.0000 | 3 |
| overtime → overtime | 14 | 541.1700 | 550.1700 | 550.1700 | 3 |
| rest_day_work → rest_day | 14 | 165.0000 | 354.0000 | 165.0000 | 0 |
| holiday_work → public_holiday | 14 | 285.0000 | 0.0000 | 285.0000 | 0 |

## Detail

`comparison.json` holds one row per alias/day/class and one row per alias/payslip line, including source cells, persisted record and classification IDs, line IDs, and the adjudication class.
