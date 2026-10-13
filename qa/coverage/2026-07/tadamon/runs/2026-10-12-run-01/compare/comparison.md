# Tadamon r2 final comparison

Client: `tadamon`; period: `2026-07`; database: `tajwal_qa_tadamon_202607_r2`; final audit run: `01M4QVA3HPKPEMS236GM2RNEMD` (sequence 2, completed).

P-8 had one open-ended SS bound effective `2026-01-01`: ceiling JOD 3,733, floor NULL, employee 7.5%, employer 14.25%. It was entered through P-8 by U-152 under the user-authorized CONVENTION. The row is `source=P-8 manual`, `confirmed=false`; official bounds still need client/owner confirmation. The final P-2 readback has 36 slips, 90 payslip lines, 1,005 classified attendance rows, and zero halts. No close/payment action occurred.

Expected amounts are from [`../calc/expected.json`](../calc/expected.json). System sources are the read-only [payslip readback](../system/payslips.json), [attendance readback](../system/attendance.json), and [SS assessment/bounds readback](../data/stage1-r2-ss-assessment-and-bounds-final.json).

## Payslip comparator

The shared [`compare_payslips.py`](../../../../../tools/compare_payslips.py) compared 504 alias/category rows for 36 expected employees.

| Status | Rows |
|---|---:|
| `differs` | 34 |
| `match` | 398 |
| `no_workbook_amount` | 36 |
| `not_comparable` | 36 |

| Category | Match | Differs | No workbook amount | Not comparable |
|---|---:|---:|---:|---:|
| `advance_recovery` | 32 | 4 | 0 | 0 |
| `allowances` | 36 | 0 | 0 | 0 |
| `basic` | 36 | 0 | 0 | 0 |
| `gross` | 32 | 4 | 0 | 0 |
| `holiday` | 36 | 0 | 0 | 0 |
| `leave_pay` | 36 | 0 | 0 | 0 |
| `net` | 22 | 14 | 0 | 0 |
| `old_advance_and_other_deductions` | 36 | 0 | 0 | 0 |
| `other_adjustments` | 36 | 0 | 0 | 0 |
| `overtime` | 32 | 4 | 0 | 0 |
| `remaining_advance_balance` | 0 | 0 | 0 | 36 |
| `rest_day_friday` | 36 | 0 | 0 | 0 |
| `social_security` | 28 | 8 | 0 | 0 |
| `tax_treatment` | 0 | 0 | 36 | 0 |

### Difference classes

| Class | Differing comparator rows | Root differences |
|---|---:|---|
| `product` | 20 | Four missing July advance-recovery lines plus eight SS amounts that use the earned-pay pot instead of the saved BJ registered wage; eight net rows trace to those same components. |
| `owner_ruling_needed` | 12 | Four manual OT amounts intentionally not entered; each appears in overtime, gross, and net. |
| `product + source_inconsistency` | 2 | T24/T36 net rows combine the SS calculation result with tax from the labelled workaround, for which the workbook has no tax amount. |

There are no remaining payslip differences classified solely as input, environment, harness, or uncertain (synthetic times). Thirty-six `tax_treatment` rows have no workbook amount, so tax itself is not an expected-amount comparison. Thirty-six remaining-advance-balance rows are not represented by payslip lines and remain not comparable.

### All differing alias/category rows

`System − workbook` is the final value. For net rows, the class identifies the contributing component(s), rather than a separate net-only defect.

| Alias | Category / system line | Workbook JOD | System JOD | Δ JOD | Class |
|---|---|---:|---:|---:|---|
| T02 | `overtime` / — | 25 | 0 | -25 | `owner_ruling_needed` |
| T02 | `gross` / — | 625 | 600.0000 | -25.0000 | `owner_ruling_needed` |
| T02 | `net` / — | 625 | 600.0000 | -25.0000 | `owner_ruling_needed` |
| T03 | `advance_recovery` / — | 50 | 0 | -50 | `product` |
| T03 | `net` / — | 550 | 600.0000 | 50.0000 | `product` |
| T07 | `advance_recovery` / — | 100 | 0 | -100 | `product` |
| T07 | `net` / — | 500 | 600.0000 | 100.0000 | `product` |
| T09 | `advance_recovery` / — | 100 | 0 | -100 | `product` |
| T09 | `social_security` / ss_employee=48.7500 | 22.5 | 48.7500 | 26.2500 | `product` |
| T09 | `net` / — | 527.5 | 601.2500 | 73.7500 | `product` |
| T10 | `social_security` / ss_employee=26.2500 | 21.75 | 26.2500 | 4.5000 | `product` |
| T10 | `net` / — | 328.25 | 323.7500 | -4.5000 | `product` |
| T12 | `social_security` / ss_employee=33.7500 | 21.75 | 33.7500 | 12.0000 | `product` |
| T12 | `net` / — | 428.25 | 416.2500 | -12.0000 | `product` |
| T19 | `social_security` / ss_employee=45.0000 | 26.25 | 45.0000 | 18.7500 | `product` |
| T19 | `net` / — | 573.75 | 555.0000 | -18.7500 | `product` |
| T20 | `overtime` / — | 25 | 0 | -25 | `owner_ruling_needed` |
| T20 | `gross` / — | 475 | 450.0000 | -25.0000 | `owner_ruling_needed` |
| T20 | `net` / — | 475 | 450.0000 | -25.0000 | `owner_ruling_needed` |
| T22 | `social_security` / ss_employee=33.7500 | 22.5 | 33.7500 | 11.2500 | `product` |
| T22 | `net` / — | 427.5 | 416.2500 | -11.2500 | `product` |
| T24 | `social_security` / ss_employee=97.5000 | 75 | 97.5000 | 22.5000 | `product` |
| T24 | `net` / — | 1225 | 1168.3334 | -56.6666 | `product + source_inconsistency` |
| T25 | `social_security` / ss_employee=48.7500 | 37.5 | 48.7500 | 11.2500 | `product` |
| T25 | `net` / — | 612.5 | 601.2500 | -11.2500 | `product` |
| T26 | `overtime` / — | 87 | 0 | -87 | `owner_ruling_needed` |
| T26 | `gross` / — | 487 | 400.0000 | -87.0000 | `owner_ruling_needed` |
| T26 | `net` / — | 487 | 400.0000 | -87.0000 | `owner_ruling_needed` |
| T28 | `overtime` / — | 25 | 0 | -25 | `owner_ruling_needed` |
| T28 | `gross` / — | 625 | 600.0000 | -25.0000 | `owner_ruling_needed` |
| T28 | `net` / — | 625 | 600.0000 | -25.0000 | `owner_ruling_needed` |
| T29 | `social_security` / ss_employee=67.5000 | 75 | 67.5000 | -7.5000 | `product` |
| T36 | `advance_recovery` / — | 250 | 0 | -250 | `product` |
| T36 | `net` / — | 750 | 987.5000 | 237.5000 | `product + source_inconsistency` |

### Product findings with DB readback

1. **SS uses the assessed pay pot instead of the saved registered wage.** The final read-only `ss_assessment` rows show `aggregated_days=26` and `pot` equal to earned pay (for example T09: registered wage 300, pot 650, employee share 48.75); the person row retains `ss_registered_wage=300`. The expected employee share is 22.50. The same mismatch appears in eight of the nine enrolled aliases; T27 matches. All nine had 26 counted days, above both the workbook 14-day threshold and BR-9a first-month 16-day requirement, so threshold differences do not explain the amounts. T33–T36 remain unenrolled with blank BJ and zero SS. This is a product finding; propose new G-48. Evidence: [final SS DB readback](../data/stage1-r2-ss-assessment-and-bounds-final.json), [payslip DB readback](../system/payslips.json), [case K-027](../../../reference/cases.md).

2. **Posted E-9 July installments were not deducted in P-2.** The readback records a posted opening-balance batch and four plans with the expected July installment amounts (T03 50, T07 100, T09 100, T36 250 JOD); final P-2 payslips contain no `advance_recovery` lines and show zero recovery for all four. The E-9 schedules and controls were accepted, so this is not an omitted QA input. This is a product finding; propose new G-49, related to but distinct from the fixed E-9 post path in existing G-01. Evidence: [E-9 persisted batch/readback](../data/stage1-r2-e9-advances.json), [payslip DB readback](../system/payslips.json), [comparison rows](payslips/comparison.md).

3. **Manual OT remains unresolved by design.** T02 25, T20 25, T26 87, and T28 25 JOD (162 total) were not entered under OR-01. Their gross and net differences trace to the same amounts; these are `owner_ruling_needed`, not defects.

4. **Tax is not independently comparable.** The workbook has no tax amount. The labelled Jordan-2026 workaround yields T24 34.1666 and T36 12.50 JOD (plus zero for the remaining slips); the T24/T36 net rows therefore carry `source_inconsistency` alongside their product component. The 36 tax rows remain `no_workbook_amount`.

## Hours and attendance

| Comparison | Cells | Matches workbook | Differs from workbook | Classification |
|---|---:|---:|---:|---|
| `payroll:regular` | 1116 | 1116 | 0 | match |
| `payroll:ot` | 1116 | 1116 | 0 | match |
| `payroll:ot_holiday` | 1116 | 1116 | 0 | match |
| `billing:regular` | 1116 | 111 | 1005 | environment / not applicable: payroll-only convention, no work package, price list, B-1, or invoice |
| `billing:ot` | 1116 | 1116 | 0 | match |
| `billing:ot_holiday` | 1116 | 1116 | 0 | match |

All 1,116 payroll person-days match the workbook and written rule for regular, OT, and OT-holiday hours. All 36 alias-level payslip hour categories match. Billing regular has 1,005 placeholders without system invoice records because billing was excluded by convention; it is outside this payroll result. Synthetic clocks did not create a payroll-hour difference.

## Supporting generated comparisons

- [`payslips/comparison.md`](payslips/comparison.md) and [`payslips/comparison.json`](payslips/comparison.json) contain the shared money comparator output.
- [`hours/comparison.md`](hours/comparison.md) and [`hours/comparison.json`](hours/comparison.json) contain the hour/classification output.
- Historical first-attempt result: [`comparison-attempt1.md`](comparison-attempt1.md).
