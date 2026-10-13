# JPMC & Shadeeh — comparison

Period `2026-07`; 27 aliases; JOD unless marked hours.

## Hours

`compare_hours.py` matched 3,348/3,348 cells (837 person-days × four classes) to workbook and written-rule classifications. Payslip line hours matched for 27 aliases across basic, overtime, rest-day work and holiday work. Billing is not applicable under the payroll-only convention.

| Class | Person-days | Workbook matches | Written-rule matches |
|---|---:|---:|---:|
| basic | 837 | 837 | 837 |
| overtime | 837 | 837 | 837 |
| rest_day | 837 | 837 | 837 |
| public_holiday | 837 | 837 | 837 |

Expected days = 837 (27×31): 731 positive-hour cells plus 106 blank/zero cells. The DB readback has 731 attendance/classification rows; all 731 positive days match, and the 106 zero cells have no punches/attendance row. They are zero/absent input days with unknown reason, not missing positive work (K-033).

## Payslip money

| Status | Rows |
|---|---:|
| match | 318 |
| differs | 87 |
| not_comparable | 27 |

87 money rows differ across 12 aliases; the total includes component, gross, net and deduction categories, so rows are not independent incidents. The 27 `other_deductions` rows have no system-line mapping and are not product differences.

| Category | Match | Differ | Not comparable |
|---|---:|---:|---:|
| advance_recovery | 26 | 1 | 0 |
| allowances | 18 | 9 | 0 |
| annual_leave_pay | 26 | 1 | 0 |
| bank_net | 15 | 12 | 0 |
| basic | 17 | 10 | 0 |
| gross | 15 | 12 | 0 |
| holiday | 27 | 0 | 0 |
| income_tax | 23 | 4 | 0 |
| net | 15 | 12 | 0 |
| other_deductions | 0 | 0 | 27 |
| overtime | 17 | 10 | 0 |
| rest_day_friday | 18 | 9 | 0 |
| salary_difference | 27 | 0 | 0 |
| sick_leave_pay | 27 | 0 | 0 |
| social_security | 26 | 1 | 0 |
| total_deductions | 21 | 6 | 0 |

## Material differences and classes

- J21 allowance 431.8182 vs 0 (`input`): no contract allowances were entered (DB count 0). This flows to gross/net/bank-net.
- Monthly line mapping: J02 REF basic 503.2258 plus rest_day_friday 296.3710; system basic 600.0000 plus worked-rest 199.5967. Both sums are 799.5967. The system includes paid-rest entitlement in monthly basic and persists a zero-amount `rest_entitlement` line; REF decomposes it. Class `harness` for those component rows.
- Stored weekly rest differs from REF candidate for J07 (28.4442 vs 24.0000 h), J10 (28.4442 vs 29.0909), J21 (72.0000 vs 65.4545), J27 (16.5925 vs 17.3333). See [`../data/stage1-p2-rest-entitlements-readback.json`](../data/stage1-p2-rest-entitlements-readback.json). Weekly inputs/off-pattern work/source schedule conflicts need owner/reference review; this is not claimed as a product defect.
- J21 overtime: workbook 81.6532 vs written 18.1452 and system 18.1451 (`source_inconsistency`; self-check SI-013/SI-015). System matches the written OT rule.
- J05 annual leave 29 workbook /126 BR-10b candidate vs system 0 (`owner_ruling_needed`; LEAVE-J05).
- J14 advance installment 200 vs no line; pre-advance net 188.6729 (`owner_ruling_needed`). Whole installment is deferred under BR-9e.
- J27 SS 45 vs 0 (`source_inconsistency`): manual SALARY!BK54 with 14 attendance days under instructed `>16` rule.
- Income tax: J02 14.2741, J07 2.3521, J08 23.0487, J09 21.3743 (`environment`; unconfirmed G-28 workaround).
- J20 written gross 318.804985 vs stored amount 318.8048 (`harness`; `exact_amount` reconciles, 4dp persistence truncates).

## All differing money rows

Every `differs` row is listed below. The full 432-row adjudicated file (including matches and non-comparable rows) is [`payslips/adjudicated.csv`](payslips/adjudicated.csv).

| Alias | Category | Workbook | Written rule | System | Class |
|---|---|---:|---:|---:|---|
| J02 | basic | 503.2258064516129032258064516 | 503.2258064516129032258064517 | 600.0000 | harness |
| J02 | overtime | 0 | 235.8870967741935483870967743 | 235.8870 | source_inconsistency |
| J02 | rest_day_friday | 296.3709677419354767741935484 | 296.370967741935483870967742 | 199.5967 | harness |
| J02 | allowances | 100 | 100 | 0 | input |
| J02 | income_tax | 0 | 0 | 14.2741 | environment |
| J02 | gross | 899.5967741935484 | 1135.483870967741935483870968 | 1035.4837 | input |
| J02 | total_deductions | 95 | — | 109.2741 | environment |
| J02 | net | 804.5967741935484 | — | 926.2096 | input |
| J02 | bank_net | 804.59 | — | 926.2096 | input |
| J03 | allowances | 40.32258064516129 | 40.32258064516129032258064516 | 0 | input |
| J03 | gross | 465.5725806451613 | 465.5725806451612903225806452 | 425.2500 | input |
| J03 | net | 393.8225806451613 | — | 353.5000 | input |
| J03 | bank_net | 393.82 | — | 353.5000 | input |
| J04 | basic | 627.2727272727273 | 434 | 434.0000 | source_inconsistency |
| J04 | overtime | 0 | 97 | 97.0000 | source_inconsistency |
| J04 | gross | 627.2727272727273 | 531 | 531.0000 | source_inconsistency |
| J04 | net | 605.5227272727273 | — | 509.2500 | source_inconsistency |
| J04 | bank_net | 605.52 | — | 509.2500 | source_inconsistency |
| J05 | annual_leave_pay | 29 | 126 | 0 | owner_ruling_needed |
| J05 | gross | 386.125 | 483.125 | 357.1250 | owner_ruling_needed |
| J05 | net | 189.375 | — | 160.3750 | owner_ruling_needed |
| J05 | bank_net | 189.37 | — | 160.3750 | owner_ruling_needed |
| J07 | basic | 387.0967741935483916129032258 | 387.0967741935483870967741936 | 455.9139 | harness |
| J07 | overtime | 0 | 181.4516129032258064516129033 | 181.4516 | source_inconsistency |
| J07 | rest_day_friday | 214.5145161290322683870967742 | 217.7419354838709677419354839 | 159.6774 | harness |
| J07 | allowances | 74.07407407407408 | 74.07407407407407407407407407 | 0 | input |
| J07 | income_tax | 0 | 0 | 2.3521 | environment |
| J07 | gross | 675.6853643966547 | 860.3643966547192353643966549 | 797.0429 | input; owner_ruling_needed |
| J07 | total_deductions | 0 | — | 2.3521 | environment |
| J07 | net | 675.6853643966547 | — | 794.6908 | input; owner_ruling_needed |
| J07 | bank_net | 675.68 | — | 794.6908 | input; owner_ruling_needed |
| J08 | basic | 618.3870967741935483870967742 | 618.3870967741935483870967741 | 710.0000 | harness |
| J08 | overtime | 0 | 289.8689516129032258064516129 | 289.8689 | source_inconsistency |
| J08 | rest_day_friday | 280.5645161290322516129032258 | 280.564516129032258064516129 | 188.9516 | harness |
| J08 | allowances | 284 | 284 | 0 | input |
| J08 | income_tax | 0 | 0 | 23.0487 | environment |
| J08 | gross | 1182.9516129032259 | 1472.820564516129032258064516 | 1188.8205 | input |
| J08 | total_deductions | 53.25 | — | 76.2987 | environment |
| J08 | net | 1129.7016129032259 | — | 1112.5218 | input |
| J08 | bank_net | 1129.7 | — | 1112.5218 | input |
| J09 | basic | 609.6774193548387096774193548 | 609.6774193548387096774193548 | 700.0000 | harness |
| J09 | overtime | 0 | 285.7862903225806451612903225 | 285.7862 | source_inconsistency |
| J09 | rest_day_friday | 276.6129032258064703225806452 | 276.6129032258064516129032258 | 186.2903 | harness |
| J09 | allowances | 200 | 200 | 0 | input |
| J09 | income_tax | 0 | 0 | 21.3743 | environment |
| J09 | gross | 1086.2903225806451 | 1372.076612903225806451612903 | 1172.0765 | input |
| J09 | total_deductions | 252.5 | — | 273.8743 | environment |
| J09 | net | 833.7903225806451 | — | 898.2022 | input |
| J09 | bank_net | 833.79 | — | 898.2022 | input |
| J10 | basic | 407.6612903225806161290322581 | 407.6612903225806451612903226 | 476.4784 | harness |
| J10 | overtime | 0 | 122.4798387096774193548387097 | 122.4798 | source_inconsistency |
| J10 | rest_day_friday | 107.6603225806451638709677419 | 110.3005865102639296187683285 | 39.9193 | harness |
| J10 | allowances | 85.18518518518519 | 85.18518518518518518518518519 | 0 | input |
| J10 | gross | 600.506798088411 | 725.626900727707179320082546 | 638.8775 | input; owner_ruling_needed |
| J10 | net | 600.506798088411 | — | 638.8775 | input; owner_ruling_needed |
| J10 | bank_net | 600.5 | — | 638.8775 | input; owner_ruling_needed |
| J14 | basic | 117.741935483870941935483871 | 117.7419354838709677419354838 | 170.5278 | harness |
| J14 | overtime | 18.14516129032258 | 18.14516129032258064516129032 | 18.1451 | source_inconsistency |
| J14 | rest_day_friday | 60.21451612903225806451612902 | 52.78592375366568914956011728 | 0 | harness |
| J14 | allowances | 45.45454545454545 | 45.45454545454545454545454545 | 0 | input |
| J14 | advance_recovery | 200 | — | 0 | owner_ruling_needed |
| J14 | gross | 241.55615835777127 | 234.1275659824046920821114368 | 188.6729 | input |
| J14 | total_deductions | 200 | — | 0.0000 | owner_ruling_needed |
| J14 | net | 41.55615835777127 | — | 188.6729 | input |
| J14 | bank_net | 41.55 | — | 188.6729 | input |
| J20 | basic | 217.7419354838709367741935484 | 217.7419354838709677419354838 | 312.7565 | harness |
| J20 | overtime | 0 | 6.048387096774193548387096774 | 6.0483 | source_inconsistency |
| J20 | rest_day_friday | 103.2258064516129032258064516 | 95.01466275659824046920821112 | 0 | harness |
| J20 | gross | 320.96774193548384 | 318.8049853372434017595307917 | 318.8048 | harness |
| J20 | net | 290.96774193548384 | — | 288.8048 | harness |
| J20 | bank_net | 290.96 | — | 288.8048 | harness |
| J21 | basic | 387.0967741935484 | 387.0967741935483870967741936 | 561.2903 | harness |
| J21 | overtime | 81.65322580645162 | 18.14516129032258064516129033 | 18.1451 | source_inconsistency |
| J21 | rest_day_friday | 180.645 | 256.3416422287390029325513197 | 97.9838 | harness |
| J21 | allowances | 431.8181818181818 | 431.8181818181818181818181818 | 0 | input |
| J21 | gross | 1081.2131818181817 | 1093.401759530791788856304985 | 677.4192 | input; owner_ruling_needed |
| J21 | net | 1036.2131818181817 | — | 632.4192 | input; owner_ruling_needed |
| J21 | bank_net | 1036.21 | — | 632.4192 | input; owner_ruling_needed |
| J27 | basic | 270.9677419354838856451612903 | 270.9677419354838709677419355 | 311.1111 | harness |
| J27 | overtime | 0 | 127.0161290322580645161290323 | 127.0161 | source_inconsistency |
| J27 | rest_day_friday | 32.25798387096774435483870968 | 41.93548387096774193548387097 | 0 | harness |
| J27 | allowances | 51.85185185185185 | 51.85185185185185185185185185 | 0 | input |
| J27 | social_security | 45 | — | 0 | source_inconsistency |
| J27 | gross | 355.0775776583035 | 491.7712066905615292712066906 | 438.1272 | input; owner_ruling_needed |
| J27 | total_deductions | 45 | — | 0.0000 | source_inconsistency |
| J27 | net | 310.0775776583035 | — | 438.1272 | input; owner_ruling_needed |
| J27 | bank_net | 310.07 | — | 438.1272 | input; owner_ruling_needed |

The 27 non-comparable rows are `other_deductions` for J01–J27, class `harness`, because the comparator has no system line mapping.

## G-48 and G-49

- **G-48 not reproduced.** `ss_assessment.pot` equals `person.ss_registered_wage` for enrolled people. Fourteen are covered; employee/employer shares are 7.5%/14.25%. `pot_warning` is below actual for 13 and above actual for one, so divergence warnings are present. J27 carries pot 600 but is uncovered at 14 days under the `>16` convention.
- **G-49 not reproduced.** Both runs completed; all 27 slips computed; no installment is bound to a halted run. Nine July installments are posted to computed slips. J14’s 200 JOD whole installment is unposted because it exceeds net 188.6729; it is deferred.
- G-50 bounds were set on P-8 before either P-2. Six G-28 tax brackets are loaded as workaround, all `confirmed=false`.

## Raw readbacks

- [`../system/payslips.json`](../system/payslips.json) — 27 people, 142 lines.
- [`../system/attendance.json`](../system/attendance.json) — 731 readback rows.
- [`payslips/comparison.json`](payslips/comparison.json), [`hours/comparison.json`](hours/comparison.json), [`../data/stage1-p2-money-audit-readback.json`](../data/stage1-p2-money-audit-readback.json).


## F-04 queue readback: 51 `roster_mismatch` items

One read-only DB readback reconciled queue evidence with current attendance and pattern totals. Items are month-scoped with null `entry_date_label`, so no exact trigger date is stored; alias, period, day-level grid evidence, hour delta, and class are listed in [`../data/stage1-roster-mismatch-adjudication.csv`](../data/stage1-roster-mismatch-adjudication.csv). There are 24 July rows (J01,J02,J03,J04,J06,J07,J08,J09,J11,J12,J13,J14,J15,J16,J17,J18,J19,J20,J22,J23,J24,J25,J26,J27) and 27 September rows (J01–J27). The rule is month-level `abs(actual_hours - roster_hours) > 24h` (`tolerance_seconds=86400`). All 24 current July deviations remain above 24h. Twenty-three saved `evidence.actual_seconds` values are stale; J01 matches current attendance. This is a product queue-evidence freshness issue: `roster-mismatch-detector.job.ts` preserves the old row through `ON CONFLICT DO NOTHING`. It is not an established detector false positive. The current monthly deviations still satisfy the 86,400-second rule. September zero actuals result from the July-only synthetic import with patterns still active (`input`). J02/J07 also preserve the SALARY-vs-Roster schedule source conflict. No queue items were bulk acknowledged. G-23 is the closest existing queue-evidence gap; no duplicate gap is proposed.
