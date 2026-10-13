# Payslip comparison

Client: `jpmc-shadeeh` · period: `2026-07` · database: `tajwal_qa_jpmc_202607` · payroll run: `unspecified` · status: `unspecified`.

Expected source: `qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/calc/expected.json`. System readback: `qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/system/payslips.json`.

Compared 432 alias/category rows for 27 expected employees and 27 system employees.

## Counts by status

| Status | Rows |
|---|---:|
| `differs` | 110 |
| `match` | 295 |
| `not_comparable` | 27 |

## Counts by category

| Category | Compared rows | Match | Differs | Other |
|---|---:|---:|---:|---:|
| `advance_recovery` | 27 | 18 | 9 | 0 |
| `allowances` | 27 | 21 | 6 | 0 |
| `annual_leave_pay` | 27 | 26 | 1 | 0 |
| `bank_net` | 27 | 10 | 17 | 0 |
| `basic` | 27 | 17 | 10 | 0 |
| `gross` | 27 | 15 | 12 | 0 |
| `holiday` | 27 | 27 | 0 | 0 |
| `income_tax` | 27 | 22 | 5 | 0 |
| `net` | 27 | 10 | 17 | 0 |
| `other_deductions` | 27 | 0 | 0 | 27 |
| `overtime` | 27 | 17 | 10 | 0 |
| `rest_day_friday` | 27 | 18 | 9 | 0 |
| `salary_difference` | 27 | 27 | 0 | 0 |
| `sick_leave_pay` | 27 | 27 | 0 | 0 |
| `social_security` | 27 | 26 | 1 | 0 |
| `total_deductions` | 27 | 14 | 13 | 0 |

## Top differences against workbook amount

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | System − workbook JOD | Status |
|---|---|---:|---:|---:|---:|---|
| J09 | `bank_net` | 833.79 | None | 1278.2022 | 444.4122 | `differs` |
| J09 | `net` | 833.7903225806451 | None | 1278.2022 | 444.4118774193549 | `differs` |
| J08 | `overtime` | 0 | 289.8689516129032258064516129 | 289.8689 | 289.8689 | `differs` |
| J08 | `gross` | 1182.9516129032259 | 1472.820564516129032258064516 | 1472.8205 | 289.8688870967741 | `differs` |
| J09 | `overtime` | 0 | 285.7862903225806451612903225 | 285.7862 | 285.7862 | `differs` |
| J09 | `gross` | 1086.2903225806451 | 1372.076612903225806451612903 | 1372.0765 | 285.7861774193549 | `differs` |
| J02 | `bank_net` | 804.59 | None | 1071.2096 | 266.6196 | `differs` |
| J02 | `net` | 804.5967741935484 | None | 1071.2096 | 266.6128258064516 | `differs` |
| J08 | `bank_net` | 1129.7 | None | 1368.1218 | 238.4218 | `differs` |
| J08 | `net` | 1129.7016129032259 | None | 1368.1218 | 238.4201870967741 | `differs` |
| J02 | `overtime` | 0 | 235.8870967741935483870967743 | 235.8870 | 235.8870 | `differs` |
| J02 | `gross` | 899.5967741935484 | 1135.483870967741935483870968 | 1135.4837 | 235.8869258064516 | `differs` |
| J17 | `total_deductions` | 221.75 | None | 21.7500 | -200.0000 | `differs` |
| J17 | `net` | 285.25 | None | 485.2500 | 200.0000 | `differs` |
| J17 | `bank_net` | 285.25 | None | 485.2500 | 200.0000 | `differs` |
| J17 | `advance_recovery` | 200 | None | 0 | -200 | `differs` |
| J09 | `advance_recovery` | 200 | None | 0 | -200 | `differs` |
| J07 | `gross` | 675.6853643966547 | 860.3643966547192353643966549 | 871.1169 | 195.4315356033453 | `differs` |
| J04 | `basic` | 627.2727272727273 | 434 | 434.0000 | -193.2727272727273 | `differs` |
| J07 | `bank_net` | 675.68 | None | 865.0611 | 189.3811 | `differs` |
| J07 | `net` | 675.6853643966547 | None | 865.0611 | 189.3757356033453 | `differs` |
| J07 | `overtime` | 0 | 181.4516129032258064516129033 | 181.4516 | 181.4516 | `differs` |
| J27 | `bank_net` | 310.07 | None | 489.9790 | 179.9090 | `differs` |
| J27 | `net` | 310.0775776583035 | None | 489.9790 | 179.9014223416965 | `differs` |
| J05 | `total_deductions` | 196.75 | None | 21.7500 | -175.0000 | `differs` |

## All rows

| Alias | Category | Workbook JOD | Written-rule JOD | System JOD | Δ workbook | Δ written rule | Status | System lines |
|---|---|---:|---:|---:|---:|---:|---|---|
| J01 | `basic` | 420 | 420 | 420.0000 | 0.0000 | 0.0000 | `match` | basic=420.0000 |
| J01 | `overtime` | 96 | 96 | 96.0000 | 0.0000 | 0.0000 | `match` | overtime=96.0000 |
| J01 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J01 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J01 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J01 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J01 | `gross` | 516 | 516 | 516.0000 | 0.0000 | 0.0000 | `match` | — |
| J01 | `total_deductions` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | — |
| J01 | `net` | 494.25 | — | 494.2500 | 0.0000 | — | `match` | — |
| J01 | `bank_net` | 494.25 | — | 494.2500 | 0.0000 | — | `match` | — |
| J02 | `basic` | 503.2258064516129032258064516 | 503.2258064516129032258064517 | 600.0000 | 96.7741935483870967741935484 | 96.7741935483870967741935483 | `differs` | basic=600.0000 |
| J02 | `overtime` | 0 | 235.8870967741935483870967743 | 235.8870 | 235.8870 | -0.0000967741935483870967743 | `differs` | overtime=235.8870 |
| J02 | `rest_day_friday` | 296.3709677419354767741935484 | 296.370967741935483870967742 | 199.5967 | -96.7742677419354767741935484 | -96.774267741935483870967742 | `differs` | rest_day_work=199.5967 |
| J02 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J02 | `allowances` | 100 | 100 | 100.0000 | 0.0000 | 0.0000 | `match` | allowance_general=100.0000 |
| J02 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J02 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J02 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J02 | `advance_recovery` | 50 | — | 0 | -50 | — | `differs` | — |
| J02 | `social_security` | 45 | — | 45.0000 | 0.0000 | — | `match` | ss_employee=45.0000 |
| J02 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J02 | `income_tax` | 0 | 0 | 19.2741 | 19.2741 | 19.2741 | `differs` | income_tax=19.2741 |
| J02 | `gross` | 899.5967741935484 | 1135.483870967741935483870968 | 1135.4837 | 235.8869258064516 | -0.000170967741935483870968 | `differs` | — |
| J02 | `total_deductions` | 95 | — | 64.2741 | -30.7259 | — | `differs` | — |
| J02 | `net` | 804.5967741935484 | — | 1071.2096 | 266.6128258064516 | — | `differs` | — |
| J02 | `bank_net` | 804.59 | — | 1071.2096 | 266.6196 | — | `differs` | — |
| J03 | `basic` | 348.25 | 348.25 | 348.2500 | 0.0000 | 0.0000 | `match` | basic=348.2500 |
| J03 | `overtime` | 77 | 77 | 77.0000 | 0.0000 | 0.0000 | `match` | overtime=77.0000 |
| J03 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J03 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J03 | `allowances` | 40.32258064516129 | 40.32258064516129032258064516 | 40.3225 | -0.00008064516129 | -0.00008064516129032258064516 | `differs` | allowance_general=40.3225 |
| J03 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J03 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J03 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J03 | `advance_recovery` | 50 | — | 0 | -50 | — | `differs` | — |
| J03 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J03 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J03 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J03 | `gross` | 465.5725806451613 | 465.5725806451612903225806452 | 465.5725 | -0.0000806451613 | -0.0000806451612903225806452 | `differs` | — |
| J03 | `total_deductions` | 71.75 | — | 21.7500 | -50.0000 | — | `differs` | — |
| J03 | `net` | 393.8225806451613 | — | 443.8225 | 49.9999193548387 | — | `differs` | — |
| J03 | `bank_net` | 393.82 | — | 443.8225 | 50.0025 | — | `differs` | — |
| J04 | `basic` | 627.2727272727273 | 434 | 434.0000 | -193.2727272727273 | 0.0000 | `differs` | basic=434.0000 |
| J04 | `overtime` | 0 | 97 | 97.0000 | 97.0000 | 0.0000 | `differs` | overtime=97.0000 |
| J04 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J04 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J04 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J04 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J04 | `gross` | 627.2727272727273 | 531 | 531.0000 | -96.2727272727273 | 0.0000 | `differs` | — |
| J04 | `total_deductions` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | — |
| J04 | `net` | 605.5227272727273 | — | 509.2500 | -96.2727272727273 | — | `differs` | — |
| J04 | `bank_net` | 605.52 | — | 509.2500 | -96.2700 | — | `differs` | — |
| J05 | `basic` | 300.125 | 300.125 | 300.1250 | 0.0000 | 0.0000 | `match` | basic=300.1250 |
| J05 | `overtime` | 57 | 57 | 57.0000 | 0.0000 | 0.0000 | `match` | overtime=57.0000 |
| J05 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J05 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J05 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J05 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J05 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J05 | `annual_leave_pay` | 29 | 126 | 0 | -29 | -126 | `differs` | — |
| J05 | `advance_recovery` | 175 | — | 0 | -175 | — | `differs` | — |
| J05 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J05 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J05 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J05 | `gross` | 386.125 | 483.125 | 357.1250 | -29.0000 | -126.0000 | `differs` | — |
| J05 | `total_deductions` | 196.75 | — | 21.7500 | -175.0000 | — | `differs` | — |
| J05 | `net` | 189.375 | — | 335.3750 | 146.0000 | — | `differs` | — |
| J05 | `bank_net` | 189.37 | — | 335.3750 | 146.0050 | — | `differs` | — |
| J06 | `basic` | 392 | 392 | 392.0000 | 0.0000 | 0.0000 | `match` | basic=392.0000 |
| J06 | `overtime` | 84 | 84 | 84.0000 | 0.0000 | 0.0000 | `match` | overtime=84.0000 |
| J06 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J06 | `advance_recovery` | 100 | — | 0 | -100 | — | `differs` | — |
| J06 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J06 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J06 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J06 | `gross` | 476 | 476 | 476.0000 | 0.0000 | 0.0000 | `match` | — |
| J06 | `total_deductions` | 121.75 | — | 21.7500 | -100.0000 | — | `differs` | — |
| J06 | `net` | 354.25 | — | 454.2500 | 100.0000 | — | `differs` | — |
| J06 | `bank_net` | 354.25 | — | 454.2500 | 100.0000 | — | `differs` | — |
| J07 | `basic` | 387.0967741935483916129032258 | 387.0967741935483870967741936 | 455.9139 | 68.8171258064516083870967742 | 68.8171258064516129032258064 | `differs` | basic=455.9139 |
| J07 | `overtime` | 0 | 181.4516129032258064516129033 | 181.4516 | 181.4516 | -0.0000129032258064516129033 | `differs` | overtime=181.4516 |
| J07 | `rest_day_friday` | 214.5145161290322683870967742 | 217.7419354838709677419354839 | 159.6774 | -54.8371161290322683870967742 | -58.0645354838709677419354839 | `differs` | rest_day_work=159.6774 |
| J07 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J07 | `allowances` | 74.07407407407408 | 74.07407407407407407407407407 | 74.0740 | -0.00007407407408 | -0.00007407407407407407407407 | `differs` | allowance_general=74.0740 |
| J07 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J07 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J07 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J07 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J07 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J07 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J07 | `income_tax` | 0 | 0 | 6.0558 | 6.0558 | 6.0558 | `differs` | income_tax=6.0558 |
| J07 | `gross` | 675.6853643966547 | 860.3643966547192353643966549 | 871.1169 | 195.4315356033453 | 10.7525033452807646356033451 | `differs` | — |
| J07 | `total_deductions` | 0 | — | 6.0558 | 6.0558 | — | `differs` | — |
| J07 | `net` | 675.6853643966547 | — | 865.0611 | 189.3757356033453 | — | `differs` | — |
| J07 | `bank_net` | 675.68 | — | 865.0611 | 189.3811 | — | `differs` | — |
| J08 | `basic` | 618.3870967741935483870967742 | 618.3870967741935483870967741 | 710.0000 | 91.6129032258064516129032258 | 91.6129032258064516129032259 | `differs` | basic=710.0000 |
| J08 | `overtime` | 0 | 289.8689516129032258064516129 | 289.8689 | 289.8689 | -0.0000516129032258064516129 | `differs` | overtime=289.8689 |
| J08 | `rest_day_friday` | 280.5645161290322516129032258 | 280.564516129032258064516129 | 188.9516 | -91.6129161290322516129032258 | -91.612916129032258064516129 | `differs` | rest_day_work=188.9516 |
| J08 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J08 | `allowances` | 284 | 284 | 284.0000 | 0.0000 | 0.0000 | `match` | allowance_general=284.0000 |
| J08 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J08 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J08 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J08 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J08 | `social_security` | 53.25 | — | 53.2500 | 0.0000 | — | `match` | ss_employee=53.2500 |
| J08 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J08 | `income_tax` | 0 | 0 | 51.4487 | 51.4487 | 51.4487 | `differs` | income_tax=51.4487 |
| J08 | `gross` | 1182.9516129032259 | 1472.820564516129032258064516 | 1472.8205 | 289.8688870967741 | -0.000064516129032258064516 | `differs` | — |
| J08 | `total_deductions` | 53.25 | — | 104.6987 | 51.4487 | — | `differs` | — |
| J08 | `net` | 1129.7016129032259 | — | 1368.1218 | 238.4201870967741 | — | `differs` | — |
| J08 | `bank_net` | 1129.7 | — | 1368.1218 | 238.4218 | — | `differs` | — |
| J09 | `basic` | 609.6774193548387096774193548 | 609.6774193548387096774193548 | 700.0000 | 90.3225806451612903225806452 | 90.3225806451612903225806452 | `differs` | basic=700.0000 |
| J09 | `overtime` | 0 | 285.7862903225806451612903225 | 285.7862 | 285.7862 | -0.0000903225806451612903225 | `differs` | overtime=285.7862 |
| J09 | `rest_day_friday` | 276.6129032258064703225806452 | 276.6129032258064516129032258 | 186.2903 | -90.3226032258064703225806452 | -90.3226032258064516129032258 | `differs` | rest_day_work=186.2903 |
| J09 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J09 | `allowances` | 200 | 200 | 200.0000 | 0.0000 | 0.0000 | `match` | allowance_general=200.0000 |
| J09 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J09 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J09 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J09 | `advance_recovery` | 200 | — | 0 | -200 | — | `differs` | — |
| J09 | `social_security` | 52.5 | — | 52.5000 | 0.0000 | — | `match` | ss_employee=52.5000 |
| J09 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J09 | `income_tax` | 0 | 0 | 41.3743 | 41.3743 | 41.3743 | `differs` | income_tax=41.3743 |
| J09 | `gross` | 1086.2903225806451 | 1372.076612903225806451612903 | 1372.0765 | 285.7861774193549 | -0.000112903225806451612903 | `differs` | — |
| J09 | `total_deductions` | 252.5 | — | 93.8743 | -158.6257 | — | `differs` | — |
| J09 | `net` | 833.7903225806451 | — | 1278.2022 | 444.4118774193549 | — | `differs` | — |
| J09 | `bank_net` | 833.79 | — | 1278.2022 | 444.4122 | — | `differs` | — |
| J10 | `basic` | 407.6612903225806161290322581 | 407.6612903225806451612903226 | 476.4784 | 68.8171096774193838709677419 | 68.8171096774193548387096774 | `differs` | basic=476.4784 |
| J10 | `overtime` | 0 | 122.4798387096774193548387097 | 122.4798 | 122.4798 | -0.0000387096774193548387097 | `differs` | overtime=122.4798 |
| J10 | `rest_day_friday` | 107.6603225806451638709677419 | 110.3005865102639296187683285 | 39.9193 | -67.7410225806451638709677419 | -70.3812865102639296187683285 | `differs` | rest_day_work=39.9193 |
| J10 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J10 | `allowances` | 85.18518518518519 | 85.18518518518518518518518519 | 85.1851 | -0.00008518518519 | -0.00008518518518518518518519 | `differs` | allowance_general=85.1851 |
| J10 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J10 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J10 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J10 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J10 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J10 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J10 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J10 | `gross` | 600.506798088411 | 725.626900727707179320082546 | 724.0626 | 123.555801911589 | -1.564300727707179320082546 | `differs` | — |
| J10 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J10 | `net` | 600.506798088411 | — | 724.0626 | 123.555801911589 | — | `differs` | — |
| J10 | `bank_net` | 600.5 | — | 724.0626 | 123.5626 | — | `differs` | — |
| J11 | `basic` | 371 | 371 | 371.0000 | 0.0000 | 0.0000 | `match` | basic=371.0000 |
| J11 | `overtime` | 78 | 78 | 78.0000 | 0.0000 | 0.0000 | `match` | overtime=78.0000 |
| J11 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J11 | `advance_recovery` | 100 | — | 0 | -100 | — | `differs` | — |
| J11 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J11 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J11 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J11 | `gross` | 449 | 449 | 449.0000 | 0.0000 | 0.0000 | `match` | — |
| J11 | `total_deductions` | 121.75 | — | 21.7500 | -100.0000 | — | `differs` | — |
| J11 | `net` | 327.25 | — | 427.2500 | 100.0000 | — | `differs` | — |
| J11 | `bank_net` | 327.25 | — | 427.2500 | 100.0000 | — | `differs` | — |
| J12 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J12 | `overtime` | 104 | 104 | 104.0000 | 0.0000 | 0.0000 | `match` | overtime=104.0000 |
| J12 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J12 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J12 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J12 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J12 | `gross` | 538 | 538 | 538.0000 | 0.0000 | 0.0000 | `match` | — |
| J12 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J12 | `net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J12 | `bank_net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J13 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J13 | `overtime` | 101 | 101 | 101.0000 | 0.0000 | 0.0000 | `match` | overtime=101.0000 |
| J13 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J13 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J13 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J13 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J13 | `gross` | 535 | 535 | 535.0000 | 0.0000 | 0.0000 | `match` | — |
| J13 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J13 | `net` | 535 | — | 535.0000 | 0.0000 | — | `match` | — |
| J13 | `bank_net` | 535 | — | 535.0000 | 0.0000 | — | `match` | — |
| J14 | `basic` | 117.741935483870941935483871 | 117.7419354838709677419354838 | 170.5278 | 52.785864516129058064516129 | 52.7858645161290322580645162 | `differs` | basic=170.5278 |
| J14 | `overtime` | 18.14516129032258 | 18.14516129032258064516129032 | 18.1451 | -0.00006129032258 | -0.00006129032258064516129032 | `differs` | overtime=18.1451 |
| J14 | `rest_day_friday` | 60.21451612903225806451612902 | 52.78592375366568914956011728 | 0 | -60.21451612903225806451612902 | -52.78592375366568914956011728 | `differs` | — |
| J14 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J14 | `allowances` | 45.45454545454545 | 45.45454545454545454545454545 | 45.4545 | -0.00004545454545 | -0.00004545454545454545454545 | `differs` | allowance_general=45.4545 |
| J14 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J14 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J14 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J14 | `advance_recovery` | 200 | — | 200.0000 | 0.0000 | — | `match` | advance_repayment=200.0000 |
| J14 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J14 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J14 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J14 | `gross` | 241.55615835777127 | 234.1275659824046920821114368 | 234.1274 | -7.42875835777127 | -0.0001659824046920821114368 | `differs` | — |
| J14 | `total_deductions` | 200 | — | 200.0000 | 0.0000 | — | `match` | — |
| J14 | `net` | 41.55615835777127 | — | 34.1274 | -7.42875835777127 | — | `differs` | — |
| J14 | `bank_net` | 41.55 | — | 34.1274 | -7.4226 | — | `differs` | — |
| J15 | `basic` | 388.5 | 388.5 | 388.5000 | 0.0000 | 0.0000 | `match` | basic=388.5000 |
| J15 | `overtime` | 78 | 78 | 78.0000 | 0.0000 | 0.0000 | `match` | overtime=78.0000 |
| J15 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J15 | `advance_recovery` | 70 | — | 0 | -70 | — | `differs` | — |
| J15 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J15 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J15 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J15 | `gross` | 466.5 | 466.5 | 466.5000 | 0.0000 | 0.0000 | `match` | — |
| J15 | `total_deductions` | 91.75 | — | 21.7500 | -70.0000 | — | `differs` | — |
| J15 | `net` | 374.75 | — | 444.7500 | 70.0000 | — | `differs` | — |
| J15 | `bank_net` | 374.75 | — | 444.7500 | 70.0000 | — | `differs` | — |
| J16 | `basic` | 420 | 420 | 420.0000 | 0.0000 | 0.0000 | `match` | basic=420.0000 |
| J16 | `overtime` | 101 | 101 | 101.0000 | 0.0000 | 0.0000 | `match` | overtime=101.0000 |
| J16 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J16 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J16 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J16 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J16 | `gross` | 521 | 521 | 521.0000 | 0.0000 | 0.0000 | `match` | — |
| J16 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J16 | `net` | 521 | — | 521.0000 | 0.0000 | — | `match` | — |
| J16 | `bank_net` | 521 | — | 521.0000 | 0.0000 | — | `match` | — |
| J17 | `basic` | 420 | 420 | 420.0000 | 0.0000 | 0.0000 | `match` | basic=420.0000 |
| J17 | `overtime` | 87 | 87 | 87.0000 | 0.0000 | 0.0000 | `match` | overtime=87.0000 |
| J17 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J17 | `advance_recovery` | 200 | — | 0 | -200 | — | `differs` | — |
| J17 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J17 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J17 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J17 | `gross` | 507 | 507 | 507.0000 | 0.0000 | 0.0000 | `match` | — |
| J17 | `total_deductions` | 221.75 | — | 21.7500 | -200.0000 | — | `differs` | — |
| J17 | `net` | 285.25 | — | 485.2500 | 200.0000 | — | `differs` | — |
| J17 | `bank_net` | 285.25 | — | 485.2500 | 200.0000 | — | `differs` | — |
| J18 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J18 | `overtime` | 93 | 93 | 93.0000 | 0.0000 | 0.0000 | `match` | overtime=93.0000 |
| J18 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J18 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J18 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J18 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J18 | `gross` | 527 | 527 | 527.0000 | 0.0000 | 0.0000 | `match` | — |
| J18 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J18 | `net` | 527 | — | 527.0000 | 0.0000 | — | `match` | — |
| J18 | `bank_net` | 527 | — | 527.0000 | 0.0000 | — | `match` | — |
| J19 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J19 | `overtime` | 104 | 104 | 104.0000 | 0.0000 | 0.0000 | `match` | overtime=104.0000 |
| J19 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J19 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J19 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J19 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J19 | `gross` | 538 | 538 | 538.0000 | 0.0000 | 0.0000 | `match` | — |
| J19 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J19 | `net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J19 | `bank_net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J20 | `basic` | 217.7419354838709367741935484 | 217.7419354838709677419354838 | 312.7565 | 95.0145645161290632258064516 | 95.0145645161290322580645162 | `differs` | basic=312.7565 |
| J20 | `overtime` | 0 | 6.048387096774193548387096774 | 6.0483 | 6.0483 | -0.000087096774193548387096774 | `differs` | overtime=6.0483 |
| J20 | `rest_day_friday` | 103.2258064516129032258064516 | 95.01466275659824046920821112 | 0 | -103.2258064516129032258064516 | -95.01466275659824046920821112 | `differs` | — |
| J20 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J20 | `social_security` | 30 | — | 30.0000 | 0.0000 | — | `match` | ss_employee=30.0000 |
| J20 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J20 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J20 | `gross` | 320.96774193548384 | 318.8049853372434017595307917 | 318.8048 | -2.16294193548384 | -0.0001853372434017595307917 | `differs` | — |
| J20 | `total_deductions` | 30 | — | 30.0000 | 0.0000 | — | `match` | — |
| J20 | `net` | 290.96774193548384 | — | 288.8048 | -2.16294193548384 | — | `differs` | — |
| J20 | `bank_net` | 290.96 | — | 288.8048 | -2.1552 | — | `differs` | — |
| J21 | `basic` | 387.0967741935484 | 387.0967741935483870967741936 | 561.2903 | 174.1935258064516 | 174.1935258064516129032258064 | `differs` | basic=561.2903 |
| J21 | `overtime` | 81.65322580645162 | 18.14516129032258064516129033 | 18.1451 | -63.50812580645162 | -0.00006129032258064516129033 | `differs` | overtime=18.1451 |
| J21 | `rest_day_friday` | 180.645 | 256.3416422287390029325513197 | 97.9838 | -82.6612 | -158.3578422287390029325513197 | `differs` | rest_day_work=97.9838 |
| J21 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J21 | `allowances` | 431.8181818181818 | 431.8181818181818181818181818 | 431.8181 | -0.0000818181818 | -0.0000818181818181818181818 | `differs` | allowance_general=181.8181, allowance_personal=250.0000 |
| J21 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J21 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J21 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J21 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J21 | `social_security` | 45 | — | 45.0000 | 0.0000 | — | `match` | ss_employee=45.0000 |
| J21 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J21 | `income_tax` | 0 | 0 | 17.9618 | 17.9618 | 17.9618 | `differs` | income_tax=17.9618 |
| J21 | `gross` | 1081.2131818181817 | 1093.401759530791788856304985 | 1109.2373 | 28.0241181818183 | 15.835540469208211143695015 | `differs` | — |
| J21 | `total_deductions` | 45 | — | 62.9618 | 17.9618 | — | `differs` | — |
| J21 | `net` | 1036.2131818181817 | — | 1046.2755 | 10.0623181818183 | — | `differs` | — |
| J21 | `bank_net` | 1036.21 | — | 1046.2755 | 10.0655 | — | `differs` | — |
| J22 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J22 | `overtime` | 97 | 97 | 97.0000 | 0.0000 | 0.0000 | `match` | overtime=97.0000 |
| J22 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J22 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J22 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J22 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J22 | `gross` | 531 | 531 | 531.0000 | 0.0000 | 0.0000 | `match` | — |
| J22 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J22 | `net` | 531 | — | 531.0000 | 0.0000 | — | `match` | — |
| J22 | `bank_net` | 531 | — | 531.0000 | 0.0000 | — | `match` | — |
| J23 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J23 | `overtime` | 101 | 101 | 101.0000 | 0.0000 | 0.0000 | `match` | overtime=101.0000 |
| J23 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J23 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J23 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J23 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J23 | `gross` | 535 | 535 | 535.0000 | 0.0000 | 0.0000 | `match` | — |
| J23 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J23 | `net` | 535 | — | 535.0000 | 0.0000 | — | `match` | — |
| J23 | `bank_net` | 535 | — | 535.0000 | 0.0000 | — | `match` | — |
| J24 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J24 | `overtime` | 104 | 104 | 104.0000 | 0.0000 | 0.0000 | `match` | overtime=104.0000 |
| J24 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J24 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J24 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J24 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J24 | `gross` | 538 | 538 | 538.0000 | 0.0000 | 0.0000 | `match` | — |
| J24 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J24 | `net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J24 | `bank_net` | 538 | — | 538.0000 | 0.0000 | — | `match` | — |
| J25 | `basic` | 434 | 434 | 434.0000 | 0.0000 | 0.0000 | `match` | basic=434.0000 |
| J25 | `overtime` | 93 | 93 | 93.0000 | 0.0000 | 0.0000 | `match` | overtime=93.0000 |
| J25 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J25 | `social_security` | 0 | — | 0 | 0 | — | `match` | — |
| J25 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J25 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J25 | `gross` | 527 | 527 | 527.0000 | 0.0000 | 0.0000 | `match` | — |
| J25 | `total_deductions` | 0 | — | 0.0000 | 0.0000 | — | `match` | — |
| J25 | `net` | 527 | — | 527.0000 | 0.0000 | — | `match` | — |
| J25 | `bank_net` | 527 | — | 527.0000 | 0.0000 | — | `match` | — |
| J26 | `basic` | 350 | 350 | 350.0000 | 0.0000 | 0.0000 | `match` | basic=350.0000 |
| J26 | `overtime` | 79 | 79 | 79.0000 | 0.0000 | 0.0000 | `match` | overtime=79.0000 |
| J26 | `rest_day_friday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `allowances` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J26 | `advance_recovery` | 50 | — | 0 | -50 | — | `differs` | — |
| J26 | `social_security` | 21.75 | — | 21.7500 | 0.0000 | — | `match` | ss_employee=21.7500 |
| J26 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J26 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J26 | `gross` | 429 | 429 | 429.0000 | 0.0000 | 0.0000 | `match` | — |
| J26 | `total_deductions` | 71.75 | — | 21.7500 | -50.0000 | — | `differs` | — |
| J26 | `net` | 357.25 | — | 407.2500 | 50.0000 | — | `differs` | — |
| J26 | `bank_net` | 357.25 | — | 407.2500 | 50.0000 | — | `differs` | — |
| J27 | `basic` | 270.9677419354838856451612903 | 270.9677419354838709677419355 | 311.1111 | 40.1433580645161143548387097 | 40.1433580645161290322580645 | `differs` | basic=311.1111 |
| J27 | `overtime` | 0 | 127.0161290322580645161290323 | 127.0161 | 127.0161 | -0.0000290322580645161290323 | `differs` | overtime=127.0161 |
| J27 | `rest_day_friday` | 32.25798387096774435483870968 | 41.93548387096774193548387097 | 0 | -32.25798387096774435483870968 | -41.93548387096774193548387097 | `differs` | — |
| J27 | `holiday` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J27 | `allowances` | 51.85185185185185 | 51.85185185185185185185185185 | 51.8518 | -0.00005185185185 | -0.00005185185185185185185185 | `differs` | allowance_general=51.8518 |
| J27 | `salary_difference` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J27 | `sick_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J27 | `annual_leave_pay` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J27 | `advance_recovery` | 0 | 0 | 0 | 0 | 0 | `match` | — |
| J27 | `social_security` | 45 | — | 0 | -45 | — | `differs` | — |
| J27 | `other_deductions` | 0 | — | — | — | — | `not_comparable` | no line-type mapping is defined for this expected category |
| J27 | `income_tax` | 0 | 0 | 0.0000 | 0.0000 | 0.0000 | `match` | income_tax=0.0000 |
| J27 | `gross` | 355.0775776583035 | 491.7712066905615292712066906 | 489.9790 | 134.9014223416965 | -1.7922066905615292712066906 | `differs` | — |
| J27 | `total_deductions` | 45 | — | 0.0000 | -45.0000 | — | `differs` | — |
| J27 | `net` | 310.0775776583035 | — | 489.9790 | 179.9014223416965 | — | `differs` | — |
| J27 | `bank_net` | 310.07 | — | 489.9790 | 179.9090 | — | `differs` | — |
