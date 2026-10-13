# Tadamon expected values — July 2026

`expected.json` compares cached workbook results and workbook inputs with expectations from the written requirements. It contains 36 people and 1,116 person-days. Each day and payslip line has `workbook` and `system_by_written_rule` values; money is encoded as decimal strings.

## Basis

- Daily hours come from SALARY and `الدوام`; the shared reader preserves the workbook’s daily Basic/OT/rest/holiday cells and their source cells.
- The expected basic line follows PD-432 `all_or_prorate`: full monthly salary when actual hours reach the employee pattern total; otherwise `(AM + AQ) × salary / required pattern hours`.
- Overtime uses roster excess and the FR-ATT-6 authorization gate; the default multiplier is 1.25. No roster excess is present. Four manual AN/AW amounts have no recorded hours or authorization.
- Rest-day and holiday premiums use the written BR-2/BR-3 rates. July has no public holiday. T18’s 38-hour BR-6a paid-rest candidate remains conditional on monthly-staff eligibility and completion policy.
- Allowances use the employee’s named `البدلات` row; general allowance is zero for all and the personal allowance column is blank. July advances use posted July recoveries only.
- Social security uses the explicitly registered BJ base at 7.5%. The system does not infer a missing base from salary or copy the workbook’s day-count threshold.
- G-28 keeps income tax out of scope. Annual leave is priced by BR-10b in the written-rule column; the workbook calculates BH but omits BH from gross BI. BH is zero for every employee this month.

## Rounding

Attendance is exact seconds with no default rounding (FR-ATT-14). Pay calculations retain full Decimal precision and do not round intermediate lines. Bank payable is truncated toward zero to two decimals at the end (BR-13). Cached workbook values are preserved at their stored precision.

## Owner rulings

`owner_ruling_needed` carries both sides and source cells for manual OT amounts, T18 paid-rest eligibility, missing SS bases / attendance type, future advance schedules, omitted annual pay, wrong-person side-sheet links, and SITE vs SALARY roster authority. A system net remains `null` when a current input or source-authority question changes the amount; known conditional amounts remain alongside it.

Run the reader and then rebuild expected values with:

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/tools/salary_family_reader.py --map qa/coverage/tools/workbook-maps/tadamon-2026-07.json
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/calc/build_expected.py
```
