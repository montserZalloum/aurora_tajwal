# Payslip comparison

Client: `cementra-other` · period: `2026-07` · database: `tajwal_qa_cemo_202607_snap_computed_wc` · payroll run: `01M4TFAHYZ9MPJ3VNRKMD1DASM` · status: `completed`.

Expected source: `qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/stage3-cemo-payslip-expected-with-c12-ruling.json`. System readback: `qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/system/payslips.json`.

Compared 224 alias/category rows for 14 expected employees and 14 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 57 |
| `match` | 167 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_recovery` | 14 | 14 | 0 | 0 |
| `allowances` | 14 | 6 | 8 | 0 |
| `annual_leave_pay` | 14 | 14 | 0 | 0 |
| `bank_net` | 14 | 6 | 8 | 0 |
| `basic` | 14 | 4 | 10 | 0 |
| `gross` | 14 | 6 | 8 | 0 |
| `holiday` | 14 | 14 | 0 | 0 |
| `income_tax` | 14 | 13 | 1 | 0 |
| `net` | 14 | 6 | 8 | 0 |
| `other_adjustments` | 14 | 14 | 0 | 0 |
| `overtime` | 14 | 8 | 6 | 0 |
| `rest_day_friday` | 14 | 7 | 7 | 0 |
| `salary_difference` | 14 | 14 | 0 | 0 |
| `sick_leave_pay` | 14 | 14 | 0 | 0 |
| `social_security` | 14 | 14 | 0 | 0 |
| `total_deductions` | 14 | 13 | 1 | 0 |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| C04 | `basic` | 396 | 234 | 234.0000 | -162.0000 | `differs` |
| C04 | `overtime` | 0 | 153 | 153.0000 | 153.0000 | `differs` |
| C07 | `rest_day_friday` | 0 | 140 | 140.0000 | 140.0000 | `differs` |
| C07 | `basic` | 868 | 728 | 728.0000 | -140.0000 | `differs` |
| C11 | `overtime` | 0 | 126 | 126.0000 | 126.0000 | `differs` |
| C11 | `basic` | 360 | 234 | 234.0000 | -126.0000 | `differs` |
| C06 | `basic` | 492.75 | 371.25 | 371.2500 | -121.5000 | `differs` |
| C05 | `basic` | 324 | 216 | 216.0000 | -108.0000 | `differs` |
| C05 | `overtime` | 0 | 90 | 90.0000 | 90.0000 | `differs` |
| C01 | `rest_day_friday` | 0 | 90 | 90.0000 | 90.0000 | `differs` |
| C01 | `basic` | 558 | 468 | 468.0000 | -90.0000 | `differs` |
| C06 | `overtime` | 0 | 76.5 | 76.5000 | 76.5000 | `differs` |
| C06 | `rest_day_friday` | 0 | 45 | 45.0000 | 45.0000 | `differs` |
| C13 | `rest_day_friday` | 0 | 36 | 36.0000 | 36.0000 | `differs` |
| C13 | `basic` | 45 | 9 | 9.0000 | -36.0000 | `differs` |
| C03 | `rest_day_friday` | 0 | 36 | 36.0000 | 36.0000 | `differs` |
| C03 | `basic` | 323 | 287 | 287.0000 | -36.0000 | `differs` |
| C05 | `rest_day_friday` | 0 | 18 | 18.0000 | 18.0000 | `differs` |
| C02 | `overtime` | 0 | 18 | 18.0000 | 18.0000 | `differs` |
| C02 | `basic` | 171 | 153 | 153.0000 | -18.0000 | `differs` |
| C08 | `overtime` | 0 | 9 | 9.0000 | 9.0000 | `differs` |
| C08 | `basic` | 126 | 117 | 117.0000 | -9.0000 | `differs` |
| C04 | `rest_day_friday` | 0 | 9 | 9.0000 | 9.0000 | `differs` |
| C07 | `net` | 496.25 | 496.25 | 487.8499 | -8.4001 | `differs` |
| C07 | `bank_net` | 496.25 | 496.25 | 487.8499 | -8.4001 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| C01 | `basic` | 558 | 468 | 468.0000 | -90.0000 | 0.0000 | `differs` | basic=9.0000, basic=225.0000, basic=9.0000, basic=225.0000 |
| C01 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `rest_day_friday` | 0 | 90 | 90.0000 | 90.0000 | 0.0000 | `differs` | rest_day_work=45.0000, rest_day_work=45.0000 |
| C01 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `allowances` | 50 | 50 | 49.9998 | -0.0002 | -0.0002 | `differs` | allowance_general=0.9615, allowance_general=24.0384, allowance_general=0.9615, allowance_general=24.0384 |
| C01 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=100.0000 |
| C01 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C01 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| C01 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C01 | `gross` | 608 | 608 | 607.9998 | -0.0002 | -0.0002 | `differs` | — |
| C01 | `total_deductions` | 121.75 | 121.75 | 121.7500 | 0.0000 | 0.0000 | `match` | — |
| C01 | `net` | 486.25 | 486.25 | 486.2498 | -0.0002 | -0.0002 | `differs` | — |
| C01 | `bank_net` | 486.25 | 486.25 | 486.2498 | -0.0002 | -0.0002 | `differs` | — |
| C02 | `basic` | 171 | 153 | 153.0000 | -18.0000 | 0.0000 | `differs` | basic=9.0000, basic=144.0000 |
| C02 | `overtime` | 0 | 18 | 18.0000 | 18.0000 | 0.0000 | `differs` | overtime=18.0000 |
| C02 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C02 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C02 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C02 | `gross` | 171 | 171 | 171.0000 | 0.0000 | 0.0000 | `match` | — |
| C02 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C02 | `net` | 171 | 171 | 171.0000 | 0.0000 | 0.0000 | `match` | — |
| C02 | `bank_net` | 171 | 171 | 171.0000 | 0.0000 | 0.0000 | `match` | — |
| C03 | `basic` | 323 | 287 | 287.0000 | -36.0000 | 0.0000 | `differs` | basic=10.0000, basic=250.0000, basic=9.0000, basic=18.0000 |
| C03 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `rest_day_friday` | 0 | 36 | 36.0000 | 36.0000 | 0.0000 | `differs` | rest_day_work=36.0000 |
| C03 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `allowances` | 27.8846153846153846 | 27.88461538461538461538461538 | 27.8844 | -0.0002153846153846 | -0.00021538461538461538461538 | `differs` | allowance_general=0.9615, allowance_general=24.0384, allowance_general=0.9615, allowance_general=1.9230 |
| C03 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C03 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C03 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C03 | `gross` | 350.88461538461539 | 350.8846153846153846153846154 | 350.8844 | -0.00021538461539 | -0.0002153846153846153846154 | `differs` | — |
| C03 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C03 | `net` | 350.88461538461539 | 350.8846153846153846153846154 | 350.8844 | -0.00021538461539 | -0.0002153846153846153846154 | `differs` | — |
| C03 | `bank_net` | 350.88 | 350.88 | 350.8844 | 0.0044 | 0.0044 | `differs` | — |
| C04 | `basic` | 396 | 234 | 234.0000 | -162.0000 | 0.0000 | `differs` | basic=9.0000, basic=225.0000 |
| C04 | `overtime` | 0 | 153 | 153.0000 | 153.0000 | 0.0000 | `differs` | overtime=153.0000 |
| C04 | `rest_day_friday` | 0 | 9 | 9.0000 | 9.0000 | 0.0000 | `differs` | rest_day_work=9.0000 |
| C04 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C04 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| C04 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C04 | `gross` | 396 | 396 | 396.0000 | 0.0000 | 0.0000 | `match` | — |
| C04 | `total_deductions` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | — |
| C04 | `net` | 374.25 | 374.25 | 374.2500 | 0.0000 | 0.0000 | `match` | — |
| C04 | `bank_net` | 374.25 | 374.25 | 374.2500 | 0.0000 | 0.0000 | `match` | — |
| C05 | `basic` | 324 | 216 | 216.0000 | -108.0000 | 0.0000 | `differs` | basic=9.0000, basic=207.0000 |
| C05 | `overtime` | 0 | 90 | 90.0000 | 90.0000 | 0.0000 | `differs` | overtime=90.0000 |
| C05 | `rest_day_friday` | 0 | 18 | 18.0000 | 18.0000 | 0.0000 | `differs` | rest_day_work=18.0000 |
| C05 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C05 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C05 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C05 | `gross` | 324 | 324 | 324.0000 | 0.0000 | 0.0000 | `match` | — |
| C05 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C05 | `net` | 324 | 324 | 324.0000 | 0.0000 | 0.0000 | `match` | — |
| C05 | `bank_net` | 324 | 324 | 324.0000 | 0.0000 | 0.0000 | `match` | — |
| C06 | `basic` | 492.75 | 371.25 | 371.2500 | -121.5000 | 0.0000 | `differs` | basic=2.2500, basic=135.0000, basic=9.0000, basic=225.0000 |
| C06 | `overtime` | 0 | 76.5 | 76.5000 | 76.5000 | 0.0000 | `differs` | overtime=9.0000, overtime=67.5000 |
| C06 | `rest_day_friday` | 0 | 45 | 45.0000 | 45.0000 | 0.0000 | `differs` | rest_day_work=9.0000, rest_day_work=36.0000 |
| C06 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C06 | `allowances` | 25 | 25 | 24.9999 | -0.0001 | -0.0001 | `differs` | allowance_general=0.9615, allowance_general=24.0384 |
| C06 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C06 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C06 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C06 | `advance_recovery` | 150 | 150 | 150.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=150.0000 |
| C06 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C06 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| C06 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C06 | `gross` | 517.75 | 517.75 | 517.7499 | -0.0001 | -0.0001 | `differs` | — |
| C06 | `total_deductions` | 171.75 | 171.75 | 171.7500 | 0.0000 | 0.0000 | `match` | — |
| C06 | `net` | 346 | 346 | 345.9999 | -0.0001 | -0.0001 | `differs` | — |
| C06 | `bank_net` | 346 | 346 | 345.9999 | -0.0001 | -0.0001 | `differs` | — |
| C07 | `basic` | 868 | 728 | 728.0000 | -140.0000 | 0.0000 | `differs` | basic=18.0000, basic=450.0000, basic=10.0000, basic=250.0000 |
| C07 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `rest_day_friday` | 0 | 140 | 140.0000 | 140.0000 | 0.0000 | `differs` | rest_day_work=90.0000, rest_day_work=50.0000 |
| C07 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `allowances` | 50 | 50 | 49.9998 | -0.0002 | -0.0002 | `differs` | allowance_general=0.9615, allowance_general=24.0384, allowance_general=0.9615, allowance_general=24.0384 |
| C07 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `advance_recovery` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=400.0000 |
| C07 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C07 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| C07 | `income_tax` | 0 | 0 | 8.3999 | 8.3999 | 8.3999 | `differs` | income_tax=8.3999 |
| C07 | `gross` | 918 | 918 | 917.9998 | -0.0002 | -0.0002 | `differs` | — |
| C07 | `total_deductions` | 421.75 | 421.75 | 430.1499 | 8.3999 | 8.3999 | `differs` | — |
| C07 | `net` | 496.25 | 496.25 | 487.8499 | -8.4001 | -8.4001 | `differs` | — |
| C07 | `bank_net` | 496.25 | 496.25 | 487.8499 | -8.4001 | -8.4001 | `differs` | — |
| C08 | `basic` | 126 | 117 | 117.0000 | -9.0000 | 0.0000 | `differs` | basic=9.0000, basic=18.0000, basic=9.0000, basic=81.0000 |
| C08 | `overtime` | 0 | 9 | 9.0000 | 9.0000 | 0.0000 | `differs` | overtime=9.0000 |
| C08 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `allowances` | 9.615384615384617 | 9.615384615384615384615384615 | 9.6153 | -0.000084615384617 | -0.000084615384615384615384615 | `differs` | allowance_general=0.9615, allowance_general=8.6538 |
| C08 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C08 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C08 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C08 | `gross` | 135.61538461538461 | 135.6153846153846153846153846 | 135.6153 | -0.00008461538461 | -0.0000846153846153846153846 | `differs` | — |
| C08 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C08 | `net` | 135.61538461538461 | 135.6153846153846153846153846 | 135.6153 | -0.00008461538461 | -0.0000846153846153846153846 | `differs` | — |
| C08 | `bank_net` | 135.61 | 135.61 | 135.6153 | 0.0053 | 0.0053 | `differs` | — |
| C09 | `basic` | 9 | 9 | 9.0000 | 0.0000 | 0.0000 | `match` | basic=0.0000, basic=9.0000 |
| C09 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C09 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C09 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C09 | `gross` | 9 | 9 | 9.0000 | 0.0000 | 0.0000 | `match` | — |
| C09 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C09 | `net` | 9 | 9 | 9.0000 | 0.0000 | 0.0000 | `match` | — |
| C09 | `bank_net` | 9 | 9 | 9.0000 | 0.0000 | 0.0000 | `match` | — |
| C10 | `basic` | 36 | 36 | 36.0000 | 0.0000 | 0.0000 | `match` | basic=9.0000, basic=27.0000 |
| C10 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C10 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C10 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C10 | `gross` | 36 | 36 | 36.0000 | 0.0000 | 0.0000 | `match` | — |
| C10 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C10 | `net` | 36 | 36 | 36.0000 | 0.0000 | 0.0000 | `match` | — |
| C10 | `bank_net` | 36 | 36 | 36.0000 | 0.0000 | 0.0000 | `match` | — |
| C11 | `basic` | 360 | 234 | 234.0000 | -126.0000 | 0.0000 | `differs` | basic=9.0000, basic=225.0000 |
| C11 | `overtime` | 0 | 126 | 126.0000 | 126.0000 | 0.0000 | `differs` | overtime=9.0000, overtime=117.0000 |
| C11 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C11 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| C11 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C11 | `gross` | 360 | 360 | 360.0000 | 0.0000 | 0.0000 | `match` | — |
| C11 | `total_deductions` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | — |
| C11 | `net` | 338.25 | 338.25 | 338.2500 | 0.0000 | 0.0000 | `match` | — |
| C11 | `bank_net` | 338.25 | 338.25 | 338.2500 | 0.0000 | 0.0000 | `match` | — |
| C12 | `basic` | 13.5 | 13.5 | 13.5000 | 0.0000 | 0.0000 | `match` | basic=0.0000, basic=13.5000 |
| C12 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `allowances` | 1.9230769230769232 | 1.923076923076923076923076923 | 1.9230 | -0.0000769230769232 | -0.000076923076923076923076923 | `differs` | allowance_general=0.0000, allowance_general=1.9230 |
| C12 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C12 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C12 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C12 | `gross` | 15.423076923076924 | 15.42307692307692307692307692 | 15.4230 | -0.000076923076924 | -0.00007692307692307692307692 | `differs` | — |
| C12 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C12 | `net` | 15.423076923076924 | 15.42307692307692307692307692 | 15.4230 | -0.000076923076924 | -0.00007692307692307692307692 | `differs` | — |
| C12 | `bank_net` | 15.42 | 15.42 | 15.4230 | 0.0030 | 0.0030 | `differs` | — |
| C13 | `basic` | 45 | 9 | 9.0000 | -36.0000 | 0.0000 | `differs` | basic=9.0000, basic=0.0000 |
| C13 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `rest_day_friday` | 0 | 36 | 36.0000 | 36.0000 | 0.0000 | `differs` | rest_day_work=36.0000 |
| C13 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `allowances` | 0.9615384615384616 | 0.9615384615384615384615384615 | 0.9615 | -0.0000384615384616 | -0.0000384615384615384615384615 | `differs` | allowance_general=0.9615, allowance_general=0.0000 |
| C13 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C13 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C13 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C13 | `gross` | 45.96153846153846 | 45.96153846153846153846153846 | 45.9615 | -0.00003846153846 | -0.00003846153846153846153846 | `differs` | — |
| C13 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C13 | `net` | 45.96153846153846 | 45.96153846153846153846153846 | 45.9615 | -0.00003846153846 | -0.00003846153846153846153846 | `differs` | — |
| C13 | `bank_net` | 45.96 | 45.96 | 45.9615 | 0.0015 | 0.0015 | `differs` | — |
| C14 | `basic` | 18 | 18 | 18.0000 | 0.0000 | 0.0000 | `match` | basic=0.0000, basic=18.0000 |
| C14 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `allowances` | 1.9230769230769231 | 1.923076923076923076923076923 | 1.9230 | -0.0000769230769231 | -0.000076923076923076923076923 | `differs` | allowance_general=0.0000, allowance_general=1.9230 |
| C14 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| C14 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C14 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| C14 | `gross` | 19.923076923076923 | 19.92307692307692307692307692 | 19.9230 | -0.000076923076923 | -0.00007692307692307692307692 | `differs` | — |
| C14 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| C14 | `net` | 19.923076923076923 | 19.92307692307692307692307692 | 19.9230 | -0.000076923076923 | -0.00007692307692307692307692 | `differs` | — |
| C14 | `bank_net` | 19.92 | 19.92 | 19.9230 | 0.0030 | 0.0030 | `differs` | — |

## Per-contract comparisons

Mode: `per_contract_when_identified; person aggregate still compared in rows`; rows: 304; statuses: differs=81, match=223.

| Alias | Contract | SALARY row | Category | Workbook JOD | Written-rule JOD | System JOD | Status |
|---|---|---:|---|---:|---:|---:|---|
| C01 | P | 28 | `basic` | 279 | 234 | 234.0000 | `differs` |
| C01 | P | 28 | `overtime` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `rest_day_friday` | 0 | 45 | 45.0000 | `differs` |
| C01 | P | 28 | `holiday` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C01 | P | 28 | `salary_difference` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `advance_recovery` | 100 | 100 | 100.0000 | `match` |
| C01 | P | 28 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C01 | P | 28 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| C01 | P | 28 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C01 | P | 28 | `gross` | 304 | 304 | 303.9999 | `differs` |
| C01 | P | 28 | `total_deductions` | 121.75 | 121.75 | 121.7500 | `match` |
| C01 | P | 28 | `net` | 182.25 | 182.25 | 182.2499 | `differs` |
| C01 | P | 28 | `bank_net` | 182.25 | 182.25 | 182.2499 | `differs` |
| C01 | S | 29 | `basic` | 279 | 234 | 234.0000 | `differs` |
| C01 | S | 29 | `overtime` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `rest_day_friday` | 0 | 45 | 45.0000 | `differs` |
| C01 | S | 29 | `holiday` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C01 | S | 29 | `salary_difference` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C01 | S | 29 | `income_tax` | 0 | 0 | 0 | `match` |
| C01 | S | 29 | `gross` | 304 | 304 | 303.9999 | `differs` |
| C01 | S | 29 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C01 | S | 29 | `net` | 304 | 304 | 303.9999 | `differs` |
| C01 | S | 29 | `bank_net` | 304 | 304 | 303.9999 | `differs` |
| C02 | P | 30 | `basic` | 171 | 153 | 153.0000 | `differs` |
| C02 | P | 30 | `overtime` | 0 | 18 | 18.0000 | `differs` |
| C02 | P | 30 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `holiday` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `allowances` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `salary_difference` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C02 | P | 30 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C02 | P | 30 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C02 | P | 30 | `gross` | 171 | 171 | 171.0000 | `match` |
| C02 | P | 30 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C02 | P | 30 | `net` | 171 | 171 | 171.0000 | `match` |
| C02 | P | 30 | `bank_net` | 171 | 171 | 171.0000 | `match` |
| C03 | P | 31 | `basic` | 260 | 260 | 260.0000 | `match` |
| C03 | P | 31 | `overtime` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `holiday` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C03 | P | 31 | `salary_difference` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C03 | P | 31 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C03 | P | 31 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C03 | P | 31 | `gross` | 285 | 285 | 284.9999 | `differs` |
| C03 | P | 31 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C03 | P | 31 | `net` | 285 | 285 | 284.9999 | `differs` |
| C03 | P | 31 | `bank_net` | 285 | 285 | 284.9999 | `differs` |
| C03 | S | 44 | `basic` | 63 | 27 | 27.0000 | `differs` |
| C03 | S | 44 | `overtime` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `rest_day_friday` | 0 | 36 | 36.0000 | `differs` |
| C03 | S | 44 | `holiday` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `allowances` | 2.8846153846153846 | 2.884615384615384615384615385 | 2.8845 | `differs` |
| C03 | S | 44 | `salary_difference` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C03 | S | 44 | `income_tax` | 0 | 0 | 0 | `match` |
| C03 | S | 44 | `gross` | 65.88461538461539 | 65.88461538461538461538461538 | 65.8845 | `differs` |
| C03 | S | 44 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C03 | S | 44 | `net` | 65.88461538461539 | 65.88461538461538461538461538 | 65.8845 | `differs` |
| C03 | S | 44 | `bank_net` | 65.88 | 65.88 | 65.8845 | `differs` |
| C04 | P | 32 | `basic` | 396 | 234 | 234.0000 | `differs` |
| C04 | P | 32 | `overtime` | 0 | 153 | 153.0000 | `differs` |
| C04 | P | 32 | `rest_day_friday` | 0 | 9 | 9.0000 | `differs` |
| C04 | P | 32 | `holiday` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `allowances` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `salary_difference` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C04 | P | 32 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| C04 | P | 32 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C04 | P | 32 | `gross` | 396 | 396 | 396.0000 | `match` |
| C04 | P | 32 | `total_deductions` | 21.75 | 21.75 | 21.7500 | `match` |
| C04 | P | 32 | `net` | 374.25 | 374.25 | 374.2500 | `match` |
| C04 | P | 32 | `bank_net` | 374.25 | 374.25 | 374.2500 | `match` |
| C05 | P | 33 | `basic` | 324 | 216 | 216.0000 | `differs` |
| C05 | P | 33 | `overtime` | 0 | 90 | 90.0000 | `differs` |
| C05 | P | 33 | `rest_day_friday` | 0 | 18 | 18.0000 | `differs` |
| C05 | P | 33 | `holiday` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `allowances` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `salary_difference` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C05 | P | 33 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C05 | P | 33 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C05 | P | 33 | `gross` | 324 | 324 | 324.0000 | `match` |
| C05 | P | 33 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C05 | P | 33 | `net` | 324 | 324 | 324.0000 | `match` |
| C05 | P | 33 | `bank_net` | 324 | 324 | 324.0000 | `match` |
| C06 | P | 34 | `basic` | 146.25 | 137.25 | 137.2500 | `differs` |
| C06 | P | 34 | `overtime` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `rest_day_friday` | 0 | 9 | 9.0000 | `differs` |
| C06 | P | 34 | `holiday` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `allowances` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `salary_difference` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `advance_recovery` | 100 | 100 | 150.0000 | `differs` |
| C06 | P | 34 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C06 | P | 34 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| C06 | P | 34 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C06 | P | 34 | `gross` | 146.25 | 146.25 | 146.2500 | `match` |
| C06 | P | 34 | `total_deductions` | 121.75 | 121.75 | 171.7500 | `differs` |
| C06 | P | 34 | `net` | 24.5 | 24.5 | -25.5000 | `differs` |
| C06 | P | 34 | `bank_net` | 24.5 | 24.5 | -25.5000 | `differs` |
| C06 | S | 41 | `basic` | 346.5 | 234 | 234.0000 | `differs` |
| C06 | S | 41 | `overtime` | 0 | 76.5 | 76.5000 | `differs` |
| C06 | S | 41 | `rest_day_friday` | 0 | 36 | 36.0000 | `differs` |
| C06 | S | 41 | `holiday` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C06 | S | 41 | `salary_difference` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `advance_recovery` | 50 | 50 | 0 | `differs` |
| C06 | S | 41 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C06 | S | 41 | `income_tax` | 0 | 0 | 0 | `match` |
| C06 | S | 41 | `gross` | 371.5 | 371.5 | 371.4999 | `differs` |
| C06 | S | 41 | `total_deductions` | 50 | 50 | 0.0000 | `differs` |
| C06 | S | 41 | `net` | 321.5 | 321.5 | 371.4999 | `differs` |
| C06 | S | 41 | `bank_net` | 321.5 | 321.5 | 371.4999 | `differs` |
| C07 | P | 35 | `basic` | 558 | 468 | 468.0000 | `differs` |
| C07 | P | 35 | `overtime` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `rest_day_friday` | 0 | 90 | 90.0000 | `differs` |
| C07 | P | 35 | `holiday` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C07 | P | 35 | `salary_difference` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `advance_recovery` | 400 | 400 | 400.0000 | `match` |
| C07 | P | 35 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C07 | P | 35 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| C07 | P | 35 | `income_tax` | 0 | 0 | 8.3999 | `differs` |
| C07 | P | 35 | `gross` | 583 | 583 | 582.9999 | `differs` |
| C07 | P | 35 | `total_deductions` | 421.75 | 421.75 | 430.1499 | `differs` |
| C07 | P | 35 | `net` | 161.25 | 161.25 | 152.8500 | `differs` |
| C07 | P | 35 | `bank_net` | 161.25 | 161.25 | 152.8500 | `differs` |
| C07 | S | 36 | `basic` | 310 | 260 | 260.0000 | `differs` |
| C07 | S | 36 | `overtime` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `rest_day_friday` | 0 | 50 | 50.0000 | `differs` |
| C07 | S | 36 | `holiday` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `allowances` | 25 | 25 | 24.9999 | `differs` |
| C07 | S | 36 | `salary_difference` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C07 | S | 36 | `income_tax` | 0 | 0 | 0 | `match` |
| C07 | S | 36 | `gross` | 335 | 335 | 334.9999 | `differs` |
| C07 | S | 36 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C07 | S | 36 | `net` | 335 | 335 | 334.9999 | `differs` |
| C07 | S | 36 | `bank_net` | 335 | 335 | 334.9999 | `differs` |
| C08 | P | 37 | `basic` | 27 | 27 | 27.0000 | `match` |
| C08 | P | 37 | `overtime` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `holiday` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `allowances` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `salary_difference` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C08 | P | 37 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C08 | P | 37 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C08 | P | 37 | `gross` | 27 | 27 | 27.0000 | `match` |
| C08 | P | 37 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C08 | P | 37 | `net` | 27 | 27 | 27.0000 | `match` |
| C08 | P | 37 | `bank_net` | 27 | 27 | 27.0000 | `match` |
| C08 | S | 43 | `basic` | 99 | 90 | 90.0000 | `differs` |
| C08 | S | 43 | `overtime` | 0 | 9 | 9.0000 | `differs` |
| C08 | S | 43 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `holiday` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `allowances` | 9.615384615384617 | 9.615384615384615384615384615 | 9.6153 | `differs` |
| C08 | S | 43 | `salary_difference` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C08 | S | 43 | `income_tax` | 0 | 0 | 0 | `match` |
| C08 | S | 43 | `gross` | 108.61538461538461 | 108.6153846153846153846153846 | 108.6153 | `differs` |
| C08 | S | 43 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C08 | S | 43 | `net` | 108.61538461538461 | 108.6153846153846153846153846 | 108.6153 | `differs` |
| C08 | S | 43 | `bank_net` | 108.61 | 108.61 | 108.6153 | `differs` |
| C09 | P | 38 | `basic` | 9 | 9 | 9.0000 | `match` |
| C09 | P | 38 | `overtime` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `holiday` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `allowances` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `salary_difference` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C09 | P | 38 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C09 | P | 38 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C09 | P | 38 | `gross` | 9 | 9 | 9.0000 | `match` |
| C09 | P | 38 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C09 | P | 38 | `net` | 9 | 9 | 9.0000 | `match` |
| C09 | P | 38 | `bank_net` | 9 | 9 | 9.0000 | `match` |
| C10 | P | 39 | `basic` | 36 | 36 | 36.0000 | `match` |
| C10 | P | 39 | `overtime` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `holiday` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `allowances` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `salary_difference` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C10 | P | 39 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C10 | P | 39 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C10 | P | 39 | `gross` | 36 | 36 | 36.0000 | `match` |
| C10 | P | 39 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C10 | P | 39 | `net` | 36 | 36 | 36.0000 | `match` |
| C10 | P | 39 | `bank_net` | 36 | 36 | 36.0000 | `match` |
| C11 | P | 40 | `basic` | 360 | 234 | 234.0000 | `differs` |
| C11 | P | 40 | `overtime` | 0 | 126 | 126.0000 | `differs` |
| C11 | P | 40 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `holiday` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `allowances` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `salary_difference` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C11 | P | 40 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| C11 | P | 40 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C11 | P | 40 | `gross` | 360 | 360 | 360.0000 | `match` |
| C11 | P | 40 | `total_deductions` | 21.75 | 21.75 | 21.7500 | `match` |
| C11 | P | 40 | `net` | 338.25 | 338.25 | 338.2500 | `match` |
| C11 | P | 40 | `bank_net` | 338.25 | 338.25 | 338.2500 | `match` |
| C12 | P | 42 | `allowances` | 1.9230769230769232 | 1.923076923076923076923076923 | 1.9230 | `differs` |
| C12 | P | 42 | `bank_net` | 15.42 | 15.42 | 15.4230 | `differs` |
| C12 | P | 42 | `holiday` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `gross` | 15.423076923076924 | 15.42307692307692307692307692 | 15.4230 | `differs` |
| C12 | P | 42 | `basic` | 13.5 | 13.5 | 13.5000 | `match` |
| C12 | P | 42 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `salary_difference` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C12 | P | 42 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C12 | P | 42 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C12 | P | 42 | `overtime` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C12 | P | 42 | `net` | 15.423076923076924 | 15.42307692307692307692307692 | 15.4230 | `differs` |
| C13 | P | 45 | `basic` | 45 | 9 | 9.0000 | `differs` |
| C13 | P | 45 | `overtime` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `rest_day_friday` | 0 | 36 | 36.0000 | `differs` |
| C13 | P | 45 | `holiday` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `allowances` | 0.9615384615384616 | 0.9615384615384615384615384615 | 0.9615 | `differs` |
| C13 | P | 45 | `salary_difference` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C13 | P | 45 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C13 | P | 45 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C13 | P | 45 | `gross` | 45.96153846153846 | 45.96153846153846153846153846 | 45.9615 | `differs` |
| C13 | P | 45 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C13 | P | 45 | `net` | 45.96153846153846 | 45.96153846153846153846153846 | 45.9615 | `differs` |
| C13 | P | 45 | `bank_net` | 45.96 | 45.96 | 45.9615 | `differs` |
| C14 | P | 46 | `basic` | 18 | 18 | 18.0000 | `match` |
| C14 | P | 46 | `overtime` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `holiday` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `allowances` | 1.9230769230769231 | 1.923076923076923076923076923 | 1.9230 | `differs` |
| C14 | P | 46 | `salary_difference` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `advance_recovery` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `other_adjustments` | 0 | 0 | 0 | `match` |
| C14 | P | 46 | `social_security` | 0 | 0 | 0.0000 | `match` |
| C14 | P | 46 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| C14 | P | 46 | `gross` | 19.923076923076923 | 19.92307692307692307692307692 | 19.9230 | `differs` |
| C14 | P | 46 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| C14 | P | 46 | `net` | 19.923076923076923 | 19.92307692307692307692307692 | 19.9230 | `differs` |
| C14 | P | 46 | `bank_net` | 19.92 | 19.92 | 19.9230 | `differs` |
