# Cementra main — May 2026 expected values

`expected.json` has one person alias per SALARY row (M01–M61), a 31-day classification comparison, and payslip amount pairs for `workbook` and `system_by_written_rule`.

## Sources and calculation

- Workbook values and source cells come from [`reference/employees.json`](../../../reference/employees.json); formula and cross-sheet evidence is in [`reference/self-check.json`](../../../reference/self-check.json).
- Written-rule values use `docs/requirements.md`, `docs/PRD.md`, `docs/phases/DECISIONS.md`, and `tools/corpus/units/05-cementra-main.py`. The builder reads no application code, database, UI state, or payroll result.
- Monthly hour rate is C/248. Cementra-main daily-wage rate is 18/16 = 1.125 JOD/hour, with overtime at the same rate. Monthly OT is ×1.25, PH work ×1.5, and monthly rest work ×1.5. Daily-wage rest work is plain rate; daily-wage patterns carry no PH and receive no weekly-rest or holiday allowance.
- Paid weekly rest uses current BR-6a: `MAX(0, 8×employed_days − PH-inclusive roster_hours) × weighted Sat–Thu worked/available ratio`; weeks with fewer than three basic-work days contribute zero. May 29 is M's rest Friday, so PH pattern hours total 40. For M06, M09, M11, M15, M19, M28, M36, M42 and M51, the explicit QA assumption starts the contract on the first workbook attendance day; other monthly rows use the full-May convention pending client dates. FR-FRI-5 gives a worked first partial contract week full weight.
- Holiday allowance uses the M pattern's own PH-day hours, attendance before and after the block, and a three-day cutoff over the May contract attendance window. The workbook rows support that window: only M19 (1 attended day) and M36 (2) have no 48-hour Friday `AV` lump, while zero/one-PH-day cases retain 48. A PH-block-only cutoff matches only five. Workbook continuity exceptions M16 and M33 remain owner rulings. K has no PH pattern marks.
- `payslip_lines` has one displayed `basic` money line. Monthly written-rule basic is `C/248 × (basic + rest entitlement + holiday allowance hours)` (PD-364 / PRD §5.5.1); rest-entitlement and holiday-allowance rows keep their quantities with amount 0. SALARY AV is already the workbook's folded basic. Actual rest-day work and PH-work money remain separate. The line map compares money on mapped lines and independently compares component hours. `bank_net` is recorded outside `payslip_lines` because `compare_payslips.py` compares the `net` line to person net.

## Rounding

Hours and money use exact Decimal arithmetic with no intermediate rounding. General allowance is cut to two decimal places using `ROUND_HALF_UP` as an explicit convention; the corpus states 2 dp but does not name a mode. Bank net uses `TRUNC(net,2)` toward zero under BR-13. Workbook cached formula precision is retained. A `1e-9` tolerance is used only for cache comparisons.

## Review flags

Intentional workbook versus written-rule differences are marked `owner_ruling_needed` on both sides with their source cells and rule basis. Attempt 1's 190 “product” rows from splitting displayed basic/rest/holiday money are withdrawn (G-65); R2 compares the folded basic money and the separate component hours. OR-11 retains, per alias, the workbook 48-hour amount, the full-May cutoff candidate and the PH-block-only alternative. The global list groups the paid-rest model, SS/enrollment, boundary dates, manual allowance and leave inputs, advances, income tax and May 1 calendar recognition. Source contradictions retain SI-001 and later identifiers from `reference/self-check.json`. M61 has a live workbook net but no calculable written-rule rate or roster.

## Rebuild

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/calc/build_expected.py
```

Compare May Cementra payslips with the category aliases scoped to this run. The shared comparator defaults remain unchanged for earlier clients:

```sh
/Users/montaser/projects/corex-customers/tajwal-qa-work/venv-phos/bin/python -I qa/coverage/tools/compare_payslips.py \
  --expected qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/calc/expected.json \
  --payslips qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/system/payslips.json \
  --line-map qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/calc/compare-line-map.json \
  --out-dir qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/compare/payslips
```
