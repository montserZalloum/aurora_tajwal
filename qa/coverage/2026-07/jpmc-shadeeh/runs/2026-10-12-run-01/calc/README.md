# JPMC & Shadeeh expected values — July 2026

`expected.json` is a 27-person, 837-person-day oracle in the normalized format read by `compare_payslips.py`. It has workbook and `system_by_written_rule` values for each daily classification and each payslip category. It contains no system readback.

## Inputs and calculations

- Workbook-side amounts and source cells come from [`reference/employees.json`](../../../reference/employees.json), which preserves the cached SALARY values, live `الدوام` classifications, Friday sheet and employee number. Written-rule values use `docs/requirements.md` and `tools/corpus/units/07-jpmc-shadeeh.py` only.
- Daily system classification uses the SALARY `F:AJ` attendance grid and the employee's SALARY pattern row. It applies BR-1: basic is `min(actual, roster)`, workday OT is the excess, unrostered work is rest-day work, and PH work is separate. Workbook classification is preserved from `الدوام`; source disagreements stay visible.
- Daily-wage basic is `basic hours × 14/8 JOD`; daily OT is `1 JOD/hour` after the FR-ATT-6 authorization gate; daily rest work is flat `1 JOD/hour`; there is no daily paid-rest entitlement. The SALARY `C` value of 290 is not used as the daily rate. J04's manual/formula override is preserved as a ruling item.
- Monthly basic and premiums use the employee's `C / (8 × 31)` rate; workday OT is multiplied by 1.25 and rest work by 1.5 when authorized. Paid weekly rest is a BR-6a candidate: `(8 × 31 − roster hours) × weighted worked/available roster-day ratio` in Saturday–Thursday weeks. The candidate assumes full-month availability because hire and termination dates are not in the workbook. Manual Friday slots remain the workbook side.
- The monthly workbook basic amount is split into the `AM` basic component and `AP` Friday/rest component at `C/248`, so those two expected lines sum to the cached `AV` amount without double-counting.
- BR-11 general allowance is reference allowance `D × days with basic hours / pattern workdays`; personal allowance and recorded bonus are carried without proration. Sick pay is zero because the Sick ledger is empty. J05 annual pay is shown as a conditional BR-10b candidate from 72 recorded hours at the daily fixed-site rate.
- BR-9a identifies the default SS eligibility, but the workbook does not provide an explicit registered wage or enrollment flag. Reference-table F is a contribution amount, not an insured wage. Current/old advance columns and matching `سلف` ledger rows do not prove a posted repayment. The `#REF!` BN lookup is unresolved. These system amounts are `null` where one value cannot be justified from written rules and workbook inputs.
- July 2026 has no holiday marker or PH hours. Income tax is 0 under G-28. System bank net stays `null` until SS, repayments, penalties and any manual differences are resolved.

## Owner rulings

`owner_ruling_needed` records workbook and written-rule sources together for manual Friday values that differ from BR-6a, J04's daily formula override, J05's annual-leave amount, J02/J07 schedule conflicts, missing SS registration/wage data, advance repayment evidence, overtime authorization, site assignments and employment dates. Formula omissions and workbook-copy discrepancies are source inconsistencies in `reference/self-check.json`; they are not coverage cases.

## Precision

Hours and monetary amounts are decimal strings. System calculations retain Decimal precision with no intermediate rounding. Workbook values retain their cached precision. BR-13 bank net truncates toward zero to two decimal places after deductions are known. `null` means a required source/client input is unresolved; any accompanying candidate is explicitly conditional.

## Rebuild

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/calc/build_expected.py
```
