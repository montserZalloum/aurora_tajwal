# Phosphate · July 2026 coverage presentations

Sources: `docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx`, `Transaction_July_2026.xlsx`, run-01 `calc/ui-cohort.json`, `calc/expected.json` and the later fix-retest-01, oc-s2, gx-verify-* / gx-fin and run-02-prep evidence. All identities are real (owner decision, 21 Oct 2026). Organisation follows the coverage run: **شركة مناجم الفوسفات الأردنية / الفوسفات — الشيدية / الفوسفات**; SALARY!AS spells the site **الفوسفات- الشيدية**.

| Walk | Coverage person / row | Employee | Focus |
|---|---|---|---|
| [c02-night-crew](c02-night-crew/) | E39 / SALARY 65 | هاني ابراهيم  محمد الطراونه | Night shifts, two reversed-span corrections and documented missing checkout |
| [c09-shortfall](c09-shortfall/) | E20 / SALARY 46 | عصام احمد سليمان الطحان | Uncovered shortfall after approved leave; reviewed duplicate INs and handover halves |
| [c13-personal-allowance](c13-personal-allowance/) | E25 / SALARY 51 | فادي موسى محمد الشعيبات | Personal allowance 50, with the rest of this person's real month retained |
| [c14-advance-recovery](c14-advance-recovery/) | E25 / SALARY 51 | فادي موسى محمد الشعيبات | July advance 1000, three instalments and July recovery 333.3333 |

## Separate Phosphate environment

The generic lane base `tajwal_qa_walk_cases_base` was created by exact-name `CREATE DATABASE ... TEMPLATE tajwal_qa_manual_wadi_base`. Phosphate uses **tajwal_qa_walk_phosphate_base**, rebuilt by exact name from that lane base with **six Jordan-2026 brackets labelled G-28 / TAX-JO2026 under R-INCOME-TAX**. Everything else in the Phosphate fixture is retained. The manual and generic lane bases remain unchanged, preserving manual net 720.0875.

This replaces the zero-bracket run-02-prep setup: on the current FR-PAY-4 build, an active tax rule without brackets halts the payslip. The workaround follows [Golden 2026-10-14 run-01](../../../../../qa/coverage/2026-05/golden/runs/2026-10-14-run-01/REPORT.md), its `data/workaround-tax-brackets.json` and `calc/build_expected.py` → `tax_from_monthly_base` / `taxable_base`. These are **unconfirmed customer statutory data**, not a change to R-INCOME-TAX's out-of-scope ruling. Brackets, 9000 annual exemption and included earnings are frozen in [tax-workaround.json](tax-workaround.json). The source label is stored on each database bracket with `confirmed=false`.

```sh
# Prepare/validate the labelled Phosphate base from this worktree .env:
node --env-file=.env tools/e2e/walks/2026-07/phosphate/prepare-base.mjs
# When content changes: stop the test stack, then add --rebuild (drops/recreates ONLY tajwal_qa_walk_phosphate_base).
# --drop-old-cases additionally drops only the four exact allowlisted case DB names.
```

`stack.env` supplies the Phosphate base default through the shared engine. Explicit `WALK_BASE_DB` overrides it; the case's first setup step requires the six labelled tax brackets. All working DBs are per walk (`tajwal_qa_walk_2026_07_phosphate_<case>`). The engine validates names and exact clone/drop operations; never use LIKE/pattern drops. Ports default to the owner's 3640/4813; this lane uses 3650/4823 exclusively.

```sh
export WALK_API_PORT=3650 WALK_APP_PORT=4823
# For case walks, unset a manual-specific override or set the Phosphate base explicitly:
export WALK_BASE_DB=tajwal_qa_walk_phosphate_base
tools/e2e/walks/present.sh 2026-07/phosphate/c02-night-crew --check
tools/e2e/walks/present.sh 2026-07/phosphate/c09-shortfall --check
tools/e2e/walks/present.sh 2026-07/phosphate/c13-personal-allowance --check
tools/e2e/walks/present.sh 2026-07/phosphate/c14-advance-recovery --check
tools/e2e/walks/present.sh 2026-07/phosphate/c02-night-crew --rehearse
# Headed key-advanced show; setup normally runs unseen:
tools/e2e/walks/present.sh 2026-07/phosphate/c14-advance-recovery
tools/e2e/walks/present.sh 2026-07/phosphate/c13-personal-allowance --show-setup --auto
tools/e2e/walks/present.sh 2026-07/phosphate/c02-night-crew --from=3.11
# Manual regression uses its unchanged taxable base:
WALK_BASE_DB=tajwal_qa_walk_cases_base tools/e2e/walks/manual-wadi-nour/stack.sh present --check
tools/e2e/walks/manual-wadi-nour/stack.sh stop
```

## Inputs, oracle and conditions

Each case has `input.json`, `expected.json`, `steps.ts`, `walk.ts`, `tsconfig.json`, source XLSX files and a README with per-line provenance. `shared.ts` owns the common business journey; `_presenter` owns all browser/presentation machinery. Original punch headings, ten import columns, dates, clocks, states and serials are retained unchanged, including duplicates/orphans. Documented reviewer completions/corrections happen visibly in the UI; they are never forged into the device export. Every original July row for the chosen person is retained.

```sh
# Recreate original-person import subsets, then prepare independent expectations BEFORE payroll:
node tools/e2e/walks/2026-07/phosphate/build-inputs.mjs
python3 tools/e2e/walks/2026-07/phosphate/derive-expected.py
node tools/e2e/walks/2026-07/phosphate/verify-source.mjs
```

The oracle uses run-01 `system_calculation` and `lines[*].system_by_written_rule`, with PD-697 exact-second classification and explicit documented UI inputs replacing unresolved components. It imports no implementation logic or current payslip output. Workbook numbers appear only in the comparison column. Later GX nets use different fixture-only discards and absent leave/allowance/advance inputs; those are not a full-source oracle for these walks. Exact seconds, line TRUNC to four places (PD-20), paid-leave balance/day rules (BR-10a/b), source allowances, registered-wage SS, due instalments and TAX-JO2026 tax are independently calculated in `derive-expected.py`.

Setup repeats the run-01/run-02 June-30 hire workaround, the January-1 opening-balance anchor and source opening days; none is claimed to resolve missing true hire dates (G-32). Complete leave tiers replace the old empty-tier defect. E39 repeats the two recorded UI-approved overlapping leave requests, conditional on current acceptance; SI-033 remains a source conflict and any refusal is reported. E25's four-day annual request is capped at two source opening days. The visible attendance repairs and T-7 decisions are listed with exact source keys in each case README.

`--check` is headless and requires a completed payroll run, a computed payslip, no run halts, exact seconds, all relevant lines including independently derived tax, and net; any mismatch exits non-zero. `--rehearse` prints every visible card/part and runs the same assertions. Setup runs unseen by default, except C02's visible night roster and leave-context stage. `--show-setup`, `--from`, `--auto`, per-click rings/«ما أدخلناه» and `quietly()` repetitions are shared engine behavior.

**Last checks:** see each case README and [COVERAGE.md](../../COVERAGE.md). Logs, screenshots, JSON comparisons and the lane report are ignored artifacts under `.e2e-artifacts/walks/`; no report is kept in the tracked presentation tree.


The independent tax base sums written-rule earnings before SS, advance and other deductions, as in the Golden oracle. Annualise ×12, subtract 9000, apply six bands, divide by12, then PD-20 TRUNC4. Net is the existing written-rule net less this tax. Each case README/expected.json records the full base, annual arithmetic and source. The workbook has no tax; its figures remain comparison only.
