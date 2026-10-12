# Payslip comparison

Client: `tadamon` · period: `2026-07` · database: `tajwal_qa_tadamon_202607_r2` · payroll run: `01M4QVA3HPKPEMS236GM2RNEMD` · status: `completed`.

Expected source: `qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/calc/expected.json`. System readback: `qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/system/payslips.json`.

Compared 504 alias/category rows for 36 expected employees and 36 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 34 |
| `match` | 398 |
| `no_workbook_amount` | 36 |
| `not_comparable` | 36 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_recovery` | 36 | 32 | 4 | 0 |
| `allowances` | 36 | 36 | 0 | 0 |
| `basic` | 36 | 36 | 0 | 0 |
| `gross` | 36 | 32 | 4 | 0 |
| `holiday` | 36 | 36 | 0 | 0 |
| `leave_pay` | 36 | 36 | 0 | 0 |
| `net` | 36 | 22 | 14 | 0 |
| `old_advance_and_other_deductions` | 36 | 36 | 0 | 0 |
| `other_adjustments` | 36 | 36 | 0 | 0 |
| `overtime` | 36 | 32 | 4 | 0 |
| `remaining_advance_balance` | 36 | 0 | 0 | 36 |
| `rest_day_friday` | 36 | 36 | 0 | 0 |
| `social_security` | 36 | 28 | 8 | 0 |
| `tax_treatment` | 36 | 0 | 0 | 36 |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| T36 | `advance_recovery` | 250 | 250 | 0 | -250 | `differs` |
| T36 | `net` | 750 | None | 987.5000 | 237.5000 | `differs` |
| T09 | `advance_recovery` | 100 | 100 | 0 | -100 | `differs` |
| T07 | `net` | 500 | None | 600.0000 | 100.0000 | `differs` |
| T07 | `advance_recovery` | 100 | 100 | 0 | -100 | `differs` |
| T26 | `overtime` | 87 | 0 | 0 | -87 | `differs` |
| T26 | `net` | 487 | None | 400.0000 | -87.0000 | `differs` |
| T26 | `gross` | 487 | 400 | 400.0000 | -87.0000 | `differs` |
| T09 | `net` | 527.5 | None | 601.2500 | 73.7500 | `differs` |
| T24 | `net` | 1225 | None | 1168.3334 | -56.6666 | `differs` |
| T03 | `net` | 550 | None | 600.0000 | 50.0000 | `differs` |
| T03 | `advance_recovery` | 50 | 50 | 0 | -50 | `differs` |
| T09 | `social_security` | 22.5 | 22.5 | 48.7500 | 26.2500 | `differs` |
| T28 | `overtime` | 25 | 0 | 0 | -25 | `differs` |
| T28 | `net` | 625 | None | 600.0000 | -25.0000 | `differs` |
| T28 | `gross` | 625 | 600 | 600.0000 | -25.0000 | `differs` |
| T20 | `overtime` | 25 | 0 | 0 | -25 | `differs` |
| T20 | `net` | 475 | None | 450.0000 | -25.0000 | `differs` |
| T20 | `gross` | 475 | 450 | 450.0000 | -25.0000 | `differs` |
| T02 | `overtime` | 25 | 0 | 0 | -25 | `differs` |
| T02 | `net` | 625 | None | 600.0000 | -25.0000 | `differs` |
| T02 | `gross` | 625 | 600 | 600.0000 | -25.0000 | `differs` |
| T24 | `social_security` | 75 | 75 | 97.5000 | 22.5000 | `differs` |
| T19 | `social_security` | 26.25 | 26.25 | 45.0000 | 18.7500 | `differs` |
| T19 | `net` | 573.75 | None | 555.0000 | -18.7500 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| T01 | `basic` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | basic=350.0000 |
| T01 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T01 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T01 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T01 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T01 | `gross` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | — |
| T01 | `net` | 350 | — | 350.0000 | 0.0000 | — | `match` | — |
| T02 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T02 | `overtime` | 25 | 0 | 0 | -25 | 0 | `differs` | — |
| T02 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T02 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T02 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T02 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T02 | `gross` | 625 | 600 | 600.0000 | -25.0000 | 0.0000 | `differs` | — |
| T02 | `net` | 625 | — | 600.0000 | -25.0000 | — | `differs` | — |
| T03 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T03 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `advance_recovery` | 50 | 50 | 0 | -50 | -50 | `differs` | — |
| T03 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T03 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T03 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T03 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T03 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T03 | `net` | 550 | — | 600.0000 | 50.0000 | — | `differs` | — |
| T04 | `basic` | 500 | 500 | 500.0000 | 0.0000 | 0.0000 | `match` | basic=500.0000 |
| T04 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T04 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T04 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T04 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T04 | `gross` | 500 | 500 | 500.0000 | 0.0000 | 0.0000 | `match` | — |
| T04 | `net` | 500 | — | 500.0000 | 0.0000 | — | `match` | — |
| T05 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T05 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T05 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T05 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T05 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T05 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T05 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T06 | `basic` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | basic=650.0000 |
| T06 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T06 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T06 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T06 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T06 | `gross` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | — |
| T06 | `net` | 650 | — | 650.0000 | 0.0000 | — | `match` | — |
| T07 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T07 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `advance_recovery` | 100 | 100 | 0 | -100 | -100 | `differs` | — |
| T07 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T07 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T07 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T07 | `remaining_advance_balance` | -200 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T07 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T07 | `net` | 500 | — | 600.0000 | 100.0000 | — | `differs` | — |
| T08 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T08 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T08 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T08 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T08 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T08 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T08 | `net` | 600 | — | 600.0000 | 0.0000 | — | `match` | — |
| T09 | `basic` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | basic=650.0000 |
| T09 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `advance_recovery` | 100 | 100 | 0 | -100 | -100 | `differs` | — |
| T09 | `social_security` | 22.5 | 22.5 | 48.7500 | 26.2500 | 26.2500 | `differs` | ss_employee=48.7500 |
| T09 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T09 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T09 | `remaining_advance_balance` | -75 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T09 | `gross` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | — |
| T09 | `net` | 527.5 | — | 601.2500 | 73.7500 | — | `differs` | — |
| T10 | `basic` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | basic=350.0000 |
| T10 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `social_security` | 21.75 | 21.75 | 26.2500 | 4.5000 | 4.5000 | `differs` | ss_employee=26.2500 |
| T10 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T10 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T10 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T10 | `gross` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | — |
| T10 | `net` | 328.25 | — | 323.7500 | -4.5000 | — | `differs` | — |
| T11 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T11 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T11 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T11 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T11 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T11 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T11 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T12 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T12 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `social_security` | 21.75 | 21.75 | 33.7500 | 12.0000 | 12.0000 | `differs` | ss_employee=33.7500 |
| T12 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T12 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T12 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T12 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T12 | `net` | 428.25 | — | 416.2500 | -12.0000 | — | `differs` | — |
| T13 | `basic` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | basic=0.0000 |
| T13 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T13 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T13 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T13 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T13 | `gross` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| T13 | `net` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| T14 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T14 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T14 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T14 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T14 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T14 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T14 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T15 | `basic` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | basic=400.0000 |
| T15 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T15 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T15 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T15 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T15 | `gross` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | — |
| T15 | `net` | 400 | — | 400.0000 | 0.0000 | — | `match` | — |
| T16 | `basic` | 500 | 500 | 500.0000 | 0.0000 | 0.0000 | `match` | basic=500.0000 |
| T16 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T16 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T16 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T16 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T16 | `gross` | 500 | 500 | 500.0000 | 0.0000 | 0.0000 | `match` | — |
| T16 | `net` | 500 | — | 500.0000 | 0.0000 | — | `match` | — |
| T17 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T17 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T17 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T17 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T17 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T17 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T17 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T18 | `basic` | 550 | 550 | 550.0000 | 0.0000 | 0.0000 | `match` | basic=550.0000 |
| T18 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `rest_day_friday` | 0 | — | 0 | 0 | — | `match` | — |
| T18 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T18 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T18 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T18 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T18 | `gross` | 550 | 634.2741935483870967741935484 | 550.0000 | 0.0000 | -84.2741935483870967741935484 | `match` | — |
| T18 | `net` | 550 | — | 550.0000 | 0.0000 | — | `match` | — |
| T19 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T19 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `social_security` | 26.25 | 26.25 | 45.0000 | 18.7500 | 18.7500 | `differs` | ss_employee=45.0000 |
| T19 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T19 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T19 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T19 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T19 | `net` | 573.75 | — | 555.0000 | -18.7500 | — | `differs` | — |
| T20 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T20 | `overtime` | 25 | 0 | 0 | -25 | 0 | `differs` | — |
| T20 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T20 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T20 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T20 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T20 | `gross` | 475 | 450 | 450.0000 | -25.0000 | 0.0000 | `differs` | — |
| T20 | `net` | 475 | — | 450.0000 | -25.0000 | — | `differs` | — |
| T21 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T21 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T21 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T21 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T21 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T21 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T21 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T22 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T22 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `social_security` | 22.5 | 22.5 | 33.7500 | 11.2500 | 11.2500 | `differs` | ss_employee=33.7500 |
| T22 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T22 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T22 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T22 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T22 | `net` | 427.5 | — | 416.2500 | -11.2500 | — | `differs` | — |
| T23 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T23 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T23 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T23 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T23 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T23 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T23 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T24 | `basic` | 1300 | 1300 | 1300.0000 | 0.0000 | 0.0000 | `match` | basic=1300.0000 |
| T24 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `social_security` | 75 | 75 | 97.5000 | 22.5000 | 22.5000 | `differs` | ss_employee=97.5000 |
| T24 | `tax_treatment` | — | 0 | 34.1666 | — | 34.1666 | `no_workbook_amount` | income_tax=34.1666 |
| T24 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T24 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T24 | `gross` | 1300 | 1300 | 1300.0000 | 0.0000 | 0.0000 | `match` | — |
| T24 | `net` | 1225 | — | 1168.3334 | -56.6666 | — | `differs` | — |
| T25 | `basic` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | basic=650.0000 |
| T25 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `social_security` | 37.5 | 37.5 | 48.7500 | 11.2500 | 11.2500 | `differs` | ss_employee=48.7500 |
| T25 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T25 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T25 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T25 | `gross` | 650 | 650 | 650.0000 | 0.0000 | 0.0000 | `match` | — |
| T25 | `net` | 612.5 | — | 601.2500 | -11.2500 | — | `differs` | — |
| T26 | `basic` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | basic=400.0000 |
| T26 | `overtime` | 87 | 0 | 0 | -87 | 0 | `differs` | — |
| T26 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T26 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T26 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T26 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T26 | `gross` | 487 | 400 | 400.0000 | -87.0000 | 0.0000 | `differs` | — |
| T26 | `net` | 487 | — | 400.0000 | -87.0000 | — | `differs` | — |
| T27 | `basic` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | basic=350.0000 |
| T27 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `social_security` | 26.25 | 26.25 | 26.2500 | 0.0000 | 0.0000 | `match` | ss_employee=26.2500 |
| T27 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T27 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T27 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T27 | `gross` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | — |
| T27 | `net` | 323.75 | — | 323.7500 | 0.0000 | — | `match` | — |
| T28 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T28 | `overtime` | 25 | 0 | 0 | -25 | 0 | `differs` | — |
| T28 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T28 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T28 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T28 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T28 | `gross` | 625 | 600 | 600.0000 | -25.0000 | 0.0000 | `differs` | — |
| T28 | `net` | 625 | — | 600.0000 | -25.0000 | — | `differs` | — |
| T29 | `basic` | 900 | 900 | 900.0000 | 0.0000 | 0.0000 | `match` | basic=900.0000 |
| T29 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `social_security` | 75 | 75 | 67.5000 | -7.5000 | -7.5000 | `differs` | ss_employee=67.5000 |
| T29 | `tax_treatment` | — | 0 | 7.5000 | — | 7.5000 | `no_workbook_amount` | income_tax=7.5000 |
| T29 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T29 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T29 | `gross` | 900 | 900 | 900.0000 | 0.0000 | 0.0000 | `match` | — |
| T29 | `net` | 825 | — | 825.0000 | 0.0000 | — | `match` | — |
| T30 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T30 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T30 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T30 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T30 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T30 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T30 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T31 | `basic` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | basic=400.0000 |
| T31 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T31 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T31 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T31 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T31 | `gross` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | — |
| T31 | `net` | 400 | — | 400.0000 | 0.0000 | — | `match` | — |
| T32 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T32 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T32 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T32 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T32 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T32 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T32 | `net` | 600 | — | 600.0000 | 0.0000 | — | `match` | — |
| T33 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T33 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T33 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T33 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T33 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T33 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T33 | `net` | 600 | — | 600.0000 | 0.0000 | — | `match` | — |
| T34 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=600.0000 |
| T34 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T34 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T34 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T34 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T34 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| T34 | `net` | 600 | — | 600.0000 | 0.0000 | — | `match` | — |
| T35 | `basic` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | basic=450.0000 |
| T35 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T35 | `tax_treatment` | — | 0 | 0.0000 | — | 0.0000 | `no_workbook_amount` | income_tax=0.0000 |
| T35 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T35 | `remaining_advance_balance` | 0 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T35 | `gross` | 450 | 450 | 450.0000 | 0.0000 | 0.0000 | `match` | — |
| T35 | `net` | 450 | — | 450.0000 | 0.0000 | — | `match` | — |
| T36 | `basic` | 1000 | 1000 | 1000.0000 | 0.0000 | 0.0000 | `match` | basic=1000.0000 |
| T36 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `advance_recovery` | 250 | 250 | 0 | -250 | -250 | `differs` | — |
| T36 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| T36 | `tax_treatment` | — | 0 | 12.5000 | — | 12.5000 | `no_workbook_amount` | income_tax=12.5000 |
| T36 | `leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `old_advance_and_other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| T36 | `remaining_advance_balance` | -1500 | — | — | — | — | `not_comparable` | balance-only category is not represented by payslip lines |
| T36 | `gross` | 1000 | 1000 | 1000.0000 | 0.0000 | 0.0000 | `match` | — |
| T36 | `net` | 750 | — | 987.5000 | 237.5000 | — | `differs` | — |
