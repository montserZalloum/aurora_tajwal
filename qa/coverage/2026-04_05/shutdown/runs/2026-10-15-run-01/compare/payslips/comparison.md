# Payslip comparison

Client: `omco-shutdown` · period: `2026-04-13/2026-05-17` · database: `tajwal_qa_shut0405_202605` · payroll run: `01M5044ACEQZQ240TN8E8JTT1B` · status: `frozen`.

Expected source: `qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/data/stage3-payslip-expected-subset.json`. System readback: `qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/system/payslips.json`.

Compared 451 alias/category rows for 41 expected employees and 41 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 59 |
| `match` | 392 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_recovery` | 41 | 41 | 0 | 0 |
| `allowances` | 41 | 41 | 0 | 0 |
| `basic` | 41 | 23 | 18 | 0 |
| `gross` | 41 | 23 | 18 | 0 |
| `income_tax` | 41 | 37 | 4 | 0 |
| `net` | 41 | 22 | 19 | 0 |
| `other_deductions` | 41 | 41 | 0 | 0 |
| `overtime` | 41 | 41 | 0 | 0 |
| `public_holiday_work` | 41 | 41 | 0 | 0 |
| `rest_day_work` | 41 | 41 | 0 | 0 |
| `social_security` | 41 | 41 | 0 | 0 |

## Component quantity comparisons

Expected component hours are compared with the mapped payslip lines; money remains compared independently above.

| Status | Rows |
|---|---:|
| `match` | 41 |

| Alias | Component | Workbook h | Written-rule h | System h | Δ workbook | Δ written rule | Status |
|---|---|---:|---:|---:|---:|---:|---|
| S001 | `basic` | 65 | 65 | 65 | 0 | 0 | `match` |
| S002 | `basic` | 239 | 239 | 239 | 0 | 0 | `match` |
| S003 | `basic` | 156 | 156 | 156 | 0 | 0 | `match` |
| S004 | `basic` | 189 | 189 | 189 | 0 | 0 | `match` |
| S005 | `basic` | 144 | 144 | 144 | 0 | 0 | `match` |
| S007 | `basic` | 69 | 69 | 69 | 0 | 0 | `match` |
| S009 | `basic` | 230 | 230 | 230 | 0 | 0 | `match` |
| S011 | `basic` | 246 | 246 | 246 | 0 | 0 | `match` |
| S012 | `basic` | 321 | 321 | 321 | 0 | 0 | `match` |
| S013 | `basic` | 184 | 184 | 184 | 0 | 0 | `match` |
| S014 | `basic` | 263 | 263 | 263 | 0 | 0 | `match` |
| S015 | `basic` | 192 | 192 | 192 | 0 | 0 | `match` |
| S017 | `basic` | 212 | 212 | 212 | 0 | 0 | `match` |
| S022 | `basic` | 240 | 240 | 240 | 0 | 0 | `match` |
| S027 | `basic` | 36 | 36 | 36 | 0 | 0 | `match` |
| S041 | `basic` | 325 | 325 | 325 | 0 | 0 | `match` |
| S044 | `basic` | 304 | 304 | 304 | 0 | 0 | `match` |
| S046 | `basic` | 280 | 280 | 280 | 0 | 0 | `match` |
| S047 | `basic` | 180 | 180 | 180 | 0 | 0 | `match` |
| S056 | `basic` | 229 | 229 | 229 | 0 | 0 | `match` |
| S060 | `basic` | 204 | 204 | 204 | 0 | 0 | `match` |
| S061 | `basic` | 144 | 144 | 144 | 0 | 0 | `match` |
| S064 | `basic` | 234 | 234 | 234 | 0 | 0 | `match` |
| S078 | `basic` | 360 | 360 | 360 | 0 | 0 | `match` |
| S081 | `basic` | 216 | 216 | 216 | 0 | 0 | `match` |
| S085 | `basic` | 251 | 251 | 251 | 0 | 0 | `match` |
| S090 | `basic` | 24 | 24 | 24 | 0 | 0 | `match` |
| S113 | `basic` | 22 | 22 | 22 | 0 | 0 | `match` |
| S164 | `basic` | 280 | 280 | 280 | 0 | 0 | `match` |
| S179 | `basic` | 48 | 48 | 48 | 0 | 0 | `match` |
| S222 | `basic` | 312 | 312 | 312 | 0 | 0 | `match` |
| S237 | `basic` | 118 | 118 | 118 | 0 | 0 | `match` |
| S260 | `basic` | 156 | 156 | 156 | 0 | 0 | `match` |
| S263 | `basic` | 168 | 168 | 168 | 0 | 0 | `match` |
| S273 | `basic` | 6 | 6 | 6 | 0 | 0 | `match` |
| S292 | `basic` | 12 | 12 | 12 | 0 | 0 | `match` |
| S318 | `basic` | 204 | 204 | 204 | 0 | 0 | `match` |
| S325 | `basic` | 244.5 | 244.5 | 244.5 | 0.0 | 0.0 | `match` |
| S371 | `basic` | 200 | 200 | 200 | 0 | 0 | `match` |
| S408 | `basic` | 188 | 188 | 188 | 0 | 0 | `match` |
| S446 | `basic` | 205 | 205 | 205 | 0 | 0 | `match` |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| S164 | `gross` | 654.66666666666663 | 744.6666666666666666666666667 | 744.6666 | 89.99993333333337 | `differs` |
| S164 | `basic` | 654.66666666666663 | 744.6666666666666666666666667 | 744.6666 | 89.99993333333337 | `differs` |
| S164 | `net` | 534.66666666666663 | 624.66 | 624.66 | 89.99333333333337 | `differs` |
| S113 | `gross` | 0 | 31.16666666666666666666666667 | 31.1666 | 31.1666 | `differs` |
| S113 | `basic` | 0 | 31.16666666666666666666666667 | 31.1666 | 31.1666 | `differs` |
| S113 | `net` | 0 | 31.16 | 31.16 | 31.16 | `differs` |
| S292 | `net` | 0 | 20 | 20.00 | 20.00 | `differs` |
| S292 | `gross` | 0 | 20 | 20.0000 | 20.0000 | `differs` |
| S292 | `basic` | 0 | 20 | 20.0000 | 20.0000 | `differs` |
| S085 | `gross` | 736.6666666666667 | 756.6666666666666666666666667 | 756.6666 | 19.9999333333333 | `differs` |
| S085 | `basic` | 736.6666666666667 | 756.6666666666666666666666667 | 756.6666 | 19.9999333333333 | `differs` |
| S014 | `gross` | 676.6666666666667 | 696.6666666666666666666666666 | 696.6666 | 19.9999333333333 | `differs` |
| S014 | `basic` | 676.6666666666667 | 696.6666666666666666666666666 | 696.6666 | 19.9999333333333 | `differs` |
| S085 | `net` | 636.6666666666667 | 656.66 | 656.66 | 19.9933333333333 | `differs` |
| S014 | `net` | 606.6666666666667 | 626.66 | 626.66 | 19.9933333333333 | `differs` |
| S046 | `net` | 1666.6666666666667 | 1648.33 | 1648.33 | -18.3366666666667 | `differs` |
| S046 | `income_tax` | 0 | 18.33333333333333333333333333 | 18.3333 | 18.3333 | `differs` |
| S273 | `net` | 0 | 8.5 | 8.50 | 8.50 | `differs` |
| S273 | `gross` | 0 | 8.5 | 8.5000 | 8.5000 | `differs` |
| S273 | `basic` | 0 | 8.5 | 8.5000 | 8.5000 | `differs` |
| S078 | `net` | 1050 | 1047 | 1047.00 | -3.00 | `differs` |
| S078 | `income_tax` | 0 | 3 | 3.0000 | 3.0000 | `differs` |
| S371 | `net` | 1333.3333333333335 | 1332.16 | 1332.16 | -1.1733333333335 | `differs` |
| S017 | `net` | 1313.3333333333335 | 1312.16 | 1312.16 | -1.1733333333335 | `differs` |
| S371 | `income_tax` | 0 | 1.166666666666666666666666671 | 1.1666 | 1.1666 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| S001 | `basic` | 92.08333333333334 | 92.08333333333333333333333333 | 92.0833 | -0.00003333333334 | -0.00003333333333333333333333 | `differs` | basic=51.0000, basic=41.0833 |
| S001 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S001 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S001 | `gross` | 92.08333333333334 | 92.08333333333333333333333333 | 92.0833 | -0.00003333333334 | -0.00003333333333333333333333 | `differs` | — |
| S001 | `net` | 92.08333333333334 | 92.08 | 92.08 | -0.00333333333334 | 0.00 | `differs` | — |
| S002 | `basic` | 398.33333333333337 | 398.3333333333333333333333334 | 398.3333 | -0.00003333333337 | -0.0000333333333333333333334 | `differs` | basic=220.0000, basic=178.3333 |
| S002 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S002 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S002 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S002 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S002 | `advance_recovery` | 60 | 60 | 60.0000 | 0.0000 | 0.0000 | `match` | — |
| S002 | `other_deductions` | 5 | 5 | 5.0000 | 0.0000 | 0.0000 | `match` | — |
| S002 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S002 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S002 | `gross` | 398.33333333333337 | 398.3333333333333333333333334 | 398.3333 | -0.00003333333337 | -0.0000333333333333333333334 | `differs` | — |
| S002 | `net` | 333.33333333333337 | 333.33 | 333.33 | -0.00333333333337 | 0.00 | `differs` | — |
| S003 | `basic` | 520 | 520 | 520.0000 | 0.0000 | 0.0000 | `match` | basic=200.0000, basic=320.0000 |
| S003 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S003 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S003 | `gross` | 520 | 520 | 520.0000 | 0.0000 | 0.0000 | `match` | — |
| S003 | `net` | 520 | 520 | 520.00 | 0.00 | 0.00 | `match` | — |
| S004 | `basic` | 630 | 630 | 630.0000 | 0.0000 | 0.0000 | `match` | basic=200.0000, basic=430.0000 |
| S004 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S004 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S004 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S004 | `gross` | 630 | 630 | 630.0000 | 0.0000 | 0.0000 | `match` | — |
| S004 | `net` | 530 | 530 | 530.00 | 0.00 | 0.00 | `match` | — |
| S005 | `basic` | 240 | 240 | 240.0000 | 0.0000 | 0.0000 | `match` | basic=60.0000, basic=180.0000 |
| S005 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `advance_recovery` | 40 | 40 | 40.0000 | 0.0000 | 0.0000 | `match` | — |
| S005 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S005 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S005 | `gross` | 240 | 240 | 240.0000 | 0.0000 | 0.0000 | `match` | — |
| S005 | `net` | 200 | 200 | 200.00 | 0.00 | 0.00 | `match` | — |
| S007 | `basic` | 230 | 230 | 230.0000 | 0.0000 | 0.0000 | `match` | basic=230.0000 |
| S007 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S007 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| S007 | `gross` | 230 | 230 | 230.0000 | 0.0000 | 0.0000 | `match` | — |
| S007 | `net` | 230 | 230 | 230.00 | 0.00 | 0.00 | `match` | — |
| S009 | `basic` | 862.5 | 862.5 | 862.5000 | 0.0000 | 0.0000 | `match` | basic=262.5000, basic=600.0000 |
| S009 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `advance_recovery` | 50 | 50 | 50.0000 | 0.0000 | 0.0000 | `match` | — |
| S009 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S009 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S009 | `gross` | 862.5 | 862.5 | 862.5000 | 0.0000 | 0.0000 | `match` | — |
| S009 | `net` | 812.5 | 812.5 | 812.50 | 0.00 | 0.00 | `match` | — |
| S011 | `basic` | 820 | 820 | 820.0000 | 0.0000 | 0.0000 | `match` | basic=160.0000, basic=660.0000 |
| S011 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `advance_recovery` | 150 | 150 | 150.0000 | 0.0000 | 0.0000 | `match` | — |
| S011 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S011 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S011 | `gross` | 820 | 820 | 820.0000 | 0.0000 | 0.0000 | `match` | — |
| S011 | `net` | 670 | 670 | 670.00 | 0.00 | 0.00 | `match` | — |
| S012 | `basic` | 1203.75 | 1203.75 | 1203.7500 | 0.0000 | 0.0000 | `match` | basic=528.7500, basic=675.0000 |
| S012 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `advance_recovery` | 400 | 400 | 400.0000 | 0.0000 | 0.0000 | `match` | — |
| S012 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S012 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S012 | `gross` | 1203.75 | 1203.75 | 1203.7500 | 0.0000 | 0.0000 | `match` | — |
| S012 | `net` | 803.75 | 803.75 | 803.75 | 0.00 | 0.00 | `match` | — |
| S013 | `basic` | 613.3333333333334 | 613.3333333333333333333333333 | 613.3333 | -0.0000333333334 | -0.0000333333333333333333333 | `differs` | basic=200.0000, basic=413.3333 |
| S013 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S013 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S013 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S013 | `gross` | 613.3333333333334 | 613.3333333333333333333333333 | 613.3333 | -0.0000333333334 | -0.0000333333333333333333333 | `differs` | — |
| S013 | `net` | 513.3333333333334 | 513.33 | 513.33 | -0.0033333333334 | 0.00 | `differs` | — |
| S014 | `basic` | 676.6666666666667 | 696.6666666666666666666666666 | 696.6666 | 19.9999333333333 | -0.0000666666666666666666666 | `differs` | basic=180.0000, basic=80.0000, basic=436.6666 |
| S014 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `advance_recovery` | 70 | 70 | 70.0000 | 0.0000 | 0.0000 | `match` | — |
| S014 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S014 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S014 | `gross` | 676.6666666666667 | 696.6666666666666666666666666 | 696.6666 | 19.9999333333333 | -0.0000666666666666666666666 | `differs` | — |
| S014 | `net` | 606.6666666666667 | 626.66 | 626.66 | 19.9933333333333 | 0.00 | `differs` | — |
| S015 | `basic` | 640 | 640 | 640.0000 | 0.0000 | 0.0000 | `match` | basic=200.0000, basic=440.0000 |
| S015 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S015 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S015 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S015 | `gross` | 640 | 640 | 640.0000 | 0.0000 | 0.0000 | `match` | — |
| S015 | `net` | 540 | 540 | 540.00 | 0.00 | 0.00 | `match` | — |
| S017 | `basic` | 1413.3333333333335 | 1413.333333333333333333333333 | 1413.3333 | -0.0000333333335 | -0.000033333333333333333333 | `differs` | basic=640.0000, basic=773.3333 |
| S017 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S017 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S017 | `income_tax` | 0 | 1.166666666666666666666666671 | 1.1666 | 1.1666 | -0.000066666666666666666666671 | `differs` | income_tax=0.0000, income_tax=1.1666 |
| S017 | `gross` | 1413.3333333333335 | 1413.333333333333333333333333 | 1413.3333 | -0.0000333333335 | -0.000033333333333333333333 | `differs` | — |
| S017 | `net` | 1313.3333333333335 | 1312.16 | 1312.16 | -1.1733333333335 | 0.00 | `differs` | — |
| S022 | `basic` | 800 | 800 | 800.0000 | 0.0000 | 0.0000 | `match` | basic=280.0000, basic=520.0000 |
| S022 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S022 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S022 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S022 | `gross` | 800 | 800 | 800.0000 | 0.0000 | 0.0000 | `match` | — |
| S022 | `net` | 700 | 700 | 700.00 | 0.00 | 0.00 | `match` | — |
| S027 | `basic` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | basic=80.0000, basic=20.0000, basic=0.0000 |
| S027 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S027 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S027 | `gross` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S027 | `net` | 100 | 100 | 100.00 | 0.00 | 0.00 | `match` | — |
| S041 | `basic` | 1218.75 | 1218.75 | 1218.7500 | 0.0000 | 0.0000 | `match` | basic=705.0000, basic=513.7500 |
| S041 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `advance_recovery` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | — |
| S041 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S041 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S041 | `gross` | 1218.75 | 1218.75 | 1218.7500 | 0.0000 | 0.0000 | `match` | — |
| S041 | `net` | 1018.75 | 1018.75 | 1018.75 | 0.00 | 0.00 | `match` | — |
| S044 | `basic` | 1013.3333333333334 | 1013.333333333333333333333333 | 1013.3333 | -0.0000333333334 | -0.000033333333333333333333 | `differs` | basic=480.0000, basic=533.3333 |
| S044 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `advance_recovery` | 210 | 210 | 210.0000 | 0.0000 | 0.0000 | `match` | — |
| S044 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S044 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S044 | `gross` | 1013.3333333333334 | 1013.333333333333333333333333 | 1013.3333 | -0.0000333333334 | -0.000033333333333333333333 | `differs` | — |
| S044 | `net` | 803.3333333333334 | 803.33 | 803.33 | -0.0033333333334 | 0.00 | `differs` | — |
| S046 | `basic` | 1866.6666666666667 | 1866.666666666666666666666667 | 1866.6666 | -0.0000666666667 | -0.000066666666666666666667 | `differs` | basic=960.0000, basic=906.6666 |
| S046 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `advance_recovery` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | — |
| S046 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S046 | `income_tax` | 0 | 18.33333333333333333333333333 | 18.3333 | 18.3333 | -0.00003333333333333333333333 | `differs` | income_tax=10.5000, income_tax=7.8333 |
| S046 | `gross` | 1866.6666666666667 | 1866.666666666666666666666667 | 1866.6666 | -0.0000666666667 | -0.000066666666666666666667 | `differs` | — |
| S046 | `net` | 1666.6666666666667 | 1648.33 | 1648.33 | -18.3366666666667 | 0.00 | `differs` | — |
| S047 | `basic` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | basic=240.0000, basic=360.0000 |
| S047 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S047 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S047 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S047 | `gross` | 600 | 600 | 600.0000 | 0.0000 | 0.0000 | `match` | — |
| S047 | `net` | 500 | 500 | 500.00 | 0.00 | 0.00 | `match` | — |
| S056 | `basic` | 763.3333333333334 | 763.3333333333333333333333333 | 763.3333 | -0.0000333333334 | -0.0000333333333333333333333 | `differs` | basic=280.0000, basic=483.3333 |
| S056 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S056 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S056 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S056 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S056 | `advance_recovery` | 150 | 150 | 150.0000 | 0.0000 | 0.0000 | `match` | — |
| S056 | `other_deductions` | 5 | 5 | 5.0000 | 0.0000 | 0.0000 | `match` | — |
| S056 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S056 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S056 | `gross` | 763.3333333333334 | 763.3333333333333333333333333 | 763.3333 | -0.0000333333334 | -0.0000333333333333333333333 | `differs` | — |
| S056 | `net` | 608.3333333333334 | 608.33 | 608.33 | -0.0033333333334 | 0.00 | `differs` | — |
| S060 | `basic` | 680 | 680 | 680.0000 | 0.0000 | 0.0000 | `match` | basic=280.0000, basic=400.0000 |
| S060 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `advance_recovery` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | — |
| S060 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S060 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S060 | `gross` | 680 | 680 | 680.0000 | 0.0000 | 0.0000 | `match` | — |
| S060 | `net` | 480 | 480 | 480.00 | 0.00 | 0.00 | `match` | — |
| S061 | `basic` | 360 | 360 | 360.0000 | 0.0000 | 0.0000 | `match` | basic=150.0000, basic=210.0000 |
| S061 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `advance_recovery` | 50 | 50 | 50.0000 | 0.0000 | 0.0000 | `match` | — |
| S061 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S061 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S061 | `gross` | 360 | 360 | 360.0000 | 0.0000 | 0.0000 | `match` | — |
| S061 | `net` | 310 | 310 | 310.00 | 0.00 | 0.00 | `match` | — |
| S064 | `basic` | 585 | 585 | 585.0000 | 0.0000 | 0.0000 | `match` | basic=270.0000, basic=315.0000 |
| S064 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `other_deductions` | 5 | 5 | 5.0000 | 0.0000 | 0.0000 | `match` | — |
| S064 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S064 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S064 | `gross` | 585 | 585 | 585.0000 | 0.0000 | 0.0000 | `match` | — |
| S064 | `net` | 580 | 580 | 580.00 | 0.00 | 0.00 | `match` | — |
| S078 | `basic` | 1350 | 1350 | 1350.0000 | 0.0000 | 0.0000 | `match` | basic=810.0000, basic=540.0000 |
| S078 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `advance_recovery` | 300 | 300 | 300.0000 | 0.0000 | 0.0000 | `match` | — |
| S078 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S078 | `income_tax` | 0 | 3 | 3.0000 | 3.0000 | 0.0000 | `differs` | income_tax=3.0000, income_tax=0.0000 |
| S078 | `gross` | 1350 | 1350 | 1350.0000 | 0.0000 | 0.0000 | `match` | — |
| S078 | `net` | 1050 | 1047 | 1047.00 | -3.00 | 0.00 | `differs` | — |
| S081 | `basic` | 450.00000000000006 | 450 | 450.0000 | -0.00000000000006 | 0.0000 | `differs` | basic=175.0000, basic=275.0000 |
| S081 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `advance_recovery` | 70 | 70 | 70.0000 | 0.0000 | 0.0000 | `match` | — |
| S081 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S081 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S081 | `gross` | 450.00000000000006 | 450 | 450.0000 | -0.00000000000006 | 0.0000 | `differs` | — |
| S081 | `net` | 380.00000000000006 | 380 | 380.00 | -0.00000000000006 | 0.00 | `differs` | — |
| S085 | `basic` | 736.6666666666667 | 756.6666666666666666666666667 | 756.6666 | 19.9999333333333 | -0.0000666666666666666666667 | `differs` | basic=80.0000, basic=280.0000, basic=396.6666 |
| S085 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S085 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S085 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S085 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S085 | `advance_recovery` | 90 | 90 | 90.0000 | 0.0000 | 0.0000 | `match` | — |
| S085 | `other_deductions` | 10 | 10 | 10.0000 | 0.0000 | 0.0000 | `match` | — |
| S085 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S085 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S085 | `gross` | 736.6666666666667 | 756.6666666666666666666666667 | 756.6666 | 19.9999333333333 | -0.0000666666666666666666667 | `differs` | — |
| S085 | `net` | 636.6666666666667 | 656.66 | 656.66 | 19.9933333333333 | 0.00 | `differs` | — |
| S090 | `basic` | 80 | 80 | 80.0000 | 0.0000 | 0.0000 | `match` | basic=80.0000 |
| S090 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `advance_recovery` | 60 | 60 | 60.0000 | 0.0000 | 0.0000 | `match` | — |
| S090 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S090 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| S090 | `gross` | 80 | 80 | 80.0000 | 0.0000 | 0.0000 | `match` | — |
| S090 | `net` | 20 | 20 | 20.00 | 0.00 | 0.00 | `match` | — |
| S113 | `basic` | 0 | 31.16666666666666666666666667 | 31.1666 | 31.1666 | -0.00006666666666666666666667 | `differs` | basic=8.5000, basic=22.6666 |
| S113 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S113 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S113 | `gross` | 0 | 31.16666666666666666666666667 | 31.1666 | 31.1666 | -0.00006666666666666666666667 | `differs` | — |
| S113 | `net` | 0 | 31.16 | 31.16 | 31.16 | 0.00 | `differs` | — |
| S164 | `basic` | 654.66666666666663 | 744.6666666666666666666666667 | 744.6666 | 89.99993333333337 | -0.0000666666666666666666667 | `differs` | basic=68.0000, basic=105.0000, basic=571.6666 |
| S164 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `advance_recovery` | 120 | 120 | 120.0000 | 0.0000 | 0.0000 | `match` | — |
| S164 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S164 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S164 | `gross` | 654.66666666666663 | 744.6666666666666666666666667 | 744.6666 | 89.99993333333337 | -0.0000666666666666666666667 | `differs` | — |
| S164 | `net` | 534.66666666666663 | 624.66 | 624.66 | 89.99333333333337 | 0.00 | `differs` | — |
| S179 | `basic` | 320 | 320 | 320.0000 | 0.0000 | 0.0000 | `match` | basic=320.0000, basic=0.0000 |
| S179 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S179 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S179 | `gross` | 320 | 320 | 320.0000 | 0.0000 | 0.0000 | `match` | — |
| S179 | `net` | 320 | 320 | 320.00 | 0.00 | 0.00 | `match` | — |
| S222 | `basic` | 1040 | 1040 | 1040.0000 | 0.0000 | 0.0000 | `match` | basic=480.0000, basic=560.0000 |
| S222 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `advance_recovery` | 210 | 210 | 210.0000 | 0.0000 | 0.0000 | `match` | — |
| S222 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S222 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S222 | `gross` | 1040 | 1040 | 1040.0000 | 0.0000 | 0.0000 | `match` | — |
| S222 | `net` | 830 | 830 | 830.00 | 0.00 | 0.00 | `match` | — |
| S237 | `basic` | 167.16666666666669 | 167.1666666666666666666666667 | 167.1666 | -0.00006666666669 | -0.0000666666666666666666667 | `differs` | basic=167.1666 |
| S237 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `advance_recovery` | 40 | 40 | 40.0000 | 0.0000 | 0.0000 | `match` | — |
| S237 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S237 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| S237 | `gross` | 167.16666666666669 | 167.1666666666666666666666667 | 167.1666 | -0.00006666666669 | -0.0000666666666666666666667 | `differs` | — |
| S237 | `net` | 127.16666666666669 | 127.16 | 127.16 | -0.00666666666669 | 0.00 | `differs` | — |
| S260 | `basic` | 233 | 233 | 233.0000 | 0.0000 | 0.0000 | `match` | basic=80.0000, basic=17.0000, basic=136.0000 |
| S260 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S260 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S260 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S260 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S260 | `advance_recovery` | 60 | 60 | 60.0000 | 0.0000 | 0.0000 | `match` | — |
| S260 | `other_deductions` | 5 | 5 | 5.0000 | 0.0000 | 0.0000 | `match` | — |
| S260 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S260 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S260 | `gross` | 233 | 233 | 233.0000 | 0.0000 | 0.0000 | `match` | — |
| S260 | `net` | 168 | 168 | 168.00 | 0.00 | 0.00 | `match` | — |
| S263 | `basic` | 238 | 238 | 238.0000 | 0.0000 | 0.0000 | `match` | basic=34.0000, basic=34.0000, basic=170.0000 |
| S263 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `advance_recovery` | 20 | 20 | 20.0000 | 0.0000 | 0.0000 | `match` | — |
| S263 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S263 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S263 | `gross` | 238 | 238 | 238.0000 | 0.0000 | 0.0000 | `match` | — |
| S263 | `net` | 218 | 218 | 218.00 | 0.00 | 0.00 | `match` | — |
| S273 | `basic` | 0 | 8.5 | 8.5000 | 8.5000 | 0.0000 | `differs` | basic=8.5000, basic=0.0000 |
| S273 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S273 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S273 | `gross` | 0 | 8.5 | 8.5000 | 8.5000 | 0.0000 | `differs` | — |
| S273 | `net` | 0 | 8.5 | 8.50 | 8.50 | 0.00 | `differs` | — |
| S292 | `basic` | 0 | 20 | 20.0000 | 20.0000 | 0.0000 | `differs` | basic=20.0000, basic=0.0000 |
| S292 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S292 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S292 | `gross` | 0 | 20 | 20.0000 | 20.0000 | 0.0000 | `differs` | — |
| S292 | `net` | 0 | 20 | 20.00 | 20.00 | 0.00 | `differs` | — |
| S318 | `basic` | 765 | 765 | 765.0000 | 0.0000 | 0.0000 | `match` | basic=225.0000, basic=540.0000 |
| S318 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S318 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S318 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S318 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S318 | `advance_recovery` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | — |
| S318 | `other_deductions` | 5 | 5 | 5.0000 | 0.0000 | 0.0000 | `match` | — |
| S318 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S318 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S318 | `gross` | 765 | 765 | 765.0000 | 0.0000 | 0.0000 | `match` | — |
| S318 | `net` | 660 | 660 | 660.00 | 0.00 | 0.00 | `match` | — |
| S325 | `basic` | 407.5 | 407.5000000000000000000000001 | 407.5000 | 0.0000 | -0.0000000000000000000000001 | `match` | basic=80.0000, basic=327.5000 |
| S325 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `advance_recovery` | 60 | 60 | 60.0000 | 0.0000 | 0.0000 | `match` | — |
| S325 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S325 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S325 | `gross` | 407.5 | 407.5000000000000000000000001 | 407.5000 | 0.0000 | -0.0000000000000000000000001 | `match` | — |
| S325 | `net` | 347.5 | 347.5 | 347.50 | 0.00 | 0.00 | `match` | — |
| S371 | `basic` | 1333.3333333333335 | 1333.333333333333333333333333 | 1333.3333 | -0.0000333333335 | -0.000033333333333333333333 | `differs` | basic=560.0000, basic=773.3333 |
| S371 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S371 | `income_tax` | 0 | 1.166666666666666666666666671 | 1.1666 | 1.1666 | -0.000066666666666666666666671 | `differs` | income_tax=0.0000, income_tax=1.1666 |
| S371 | `gross` | 1333.3333333333335 | 1333.333333333333333333333333 | 1333.3333 | -0.0000333333335 | -0.000033333333333333333333 | `differs` | — |
| S371 | `net` | 1333.3333333333335 | 1332.16 | 1332.16 | -1.1733333333335 | 0.00 | `differs` | — |
| S408 | `basic` | 313.33333333333337 | 313.3333333333333333333333334 | 313.3333 | -0.00003333333337 | -0.0000333333333333333333334 | `differs` | basic=120.0000, basic=193.3333 |
| S408 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S408 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S408 | `gross` | 313.33333333333337 | 313.3333333333333333333333334 | 313.3333 | -0.00003333333337 | -0.0000333333333333333333334 | `differs` | — |
| S408 | `net` | 313.33333333333337 | 313.33 | 313.33 | -0.00333333333337 | 0.00 | `differs` | — |
| S446 | `basic` | 427.08333333333337 | 427.0833333333333333333333334 | 427.0832 | -0.00013333333337 | -0.0001333333333333333333334 | `differs` | basic=35.4166, basic=391.6666 |
| S446 | `overtime` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `rest_day_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `public_holiday_work` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `advance_recovery` | 30 | 30 | 30.0000 | 0.0000 | 0.0000 | `match` | — |
| S446 | `other_deductions` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `social_security` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| S446 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000, income_tax=0.0000 |
| S446 | `gross` | 427.08333333333337 | 427.0833333333333333333333334 | 427.0832 | -0.00013333333337 | -0.0001333333333333333333334 | `differs` | — |
| S446 | `net` | 397.08333333333337 | 397.08 | 397.08 | -0.00333333333337 | 0.00 | `differs` | — |
