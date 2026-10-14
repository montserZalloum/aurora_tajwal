# GAS May 2026 — comparison

Comparison basis: one completed audit run, database snapshot tajwal_qa_gas05_202605_snap_computed, run 01M4XHXKPECH4FE36TB0QWQNG0. The source oracle is calc/expected.json. Shared outputs: [payslip comparison](payslips/comparison.md), [person-day hours comparison](hours-person/comparison.md), and [contract-day hours comparison](hours-per-contract/comparison.md). Row-level classes: [money CSV](payslips/classifications.csv) and [hours CSV](hours-person/classifications.csv).

## Hours

There are 138 attendance rows and 1,586.35 actual hours. Written-rule totals sum the 17 expected employee records; system totals come from system/attendance.json.

| Class | Written-rule expected h | System actual h | Difference h |
|---|---:|---:|---:|
| Basic | 1229.13 | 1156.56 | -72.57 |
| Overtime | 50.12 | 10.64 | -39.48 |
| Rest-day work | 83.45 | 83.45 | 0.00 |
| Public-holiday work | 223.65 | 335.70 | 112.05 |
| **Total** | **1586.35** | **1586.35** | **0.00** |

The 2,108 person-day class cells contain 40 nonzero cells: 34 are K day-class changes from existing G-64 and six are G04/G08/G15 May 29 boundary cells from synthetic night pairs under BR-5a. The 34 G-64 cells represent 131.48 PH-classified K hours and include ordinary scheduled time and OT. The boundary cells move 19.43 hours from the calculator PH bucket to Basic; the source calculator stores daily hours rather than clock segments. The differences CSV replaces the shared adapter generic uncertain label with the cause verified from read-back. It records 34 product/G-64 rows and six uncertain-synthetic rows.

The K PH cash effect is paid in Basic at 1.75 JOD/h; no K holiday-work payslip line is present:

| Alias | K PH-classified h | Amount at 1.75 JOD/h | Payslip treatment |
|---|---:|---:|---|
| G02 | 60.00 | 105.00 | Basic at 1.75 JOD/h |
| G05 | 4.00 | 7.00 | Basic at 1.75 JOD/h |
| G06 | 47.48 | 83.09 | Basic at 1.75 JOD/h |
| G12 | 8.00 | 14.00 | Basic at 1.75 JOD/h |
| G13 | 12.00 | 21.00 | Basic at 1.75 JOD/h |
| **Total** | **131.48** | **230.09** | **Basic, no PH premium** |

The PH overlay moves 39.48 K overtime hours from the expected flat 1 JOD/h line to PH classification paid at 1.75 JOD/h. Cash difference: G02 +15.00 JOD (20 h), G06 +11.61 JOD (15.48 h), G13 +3.00 JOD (4 h), total +29.61 JOD. G02 retains 2.82 OT h and G12 retains 7.82 OT h. This is existing product finding G-64, not a new gap.

## Basic line by person

Amounts compare the written-rule Basic line to the exact system line before the four-decimal persisted display. The three K OT rows on PH-coded dates appear in Basic and are marked G-64. Three GAS2 May 29 rows carry the BR-5a synthetic boundary result.

| Alias | Written-rule Basic JOD | System exact Basic JOD | Delta JOD | Classification |
|---|---:|---:|---:|---|
| G01 | 172.0853 | 172.0853 | -0.0000 | match within precision |
| G02 | 84.0000 | 119.0000 | 35.0000 | product, G-64 |
| G03 | 286.4679 | 286.4679 | -0.0000 | match within precision |
| G04 | 264.8264 | 280.9375 | 16.1111 | uncertain (synthetic), BR-5a |
| G05 | 12.2500 | 12.2500 | 0.0000 | match within precision |
| G06 | 56.0000 | 83.0900 | 27.0900 | product, G-64 |
| G07 | 287.4160 | 287.4160 | -0.0000 | match within precision |
| G08 | 137.7097 | 145.7653 | 8.0556 | uncertain (synthetic), BR-5a |
| G09 | 119.6653 | 119.6653 | -0.0000 | match within precision |
| G10 | 195.2853 | 195.2853 | -0.0000 | match within precision |
| G11 | 0.0000 | 0.0000 | 0.0000 | match within precision |
| G12 | 42.0000 | 42.0000 | 0.0000 | match within precision |
| G13 | 14.0000 | 21.0000 | 7.0000 | product, G-64 |
| G14 | 29.0604 | 29.0604 | -0.0000 | match within precision |
| G15 | 258.4222 | 273.3854 | 14.9632 | uncertain (synthetic), BR-5a |
| G16 | 110.6090 | 110.6090 | -0.0000 | match within precision |
| G17 | 286.4757 | 286.4757 | -0.0000 | match within precision |

G01 exact Basic is 172.085256410256… JOD, which displays as 172.0853 JOD at four decimals; persisted line amount is 172.0852 JOD. The comparison adapter uses exactAmount for the oracle comparison and preserves the stored amount separately (PD-20).

## Shifts premiums: workbook C÷248 vs written C÷required

All 12 premium lines were read back. System rates resolve to each contract basic denominator, as decided by PD-383. G04/G08/G15 May 29 also reflect the BR-5a class split.

| Alias | Line | Workbook JOD | Written-rule JOD | System exact JOD | Classification |
|---|---|---:|---:|---:|---|
| G01 | public_holiday_work_pay | 27.1349 | 43.1375 | 43.1375 | source_inconsistency, decided PD-383 |
| G03 | public_holiday_work_pay | 41.1321 | 65.3894 | 65.3894 | source_inconsistency, decided PD-383 |
| G04 | public_holiday_work_pay | 63.1452 | 108.7500 | 84.5833 | source_inconsistency, decided PD-383; BR-5a synthetic boundary |
| G07 | public_holiday_work_pay | 39.6762 | 63.0750 | 63.0750 | source_inconsistency, decided PD-383 |
| G07 | rest_day_work | 17.5403 | 27.8846 | 27.8846 | source_inconsistency, decided PD-383 |
| G08 | public_holiday_work_pay | 75.2129 | 129.5333 | 117.4500 | source_inconsistency, decided PD-383; BR-5a synthetic boundary |
| G10 | public_holiday_work_pay | 21.0484 | 33.4615 | 33.4615 | source_inconsistency, decided PD-383 |
| G11 | public_holiday_work_pay | 21.7742 | 37.5000 | 37.5000 | source_inconsistency, decided PD-383 |
| G14 | rest_day_work | 17.5403 | 30.2083 | 30.2083 | source_inconsistency, decided PD-383 |
| G15 | public_holiday_work_pay | 62.1454 | 107.0281 | 84.5833 | source_inconsistency, decided PD-383; BR-5a synthetic boundary |
| G16 | public_holiday_work_pay | 41.7460 | 66.3654 | 66.3654 | source_inconsistency, decided PD-383 |
| G17 | rest_day_work | 86.8977 | 149.6571 | 149.6571 | source_inconsistency, decided PD-383 |

The three rest lines total 83.45 hours and are present at ×1.25 on C÷required. The nine PH lines compare to workbook C÷248 as source inconsistency under PD-383; the boundary rows have less system PH time than the entry-date-only calculator.

## Allowance, SS, advances, tax, and INV-12

A-10 offered allowance numerator worked_days, denominator pattern_days, 2-decimal rounding, cap 100%; it did not offer positive-basic-days as the numerator. The 12 allowance rows read back at these amounts. For this input set, exact allowance amounts match the expected positive-basic-days ÷ 13 GAS1 or ÷ 12 GAS2 result within persistence precision; the CSV labels only float/precision tails. K has no allowance.

| Alias | A-10 displayed ratio | Exact general allowance JOD |
|---|---:|---:|
| G01 | 0.61 | 24.6154 |
| G03 | 1.00 | 40.0000 |
| G04 | 0.91 | 36.6667 |
| G07 | 1.00 | 40.0000 |
| G08 | 0.50 | 20.0000 |
| G09 | 0.41 | 16.6667 |
| G10 | 0.69 | 27.6923 |
| G11 | 0.00 | 0.0000 |
| G14 | 0.16 | 6.6667 |
| G15 | 0.91 | 36.6667 |
| G16 | 0.38 | 15.3846 |
| G17 | 1.00 | 40.0000 |

SS: 10 enrolled people each have 21.75 JOD employee share at registered wage 290 JOD; total is 217.50 JOD. Enrolled aliases: G01, G03, G04, G07, G08, G09, G10, G15, G16, G17. Enrollment starts 1 May, but none had zero SS. P-8 has an effective bound row; G-50 was satisfied for this run.

Advances are each bound to the single primary P slip; one May instalment per advance, total 570 JOD:

| Alias | May instalment JOD | Schedule | Payslip binding |
|---|---:|---|---|
| G01 | 100.0000 | 2026-05 100.0000 | primary payslip line |
| G04 | 70.0000 | 2026-05 70.0000 | primary payslip line |
| G07 | 50.0000 | 2026-05 50.0000 | primary payslip line |
| G08 | 200.0000 | 2026-05 200.0000 | primary payslip line |
| G09 | 50.0000 | 2026-05 50.0000 | primary payslip line |
| G15 | 50.0000 | 2026-05 50.0000 | primary payslip line |
| G17 | 50.0000 | 2026-05 50.0000 | primary payslip line |

Income tax: 17 person tax lines, 0.00 JOD total. All 17 person-level INV-12 outcomes are nonnegative; minimum person net is 12.2500 JOD. No payslip halted.

## Cash differences vs written rule

These are the material gross/net deltas. Other comparator differences are either the PD-383 workbook-vs-written premium source inconsistency or sub-0.0005 JOD persistence/float tails.

| Alias | Line | Written-rule JOD | System JOD | Delta JOD | Classification |
|---|---|---:|---:|---:|---|
| G02 | gross | 106.8200 | 121.8200 | 15.0000 | product, G-64 |
| G02 | net | 106.8200 | 121.8200 | 15.0000 | product, G-64 |
| G04 | gross | 410.2431 | 402.1874 | -8.0557 | uncertain (synthetic), BR-5a |
| G04 | net | 318.4931 | 310.4374 | -8.0557 | uncertain (synthetic), BR-5a |
| G06 | gross | 71.4800 | 83.0900 | 11.6100 | product, G-64 |
| G06 | net | 71.4800 | 83.0900 | 11.6100 | product, G-64 |
| G08 | gross | 287.2431 | 283.2151 | -4.0280 | uncertain (synthetic), BR-5a |
| G08 | net | 65.4931 | 61.4651 | -4.0280 | uncertain (synthetic), BR-5a |
| G13 | gross | 18.0000 | 21.0000 | 3.0000 | product, G-64 |
| G13 | net | 18.0000 | 21.0000 | 3.0000 | product, G-64 |
| G15 | gross | 402.1170 | 394.6353 | -7.4817 | uncertain (synthetic), BR-5a |
| G15 | net | 330.3670 | 322.8853 | -7.4817 | uncertain (synthetic), BR-5a |

The six material person-net differences are the three G-64 K PH OT changes and three GAS2 May 29 boundary results. No new product defect is confirmed.

## Row-level classifications

The payslip adapter reports 66 status-different rows and 223 matches. All 66 differing rows have a class: 28 source_inconsistency, 12 product/G-64, 9 uncertain (synthetic), and 17 harness/precision. The hours adapter 40 nonzero cells have 34 product/G-64 cells and 6 uncertain-synthetic boundary cells. There are no owner_ruling_needed or environment deltas in computed money; the Jordan-2026 table is a labelled G-28 workaround and resolves to zero here.

The row-level tables preserve alias, category/date, values, class and read-back evidence: [payslip classifications](payslips/classifications.csv), [hours classifications](hours-person/classifications.csv), [person-day comparison](hours-person/comparison.json), [contract-day comparison](hours-per-contract/comparison.json).
