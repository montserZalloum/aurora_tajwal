# Payslip comparison

Client: `cementra-other` · period: `2026-05` · database: `tajwal_qa_cemo05_202605_snap_computed_r2` · payroll run: `01M4WZYMBSJDMMQT4Z0AK7PC5Z` · status: `completed`.

Expected source: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05o/qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/data/stage3-cemo05-payslip-expected-audit.json`. System readback: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05o/qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/data/stage3-cemo05-payslips-comparator.json`.

Compared 150 alias/category rows for 10 expected employees and 10 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 25 |
| `match` | 125 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_recovery` | 10 | 10 | 0 | 0 |
| `allowances` | 10 | 6 | 4 | 0 |
| `annual_leave_pay` | 10 | 10 | 0 | 0 |
| `basic` | 10 | 5 | 5 | 0 |
| `gross` | 10 | 6 | 4 | 0 |
| `holiday` | 10 | 10 | 0 | 0 |
| `income_tax` | 10 | 9 | 1 | 0 |
| `net` | 10 | 5 | 5 | 0 |
| `other_adjustments` | 10 | 10 | 0 | 0 |
| `overtime` | 10 | 5 | 5 | 0 |
| `rest_day_friday` | 10 | 10 | 0 | 0 |
| `salary_difference` | 10 | 10 | 0 | 0 |
| `sick_leave_pay` | 10 | 10 | 0 | 0 |
| `social_security` | 10 | 10 | 0 | 0 |
| `total_deductions` | 10 | 9 | 1 | 0 |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| O06 | `overtime` | 0 | 279 | 279.0000 | 279.0000 | `differs` |
| O06 | `basic` | 558 | 279 | 279.0000 | -279.0000 | `differs` |
| O10 | `overtime` | 0 | 126 | 126.0000 | 126.0000 | `differs` |
| O10 | `basic` | 333 | 207 | 207.0000 | -126.0000 | `differs` |
| O01 | `overtime` | 0 | 27 | 27.0000 | 27.0000 | `differs` |
| O01 | `basic` | 243 | 216 | 216.0000 | -27.0000 | `differs` |
| O02 | `overtime` | 0 | 11.25 | 11.2500 | 11.2500 | `differs` |
| O02 | `basic` | 389.25 | 378 | 378.0000 | -11.2500 | `differs` |
| O05 | `overtime` | 0 | 9 | 9.0000 | 9.0000 | `differs` |
| O05 | `basic` | 225 | 216 | 216.0000 | -9.0000 | `differs` |
| O04 | `total_deductions` | 221.75 | 221.75 | 230.1500 | 8.4000 | `differs` |
| O04 | `net` | 696.25 | 696.25 | 687.8500 | -8.4000 | `differs` |
| O04 | `income_tax` | 0 | 0 | 8.4000 | 8.4000 | `differs` |
| O02 | `net` | 209.43548387096774 | 201.370967741935483870967742 | 201.3708 | -8.06468387096774 | `differs` |
| O02 | `gross` | 431.18548387096774 | 423.120967741935483870967742 | 423.1208 | -8.06468387096774 | `differs` |
| O02 | `allowances` | 41.93548387096774 | 33.87096774193548387096774194 | 33.8708 | -8.06468387096774 | `differs` |
| O09 | `net` | 285 | 280.9677419354838709677419355 | 280.9677 | -4.0323 | `differs` |
| O09 | `gross` | 285 | 280.9677419354838709677419355 | 280.9677 | -4.0323 | `differs` |
| O09 | `allowances` | 25 | 20.96774193548387096774193548 | 20.9677 | -4.0323 | `differs` |
| O03 | `allowances` | 1.1904761904761905 | 0.8064516129032258064516129032 | 0.8064 | -0.3840761904761905 | `differs` |
| O03 | `net` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | -0.38407619047619 | `differs` |
| O03 | `gross` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | -0.38407619047619 | `differs` |
| O08 | `net` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | -0.000006451612904 | `differs` |
| O08 | `gross` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | -0.000006451612904 | `differs` |
| O08 | `allowances` | 3.225806451612903 | 3.225806451612903225806451613 | 3.2258 | -0.000006451612903 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| O01 | `basic` | 243 | 216 | 216.0000 | -27.0000 | 0.0000 | `differs` | basic=216.0000 |
| O01 | `overtime` | 0 | 27 | 27.0000 | 27.0000 | 0.0000 | `differs` | overtime=27.0000 |
| O01 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O01 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O01 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O01 | `gross` | 243 | 243 | 243.0000 | 0.0000 | 0.0000 | `match` | — |
| O01 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O01 | `net` | 243 | 243 | 243.0000 | 0.0000 | 0.0000 | `match` | — |
| O02 | `basic` | 389.25 | 378 | 378.0000 | -11.2500 | 0.0000 | `differs` | basic=189.0000, basic=189.0000 |
| O02 | `overtime` | 0 | 11.25 | 11.2500 | 11.2500 | 0.0000 | `differs` | overtime=11.2500 |
| O02 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `allowances` | 41.93548387096774 | 33.87096774193548387096774194 | 33.8708 | -8.06468387096774 | -0.00016774193548387096774194 | `differs` | allowance_general=16.9354, allowance_general=16.9354 |
| O02 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `advance_recovery` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=200.0000 |
| O02 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O02 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| O02 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O02 | `gross` | 431.18548387096774 | 423.120967741935483870967742 | 423.1208 | -8.06468387096774 | -0.000167741935483870967742 | `differs` | — |
| O02 | `total_deductions` | 221.75 | 221.75 | 221.7500 | 0.0000 | 0.0000 | `match` | — |
| O02 | `net` | 209.43548387096774 | 201.370967741935483870967742 | 201.3708 | -8.06468387096774 | -0.000167741935483870967742 | `differs` | — |
| O03 | `basic` | 9 | 9 | 9.0000 | 0.0000 | 0.0000 | `match` | basic=9.0000 |
| O03 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `allowances` | 1.1904761904761905 | 0.8064516129032258064516129032 | 0.8064 | -0.3840761904761905 | -0.0000516129032258064516129032 | `differs` | allowance_general=0.8064 |
| O03 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O03 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O03 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O03 | `gross` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | -0.38407619047619 | -0.000051612903225806451612903 | `differs` | — |
| O03 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O03 | `net` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | -0.38407619047619 | -0.000051612903225806451612903 | `differs` | — |
| O04 | `basic` | 868 | 868 | 868.0000 | 0.0000 | 0.0000 | `match` | basic=310.0000, basic=558.0000 |
| O04 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `allowances` | 50 | 50 | 50.0000 | 0.0000 | 0.0000 | `match` | allowance_general=25.0000, allowance_general=25.0000 |
| O04 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `advance_recovery` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=200.0000 |
| O04 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O04 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| O04 | `income_tax` | 0 | 0 | 8.4000 | 8.4000 | 8.4000 | `differs` | income_tax=8.4000 |
| O04 | `gross` | 918 | 918 | 918.0000 | 0.0000 | 0.0000 | `match` | — |
| O04 | `total_deductions` | 221.75 | 221.75 | 230.1500 | 8.4000 | 8.4000 | `differs` | — |
| O04 | `net` | 696.25 | 696.25 | 687.8500 | -8.4000 | -8.4000 | `differs` | — |
| O05 | `basic` | 225 | 216 | 216.0000 | -9.0000 | 0.0000 | `differs` | basic=216.0000 |
| O05 | `overtime` | 0 | 9 | 9.0000 | 9.0000 | 0.0000 | `differs` | overtime=9.0000 |
| O05 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O05 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O05 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O05 | `gross` | 225 | 225 | 225.0000 | 0.0000 | 0.0000 | `match` | — |
| O05 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O05 | `net` | 225 | 225 | 225.0000 | 0.0000 | 0.0000 | `match` | — |
| O06 | `basic` | 558 | 279 | 279.0000 | -279.0000 | 0.0000 | `differs` | basic=279.0000 |
| O06 | `overtime` | 0 | 279 | 279.0000 | 279.0000 | 0.0000 | `differs` | overtime=279.0000 |
| O06 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `allowances` | 50 | 50 | 50.0000 | 0.0000 | 0.0000 | `match` | allowance_general=50.0000 |
| O06 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | advance_repayment=100.0000 |
| O06 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O06 | `social_security` | 21.75 | 21.75 | 21.7500 | 0.0000 | 0.0000 | `match` | ss_employee=21.7500 |
| O06 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O06 | `gross` | 608 | 608 | 608.0000 | 0.0000 | 0.0000 | `match` | — |
| O06 | `total_deductions` | 121.75 | 121.75 | 121.7500 | 0.0000 | 0.0000 | `match` | — |
| O06 | `net` | 486.25 | 486.25 | 486.2500 | 0.0000 | 0.0000 | `match` | — |
| O07 | `basic` | 18 | 18 | 18.0000 | 0.0000 | 0.0000 | `match` | basic=18.0000 |
| O07 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O07 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O07 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O07 | `gross` | 18 | 18 | 18.0000 | 0.0000 | 0.0000 | `match` | — |
| O07 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O07 | `net` | 18 | 18 | 18.0000 | 0.0000 | 0.0000 | `match` | — |
| O08 | `basic` | 36 | 36 | 36.0000 | 0.0000 | 0.0000 | `match` | basic=36.0000 |
| O08 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `allowances` | 3.225806451612903 | 3.225806451612903225806451613 | 3.2258 | -0.000006451612903 | -0.000006451612903225806451613 | `differs` | allowance_general=3.2258 |
| O08 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O08 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O08 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O08 | `gross` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | -0.000006451612904 | -0.00000645161290322580645161 | `differs` | — |
| O08 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O08 | `net` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | -0.000006451612904 | -0.00000645161290322580645161 | `differs` | — |
| O09 | `basic` | 260 | 260 | 260.0000 | 0.0000 | 0.0000 | `match` | basic=260.0000 |
| O09 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `allowances` | 25 | 20.96774193548387096774193548 | 20.9677 | -4.0323 | -0.00004193548387096774193548 | `differs` | allowance_general=20.9677 |
| O09 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O09 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O09 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O09 | `gross` | 285 | 280.9677419354838709677419355 | 280.9677 | -4.0323 | -0.0000419354838709677419355 | `differs` | — |
| O09 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O09 | `net` | 285 | 280.9677419354838709677419355 | 280.9677 | -4.0323 | -0.0000419354838709677419355 | `differs` | — |
| O10 | `basic` | 333 | 207 | 207.0000 | -126.0000 | 0.0000 | `differs` | basic=207.0000 |
| O10 | `overtime` | 0 | 126 | 126.0000 | 126.0000 | 0.0000 | `differs` | overtime=126.0000 |
| O10 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `other_adjustments` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| O10 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O10 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| O10 | `gross` | 333 | 333 | 333.0000 | 0.0000 | 0.0000 | `match` | — |
| O10 | `total_deductions` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| O10 | `net` | 333 | 333 | 333.0000 | 0.0000 | 0.0000 | `match` | — |

## Per-contract comparisons

Mode: `per_contract_when_identified; person aggregate still compared in rows`; rows: 180; statuses: differs=32, match=148.

| Alias | Contract | SALARY row | Category | Workbook JOD | Written-rule JOD | System JOD | Status |
|---|---|---:|---|---:|---:|---:|---|
| O01 | P | 28 | `basic` | 243 | 216 | 216.0000 | `differs` |
| O01 | P | 28 | `overtime` | 0 | 27 | 27.0000 | `differs` |
| O01 | P | 28 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `holiday` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `allowances` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `salary_difference` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O01 | P | 28 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O01 | P | 28 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O01 | P | 28 | `gross` | 243 | 243 | 243.0000 | `match` |
| O01 | P | 28 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O01 | P | 28 | `net` | 243 | 243 | 243.0000 | `match` |
| O02 | P | 29 | `basic` | 189 | 189 | 189.0000 | `match` |
| O02 | P | 29 | `overtime` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `holiday` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `allowances` | 25 | 16.93548387096774193548387097 | 16.9354 | `differs` |
| O02 | P | 29 | `salary_difference` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `advance_recovery` | 150 | 150 | 200.0000 | `differs` |
| O02 | P | 29 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O02 | P | 29 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| O02 | P | 29 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O02 | P | 29 | `gross` | 214 | 205.935483870967741935483871 | 205.9354 | `differs` |
| O02 | P | 29 | `total_deductions` | 171.75 | 171.75 | 221.7500 | `differs` |
| O02 | P | 29 | `net` | 42.25 | 34.185483870967741935483871 | -15.8146 | `differs` |
| O02 | S | 30 | `basic` | 200.25 | 189 | 189.0000 | `differs` |
| O02 | S | 30 | `overtime` | 0 | 11.25 | 11.2500 | `differs` |
| O02 | S | 30 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `holiday` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `allowances` | 16.93548387096774 | 16.93548387096774193548387097 | 16.9354 | `differs` |
| O02 | S | 30 | `salary_difference` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `advance_recovery` | 50 | 50 | 0 | `differs` |
| O02 | S | 30 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O02 | S | 30 | `income_tax` | 0 | 0 | 0 | `match` |
| O02 | S | 30 | `gross` | 217.18548387096774 | 217.185483870967741935483871 | 217.1854 | `differs` |
| O02 | S | 30 | `total_deductions` | 50 | 50 | 0.0000 | `differs` |
| O02 | S | 30 | `net` | 167.18548387096774 | 167.185483870967741935483871 | 217.1854 | `differs` |
| O03 | P | 31 | `basic` | 9 | 9 | 9.0000 | `match` |
| O03 | P | 31 | `overtime` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `holiday` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `allowances` | 1.1904761904761905 | 0.8064516129032258064516129032 | 0.8064 | `differs` |
| O03 | P | 31 | `salary_difference` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O03 | P | 31 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O03 | P | 31 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O03 | P | 31 | `gross` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | `differs` |
| O03 | P | 31 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O03 | P | 31 | `net` | 10.19047619047619 | 9.806451612903225806451612903 | 9.8064 | `differs` |
| O04 | P | 32 | `basic` | 310 | 310 | 310.0000 | `match` |
| O04 | P | 32 | `overtime` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `holiday` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `allowances` | 25 | 25 | 25.0000 | `match` |
| O04 | P | 32 | `salary_difference` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `advance_recovery` | 200 | 200 | 200.0000 | `match` |
| O04 | P | 32 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O04 | P | 32 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| O04 | P | 32 | `income_tax` | 0 | 0 | 8.4000 | `differs` |
| O04 | P | 32 | `gross` | 335 | 335 | 335.0000 | `match` |
| O04 | P | 32 | `total_deductions` | 221.75 | 221.75 | 230.1500 | `differs` |
| O04 | P | 32 | `net` | 113.25 | 113.25 | 104.8500 | `differs` |
| O04 | S | 33 | `basic` | 558 | 558 | 558.0000 | `match` |
| O04 | S | 33 | `overtime` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `holiday` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `allowances` | 25 | 25 | 25.0000 | `match` |
| O04 | S | 33 | `salary_difference` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O04 | S | 33 | `income_tax` | 0 | 0 | 0 | `match` |
| O04 | S | 33 | `gross` | 583 | 583 | 583.0000 | `match` |
| O04 | S | 33 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O04 | S | 33 | `net` | 583 | 583 | 583.0000 | `match` |
| O05 | P | 34 | `basic` | 225 | 216 | 216.0000 | `differs` |
| O05 | P | 34 | `overtime` | 0 | 9 | 9.0000 | `differs` |
| O05 | P | 34 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `holiday` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `allowances` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `salary_difference` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O05 | P | 34 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O05 | P | 34 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O05 | P | 34 | `gross` | 225 | 225 | 225.0000 | `match` |
| O05 | P | 34 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O05 | P | 34 | `net` | 225 | 225 | 225.0000 | `match` |
| O06 | P | 35 | `basic` | 558 | 279 | 279.0000 | `differs` |
| O06 | P | 35 | `overtime` | 0 | 279 | 279.0000 | `differs` |
| O06 | P | 35 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `holiday` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `allowances` | 50 | 50 | 50.0000 | `match` |
| O06 | P | 35 | `salary_difference` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `advance_recovery` | 100 | 100 | 100.0000 | `match` |
| O06 | P | 35 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O06 | P | 35 | `social_security` | 21.75 | 21.75 | 21.7500 | `match` |
| O06 | P | 35 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O06 | P | 35 | `gross` | 608 | 608 | 608.0000 | `match` |
| O06 | P | 35 | `total_deductions` | 121.75 | 121.75 | 121.7500 | `match` |
| O06 | P | 35 | `net` | 486.25 | 486.25 | 486.2500 | `match` |
| O07 | P | 36 | `basic` | 18 | 18 | 18.0000 | `match` |
| O07 | P | 36 | `overtime` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `holiday` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `allowances` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `salary_difference` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O07 | P | 36 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O07 | P | 36 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O07 | P | 36 | `gross` | 18 | 18 | 18.0000 | `match` |
| O07 | P | 36 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O07 | P | 36 | `net` | 18 | 18 | 18.0000 | `match` |
| O08 | P | 37 | `basic` | 36 | 36 | 36.0000 | `match` |
| O08 | P | 37 | `overtime` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `holiday` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `allowances` | 3.225806451612903 | 3.225806451612903225806451613 | 3.2258 | `differs` |
| O08 | P | 37 | `salary_difference` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O08 | P | 37 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O08 | P | 37 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O08 | P | 37 | `gross` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | `differs` |
| O08 | P | 37 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O08 | P | 37 | `net` | 39.225806451612904 | 39.22580645161290322580645161 | 39.2258 | `differs` |
| O09 | P | 38 | `basic` | 260 | 260 | 260.0000 | `match` |
| O09 | P | 38 | `overtime` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `holiday` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `allowances` | 25 | 20.96774193548387096774193548 | 20.9677 | `differs` |
| O09 | P | 38 | `salary_difference` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O09 | P | 38 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O09 | P | 38 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O09 | P | 38 | `gross` | 285 | 280.9677419354838709677419355 | 280.9677 | `differs` |
| O09 | P | 38 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O09 | P | 38 | `net` | 285 | 280.9677419354838709677419355 | 280.9677 | `differs` |
| O10 | P | 39 | `basic` | 333 | 207 | 207.0000 | `differs` |
| O10 | P | 39 | `overtime` | 0 | 126 | 126.0000 | `differs` |
| O10 | P | 39 | `rest_day_friday` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `holiday` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `allowances` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `salary_difference` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `sick_leave_pay` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `annual_leave_pay` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `advance_recovery` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `other_adjustments` | 0 | 0 | 0 | `match` |
| O10 | P | 39 | `social_security` | 0 | 0 | 0.0000 | `match` |
| O10 | P | 39 | `income_tax` | 0 | 0 | 0.0000 | `match` |
| O10 | P | 39 | `gross` | 333 | 333 | 333.0000 | `match` |
| O10 | P | 39 | `total_deductions` | 0 | 0 | 0.0000 | `match` |
| O10 | P | 39 | `net` | 333 | 333 | 333.0000 | `match` |
