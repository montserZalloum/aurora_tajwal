# Payslip comparison

Client: `maint` · period: `2026-05` · database: `tajwal_qa_maint05_202605_snap_computed_r2` · payroll run: `01M4ZD8TC1A5PYBNQEJZRPZ2VY` · status: `completed`.

Expected source: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-maint05/qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/stage2-maint05-payslips-expected-adapter.json`. System readback: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-maint05/qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/stage2-maint05-payslips-comparator.json`.

Compared 714 alias/category rows for 42 expected employees and 42 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 270 |
| `match` | 402 |
| `not_comparable` | 42 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_repayment_total` | 42 | 42 | 0 | 0 |
| `allowances` | 42 | 16 | 26 | 0 |
| `annual_leave_pay` | 42 | 42 | 0 | 0 |
| `bank_transfer_net` | 42 | 0 | 0 | 42 |
| `basic` | 42 | 5 | 37 | 0 |
| `gross` | 42 | 0 | 42 | 0 |
| `holiday_allowance` | 42 | 42 | 0 | 0 |
| `income_tax` | 42 | 19 | 23 | 0 |
| `net` | 42 | 0 | 42 | 0 |
| `other_deductions` | 42 | 41 | 1 | 0 |
| `overtime` | 42 | 4 | 38 | 0 |
| `public_holiday_work` | 42 | 4 | 38 | 0 |
| `rest_day_work` | 42 | 27 | 15 | 0 |
| `rest_entitlement` | 42 | 42 | 0 | 0 |
| `salary_difference` | 42 | 41 | 1 | 0 |
| `sick_leave_pay` | 42 | 38 | 4 | 0 |
| `social_security` | 42 | 39 | 3 | 0 |

## Component quantity comparisons

Expected component hours are compared with the mapped payslip lines; money remains compared independently above.

| Status | Rows |
|---|---:|
| `differs` | 78 |
| `match` | 258 |

| Alias | Component | Workbook h | Written-rule h | System h | Δ workbook | Δ written rule | Status |
|---|---|---:|---:|---:|---:|---:|---|
| N01 | `basic` | 115 | 115 | 115.0 | 0.0 | 0.0 | `match` |
| N01 | `rest_entitlement` | 25.333 | 40 | 40.0 | 14.667 | 0.0 | `differs` |
| N01 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N01 | `overtime` | 23.25 | 23.25 | 23.25 | 0.00 | 0.00 | `match` |
| N01 | `rest_day_work` | 11.5 | 11.5 | 11.5 | 0.0 | 0.0 | `match` |
| N01 | `public_holiday_work` | 40.5 | 40.5 | 40.5 | 0.0 | 0.0 | `match` |
| N01 | `sick_leave_pay` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N01 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N02 | `basic` | 152 | 152 | 152.0 | 0.0 | 0.0 | `match` |
| N02 | `rest_entitlement` | 29.332 | 40 | 40.0 | 10.668 | 0.0 | `differs` |
| N02 | `holiday_allowance` | 48 | 0 | 0.0 | -48.0 | 0.0 | `differs` |
| N02 | `overtime` | 52.5 | 52.5 | 52.5 | 0.0 | 0.0 | `match` |
| N02 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N02 | `public_holiday_work` | 32 | 32 | 32.0 | 0.0 | 0.0 | `match` |
| N02 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N02 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N03 | `basic` | 162.5 | 162.5 | 162.5 | 0.0 | 0.0 | `match` |
| N03 | `rest_entitlement` | 13.33332 | 29.21739130434782608695652174 | 29.217222222222222 | 15.883902222222222 | -0.00016908212560408695652174 | `differs` |
| N03 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N03 | `overtime` | 21 | 21 | 21.0 | 0.0 | 0.0 | `match` |
| N03 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N03 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N03 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N03 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N04 | `basic` | 164.75 | 164.75 | 164.75 | 0.00 | 0.00 | `match` |
| N04 | `rest_entitlement` | 22.666 | 32 | 32.0 | 9.334 | 0.0 | `differs` |
| N04 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N04 | `overtime` | 35.5 | 35.5 | 35.5 | 0.0 | 0.0 | `match` |
| N04 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N04 | `public_holiday_work` | 37 | 37 | 37.0 | 0.0 | 0.0 | `match` |
| N04 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N04 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N05 | `basic` | 136 | 136 | 136.0 | 0.0 | 0.0 | `match` |
| N05 | `rest_entitlement` | 28 | 32 | 32.0 | 4.0 | 0.0 | `differs` |
| N05 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N05 | `overtime` | 30 | 30 | 30.0 | 0.0 | 0.0 | `match` |
| N05 | `rest_day_work` | 7.5 | 7.5 | 7.5 | 0.0 | 0.0 | `match` |
| N05 | `public_holiday_work` | 49 | 49 | 49.0 | 0.0 | 0.0 | `match` |
| N05 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N05 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N06 | `basic` | 150.75 | 150.75 | 150.75 | 0.00 | 0.00 | `match` |
| N06 | `rest_entitlement` | 30.666 | 40 | 40.0 | 9.334 | 0.0 | `differs` |
| N06 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N06 | `overtime` | 20.5 | 20.5 | 20.5 | 0.0 | 0.0 | `match` |
| N06 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N06 | `public_holiday_work` | 15 | 15 | 15.0 | 0.0 | 0.0 | `match` |
| N06 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N06 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N07 | `basic` | 146.5 | 146.5 | 146.5 | 0.0 | 0.0 | `match` |
| N07 | `rest_entitlement` | 29.332 | 32 | 32.0 | 2.668 | 0.0 | `differs` |
| N07 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N07 | `overtime` | 23.5 | 23.5 | 23.5 | 0.0 | 0.0 | `match` |
| N07 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N07 | `public_holiday_work` | 27 | 27 | 27.0 | 0.0 | 0.0 | `match` |
| N07 | `sick_leave_pay` | 24 | 24 | 24.0 | 0.0 | 0.0 | `match` |
| N07 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N08 | `basic` | 158 | 158 | 158.0 | 0.0 | 0.0 | `match` |
| N08 | `rest_entitlement` | 22.666 | 40 | 40.0 | 17.334 | 0.0 | `differs` |
| N08 | `holiday_allowance` | 48 | 0 | 0.0 | -48.0 | 0.0 | `differs` |
| N08 | `overtime` | 33.5 | 33.5 | 33.5 | 0.0 | 0.0 | `match` |
| N08 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N08 | `public_holiday_work` | 26.5 | 26.5 | 26.5 | 0.0 | 0.0 | `match` |
| N08 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N08 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N09 | `basic` | 184 | 184 | 184.0 | 0.0 | 0.0 | `match` |
| N09 | `rest_entitlement` | 16 | 32 | 32.0 | 16.0 | 0.0 | `differs` |
| N09 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N09 | `overtime` | 69.5 | 69.5 | 69.5 | 0.0 | 0.0 | `match` |
| N09 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N09 | `public_holiday_work` | 33 | 33 | 33.0 | 0.0 | 0.0 | `match` |
| N09 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N09 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N10 | `basic` | 158 | 158 | 158.0 | 0.0 | 0.0 | `match` |
| N10 | `rest_entitlement` | 30.666 | 40 | 40.0 | 9.334 | 0.0 | `differs` |
| N10 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N10 | `overtime` | 20 | 20 | 20.0 | 0.0 | 0.0 | `match` |
| N10 | `rest_day_work` | 21.5 | 21.5 | 21.5 | 0.0 | 0.0 | `match` |
| N10 | `public_holiday_work` | 15.5 | 15.5 | 15.5 | 0.0 | 0.0 | `match` |
| N10 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N10 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N11 | `basic` | 138 | 138 | 138.0 | 0.0 | 0.0 | `match` |
| N11 | `rest_entitlement` | 37.333 | 40 | 40.0 | 2.667 | 0.0 | `differs` |
| N11 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N11 | `overtime` | 3 | 3 | 3.0 | 0.0 | 0.0 | `match` |
| N11 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N11 | `public_holiday_work` | 14 | 14 | 14.0 | 0.0 | 0.0 | `match` |
| N11 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N11 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N12 | `basic` | 86.5 | 86.5 | 86.5 | 0.0 | 0.0 | `match` |
| N12 | `rest_entitlement` | 13.333300000000001 | 16 | 17.454444444444444 | 4.121144444444443 | 1.454444444444444 | `differs` |
| N12 | `holiday_allowance` | 0 | 0 | 0.0 | 0.0 | 0.0 | `match` |
| N12 | `overtime` | 17 | 17 | 17.0 | 0.0 | 0.0 | `match` |
| N12 | `rest_day_work` | 9 | 9 | 9.0 | 0.0 | 0.0 | `match` |
| N12 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N12 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N12 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N13 | `basic` | 166 | 166 | 166.0 | 0.0 | 0.0 | `match` |
| N13 | `rest_entitlement` | 30.666 | 40 | 40.0 | 9.334 | 0.0 | `differs` |
| N13 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N13 | `overtime` | 54.5 | 54.5 | 54.5 | 0.0 | 0.0 | `match` |
| N13 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N13 | `public_holiday_work` | 16 | 16 | 16.0 | 0.0 | 0.0 | `match` |
| N13 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N13 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N14 | `basic` | 166.75 | 166.75 | 166.75 | 0.00 | 0.00 | `match` |
| N14 | `rest_entitlement` | 32 | 32 | 32.0 | 0.0 | 0.0 | `match` |
| N14 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N14 | `overtime` | 1 | 1 | 1.0 | 0.0 | 0.0 | `match` |
| N14 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N14 | `public_holiday_work` | 31.5 | 31.5 | 31.5 | 0.0 | 0.0 | `match` |
| N14 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N14 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N15 | `basic` | 168 | 168 | 168.0 | 0.0 | 0.0 | `match` |
| N15 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N15 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N15 | `overtime` | 26 | 26 | 26.0 | 0.0 | 0.0 | `match` |
| N15 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N15 | `public_holiday_work` | 38 | 38 | 38.0 | 0.0 | 0.0 | `match` |
| N15 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N15 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N16 | `basic` | 132.25 | 132.25 | 132.25 | 0.00 | 0.00 | `match` |
| N16 | `rest_entitlement` | 10.663 | 32 | 32.0 | 21.337 | 0.0 | `differs` |
| N16 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N16 | `overtime` | 27 | 27 | 27.0 | 0.0 | 0.0 | `match` |
| N16 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N16 | `public_holiday_work` | 15.5 | 15.5 | 15.5 | 0.0 | 0.0 | `match` |
| N16 | `sick_leave_pay` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N16 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N17 | `basic` | 154.5 | 154.5 | 154.5 | 0.0 | 0.0 | `match` |
| N17 | `rest_entitlement` | 30.666 | 32 | 32.0 | 1.334 | 0.0 | `differs` |
| N17 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N17 | `overtime` | 10 | 10 | 10.0 | 0.0 | 0.0 | `match` |
| N17 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N17 | `public_holiday_work` | 26.5 | 26.5 | 26.5 | 0.0 | 0.0 | `match` |
| N17 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N17 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N18 | `basic` | 134.75 | 134.75 | 134.75 | 0.00 | 0.00 | `match` |
| N18 | `rest_entitlement` | 27.999000000000002 | 36.19047619047619047619047619 | 38.095 | 10.095999999999998 | 1.90452380952380952380952381 | `differs` |
| N18 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N18 | `overtime` | 32.5 | 32.5 | 32.5 | 0.0 | 0.0 | `match` |
| N18 | `rest_day_work` | 11 | 11 | 11.0 | 0.0 | 0.0 | `match` |
| N18 | `public_holiday_work` | 15.5 | 15.5 | 15.5 | 0.0 | 0.0 | `match` |
| N18 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N18 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N19 | `basic` | 160 | 160 | 160.0 | 0.0 | 0.0 | `match` |
| N19 | `rest_entitlement` | 30.6666 | 32 | 32.0 | 1.3334 | 0.0 | `differs` |
| N19 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N19 | `overtime` | 60 | 60 | 60.0 | 0.0 | 0.0 | `match` |
| N19 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N19 | `public_holiday_work` | 65.5 | 65.5 | 65.5 | 0.0 | 0.0 | `match` |
| N19 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N19 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N20 | `basic` | 132.5 | 132.5 | 132.5 | 0.0 | 0.0 | `match` |
| N20 | `rest_entitlement` | 26.66666666 | 32 | 32.0 | 5.33333334 | 0.0 | `differs` |
| N20 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N20 | `overtime` | 20.5 | 20.5 | 20.5 | 0.0 | 0.0 | `match` |
| N20 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N20 | `public_holiday_work` | 55 | 55 | 55.0 | 0.0 | 0.0 | `match` |
| N20 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N20 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N21 | `basic` | 128.5 | 128.5 | 128.5 | 0.0 | 0.0 | `match` |
| N21 | `rest_entitlement` | 26.6656 | 36.19047619047619047619047619 | 36.19027777777778 | 9.52467777777778 | -0.00019841269841047619047619 | `differs` |
| N21 | `holiday_allowance` | 48 | 0 | 0.0 | -48.0 | 0.0 | `differs` |
| N21 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` |
| N21 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N21 | `public_holiday_work` | 15.5 | 15.5 | 15.5 | 0.0 | 0.0 | `match` |
| N21 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N21 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N22 | `basic` | 168 | 168 | 168.0 | 0.0 | 0.0 | `match` |
| N22 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N22 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N22 | `overtime` | 21 | 21 | 21.0 | 0.0 | 0.0 | `match` |
| N22 | `rest_day_work` | 0 | 11 | 11.0 | 11.0 | 0.0 | `differs` |
| N22 | `public_holiday_work` | 38 | 27 | 27.0 | -11.0 | 0.0 | `differs` |
| N22 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N22 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N23 | `basic` | 135.75 | 135.75 | 135.75 | 0.00 | 0.00 | `match` |
| N23 | `rest_entitlement` | 27.999000000000002 | 40 | 40.0 | 12.000999999999998 | 0.0 | `differs` |
| N23 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N23 | `overtime` | 22.25 | 22.25 | 22.25 | 0.00 | 0.00 | `match` |
| N23 | `rest_day_work` | 0 | 11 | 11.0 | 11.0 | 0.0 | `differs` |
| N23 | `public_holiday_work` | 55.5 | 44.5 | 44.5 | -11.0 | 0.0 | `differs` |
| N23 | `sick_leave_pay` | 24 | 24 | 24.0 | 0.0 | 0.0 | `match` |
| N23 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N24 | `basic` | 156 | 156 | 156.0 | 0.0 | 0.0 | `match` |
| N24 | `rest_entitlement` | 12 | 32 | 32.0 | 20.0 | 0.0 | `differs` |
| N24 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N24 | `overtime` | 29.75 | 29.75 | 29.75 | 0.00 | 0.00 | `match` |
| N24 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N24 | `public_holiday_work` | 29 | 29 | 29.0 | 0.0 | 0.0 | `match` |
| N24 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N24 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N25 | `basic` | 163.5 | 163.5 | 163.5 | 0.0 | 0.0 | `match` |
| N25 | `rest_entitlement` | 32 | 48 | 48.0 | 16.0 | 0.0 | `differs` |
| N25 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N25 | `overtime` | 39.5 | 39.5 | 39.5 | 0.0 | 0.0 | `match` |
| N25 | `rest_day_work` | 22 | 22 | 22.0 | 0.0 | 0.0 | `match` |
| N25 | `public_holiday_work` | 33 | 33 | 33.0 | 0.0 | 0.0 | `match` |
| N25 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N25 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N26 | `basic` | 155.5 | 155.5 | 155.5 | 0.0 | 0.0 | `match` |
| N26 | `rest_entitlement` | 19.998 | 40 | 40.0 | 20.002 | 0.0 | `differs` |
| N26 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N26 | `overtime` | 35.5 | 35.5 | 35.5 | 0.0 | 0.0 | `match` |
| N26 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N26 | `public_holiday_work` | 27 | 27 | 27.0 | 0.0 | 0.0 | `match` |
| N26 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N26 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N27 | `basic` | 160 | 160 | 160.0 | 0.0 | 0.0 | `match` |
| N27 | `rest_entitlement` | 22.666 | 32 | 32.0 | 9.334 | 0.0 | `differs` |
| N27 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N27 | `overtime` | 60 | 60 | 60.0 | 0.0 | 0.0 | `match` |
| N27 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N27 | `public_holiday_work` | 54 | 54 | 54.0 | 0.0 | 0.0 | `match` |
| N27 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N27 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N28 | `basic` | 147 | 147 | 147.0 | 0.0 | 0.0 | `match` |
| N28 | `rest_entitlement` | 29.3333 | 32 | 32.0 | 2.6667 | 0.0 | `differs` |
| N28 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N28 | `overtime` | 36.5 | 36.5 | 36.5 | 0.0 | 0.0 | `match` |
| N28 | `rest_day_work` | 17 | 17 | 17.0 | 0.0 | 0.0 | `match` |
| N28 | `public_holiday_work` | 44 | 44 | 44.0 | 0.0 | 0.0 | `match` |
| N28 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N28 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N29 | `basic` | 160 | 160 | 160.0 | 0.0 | 0.0 | `match` |
| N29 | `rest_entitlement` | 30.6666 | 40 | 40.0 | 9.3334 | 0.0 | `differs` |
| N29 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N29 | `overtime` | 16.25 | 16.25 | 16.25 | 0.00 | 0.00 | `match` |
| N29 | `rest_day_work` | 33.5 | 41.5 | 41.5 | 8.0 | 0.0 | `differs` |
| N29 | `public_holiday_work` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N29 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N29 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N30 | `basic` | 157 | 157 | 157.0 | 0.0 | 0.0 | `match` |
| N30 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N30 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N30 | `overtime` | 28 | 28 | 28.0 | 0.0 | 0.0 | `match` |
| N30 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N30 | `public_holiday_work` | 40.5 | 40.5 | 40.5 | 0.0 | 0.0 | `match` |
| N30 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N30 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N31 | `basic` | 102.5 | 102.5 | 102.5 | 0.0 | 0.0 | `match` |
| N31 | `rest_entitlement` | 57.6 | 61.17647058823529411764705882 | 61.17638888888889 | 3.57638888888889 | -0.00008169934640411764705882 | `differs` |
| N31 | `holiday_allowance` | 0 | 0 | 0.0 | 0.0 | 0.0 | `match` |
| N31 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` |
| N31 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N31 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N31 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N31 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N32 | `basic` | 159 | 159 | 159.0 | 0.0 | 0.0 | `match` |
| N32 | `rest_entitlement` | 38.666 | 48 | 48.0 | 9.334 | 0.0 | `differs` |
| N32 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N32 | `overtime` | 19.25 | 19.25 | 19.25 | 0.00 | 0.00 | `match` |
| N32 | `rest_day_work` | 8 | 19 | 19.0 | 11.0 | 0.0 | `differs` |
| N32 | `public_holiday_work` | 44.5 | 33.5 | 33.5 | -11.0 | 0.0 | `differs` |
| N32 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N32 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N33 | `basic` | 155 | 155 | 155.0 | 0.0 | 0.0 | `match` |
| N33 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N33 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N33 | `overtime` | 32.5 | 32.5 | 32.5 | 0.0 | 0.0 | `match` |
| N33 | `rest_day_work` | 12.5 | 12.5 | 12.5 | 0.0 | 0.0 | `match` |
| N33 | `public_holiday_work` | 15 | 15 | 15.0 | 0.0 | 0.0 | `match` |
| N33 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N33 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N34 | `basic` | 168 | 168 | 168.0 | 0.0 | 0.0 | `match` |
| N34 | `rest_entitlement` | 32 | 32 | 32.0 | 0.0 | 0.0 | `match` |
| N34 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N34 | `overtime` | 44.5 | 44.5 | 44.5 | 0.0 | 0.0 | `match` |
| N34 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N34 | `public_holiday_work` | 45.5 | 45.5 | 45.5 | 0.0 | 0.0 | `match` |
| N34 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N34 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N35 | `basic` | 157.5 | 157.5 | 157.5 | 0.0 | 0.0 | `match` |
| N35 | `rest_entitlement` | 16 | 32 | 32.0 | 16.0 | 0.0 | `differs` |
| N35 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N35 | `overtime` | 36 | 36 | 36.0 | 0.0 | 0.0 | `match` |
| N35 | `rest_day_work` | 0 | 21.5 | 21.5 | 21.5 | 0.0 | `differs` |
| N35 | `public_holiday_work` | 62.5 | 41 | 41.0 | -21.5 | 0.0 | `differs` |
| N35 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N35 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N36 | `basic` | 168 | 168 | 168.0 | 0.0 | 0.0 | `match` |
| N36 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N36 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N36 | `overtime` | 61 | 61 | 61.0 | 0.0 | 0.0 | `match` |
| N36 | `rest_day_work` | 0 | 11 | 11.0 | 11.0 | 0.0 | `differs` |
| N36 | `public_holiday_work` | 64.5 | 53.5 | 53.5 | -11.0 | 0.0 | `differs` |
| N36 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N36 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N37 | `basic` | 155 | 155 | 155.0 | 0.0 | 0.0 | `match` |
| N37 | `rest_entitlement` | 32 | 40 | 40.0 | 8.0 | 0.0 | `differs` |
| N37 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N37 | `overtime` | 47 | 47 | 47.0 | 0.0 | 0.0 | `match` |
| N37 | `rest_day_work` | 15 | 15 | 15.0 | 0.0 | 0.0 | `match` |
| N37 | `public_holiday_work` | 15.5 | 15.5 | 15.5 | 0.0 | 0.0 | `match` |
| N37 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N37 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N38 | `basic` | 160 | 160 | 160.0 | 0.0 | 0.0 | `match` |
| N38 | `rest_entitlement` | 28 | 32 | 32.0 | 4.0 | 0.0 | `differs` |
| N38 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N38 | `overtime` | 57 | 57 | 57.0 | 0.0 | 0.0 | `match` |
| N38 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N38 | `public_holiday_work` | 40.5 | 40.5 | 40.5 | 0.0 | 0.0 | `match` |
| N38 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N38 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N39 | `basic` | 165 | 165 | 165.0 | 0.0 | 0.0 | `match` |
| N39 | `rest_entitlement` | 30.666 | 40 | 40.0 | 9.334 | 0.0 | `differs` |
| N39 | `holiday_allowance` | 48 | 40 | 40.0 | -8.0 | 0.0 | `differs` |
| N39 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` |
| N39 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N39 | `public_holiday_work` | 7.5 | 7.5 | 7.5 | 0.0 | 0.0 | `match` |
| N39 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N39 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N40 | `basic` | 152 | 152 | 152.0 | 0.0 | 0.0 | `match` |
| N40 | `rest_entitlement` | 29.332 | 32 | 32.0 | 2.668 | 0.0 | `differs` |
| N40 | `holiday_allowance` | 48 | 48 | 48.0 | 0.0 | 0.0 | `match` |
| N40 | `overtime` | 56.5 | 56.5 | 56.5 | 0.0 | 0.0 | `match` |
| N40 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N40 | `public_holiday_work` | 30 | 30 | 30.0 | 0.0 | 0.0 | `match` |
| N40 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N40 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N41 | `basic` | 16 | 16 | 16.0 | 0.0 | 0.0 | `match` |
| N41 | `rest_entitlement` | 0 | 3.80952380952380952380952381 | 3.8094444444444444 | 3.8094444444444444 | -0.00007936507936512380952381 | `differs` |
| N41 | `holiday_allowance` | 0 | 0 | 0.0 | 0.0 | 0.0 | `match` |
| N41 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` |
| N41 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N41 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N41 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N41 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N42 | `basic` | 182 | 182 | 182.0 | 0.0 | 0.0 | `match` |
| N42 | `rest_entitlement` | 16 | 32 | 32.0 | 16.0 | 0.0 | `differs` |
| N42 | `holiday_allowance` | 48 | 32 | 32.0 | -16.0 | 0.0 | `differs` |
| N42 | `overtime` | 43.75 | 43.75 | 43.75 | 0.00 | 0.00 | `match` |
| N42 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` |
| N42 | `public_holiday_work` | 26 | 26 | 26.0 | 0.0 | 0.0 | `match` |
| N42 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |
| N42 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| N29 | `net` | 1715.134064516129032258064516 | 1582.112903225806451612903226 | 1508.6128 | -206.521264516129032258064516 | `differs` |
| N31 | `social_security` | 300 | 300 | 150.00000000000000000000 | -150.00000000000000000000 | `differs` |
| N29 | `income_tax` | 0 | 139.9032258064516129032258063 | 139.90320000000000000000 | 139.90320000000000000000 | `differs` |
| N31 | `net` | 1220.540796963946866129032258 | 1190.278304870335230866540164 | 1340.2783 | 119.737503036053133870967742 | `differs` |
| N01 | `gross` | 824.8047811059907848387096774 | 918.3539746543778801843317972 | 918.3534 | 93.5486188940092151612903226 | `differs` |
| N16 | `gross` | 675.4557152875175267741935484 | 765.7871669004207573632538571 | 765.7867 | 90.3309847124824732258064516 | `differs` |
| N16 | `net` | 430.4557152875175267741935484 | 519.9978085553997194950911642 | 519.9974 | 89.5416847124824732258064516 | `differs` |
| N01 | `net` | 729.8047811059907848387096774 | 814.9362759216589861751152073 | 814.9358 | 85.1310188940092151612903226 | `differs` |
| N35 | `public_holiday_work` | 226.8145161290322580645161291 | 148.7903225806451612903225807 | 148.79032258064516129032 | -78.0241935483870967741961291 | `differs` |
| N35 | `rest_day_work` | 0 | 78.02419354838709677419354839 | 78.02419354838709677419 | 78.02419354838709677419 | `differs` |
| N16 | `sick_leave_pay` | 38.70967741935483870967741935 | 116.1290322580645161290322581 | 116.12903225806451612898 | 77.41935483870967741930258065 | `differs` |
| N01 | `sick_leave_pay` | 38.70967741935483870967741935 | 116.1290322580645161290322581 | 116.12903225806451612898 | 77.41935483870967741930258065 | `differs` |
| N29 | `social_security` | 22.5 | 22.5 | 96.00000000000000000000 | 73.50000000000000000000 | `differs` |
| N21 | `net` | 316.1388325652841758064516129 | 254.0821812596006144393241167 | 254.0820 | -62.0568325652841758064516129 | `differs` |
| N21 | `gross` | 496.1388325652841758064516129 | 434.0821812596006144393241167 | 434.0820 | -62.0568325652841758064516129 | `differs` |
| N21 | `basic` | 327.6864516129032258064516129 | 265.6298003072196620583717357 | 265.62980030721966205837 | -62.0566513056835637480816129 | `differs` |
| N29 | `public_holiday_work` | 371.6129032258064516129032258 | 309.6774193548387096774193548 | 309.67741935483870967741 | -61.9354838709677419354932258 | `differs` |
| N29 | `rest_day_work` | 259.3548387096774193548387098 | 321.2903225806451612903225806 | 321.29032258064516129032 | 61.9354838709677419354812902 | `differs` |
| N02 | `net` | 568.3945468509984658064516129 | 508.1816436251920122887864822 | 508.1814 | -60.2131468509984658064516129 | `differs` |
| N02 | `gross` | 648.3945468509984658064516129 | 588.1816436251920122887864822 | 588.1814 | -60.2131468509984658064516129 | `differs` |
| N02 | `basic` | 369.8903225806451612903225806 | 309.6774193548387096774193548 | 309.67741935483870967741 | -60.2129032258064516129125806 | `differs` |
| N31 | `income_tax` | 0 | 59.10499683744465528146742567 | 59.10498666666666666666 | 59.10498666666666666666 | `differs` |
| N11 | `net` | 1085.334677419354838709677419 | 1062.813172043010752688172043 | 1032.8131 | -52.521577419354838709677419 | `differs` |
| N08 | `net` | 515.9239002932551274193548387 | 466.4626099706744868035190614 | 466.4625 | -49.4614002932551274193548387 | `differs` |
| N08 | `gross` | 545.9239002932551274193548387 | 496.4626099706744868035190614 | 496.4625 | -49.4614002932551274193548387 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| N01 | `basic` | 455.6443548387096774193548387 | 471.7741935483870967741935484 | 471.77419354838709677419 | 16.1298387096774193548351613 | -0.0000000000000000000035484 | `differs` | basic=471.77419354838709677419 |
| N01 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N01 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N01 | `overtime` | 70.3125 | 70.31250000000000000000000001 | 70.31249999999999999999 | -0.00000000000000000001 | -0.00000000000000000001000001 | `differs` | overtime=70.31249999999999999999 |
| N01 | `rest_day_work` | 41.73387096774193548387096774 | 41.73387096774193548387096774 | 41.73387096774193548387 | -0.00000000000000000000096774 | -0.00000000000000000000096774 | `differs` | rest_day_work=41.73387096774193548387 |
| N01 | `public_holiday_work` | 146.9758064516129032258064516 | 146.9758064516129032258064516 | 146.97580645161290322580 | -0.0000000000000000000064516 | -0.0000000000000000000064516 | `differs` | holiday_work=146.97580645161290322580 |
| N01 | `allowances` | 71.42857142857143 | 71.42857142857142857142857143 | 71.42857142857142857142 | -0.00000000000000142858 | -0.00000000000000000000857143 | `differs` | allowance_general=71.42857142857142857142 |
| N01 | `sick_leave_pay` | 38.70967741935483870967741935 | 116.1290322580645161290322581 | 116.12903225806451612898 | 77.41935483870967741930258065 | -0.0000000000000000000522581 | `differs` | sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483 |
| N01 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N01 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N01 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N01 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N01 | `income_tax` | 0 | 8.417698732718894009216589875 | 8.41767000000000000000 | 8.41767000000000000000 | -0.000028732718894009216589875 | `differs` | income_tax=8.41767000000000000000 |
| N01 | `gross` | 824.8047811059907848387096774 | 918.3539746543778801843317972 | 918.3534 | 93.5486188940092151612903226 | -0.0005746543778801843317972 | `differs` | — |
| N01 | `net` | 729.8047811059907848387096774 | 814.9362759216589861751152073 | 814.9358 | 85.1310188940092151612903226 | -0.0004759216589861751152073 | `differs` | — |
| N01 | `bank_transfer_net` | 729.8 | 814.93 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N01 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N02 | `basic` | 369.8903225806451612903225806 | 309.6774193548387096774193548 | 309.67741935483870967741 | -60.2129032258064516129125806 | -0.0000000000000000000093548 | `differs` | basic=309.67741935483870967741 |
| N02 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N02 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N02 | `overtime` | 105.8467741935483870967741936 | 105.8467741935483870967741935 | 105.84677419354838709677 | -0.0000000000000000000041936 | -0.0000000000000000000041935 | `differs` | overtime=105.84677419354838709677 |
| N02 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N02 | `public_holiday_work` | 77.41935483870967741935483872 | 77.41935483870967741935483868 | 77.41935483870967741935 | -0.00000000000000000000483872 | -0.00000000000000000000483868 | `differs` | holiday_work=77.41935483870967741935 |
| N02 | `allowances` | 95.23809523809524 | 95.23809523809523809523809524 | 95.23809523809523809523 | -0.00000000000000190477 | -0.00000000000000000000809524 | `differs` | allowance_general=45.23809523809523809523, allowance_purpose=50.00000000000000000000 |
| N02 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N02 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N02 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N02 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N02 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N02 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N02 | `gross` | 648.3945468509984658064516129 | 588.1816436251920122887864822 | 588.1814 | -60.2131468509984658064516129 | -0.0002436251920122887864822 | `differs` | — |
| N02 | `net` | 568.3945468509984658064516129 | 508.1816436251920122887864822 | 508.1814 | -60.2131468509984658064516129 | -0.0002436251920122887864822 | `differs` | — |
| N02 | `bank_transfer_net` | 568.39 | 508.18 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N02 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N03 | `basic` | 406.1491693548387096774193548 | 405.9388148667601683029453014 | 405.93881486676016830294 | -0.2103544880785413744793548 | -0.0000000000000000000053014 | `differs` | basic=405.93881486676016830294 |
| N03 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N03 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N03 | `overtime` | 47.6310483870967741935483871 | 47.63104838709677419354838709 | 47.63104838709677419354 | -0.0000000000000000000083871 | -0.00000000000000000000838709 | `differs` | overtime=47.63104838709677419354 |
| N03 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `allowances` | 45.65217391304348 | 45.65217391304347826086956522 | 45.65217391304347826086 | -0.00000000000000173914 | -0.00000000000000000000956522 | `differs` | allowance_general=45.65217391304347826086 |
| N03 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N03 | `social_security` | 33.75 | 33.75 | 33.75000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=33.75000000000000000000 |
| N03 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N03 | `gross` | 499.4323916549789638709677419 | 499.2220371669004207573632537 | 499.2219 | -0.2104916549789638709677419 | -0.0001371669004207573632537 | `differs` | — |
| N03 | `net` | 365.6823916549789638709677419 | 365.4720371669004207573632537 | 365.4719 | -0.2104916549789638709677419 | -0.0001371669004207573632537 | `differs` | — |
| N03 | `bank_transfer_net` | 365.68 | 365.47 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N03 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N04 | `basic` | 379.7032258064516129032258065 | 381.8548387096774193548387096 | 381.85483870967741935483 | 2.1516129032258064516041935 | -0.0000000000000000000087096 | `differs` | basic=381.85483870967741935483 |
| N04 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N04 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N04 | `overtime` | 71.57258064516129032258064516 | 71.57258064516129032258064514 | 71.57258064516129032258 | -0.00000000000000000000064516 | -0.00000000000000000000064514 | `differs` | overtime=71.57258064516129032258 |
| N04 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N04 | `public_holiday_work` | 89.51612903225806451612903226 | 89.51612903225806451612903223 | 89.51612903225806451612 | -0.00000000000000000000903226 | -0.00000000000000000000903223 | `differs` | holiday_work=89.51612903225806451612 |
| N04 | `allowances` | 97.72727272727273 | 97.72727272727272727272727273 | 97.72727272727272727272 | -0.00000000000000272728 | -0.00000000000000000000727273 | `differs` | allowance_general=47.72727272727272727272, allowance_purpose=50.00000000000000000000 |
| N04 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N04 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N04 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N04 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N04 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N04 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N04 | `gross` | 638.5192082111436977419354839 | 640.6708211143695014662756596 | 640.6706 | 2.1513917888563022580645161 | -0.0002211143695014662756596 | `differs` | — |
| N04 | `net` | 558.5192082111436977419354839 | 560.6708211143695014662756596 | 560.6706 | 2.1513917888563022580645161 | -0.0002211143695014662756596 | `differs` | — |
| N04 | `bank_transfer_net` | 558.51 | 560.67 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N04 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N05 | `basic` | 598.3870967741935483870967742 | 609.6774193548387096774193548 | 609.67741935483870967741 | 11.2903225806451612903132258 | -0.0000000000000000000093548 | `differs` | basic=609.67741935483870967741 |
| N05 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N05 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N05 | `overtime` | 105.8467741935483870967741936 | 105.8467741935483870967741935 | 105.84677419354838709677 | -0.0000000000000000000041936 | -0.0000000000000000000041935 | `differs` | overtime=105.84677419354838709677 |
| N05 | `rest_day_work` | 31.75403225806451612903225806 | 31.75403225806451612903225806 | 31.75403225806451612903 | -0.00000000000000000000225806 | -0.00000000000000000000225806 | `differs` | rest_day_work=31.75403225806451612903 |
| N05 | `public_holiday_work` | 207.4596774193548387096774194 | 207.4596774193548387096774194 | 207.45967741935483870967 | -0.0000000000000000000074194 | -0.0000000000000000000074194 | `differs` | holiday_work=207.45967741935483870967 |
| N05 | `allowances` | 171.42857142857142 | 171.4285714285714285714285714 | 171.42857142857142857142 | 0.00000000000000857142 | -0.0000000000000000000085714 | `differs` | allowance_general=171.42857142857142857142 |
| N05 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N05 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N05 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N05 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N05 | `social_security` | 52.5 | 52.5 | 52.50000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=52.50000000000000000000 |
| N05 | `income_tax` | 0 | 18.80832373271889400921658983 | 18.80831000000000000000 | 18.80831000000000000000 | -0.00001373271889400921658983 | `differs` | income_tax=18.80831000000000000000 |
| N05 | `gross` | 1114.876152073732710322580645 | 1126.166474654377880184331797 | 1126.1662 | 11.290047926267289677419355 | -0.000274654377880184331797 | `differs` | — |
| N05 | `net` | 762.376152073732710322580645 | 754.8581509216589861751152072 | 754.8579 | -7.518252073732710322580645 | -0.0002509216589861751152072 | `differs` | — |
| N05 | `bank_transfer_net` | 762.37 | 754.85 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N05 | `advance_repayment_total` | 300 | 300 | 300.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=300.00000000000000000000 |
| N06 | `basic` | 370.0258064516129032258064516 | 372.1774193548387096774193547 | 372.17741935483870967741 | 2.1516129032258064516035484 | -0.0000000000000000000093547 | `differs` | basic=372.17741935483870967741 |
| N06 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N06 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N06 | `overtime` | 41.33064516129032258064516129 | 41.33064516129032258064516128 | 41.33064516129032258064 | -0.00000000000000000000516129 | -0.00000000000000000000516128 | `differs` | overtime=41.33064516129032258064 |
| N06 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N06 | `public_holiday_work` | 36.29032258064516129032258065 | 36.29032258064516129032258064 | 36.29032258064516129032 | -0.00000000000000000000258065 | -0.00000000000000000000258064 | `differs` | holiday_work=36.29032258064516129032 |
| N06 | `allowances` | 97.61904761904761 | 97.61904761904761904761904762 | 97.61904761904761904761 | 0.00000000000000904761 | -0.00000000000000000000904762 | `differs` | allowance_general=47.61904761904761904761, allowance_purpose=50.00000000000000000000 |
| N06 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N06 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N06 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N06 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N06 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N06 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N06 | `gross` | 545.2658218125959970967741935 | 547.4174347158218125960061442 | 547.4173 | 2.1514781874040029032258065 | -0.0001347158218125960061442 | `differs` | — |
| N06 | `net` | 445.2658218125959970967741935 | 447.4174347158218125960061442 | 447.4173 | 2.1514781874040029032258065 | -0.0001347158218125960061442 | `differs` | — |
| N06 | `bank_transfer_net` | 445.26 | 447.41 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N06 | `advance_repayment_total` | 70 | 70 | 70.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=70.00000000000000000000 |
| N07 | `basic` | 361.0193548387096774193548387 | 365.3225806451612903225806451 | 365.32258064516129032258 | 4.3032258064516129032251613 | -0.0000000000000000000006451 | `differs` | basic=365.32258064516129032258 |
| N07 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N07 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N07 | `overtime` | 47.37903225806451612903225806 | 47.37903225806451612903225805 | 47.37903225806451612903 | -0.00000000000000000000225806 | -0.00000000000000000000225805 | `differs` | overtime=47.37903225806451612903 |
| N07 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N07 | `public_holiday_work` | 65.32258064516129032258064516 | 65.32258064516129032258064514 | 65.32258064516129032258 | -0.00000000000000000000064516 | -0.00000000000000000000064514 | `differs` | holiday_work=65.32258064516129032258 |
| N07 | `allowances` | 95.23809523809524 | 95.23809523809523809523809524 | 95.23809523809523809523 | -0.00000000000000190477 | -0.00000000000000000000809524 | `differs` | allowance_general=45.23809523809523809523, allowance_purpose=50.00000000000000000000 |
| N07 | `sick_leave_pay` | 12.90322580645161290322580645 | 38.70967741935483870967741934 | 38.70967741935483870966 | 25.80645161290322580643419355 | -0.00000000000000000001741934 | `differs` | sick_leave_pay=12.90322580645161290322, sick_leave_pay=12.90322580645161290322, sick_leave_pay=12.90322580645161290322 |
| N07 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N07 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N07 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N07 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N07 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N07 | `gross` | 581.8622887864823367741935484 | 611.9719662058371735791090628 | 611.9716 | 30.1093112135176632258064516 | -0.0003662058371735791090628 | `differs` | — |
| N07 | `net` | 451.8622887864823367741935484 | 481.9719662058371735791090628 | 481.9716 | 30.1093112135176632258064516 | -0.0003662058371735791090628 | `differs` | — |
| N07 | `bank_transfer_net` | 451.86 | 481.97 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N07 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N08 | `basic` | 368.8161290322580645161290323 | 319.3548387096774193548387096 | 319.35483870967741935483 | -49.4612903225806451612990323 | -0.0000000000000000000087096 | `differs` | basic=319.35483870967741935483 |
| N08 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N08 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N08 | `overtime` | 67.54032258064516129032258065 | 67.54032258064516129032258062 | 67.54032258064516129032 | -0.00000000000000000000258065 | -0.00000000000000000000258062 | `differs` | overtime=67.54032258064516129032 |
| N08 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N08 | `public_holiday_work` | 64.1129032258064516129032258 | 64.11290322580645161290322579 | 64.11290322580645161290 | -0.0000000000000000000032258 | -0.00000000000000000000322579 | `differs` | holiday_work=64.11290322580645161290 |
| N08 | `allowances` | 45.45454545454545 | 45.45454545454545454545454545 | 45.45454545454545454545 | 0.00000000000000454545 | -0.00000000000000000000454545 | `differs` | allowance_general=45.45454545454545454545 |
| N08 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N08 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N08 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N08 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N08 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N08 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N08 | `gross` | 545.9239002932551274193548387 | 496.4626099706744868035190614 | 496.4625 | -49.4614002932551274193548387 | -0.0001099706744868035190614 | `differs` | — |
| N08 | `net` | 515.9239002932551274193548387 | 466.4626099706744868035190614 | 466.4625 | -49.4614002932551274193548387 | -0.0001099706744868035190614 | `differs` | — |
| N08 | `bank_transfer_net` | 515.92 | 466.46 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N08 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `basic` | 400 | 399.9999999999999999999999999 | 400.00000000000000000000 | 0.00000000000000000000 | 0.0000000000000000000000001 | `match` | basic=400.00000000000000000000 |
| N09 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N09 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N09 | `overtime` | 140.1209677419354838709677419 | 140.1209677419354838709677419 | 140.12096774193548387096 | -0.0000000000000000000077419 | -0.0000000000000000000077419 | `differs` | overtime=140.12096774193548387096 |
| N09 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `public_holiday_work` | 79.83870967741935483870967742 | 79.8387096774193548387096774 | 79.83870967741935483870 | -0.00000000000000000000967742 | -0.0000000000000000000096774 | `differs` | holiday_work=79.83870967741935483870 |
| N09 | `allowances` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000 |
| N09 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N09 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N09 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N09 | `gross` | 669.9596774193548387096774193 | 669.9596774193548387096774192 | 669.9596 | -0.0000774193548387096774193 | -0.0000774193548387096774192 | `differs` | — |
| N09 | `net` | 539.9596774193548387096774193 | 539.9596774193548387096774192 | 539.9596 | -0.0000774193548387096774193 | -0.0000774193548387096774192 | `differs` | — |
| N09 | `bank_transfer_net` | 539.95 | 539.95 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N09 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N10 | `basic` | 572.5790322580645161290322581 | 575.806451612903225806451613 | 575.80645161290322580645 | 3.2274193548387096774177419 | -0.000000000000000000001613 | `differs` | basic=575.80645161290322580645 |
| N10 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N10 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N10 | `overtime` | 60.48387096774193548387096774 | 60.48387096774193548387096775 | 60.48387096774193548387 | -0.00000000000000000000096774 | -0.00000000000000000000096775 | `differs` | overtime=60.48387096774193548387 |
| N10 | `rest_day_work` | 78.02419354838709677419354839 | 78.02419354838709677419354839 | 78.02419354838709677419 | -0.00000000000000000000354839 | -0.00000000000000000000354839 | `differs` | rest_day_work=78.02419354838709677419 |
| N10 | `public_holiday_work` | 56.25 | 56.25 | 56.24999999999999999999 | -0.00000000000000000001 | -0.00000000000000000001 | `differs` | holiday_work=56.24999999999999999999 |
| N10 | `allowances` | 97.61904761904761 | 97.61904761904761904761904762 | 97.61904761904761904761 | 0.00000000000000904761 | -0.00000000000000000000904762 | `differs` | allowance_general=47.61904761904761904761, allowance_purpose=50.00000000000000000000 |
| N10 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N10 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N10 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N10 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N10 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N10 | `income_tax` | 0 | 5.909178187403993855606758833 | 5.90916000000000000000 | 5.90916000000000000000 | -0.000018187403993855606758833 | `differs` | income_tax=5.90916000000000000000 |
| N10 | `gross` | 864.9561443932411583870967742 | 868.1835637480798771121351768 | 868.1832 | 3.2270556067588416129032258 | -0.0003637480798771121351768 | `differs` | — |
| N10 | `net` | 669.9561443932411583870967742 | 667.274385560675883256528418 | 667.2741 | -2.6820443932411583870967742 | -0.000285560675883256528418 | `differs` | — |
| N10 | `bank_transfer_net` | 669.95 | 667.27 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N10 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N11 | `basic` | 900.5362903225806451612903226 | 911.2903225806451612903225806 | 911.29032258064516129032 | 10.7540322580645161290296774 | -0.0000000000000000000025806 | `differs` | basic=911.29032258064516129032 |
| N11 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N11 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N11 | `overtime` | 15.12096774193548387096774194 | 15.12096774193548387096774194 | 15.12096774193548387096 | -0.00000000000000000000774194 | -0.00000000000000000000774194 | `differs` | overtime=15.12096774193548387096 |
| N11 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N11 | `public_holiday_work` | 84.67741935483870967741935484 | 84.67741935483870967741935483 | 84.67741935483870967741 | -0.00000000000000000000935484 | -0.00000000000000000000935483 | `differs` | holiday_work=84.67741935483870967741 |
| N11 | `allowances` | 280 | 280 | 280.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=180.00000000000000000000, allowance_purpose=100.00000000000000000000 |
| N11 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N11 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N11 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N11 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N11 | `social_security` | 45 | 45 | 75.00000000000000000000 | 30.00000000000000000000 | 30.00000000000000000000 | `differs` | ss_employee=75.00000000000000000000 |
| N11 | `income_tax` | 0 | 33.27553763440860215053763433 | 33.27552666666666666666 | 33.27552666666666666666 | -0.00001096774193548387763433 | `differs` | income_tax=33.27552666666666666666 |
| N11 | `gross` | 1280.334677419354838709677419 | 1291.088709677419354838709677 | 1291.0886 | 10.753922580645161290322581 | -0.000109677419354838709677 | `differs` | — |
| N11 | `net` | 1085.334677419354838709677419 | 1062.813172043010752688172043 | 1032.8131 | -52.521577419354838709677419 | -30.000072043010752688172043 | `differs` | — |
| N11 | `bank_transfer_net` | 1085.33 | 1062.81 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N11 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N12 | `basic` | 161.0214516129032274193548387 | 165.3225806451612903225806451 | 167.66862170087976539589 | 6.6471700879765379765351613 | 2.3460410557184750733093549 | `differs` | basic=167.66862170087976539589 |
| N12 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N12 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N12 | `overtime` | 34.27419354838709677419354839 | 34.27419354838709677419354838 | 34.27419354838709677419 | -0.00000000000000000000354839 | -0.00000000000000000000354838 | `differs` | overtime=34.27419354838709677419 |
| N12 | `rest_day_work` | 21.77419354838709677419354839 | 21.77419354838709677419354838 | 21.77419354838709677419 | -0.00000000000000000000354839 | -0.00000000000000000000354838 | `differs` | rest_day_work=21.77419354838709677419 |
| N12 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N12 | `allowances` | 25 | 25 | 25.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=25.00000000000000000000 |
| N12 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N12 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N12 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N12 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N12 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| N12 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N12 | `gross` | 242.0698387096774209677419355 | 246.3709677419354838709677419 | 248.7168 | 6.6469612903225790322580645 | 2.3458322580645161290322581 | `differs` | — |
| N12 | `net` | 242.0698387096774209677419355 | 246.3709677419354838709677419 | 248.7168 | 6.6469612903225790322580645 | 2.3458322580645161290322581 | `differs` | — |
| N12 | `bank_transfer_net` | 242.06 | 246.37 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N12 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N13 | `basic` | 591.9338709677419354838709677 | 595.1612903225806451612903227 | 595.16129032258064516129 | 3.2274193548387096774190323 | -0.0000000000000000000003227 | `differs` | basic=595.16129032258064516129 |
| N13 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N13 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N13 | `overtime` | 164.8185483870967741935483871 | 164.8185483870967741935483871 | 164.81854838709677419354 | -0.0000000000000000000083871 | -0.0000000000000000000083871 | `differs` | overtime=164.81854838709677419354 |
| N13 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N13 | `public_holiday_work` | 58.06451612903225806451612902 | 58.06451612903225806451612904 | 58.06451612903225806451 | -0.00000000000000000000612902 | -0.00000000000000000000612904 | `differs` | holiday_work=58.06451612903225806451 |
| N13 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=100.00000000000000000000 |
| N13 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N13 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N13 | `salary_difference` | 18.75 | 18.75 | 18.75000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | salary_difference=18.75000000000000000000 |
| N13 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N13 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N13 | `income_tax` | 0 | 9.339717741935483870967741958 | 8.40221000000000000000 | 8.40221000000000000000 | -0.937507741935483870967741958 | `differs` | income_tax=8.40221000000000000000 |
| N13 | `gross` | 933.5669354838709677419354838 | 936.7943548387096774193548388 | 936.7942 | 3.2272645161290322580645162 | -0.0001548387096774193548388 | `differs` | — |
| N13 | `net` | 738.5669354838709677419354838 | 732.4546370967741935483870968 | 733.3920 | -5.1749354838709677419354838 | 0.9373629032258064516129032 | `differs` | — |
| N13 | `bank_transfer_net` | 738.56 | 732.45 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N13 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N14 | `basic` | 795.9677419354838709677419355 | 795.9677419354838709677419355 | 795.96774193548387096774 | -0.0000000000000000000019355 | -0.0000000000000000000019355 | `differs` | basic=795.96774193548387096774 |
| N14 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N14 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N14 | `overtime` | 4.032258064516129032258064516 | 4.032258064516129032258064516 | 4.03225806451612903225 | -0.000000000000000000008064516 | -0.000000000000000000008064516 | `differs` | overtime=4.03225806451612903225 |
| N14 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N14 | `public_holiday_work` | 152.4193548387096774193548387 | 152.4193548387096774193548387 | 152.41935483870967741935 | -0.0000000000000000000048387 | -0.0000000000000000000048387 | `differs` | holiday_work=152.41935483870967741935 |
| N14 | `allowances` | 500 | 500 | 500.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=400.00000000000000000000, allowance_purpose=100.00000000000000000000 |
| N14 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N14 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N14 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N14 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N14 | `social_security` | 60 | 60 | 60.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=60.00000000000000000000 |
| N14 | `income_tax` | 0 | 49.40860215053763440860215058 | 49.40858666666666666666 | 49.40858666666666666666 | -0.00001548387096774194215058 | `differs` | income_tax=49.40858666666666666666 |
| N14 | `gross` | 1452.419354838709677419354839 | 1452.419354838709677419354839 | 1452.4192 | -0.000154838709677419354839 | -0.000154838709677419354839 | `differs` | — |
| N14 | `net` | 1292.419354838709677419354839 | 1243.010752688172043010752688 | 1243.0107 | -49.408654838709677419354839 | -0.000052688172043010752688 | `differs` | — |
| N14 | `bank_transfer_net` | 1292.41 | 1243.01 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N14 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N15 | `basic` | 710 | 709.9999999999999999999999999 | 710.00000000000000000000 | 0.00000000000000000000 | 0.0000000000000000000000001 | `match` | basic=710.00000000000000000000 |
| N15 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N15 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N15 | `overtime` | 93.04435483870967741935483871 | 93.0443548387096774193548387 | 93.04435483870967741935 | -0.00000000000000000000483871 | -0.0000000000000000000048387 | `differs` | overtime=93.04435483870967741935 |
| N15 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N15 | `public_holiday_work` | 163.1854838709677419354838709 | 163.1854838709677419354838709 | 163.18548387096774193548 | -0.0000000000000000000038709 | -0.0000000000000000000038709 | `differs` | holiday_work=163.18548387096774193548 |
| N15 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_personal=100.00000000000000000000 |
| N15 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N15 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N15 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N15 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N15 | `social_security` | 53.25 | 53.25 | 53.25000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=53.25000000000000000000 |
| N15 | `income_tax` | 0 | 15.8114919354838709677419355 | 15.81148500000000000000 | 15.81148500000000000000 | -0.0000069354838709677419355 | `differs` | income_tax=15.81148500000000000000 |
| N15 | `gross` | 1066.22983870967741935483871 | 1066.22983870967741935483871 | 1066.2297 | -0.00013870967741935483871 | -0.00013870967741935483871 | `differs` | — |
| N15 | `net` | 862.97983870967741935483871 | 847.1683467741935483870967745 | 847.1683 | -15.81153870967741935483871 | -0.0000467741935483870967745 | `differs` | — |
| N15 | `bank_transfer_net` | 862.97 | 847.16 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N15 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N16 | `basic` | 461.8862903225806451612903226 | 474.7983870967741935483870968 | 474.79838709677419354838 | 12.9120967741935483870896774 | -0.0000000000000000000070968 | `differs` | basic=474.79838709677419354838 |
| N16 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N16 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N16 | `overtime` | 81.65322580645161290322580645 | 81.65322580645161290322580646 | 81.65322580645161290322 | -0.00000000000000000000580645 | -0.00000000000000000000580646 | `differs` | overtime=81.65322580645161290322 |
| N16 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N16 | `public_holiday_work` | 56.25 | 56.25 | 56.24999999999999999999 | -0.00000000000000000001 | -0.00000000000000000001 | `differs` | holiday_work=56.24999999999999999999 |
| N16 | `allowances` | 36.95652173913043 | 36.95652173913043478260869565 | 36.95652173913043478260 | 0.00000000000000478260 | -0.00000000000000000000869565 | `differs` | allowance_general=36.95652173913043478260 |
| N16 | `sick_leave_pay` | 38.70967741935483870967741935 | 116.1290322580645161290322581 | 116.12903225806451612898 | 77.41935483870967741930258065 | -0.0000000000000000000522581 | `differs` | sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483 |
| N16 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N16 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N16 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N16 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N16 | `income_tax` | 0 | 0.7893583450210378681626928542 | 0.78933500000000000000 | 0.78933500000000000000 | -0.0000233450210378681626928542 | `differs` | income_tax=0.78933500000000000000 |
| N16 | `gross` | 675.4557152875175267741935484 | 765.7871669004207573632538571 | 765.7867 | 90.3309847124824732258064516 | -0.0004669004207573632538571 | `differs` | — |
| N16 | `net` | 430.4557152875175267741935484 | 519.9978085553997194950911642 | 519.9974 | 89.5416847124824732258064516 | -0.0004085553997194950911642 | `differs` | — |
| N16 | `bank_transfer_net` | 430.45 | 519.99 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N16 | `advance_repayment_total` | 200 | 200 | 200.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=200.00000000000000000000 |
| N17 | `basic` | 376.0741935483870967741935484 | 378.2258064516129032258064515 | 378.22580645161290322580 | 2.1516129032258064516064516 | -0.0000000000000000000064515 | `differs` | basic=378.22580645161290322580 |
| N17 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N17 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N17 | `overtime` | 20.16129032258064516129032258 | 20.16129032258064516129032258 | 20.16129032258064516129 | -0.00000000000000000000032258 | -0.00000000000000000000032258 | `differs` | overtime=20.16129032258064516129 |
| N17 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N17 | `public_holiday_work` | 64.1129032258064516129032258 | 64.11290322580645161290322579 | 64.11290322580645161290 | -0.0000000000000000000032258 | -0.00000000000000000000322579 | `differs` | holiday_work=64.11290322580645161290 |
| N17 | `allowances` | 47.61904761904761 | 47.61904761904761904761904762 | 47.61904761904761904761 | 0.00000000000000904761 | -0.00000000000000000000904762 | `differs` | allowance_general=47.61904761904761904761 |
| N17 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N17 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N17 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N17 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N17 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N17 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N17 | `gross` | 507.9674347158218035483870968 | 510.1190476190476190476190475 | 510.1189 | 2.1514652841781964516129032 | -0.0001476190476190476190475 | `differs` | — |
| N17 | `net` | 377.9674347158218035483870968 | 380.1190476190476190476190475 | 380.1189 | 2.1514652841781964516129032 | -0.0001476190476190476190475 | `differs` | — |
| N17 | `bank_transfer_net` | 377.96 | 380.11 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N17 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N18 | `basic` | 509.8766129032258064516129032 | 510.3398617511520737327188941 | 514.94815668202764976958 | 5.0715437788018433179670968 | 4.6082949308755760368611059 | `differs` | basic=514.94815668202764976958 |
| N18 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N18 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N18 | `overtime` | 98.28629032258064516129032258 | 98.2862903225806451612903226 | 98.28629032258064516129 | -0.00000000000000000000032258 | -0.0000000000000000000003226 | `differs` | overtime=98.28629032258064516129 |
| N18 | `rest_day_work` | 39.91935483870967741935483872 | 39.91935483870967741935483872 | 39.91935483870967741935 | -0.00000000000000000000483872 | -0.00000000000000000000483872 | `differs` | rest_day_work=39.91935483870967741935 |
| N18 | `public_holiday_work` | 56.25 | 56.25 | 56.24999999999999999999 | -0.00000000000000000001 | -0.00000000000000000001 | `differs` | holiday_work=56.24999999999999999999 |
| N18 | `allowances` | 90.476190476190474 | 90.47619047619047619047619048 | 90.47619047619047619047 | 0.00000000000000219047 | -0.00000000000000000000619048 | `differs` | allowance_general=40.47619047619047619047, allowance_purpose=50.00000000000000000000 |
| N18 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N18 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N18 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N18 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N18 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N18 | `income_tax` | 0 | 2.263584869431643625192012296 | 2.49398000000000000000 | 2.49398000000000000000 | 0.230395130568356374807987704 | `differs` | income_tax=2.49398000000000000000 |
| N18 | `gross` | 794.8084485407066030322580645 | 795.2716973886328725038402459 | 799.8796 | 5.0711514592933969677419355 | 4.6079026113671274961597541 | `differs` | — |
| N18 | `net` | 749.8084485407066030322580645 | 748.0081125192012288786482336 | 752.3857 | 2.5772514592933969677419355 | 4.3775874807987711213517664 | `differs` | — |
| N18 | `bank_transfer_net` | 749.8 | 748 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N18 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `basic` | 577.4191935483870967741935484 | 580.6451612903225806451612904 | 580.64516129032258064516 | 3.2259677419354838709664516 | -0.0000000000000000000012904 | `differs` | basic=580.64516129032258064516 |
| N19 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N19 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N19 | `overtime` | 181.4516129032258064516129032 | 181.4516129032258064516129032 | 181.45161290322580645161 | -0.0000000000000000000029032 | -0.0000000000000000000029032 | `differs` | overtime=181.45161290322580645161 |
| N19 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `public_holiday_work` | 237.7016129032258064516129032 | 237.7016129032258064516129032 | 237.70161290322580645161 | -0.0000000000000000000029032 | -0.0000000000000000000029032 | `differs` | holiday_work=237.70161290322580645161 |
| N19 | `allowances` | 47.61904761904761 | 47.61904761904761904761904762 | 47.61904761904761904761 | 0.00000000000000904761 | -0.00000000000000000000904762 | `differs` | allowance_general=47.61904761904761904761 |
| N19 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N19 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N19 | `income_tax` | 0 | 14.87087173579109062980030721 | 14.87086500000000000000 | 14.87086500000000000000 | -0.00000673579109062980030721 | `differs` | income_tax=14.87086500000000000000 |
| N19 | `gross` | 1044.191466973886319677419355 | 1047.417434715821812596006144 | 1047.4173 | 3.225833026113680322580645 | -0.000134715821812596006144 | `differs` | — |
| N19 | `net` | 949.191466973886319677419355 | 937.5465629800307219662058368 | 937.5465 | -11.644966973886319677419355 | -0.0000629800307219662058368 | `differs` | — |
| N19 | `bank_transfer_net` | 949.19 | 937.54 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N19 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N20 | `basic` | 334.1397849354838709677419355 | 342.7419354838709677419354838 | 342.74193548387096774193 | 8.6021505483870967741880645 | -0.0000000000000000000054838 | `differs` | basic=342.74193548387096774193 |
| N20 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N20 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N20 | `overtime` | 41.33064516129032258064516129 | 41.33064516129032258064516128 | 41.33064516129032258064 | -0.00000000000000000000516129 | -0.00000000000000000000516128 | `differs` | overtime=41.33064516129032258064 |
| N20 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N20 | `public_holiday_work` | 133.064516129032258064516129 | 133.064516129032258064516129 | 133.06451612903225806451 | -0.000000000000000000006129 | -0.000000000000000000006129 | `differs` | holiday_work=133.06451612903225806451 |
| N20 | `allowances` | 90.476190476190474 | 90.47619047619047619047619048 | 90.47619047619047619047 | 0.00000000000000219047 | -0.00000000000000000000619048 | `differs` | allowance_general=40.47619047619047619047, allowance_purpose=50.00000000000000000000 |
| N20 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N20 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N20 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N20 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N20 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N20 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N20 | `gross` | 599.0111367019969256129032258 | 607.6132872503840245775729646 | 607.6131 | 8.6019632980030743870967742 | -0.0001872503840245775729646 | `differs` | — |
| N20 | `net` | 469.0111367019969256129032258 | 477.6132872503840245775729646 | 477.6131 | 8.6019632980030743870967742 | -0.0001872503840245775729646 | `differs` | — |
| N20 | `bank_transfer_net` | 469.01 | 477.61 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N20 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N21 | `basic` | 327.6864516129032258064516129 | 265.6298003072196620583717357 | 265.62980030721966205837 | -62.0566513056835637480816129 | -0.0000000000000000000017357 | `differs` | basic=265.62980030721966205837 |
| N21 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N21 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N21 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `public_holiday_work` | 37.5 | 37.49999999999999999999999998 | 37.49999999999999999999 | -0.00000000000000000001 | -0.00000000000000000000999998 | `differs` | holiday_work=37.49999999999999999999 |
| N21 | `allowances` | 130.95238095238095 | 130.952380952380952380952381 | 130.95238095238095238095 | 0.00000000000000238095 | -0.000000000000000000002381 | `differs` | allowance_general=80.95238095238095238095, allowance_purpose=50.00000000000000000000 |
| N21 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N21 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N21 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N21 | `gross` | 496.1388325652841758064516129 | 434.0821812596006144393241167 | 434.0820 | -62.0568325652841758064516129 | -0.0001812596006144393241167 | `differs` | — |
| N21 | `net` | 316.1388325652841758064516129 | 254.0821812596006144393241167 | 254.0820 | -62.0568325652841758064516129 | -0.0001812596006144393241167 | `differs` | — |
| N21 | `bank_transfer_net` | 316.13 | 254.08 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N21 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N22 | `basic` | 710 | 709.9999999999999999999999999 | 710.00000000000000000000 | 0.00000000000000000000 | 0.0000000000000000000000001 | `match` | basic=710.00000000000000000000 |
| N22 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N22 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N22 | `overtime` | 75.15120967741935483870967742 | 75.15120967741935483870967741 | 75.15120967741935483870 | -0.00000000000000000000967742 | -0.00000000000000000000967741 | `differs` | overtime=75.15120967741935483870 |
| N22 | `rest_day_work` | 0 | 47.2379032258064516129032258 | 47.23790322580645161290 | 47.23790322580645161290 | -0.0000000000000000000032258 | `differs` | rest_day_work=47.23790322580645161290 |
| N22 | `public_holiday_work` | 163.1854838709677419354838709 | 115.9475806451612903225806451 | 115.94758064516129032258 | -47.2379032258064516129038709 | -0.0000000000000000000006451 | `differs` | holiday_work=115.94758064516129032258 |
| N22 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N22 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N22 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N22 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N22 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N22 | `social_security` | 53.25 | 53.25 | 53.25000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=53.25000000000000000000 |
| N22 | `income_tax` | 0 | 9.916834677419354838709677417 | 9.91683000000000000000 | 9.91683000000000000000 | -0.000004677419354838709677417 | `differs` | income_tax=9.91683000000000000000 |
| N22 | `gross` | 948.3366935483870967741935483 | 948.3366935483870967741935482 | 948.3366 | -0.0000935483870967741935483 | -0.0000935483870967741935482 | `differs` | — |
| N22 | `net` | 745.0866935483870967741935483 | 735.1698588709677419354838708 | 735.1698 | -9.9168935483870967741935483 | -0.0000588709677419354838708 | `differs` | — |
| N22 | `bank_transfer_net` | 745.08 | 735.16 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N22 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N23 | `basic` | 512.2959677419354838709677419 | 521.9758064516129032258064517 | 521.97580645161290322580 | 9.6798387096774193548322581 | -0.0000000000000000000064517 | `differs` | basic=521.97580645161290322580 |
| N23 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N23 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N23 | `overtime` | 67.28830645161290322580645161 | 67.28830645161290322580645162 | 67.28830645161290322580 | -0.00000000000000000000645161 | -0.00000000000000000000645162 | `differs` | overtime=67.28830645161290322580 |
| N23 | `rest_day_work` | 0 | 39.91935483870967741935483872 | 39.91935483870967741935 | 39.91935483870967741935 | -0.00000000000000000000483872 | `differs` | rest_day_work=39.91935483870967741935 |
| N23 | `public_holiday_work` | 201.4112903225806451612903226 | 161.4919354838709677419354839 | 161.49193548387096774193 | -39.9193548387096774193603226 | -0.0000000000000000000054839 | `differs` | holiday_work=161.49193548387096774193 |
| N23 | `allowances` | 85.71428571428571 | 85.71428571428571428571428571 | 85.71428571428571428571 | 0.00000000000000428571 | -0.00000000000000000000428571 | `differs` | allowance_general=85.71428571428571428571 |
| N23 | `sick_leave_pay` | 19.35483870967741935483870968 | 58.06451612903225806451612904 | 58.06451612903225806449 | 38.70967741935483870965129032 | -0.00000000000000000002612904 | `differs` | sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483, sick_leave_pay=19.35483870967741935483 |
| N23 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N23 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N23 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N23 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N23 | `income_tax` | 0 | 9.222710253456221198156682042 | 9.22269500000000000000 | 9.22269500000000000000 | -0.000015253456221198156682042 | `differs` | income_tax=9.22269500000000000000 |
| N23 | `gross` | 886.0646889400921616129032258 | 934.4542050691244239631336406 | 934.4539 | 48.3892110599078383870967742 | -0.0003050691244239631336406 | `differs` | — |
| N23 | `net` | 691.0646889400921616129032258 | 730.2314948156682027649769586 | 730.2313 | 39.1666110599078383870967742 | -0.0001948156682027649769586 | `differs` | — |
| N23 | `bank_transfer_net` | 691.06 | 730.23 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N23 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N24 | `basic` | 348.3870967741935483870967742 | 354.8387096774193548387096773 | 354.83870967741935483870 | 6.4516129032258064516032258 | -0.0000000000000000000096773 | `differs` | basic=354.83870967741935483870 |
| N24 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N24 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N24 | `overtime` | 59.97983870967741935483870968 | 59.97983870967741935483870966 | 59.97983870967741935483 | -0.00000000000000000000870968 | -0.00000000000000000000870966 | `differs` | overtime=59.97983870967741935483 |
| N24 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N24 | `public_holiday_work` | 70.16129032258064516129032258 | 70.16129032258064516129032256 | 70.16129032258064516129 | -0.00000000000000000000032258 | -0.00000000000000000000032256 | `differs` | holiday_work=70.16129032258064516129 |
| N24 | `allowances` | 43.47826086956522 | 43.47826086956521739130434783 | 43.47826086956521739130 | -0.00000000000000260870 | -0.00000000000000000000434783 | `differs` | allowance_general=43.47826086956521739130 |
| N24 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N24 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N24 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N24 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N24 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N24 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N24 | `gross` | 522.0064866760168329032258065 | 528.4580995792426367461430574 | 528.4579 | 6.4514133239831670967741935 | -0.0001995792426367461430574 | `differs` | — |
| N24 | `net` | 442.0064866760168329032258065 | 448.4580995792426367461430574 | 448.4579 | 6.4514133239831670967741935 | -0.0001995792426367461430574 | `differs` | — |
| N24 | `bank_transfer_net` | 442 | 448.45 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N24 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N25 | `basic` | 392.7419354838709677419354839 | 392.7419354838709677419354838 | 392.74193548387096774193 | -0.0000000000000000000054839 | -0.0000000000000000000054838 | `differs` | basic=392.74193548387096774193 |
| N25 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N25 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N25 | `overtime` | 79.63709677419354838709677419 | 79.63709677419354838709677418 | 79.63709677419354838709 | -0.00000000000000000000677419 | -0.00000000000000000000677418 | `differs` | overtime=79.63709677419354838709 |
| N25 | `rest_day_work` | 53.22580645161290322580645161 | 53.2258064516129032258064516 | 53.22580645161290322580 | -0.00000000000000000000645161 | -0.0000000000000000000064516 | `differs` | rest_day_work=53.22580645161290322580 |
| N25 | `public_holiday_work` | 79.83870967741935483870967742 | 79.8387096774193548387096774 | 79.83870967741935483870 | -0.00000000000000000000967742 | -0.0000000000000000000096774 | `differs` | holiday_work=79.83870967741935483870 |
| N25 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000, allowance_purpose=50.00000000000000000000 |
| N25 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N25 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N25 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N25 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N25 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N25 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N25 | `gross` | 705.4435483870967741935483871 | 705.443548387096774193548387 | 705.4434 | -0.0001483870967741935483871 | -0.000148387096774193548387 | `differs` | — |
| N25 | `net` | 575.4435483870967741935483871 | 575.443548387096774193548387 | 575.4434 | -0.0001483870967741935483871 | -0.000148387096774193548387 | `differs` | — |
| N25 | `bank_transfer_net` | 575.44 | 575.44 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N25 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N26 | `basic` | 630.8411290322580645161290323 | 642.1370967741935483870967741 | 642.13709677419354838709 | 11.2959677419354838709609677 | -0.0000000000000000000067741 | `differs` | basic=642.13709677419354838709 |
| N26 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N26 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N26 | `overtime` | 125.252016129032258064516129 | 125.252016129032258064516129 | 125.25201612903225806451 | -0.000000000000000000006129 | -0.000000000000000000006129 | `differs` | overtime=125.25201612903225806451 |
| N26 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N26 | `public_holiday_work` | 114.314516129032258064516129 | 114.314516129032258064516129 | 114.31451612903225806451 | -0.000000000000000000006129 | -0.000000000000000000006129 | `differs` | holiday_work=114.31451612903225806451 |
| N26 | `allowances` | 90.9090909090909 | 90.90909090909090909090909091 | 90.90909090909090909090 | 0.00000000000000909090 | -0.00000000000000000000909091 | `differs` | allowance_general=90.90909090909090909090 |
| N26 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N26 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N26 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N26 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N26 | `social_security` | 52.5 | 52.5 | 52.50000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=52.50000000000000000000 |
| N26 | `income_tax` | 0 | 11.13063599706744868035190617 | 11.13062500000000000000 | 11.13062500000000000000 | -0.00001099706744868035190617 | `differs` | income_tax=11.13062500000000000000 |
| N26 | `gross` | 961.3167521994134806451612903 | 972.612719941348973607038123 | 972.6125 | 11.2957478005865193548387097 | -0.000219941348973607038123 | `differs` | — |
| N26 | `net` | 658.8167521994134806451612903 | 658.9820839442815249266862168 | 658.9819 | 0.1651478005865193548387097 | -0.0001839442815249266862168 | `differs` | — |
| N26 | `bank_transfer_net` | 658.81 | 658.98 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N26 | `advance_repayment_total` | 250 | 250 | 250.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=250.00000000000000000000 |
| N27 | `basic` | 558.0629032258064516129032258 | 561.2903225806451612903225807 | 561.29032258064516129032 | 3.2274193548387096774167742 | -0.0000000000000000000025807 | `differs` | basic=561.29032258064516129032 |
| N27 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N27 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N27 | `overtime` | 181.4516129032258064516129032 | 181.4516129032258064516129032 | 181.45161290322580645161 | -0.0000000000000000000029032 | -0.0000000000000000000029032 | `differs` | overtime=181.45161290322580645161 |
| N27 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N27 | `public_holiday_work` | 195.9677419354838709677419354 | 195.9677419354838709677419354 | 195.96774193548387096774 | -0.0000000000000000000019354 | -0.0000000000000000000019354 | `differs` | holiday_work=195.96774193548387096774 |
| N27 | `allowances` | 45.45454545454545 | 45.45454545454545454545454545 | 45.45454545454545454545 | 0.00000000000000454545 | -0.00000000000000000000454545 | `differs` | allowance_general=45.45454545454545454545 |
| N27 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N27 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N27 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N27 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N27 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N27 | `income_tax` | 0 | 11.70821114369501466275659825 | 11.70820500000000000000 | 11.70820500000000000000 | -0.00000614369501466275659825 | `differs` | income_tax=11.70820500000000000000 |
| N27 | `gross` | 980.9368035190615790322580644 | 984.1642228739002932551319648 | 984.1641 | 3.2272964809384209677419356 | -0.0001228739002932551319648 | `differs` | — |
| N27 | `net` | 835.9368035190615790322580644 | 827.4560117302052785923753666 | 827.4559 | -8.4809035190615790322580644 | -0.0001117302052785923753666 | `differs` | — |
| N27 | `bank_transfer_net` | 835.93 | 827.45 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N27 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N28 | `basic` | 542.7418548387097016129032258 | 549.1935483870967741935483872 | 549.19354838709677419354 | 6.4516935483870725806367742 | -0.0000000000000000000083872 | `differs` | basic=549.19354838709677419354 |
| N28 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N28 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N28 | `overtime` | 110.3830645161290322580645161 | 110.3830645161290322580645162 | 110.38306451612903225806 | -0.0000000000000000000045161 | -0.0000000000000000000045162 | `differs` | overtime=110.38306451612903225806 |
| N28 | `rest_day_work` | 61.69354838709677419354838709 | 61.6935483870967741935483871 | 61.69354838709677419354 | -0.00000000000000000000838709 | -0.0000000000000000000083871 | `differs` | rest_day_work=61.69354838709677419354 |
| N28 | `public_holiday_work` | 159.6774193548387096774193548 | 159.6774193548387096774193548 | 159.67741935483870967741 | -0.0000000000000000000093548 | -0.0000000000000000000093548 | `differs` | holiday_work=159.67741935483870967741 |
| N28 | `allowances` | 45.23809523809524 | 45.23809523809523809523809524 | 45.23809523809523809523 | -0.00000000000000190477 | -0.00000000000000000000809524 | `differs` | allowance_general=45.23809523809523809523 |
| N28 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N28 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N28 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N28 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N28 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N28 | `income_tax` | 0 | 8.809283794162826420890937042 | 8.80927000000000000000 | 8.80927000000000000000 | -0.000013794162826420890937042 | `differs` | income_tax=8.80927000000000000000 |
| N28 | `gross` | 919.7339823348694577419354838 | 926.1856758832565284178187405 | 926.1854 | 6.4514176651305422580645162 | -0.0002758832565284178187405 | `differs` | — |
| N28 | `net` | 724.7339823348694577419354838 | 722.3763920890937019969278035 | 722.3762 | -2.3577823348694577419354838 | -0.0001920890937019969278035 | `differs` | — |
| N28 | `bank_transfer_net` | 724.73 | 722.37 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N28 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
| N29 | `basic` | 1231.827612903225806451612903 | 1238.709677419354838709677419 | 1238.70967741935483870967 | 6.882064516129032258057097 | -0.000000000000000000007419 | `differs` | basic=1238.70967741935483870967 |
| N29 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N29 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N29 | `overtime` | 104.8387096774193548387096774 | 104.8387096774193548387096774 | 104.83870967741935483870 | -0.0000000000000000000096774 | -0.0000000000000000000096774 | `differs` | overtime=104.83870967741935483870 |
| N29 | `rest_day_work` | 259.3548387096774193548387098 | 321.2903225806451612903225806 | 321.29032258064516129032 | 61.9354838709677419354812902 | -0.0000000000000000000025806 | `differs` | rest_day_work=321.29032258064516129032 |
| N29 | `public_holiday_work` | 371.6129032258064516129032258 | 309.6774193548387096774193548 | 309.67741935483870967741 | -61.9354838709677419354932258 | -0.0000000000000000000093548 | `differs` | holiday_work=309.67741935483870967741 |
| N29 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_purpose=100.00000000000000000000 |
| N29 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N29 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N29 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N29 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N29 | `social_security` | 22.5 | 22.5 | 96.00000000000000000000 | 73.50000000000000000000 | 73.50000000000000000000 | `differs` | ss_employee=96.00000000000000000000 |
| N29 | `income_tax` | 0 | 139.9032258064516129032258063 | 139.90320000000000000000 | 139.90320000000000000000 | -0.0000258064516129032258063 | `differs` | income_tax=139.90320000000000000000 |
| N29 | `gross` | 2067.634064516129032258064516 | 2074.516129032258064516129032 | 2074.5160 | 6.881935483870967741935484 | -0.000129032258064516129032 | `differs` | — |
| N29 | `net` | 1715.134064516129032258064516 | 1582.112903225806451612903226 | 1508.6128 | -206.521264516129032258064516 | -73.500103225806451612903226 | `differs` | — |
| N29 | `bank_transfer_net` | 1715.13 | 1582.11 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N29 | `advance_repayment_total` | 330 | 330 | 330.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=330.00000000000000000000 |
| N30 | `basic` | 573.3870967741935483870967742 | 592.741935483870967741935484 | 592.74193548387096774193 | 19.3548387096774193548332258 | -0.000000000000000000005484 | `differs` | basic=592.74193548387096774193 |
| N30 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N30 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N30 | `overtime` | 84.67741935483870967741935484 | 84.67741935483870967741935485 | 84.67741935483870967741 | -0.00000000000000000000935484 | -0.00000000000000000000935485 | `differs` | overtime=84.67741935483870967741 |
| N30 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N30 | `public_holiday_work` | 146.9758064516129032258064516 | 146.9758064516129032258064516 | 146.97580645161290322580 | -0.0000000000000000000064516 | -0.0000000000000000000064516 | `differs` | holiday_work=146.97580645161290322580 |
| N30 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=100.00000000000000000000 |
| N30 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N30 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N30 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N30 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N30 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N30 | `income_tax` | 0 | 8.7197580645161290322580645 | 8.71975500000000000000 | 8.71975500000000000000 | -0.0000030645161290322580645 | `differs` | income_tax=8.71975500000000000000 |
| N30 | `gross` | 905.0403225806451612903225806 | 924.3951612903225806451612904 | 924.3951 | 19.3547774193548387096774194 | -0.0000612903225806451612904 | `differs` | — |
| N30 | `net` | 760.0403225806451612903225806 | 770.6754032258064516129032259 | 770.6754 | 10.6350774193548387096774194 | -0.0000032258064516129032259 | `differs` | — |
| N30 | `bank_transfer_net` | 760.04 | 770.67 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N30 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N31 | `basic` | 1291.129032258064516129032258 | 1319.971537001897533206831119 | 1319.97153700189753320683 | 28.842504743833017077797742 | -0.000000000000000000001119 | `differs` | basic=1319.97153700189753320683 |
| N31 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N31 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N31 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `allowances` | 229.41176470588235 | 229.4117647058823529411764706 | 229.41176470588235294117 | 0.00000000000000294117 | -0.0000000000000000000064706 | `differs` | allowance_general=229.41176470588235294117 |
| N31 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N31 | `social_security` | 300 | 300 | 150.00000000000000000000 | -150.00000000000000000000 | -150.00000000000000000000 | `differs` | ss_employee=150.00000000000000000000 |
| N31 | `income_tax` | 0 | 59.10499683744465528146742567 | 59.10498666666666666666 | 59.10498666666666666666 | -0.00001017077798861480742567 | `differs` | income_tax=59.10498666666666666666 |
| N31 | `gross` | 1520.540796963946866129032258 | 1549.38330170777988614800759 | 1549.3832 | 28.842403036053133870967742 | -0.00010170777988614800759 | `differs` | — |
| N31 | `net` | 1220.540796963946866129032258 | 1190.278304870335230866540164 | 1340.2783 | 119.737503036053133870967742 | 149.999995129664769133459836 | `differs` | — |
| N31 | `bank_transfer_net` | 1220.54 | 1190.27 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N31 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N32 | `basic` | 396.235483870967741935483871 | 398.3870967741935483870967741 | 398.38709677419354838709 | 2.151612903225806451606129 | -0.0000000000000000000067741 | `differs` | basic=398.38709677419354838709 |
| N32 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N32 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N32 | `overtime` | 38.81048387096774193548387096 | 38.81048387096774193548387096 | 38.81048387096774193548 | -0.00000000000000000000387096 | -0.00000000000000000000387096 | `differs` | overtime=38.81048387096774193548 |
| N32 | `rest_day_work` | 19.35483870967741935483870968 | 45.96774193548387096774193546 | 45.96774193548387096774 | 26.61290322580645161290129032 | -0.00000000000000000000193546 | `differs` | rest_day_work=45.96774193548387096774 |
| N32 | `public_holiday_work` | 107.6612903225806451612903226 | 81.04838709677419354838709675 | 81.04838709677419354838 | -26.6129032258064516129103226 | -0.00000000000000000000709675 | `differs` | holiday_work=81.04838709677419354838 |
| N32 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000, allowance_purpose=50.00000000000000000000 |
| N32 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N32 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N32 | `salary_difference` | 12.5 | 12.5 | 12.50000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | salary_difference=12.50000000000000000000 |
| N32 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N32 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N32 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N32 | `gross` | 674.5620967741935483870967742 | 676.7137096774193548387096774 | 676.7134 | 2.1513032258064516129032258 | -0.0003096774193548387096774 | `differs` | — |
| N32 | `net` | 344.5620967741935483870967742 | 346.7137096774193548387096774 | 346.7134 | 2.1513032258064516129032258 | -0.0003096774193548387096774 | `differs` | — |
| N32 | `bank_transfer_net` | 344.56 | 346.71 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N32 | `advance_repayment_total` | 300 | 300 | 300.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=300.00000000000000000000 |
| N33 | `basic` | 379.0322580645161290322580645 | 391.9354838709677419354838709 | 391.93548387096774193548 | 12.9032258064516129032219355 | -0.0000000000000000000038709 | `differs` | basic=391.93548387096774193548 |
| N33 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N33 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N33 | `overtime` | 65.52419354838709677419354839 | 65.52419354838709677419354838 | 65.52419354838709677419 | -0.00000000000000000000354839 | -0.00000000000000000000354838 | `differs` | overtime=65.52419354838709677419 |
| N33 | `rest_day_work` | 30.24193548387096774193548387 | 30.24193548387096774193548387 | 30.24193548387096774193 | -0.00000000000000000000548387 | -0.00000000000000000000548387 | `differs` | rest_day_work=30.24193548387096774193 |
| N33 | `public_holiday_work` | 36.29032258064516129032258065 | 36.29032258064516129032258064 | 36.29032258064516129032 | -0.00000000000000000000258065 | -0.00000000000000000000258064 | `differs` | holiday_work=36.29032258064516129032 |
| N33 | `allowances` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000 |
| N33 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N33 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N33 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N33 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N33 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N33 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N33 | `gross` | 561.0887096774193548387096774 | 573.9919354838709677419354838 | 573.9917 | 12.9029903225806451612903226 | -0.0002354838709677419354838 | `differs` | — |
| N33 | `net` | 451.0887096774193548387096774 | 463.9919354838709677419354838 | 463.9917 | 12.9029903225806451612903226 | -0.0002354838709677419354838 | `differs` | — |
| N33 | `bank_transfer_net` | 451.08 | 463.99 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N33 | `advance_repayment_total` | 80 | 80 | 80.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=80.00000000000000000000 |
| N34 | `basic` | 600 | 600.0000000000000000000000001 | 600.00000000000000000000 | 0.00000000000000000000 | -0.0000000000000000000000001 | `match` | basic=600.00000000000000000000 |
| N34 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N34 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N34 | `overtime` | 134.5766129032258064516129032 | 134.5766129032258064516129032 | 134.57661290322580645161 | -0.0000000000000000000029032 | -0.0000000000000000000029032 | `differs` | overtime=134.57661290322580645161 |
| N34 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N34 | `public_holiday_work` | 165.120967741935483870967742 | 165.120967741935483870967742 | 165.12096774193548387096 | -0.000000000000000000007742 | -0.000000000000000000007742 | `differs` | holiday_work=165.12096774193548387096 |
| N34 | `allowances` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000 |
| N34 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N34 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N34 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N34 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N34 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N34 | `income_tax` | 0 | 9.98487903225806451612903225 | 9.98487500000000000000 | 9.98487500000000000000 | -0.00000403225806451612903225 | `differs` | income_tax=9.98487500000000000000 |
| N34 | `gross` | 949.6975806451612903225806452 | 949.6975806451612903225806453 | 949.6975 | -0.0000806451612903225806452 | -0.0000806451612903225806453 | `differs` | — |
| N34 | `net` | 854.6975806451612903225806452 | 844.712701612903225806451613 | 844.7127 | -9.9848806451612903225806452 | -0.000001612903225806451613 | `differs` | — |
| N34 | `bank_transfer_net` | 854.69 | 844.71 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N34 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N35 | `basic` | 535.8870967741935483870967742 | 535.8870967741935483870967743 | 535.88709677419354838709 | -0.0000000000000000000067742 | -0.0000000000000000000067743 | `differs` | basic=535.88709677419354838709 |
| N35 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N35 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N35 | `overtime` | 108.8709677419354838709677419 | 108.870967741935483870967742 | 108.87096774193548387096 | -0.0000000000000000000077419 | -0.000000000000000000007742 | `differs` | overtime=108.87096774193548387096 |
| N35 | `rest_day_work` | 0 | 78.02419354838709677419354839 | 78.02419354838709677419 | 78.02419354838709677419 | -0.00000000000000000000354839 | `differs` | rest_day_work=78.02419354838709677419 |
| N35 | `public_holiday_work` | 226.8145161290322580645161291 | 148.7903225806451612903225807 | 148.79032258064516129032 | -78.0241935483870967741961291 | -0.0000000000000000000025807 | `differs` | holiday_work=148.79032258064516129032 |
| N35 | `allowances` | 43.47826086956522 | 43.47826086956521739130434783 | 43.47826086956521739130 | -0.00000000000000260870 | -0.00000000000000000000434783 | `differs` | allowance_general=43.47826086956521739130 |
| N35 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N35 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N35 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N35 | `other_deductions` | 200 | 200 | 200.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | manual_deduction=200.00000000000000000000 |
| N35 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N35 | `income_tax` | 0 | 8.252542075736325385694249667 | 8.25252500000000000000 | 8.25252500000000000000 | -0.000017075736325385694249667 | `differs` | income_tax=8.25252500000000000000 |
| N35 | `gross` | 915.0508415147265103225806452 | 915.0508415147265077138849932 | 915.0505 | -0.0003415147265103225806452 | -0.0003415147265077138849932 | `differs` | — |
| N35 | `net` | 370.0508415147265103225806452 | 361.7982994389901823281907435 | 361.7980 | -8.2528415147265103225806452 | -0.0002994389901823281907435 | `differs` | — |
| N35 | `bank_transfer_net` | 370.05 | 361.79 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N35 | `advance_repayment_total` | 300 | 300 | 300.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=300.00000000000000000000 |
| N36 | `basic` | 640 | 639.9999999999999999999999999 | 640.00000000000000000000 | 0.00000000000000000000 | 0.0000000000000000000000001 | `match` | basic=640.00000000000000000000 |
| N36 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N36 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N36 | `overtime` | 196.7741935483870967741935484 | 196.7741935483870967741935484 | 196.77419354838709677419 | -0.0000000000000000000035484 | -0.0000000000000000000035484 | `differs` | overtime=196.77419354838709677419 |
| N36 | `rest_day_work` | 0 | 42.58064516129032258064516128 | 42.58064516129032258064 | 42.58064516129032258064 | -0.00000000000000000000516128 | `differs` | rest_day_work=42.58064516129032258064 |
| N36 | `public_holiday_work` | 249.6774193548387096774193548 | 207.0967741935483870967741935 | 207.09677419354838709677 | -42.5806451612903225806493548 | -0.0000000000000000000041935 | `differs` | holiday_work=207.09677419354838709677 |
| N36 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N36 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N36 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N36 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N36 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N36 | `social_security` | 48 | 48 | 48.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=48.00000000000000000000 |
| N36 | `income_tax` | 0 | 16.82258064516129032258064517 | 16.82257000000000000000 | 16.82257000000000000000 | -0.00001064516129032258064517 | `differs` | income_tax=16.82257000000000000000 |
| N36 | `gross` | 1086.451612903225806451612903 | 1086.451612903225806451612903 | 1086.4514 | -0.000212903225806451612903 | -0.000212903225806451612903 | `differs` | — |
| N36 | `net` | 688.451612903225806451612903 | 671.6290322580645161290322578 | 671.6289 | -16.822712903225806451612903 | -0.0001322580645161290322578 | `differs` | — |
| N36 | `bank_transfer_net` | 688.45 | 671.62 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N36 | `advance_repayment_total` | 350 | 350 | 350.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=350.00000000000000000000 |
| N37 | `basic` | 615.9274193548387096774193548 | 615.9274193548387096774193547 | 615.92741935483870967741 | -0.0000000000000000000093548 | -0.0000000000000000000093547 | `differs` | basic=615.92741935483870967741 |
| N37 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N37 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N37 | `overtime` | 153.9818548387096774193548388 | 153.9818548387096774193548386 | 153.98185483870967741935 | -0.0000000000000000000048388 | -0.0000000000000000000048386 | `differs` | overtime=153.98185483870967741935 |
| N37 | `rest_day_work` | 58.97177419354838709677419354 | 58.97177419354838709677419353 | 58.97177419354838709677 | -0.00000000000000000000419354 | -0.00000000000000000000419353 | `differs` | rest_day_work=58.97177419354838709677 |
| N37 | `public_holiday_work` | 60.9375 | 60.93749999999999999999999998 | 60.93749999999999999999 | -0.00000000000000000001 | -0.00000000000000000000999998 | `differs` | holiday_work=60.93749999999999999999 |
| N37 | `allowances` | 190.47619047619045 | 190.4761904761904761904761905 | 190.47619047619047619047 | 0.00000000000002619047 | -0.0000000000000000000061905 | `differs` | allowance_general=190.47619047619047619047 |
| N37 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N37 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N37 | `salary_difference` | 33.85416666666663 | 33.85416666666663 | 33.85420000000000000000 | 0.00003333333337000000 | 0.00003333333337000000 | `differs` | salary_difference=33.85420000000000000000 |
| N37 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N37 | `social_security` | 48.75 | 48.75 | 48.75000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=48.75000000000000000000 |
| N37 | `income_tax` | 0 | 18.20744527649769401920122883 | 16.51472000000000000000 | 16.51472000000000000000 | -1.69272527649769401920122883 | `differs` | income_tax=16.51472000000000000000 |
| N37 | `gross` | 1114.148905529953854193548387 | 1114.148905529953880384024577 | 1114.1486 | -0.000305529953854193548387 | -0.000305529953880384024577 | `differs` | — |
| N37 | `net` | 1065.398905529953854193548387 | 1047.191460253456186364823348 | 1048.8839 | -16.515005529953854193548387 | 1.692439746543813635176652 | `differs` | — |
| N37 | `bank_transfer_net` | 1065.39 | 1047.19 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N37 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N38 | `basic` | 380.6451612903225806451612903 | 387.0967741935483870967741934 | 387.09677419354838709677 | 6.4516129032258064516087097 | -0.0000000000000000000041934 | `differs` | basic=387.09677419354838709677 |
| N38 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N38 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N38 | `overtime` | 114.9193548387096774193548387 | 114.9193548387096774193548387 | 114.91935483870967741935 | -0.0000000000000000000048387 | -0.0000000000000000000048387 | `differs` | overtime=114.91935483870967741935 |
| N38 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N38 | `public_holiday_work` | 97.98387096774193548387096774 | 97.98387096774193548387096771 | 97.98387096774193548387 | -0.00000000000000000000096774 | -0.00000000000000000000096771 | `differs` | holiday_work=97.98387096774193548387 |
| N38 | `allowances` | 47.61904761904761 | 47.61904761904761904761904762 | 47.61904761904761904761 | 0.00000000000000904761 | -0.00000000000000000000904762 | `differs` | allowance_general=47.61904761904761904761 |
| N38 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N38 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N38 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N38 | `other_deductions` | 12.903225806451612 | 12.903225806451612 | 12.90320000000000000000 | -0.00002580645161200000 | -0.00002580645161200000 | `differs` | manual_deduction=12.90320000000000000000 |
| N38 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N38 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N38 | `gross` | 641.1674347158218035483870967 | 647.6190476190476190476190474 | 647.6188 | 6.4513652841781964516129033 | -0.0002476190476190476190474 | `differs` | — |
| N38 | `net` | 528.2642089093701915483870967 | 534.7158218125960070476190474 | 534.7156 | 6.4513910906298084516129033 | -0.0002218125960070476190474 | `differs` | — |
| N38 | `bank_transfer_net` | 528.26 | 534.71 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N38 | `advance_repayment_total` | 70 | 70 | 70.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=70.00000000000000000000 |
| N39 | `basic` | 393.0096774193548387096774194 | 395.1612903225806451612903225 | 395.16129032258064516129 | 2.1516129032258064516125806 | -0.0000000000000000000003225 | `differs` | basic=395.16129032258064516129 |
| N39 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N39 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N39 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `public_holiday_work` | 18.14516129032258064516129032 | 18.14516129032258064516129031 | 18.14516129032258064516 | -0.00000000000000000000129032 | -0.00000000000000000000129031 | `differs` | holiday_work=18.14516129032258064516 |
| N39 | `allowances` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=100.00000000000000000000 |
| N39 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N39 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| N39 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N39 | `gross` | 511.1548387096774193548387097 | 513.3064516129032258064516128 | 513.3063 | 2.1514612903225806451612903 | -0.0001516129032258064516128 | `differs` | — |
| N39 | `net` | 411.1548387096774193548387097 | 413.3064516129032258064516128 | 413.3063 | 2.1514612903225806451612903 | -0.0001516129032258064516128 | `differs` | — |
| N39 | `bank_transfer_net` | 411.15 | 413.3 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N39 | `advance_repayment_total` | 100 | 100 | 100.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=100.00000000000000000000 |
| N40 | `basic` | 369.8903225806451612903225806 | 374.193548387096774193548387 | 374.19354838709677419354 | 4.3032258064516129032174194 | -0.000000000000000000008387 | `differs` | basic=374.19354838709677419354 |
| N40 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N40 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N40 | `overtime` | 113.9112903225806451612903226 | 113.9112903225806451612903226 | 113.91129032258064516129 | -0.0000000000000000000003226 | -0.0000000000000000000003226 | `differs` | overtime=113.91129032258064516129 |
| N40 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N40 | `public_holiday_work` | 72.58064516129032258064516128 | 72.58064516129032258064516127 | 72.58064516129032258064 | -0.00000000000000000000516128 | -0.00000000000000000000516127 | `differs` | holiday_work=72.58064516129032258064 |
| N40 | `allowances` | 45.23809523809524 | 45.23809523809523809523809524 | 45.23809523809523809523 | -0.00000000000000190477 | -0.00000000000000000000809524 | `differs` | allowance_general=45.23809523809523809523 |
| N40 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N40 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N40 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N40 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N40 | `social_security` | 30 | 30 | 30.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=30.00000000000000000000 |
| N40 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N40 | `gross` | 601.6203533026113690322580645 | 605.9235791090629800307219661 | 605.9233 | 4.3029466973886309677419355 | -0.0002791090629800307219661 | `differs` | — |
| N40 | `net` | 521.6203533026113690322580645 | 525.9235791090629800307219661 | 525.9233 | 4.3029466973886309677419355 | -0.0002791090629800307219661 | `differs` | — |
| N40 | `bank_transfer_net` | 521.62 | 525.92 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N40 | `advance_repayment_total` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=50.00000000000000000000 |
| N41 | `basic` | 25.8064516129032258064516129 | 31.95084485407066052227342549 | 31.95084485407066052227 | 6.1443932411674347158183871 | -0.00000000000000000000342549 | `differs` | basic=31.95084485407066052227 |
| N41 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N41 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N41 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `allowances` | 4.761904761904762 | 4.761904761904761904761904762 | 4.76190476190476190476 | -0.00000000000000009524 | -0.000000000000000000001904762 | `differs` | allowance_general=4.76190476190476190476 |
| N41 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N41 | `social_security` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | — |
| N41 | `income_tax` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | income_tax=0.00000000000000000000 |
| N41 | `gross` | 30.5683563748079878064516129 | 36.71274961597542242703533025 | 36.7127 | 6.1443436251920121935483871 | -0.00004961597542242703533025 | `differs` | — |
| N41 | `net` | 30.5683563748079878064516129 | 36.71274961597542242703533025 | 36.7127 | 6.1443436251920121935483871 | -0.00004961597542242703533025 | `differs` | — |
| N41 | `bank_transfer_net` | 30.56 | 36.71 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N41 | `advance_repayment_total` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `basic` | 595.1612903225806451612903226 | 595.1612903225806451612903227 | 595.16129032258064516129 | -0.0000000000000000000003226 | -0.0000000000000000000003227 | `differs` | basic=595.16129032258064516129 |
| N42 | `rest_entitlement` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | rest_entitlement=0.00000000000000000000 |
| N42 | `holiday_allowance` | 0 | 0 | 0.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | holiday_allowance=0.00000000000000000000 |
| N42 | `overtime` | 132.3084677419354838709677419 | 132.308467741935483870967742 | 132.30846774193548387096 | -0.0000000000000000000077419 | -0.000000000000000000007742 | `differs` | overtime=132.30846774193548387096 |
| N42 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `public_holiday_work` | 94.35483870967741935483870968 | 94.35483870967741935483870969 | 94.35483870967741935483 | -0.00000000000000000000870968 | -0.00000000000000000000870969 | `differs` | holiday_work=94.35483870967741935483 |
| N42 | `allowances` | 50 | 50 | 50.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | allowance_general=50.00000000000000000000 |
| N42 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| N42 | `social_security` | 45 | 45 | 45.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | ss_employee=45.00000000000000000000 |
| N42 | `income_tax` | 0 | 6.091229838709677419354838708 | 6.09122000000000000000 | 6.09122000000000000000 | -0.000009838709677419354838708 | `differs` | income_tax=6.09122000000000000000 |
| N42 | `gross` | 871.8245967741935483870967742 | 871.8245967741935483870967744 | 871.8244 | -0.0001967741935483870967742 | -0.0001967741935483870967744 | `differs` | — |
| N42 | `net` | 676.8245967741935483870967742 | 670.7333669354838709677419357 | 670.7332 | -6.0913967741935483870967742 | -0.0001669354838709677419357 | `differs` | — |
| N42 | `bank_transfer_net` | 676.82 | 670.73 | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| N42 | `advance_repayment_total` | 150 | 150 | 150.00000000000000000000 | 0.00000000000000000000 | 0.00000000000000000000 | `match` | advance_repayment=150.00000000000000000000 |
