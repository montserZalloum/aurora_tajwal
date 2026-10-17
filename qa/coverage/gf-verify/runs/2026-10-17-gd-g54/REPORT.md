# G-54 browser verification — 17 Oct 2026

## Verdict

**VERIFIED · PD-745.** The active-system A9/A10 path activated the daily-wage flat rest rate, and P-4 displayed the expected J01 `rest_day_work` amount: **4 h × 1.0000 JOD/h = 4.0000 JOD**. J01 basic pay was unchanged; J03 had no rest-work line. P-2 created audit sequence 2 but the period run is `halted` with 16 `tax_brackets_empty` reasons. That environment condition does not change the verified target line, which is present in the latest P-4 payslip and independently confirmed by SQL.

No product defect was found. The earlier A-9 `NoRuleResolves` refusal was a harness/setup error: the draft used for that attempt was a site-profile template, not a system draft forked from active. The successful retry used A-9 “new draft from active,” passed completeness and dry-run, activated, then recomputed through P-2 and P-4.

## Scenario and browser path

- Source was a read-only clone of `tajwal_qa_jpmc_202607_snap_world`; the clone is `tajwal_qa_gd_g54_jpmc07_browser3`. It was migrated through 1292 with the required explicit `DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_gd_g54_jpmc07_browser3 pnpm -C api db:migrate`. The source snapshot was not written, and no seed was needed for the screens used.
- **DERIVED — one variable:** through R-3/R-5, J01’s assignment changes on 31 July from the existing work pattern to a one-day rest pattern. J03 remains on the original eight-hour work pattern. No pay-model or other business rule was changed.
- T-1 recorded J01’s 08:00–12:00 manual attendance with reason `لم تُسجَّل بصمة` (4 hours); J03 received an 08:00–16:00 workday control entry. T-2 accepted J01’s out-of-roster attendance. Classification completed for both person-days; the daily sheet passed the four-step approval route.
- The rule attempt used payroll accountant U-104 for A-10/P-2/P-4 and project manager U-140 for A-9 completeness, dry-run, preview and activation. The R-3/R-5 and T-1/T-2 actions used the assigned planner/preparer roles in the run script.
- A-9 forked active system version 3 into system draft version 4 (89 rules). A-10 saved `rest_day_multiplier` template v2 with `variant=flat_per_hour`, `flat_hourly=1.0000`, `multiplier=0.5714`, enabled, scoped to the site and `يوميات`. Completeness reported 0 errors and 0 warnings; the dry-run returned HTTP 202 and completed; activation preview allowed activation; activation returned HTTP 201. Version 4 became active effective 2026-07-01.
- P-2 created audit sequence 2. Its period status is `halted` (`محجوب`) with 16 reasons; SQL groups all 16 as `tax_brackets_empty`. P-4 nevertheless displayed the newly computed line from sequence 2. This is recorded separately from the G-54 line verdict.

## Draft lineage and A-9 investigation

The failed A-9 probe was not a correct draft lineage. Its A-10 rule came from the Al-Bayad site-profile draft. The failed dry-run’s subject was a different daily-wage person at Shadeeh on 2026-07-01. Read-only SQL reports one matching `pay_model` for that subject in the active system set and zero in the edited site-profile set. The active system set has `pay_model` rules at scope levels 0 and 3 (four of each); the Al-Bayad site-profile draft has two `pay_model` rules at scope level 3 and none for the Shadeeh site. The resolver explicitly uses system sets; `site_profile` is a template whose rules must be copied into a successor system draft ([resolver source](../../../../../api/src/kernel/rules/resolver.ts:73)). The roster assignment change affects one person-day and does not change `site` or `attendance_type` rule scope.

This also corrects the interpretation of QA-A. Its [G-54 script](../2026-10-16-qa-a/scripts/run-g54-a10-recompute.ts) reads the site-profile rule-set IDs, calls `a10.editRule`, then calls P-2; it has no A-9 fork, dry-run, or activation. Its [read-back](../2026-10-16-qa-a/data/g54-jpmc-flat-rest-retest.json) labels the edited sets `draft` and records `dailyRestLines: []`. QA-A verified saving the A-10 template and a recompute, not activation of the flat rule.

Classification:

- Initial `NoRuleResolves` on A-9 — **harness/setup**; the wrong set kind/scope was used. The failure text was `no rule of kind pay_model matches the subject` / `لا توجد قاعدة من نوع pay_model تنطبق على هذه الفئة`; the failing subject was 2026-07-01, `يوميات`, Shadeeh. No product issue was filed.
- P-2 status `halted` — **environment**; the recorded reason is `tax_brackets_empty` (16 entries). No tax or payroll rule was changed.
- P-4 text scrape — **harness**, reconciled with the visible P-4 row and SQL. The action exposes quantity as localized seconds (`14,400`) and its rate scrape included the trailing amount; the run script now normalizes seconds and removes that amount suffix before computing the display oracle. The shared action library was not changed.

## Independent oracle

PD-745 and the A-10 rule define a flat 1.0000 JOD/hour rate for this daily-wage rest-work line.

| Person-day | Roster / classification | Expected | P-4 / SQL actual |
|---|---|---:|---:|
| J01 target | Rest day; 14,400 seconds = 4 h; basic 0 h | 4 h × 1.0000 = **4.0000 JOD** | `rest_day_work` rate 1.00000000000000000000, amount 4.0000, exact amount 4.00000000000000000000 |
| J01 basic | Basic hours 0 h | Unchanged | Before 0.0000; after 0.0000 |
| J03 control | Work day; 28,800 seconds = 8 h; rest 0 h | Basic 14.0000 JOD; no rest line | Before/after basic 14.0000; 0 rest-work lines |

The prior P-4 result was 3.9998 JOD at 0.5714 × 1.75. After the system draft activation, the target line is exactly 4.0000. SQL also confirms the rule is active, roster, attendance/classification, sheet approval state, the A-9 diagnostic, and the previous/current payslip lines.

## Evidence

- Roster: [R-3 rest day](screenshots/g54-roster-rest-day.png), [R-5 assignment](screenshots/g54-roster-assignment.png)
- Attendance and sheet: [T-1 attendance](screenshots/g54-t1-rest-day-attendance.png), [T-2 acceptance](screenshots/g54-t2-rest-day-accepted.png), [classification summary](data/g54-classification-summary.json)
- Rule lineage: [A-9 system fork](screenshots/g54-a9-active-system-fork-created.png), [A-10 flat rule](screenshots/g54-a10-active-system-fork-flat-rest-rule.png), [A-9 dry-run](screenshots/g54-a9-active-system-fork-dry-run.png), [A-9 activation](screenshots/g54-a9-active-system-fork-activated.png), [rule read-back](data/g54-a10-ui-readback.json)
- Money path: [P-2 sequence 2](screenshots/g54-p2-active-system-fork-recompute.png), [P-4 payslip](screenshots/g54-p4-target-payslip-active-system-fork.png), [P-4 rest line](screenshots/g54-p4-rest-day-active-system-fork-line.png), [P-4 explanation](screenshots/g54-p4-rest-day-active-system-fork-trace.png), [normalized result](data/g54-active-fork-retry.json)
- One consolidated SQL read-back: [structured result](data/g54-final-readback.json), [SQL output](sql/g54-final-active-system-fork-readback.txt)
- Full P-2 → P-4 trace: [sanitized trace archive](traces/g54-p2-to-p4-active-fork.zip)
- Case log: [journey-log.md](journey-log.md)

## Actions, code and lane metrics

- Reused shared actions for R-3/R-5, T-1/T-2/classification/approvals, A-9/A-10, P-2 and P-4. No new action was needed. The pre-existing `a9.dryRun` timing fix in `tools/e2e/actions/a9.ts` and its catalogue entry were exercised in this run; no shared action changed during the retry. No product code or `qa/coverage/GAPS.md` row was edited.
- GitNexus upstream impact for `readPayslip` was **MEDIUM** (five direct callers, one affected P-7 process); no shared P-4 action edit was made. The earlier `dryRun` impact recorded in the previous branch report was LOW. Final `detect-changes --scope all` was run before commit; result is recorded below.
- Lane metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/g54 --run qa/coverage/gf-verify/runs/2026-10-17-gd-g54 --prefix g54 --cases 1 --label 'gd-g54 browser verification' --json`. Result: 439 shell commands, 50 non-zero commands, 34 script reruns, 4 run scripts in the folder, 24 shared actions, 16 screenshots, 2 traces, 11 data files, 1 business case. Non-zero commands include setup/diagnostics and corrected harness probes, not 50 business failures. Full result: [g54-lane-metrics.json](data/g54-lane-metrics.json).

## Proposed GAPS.md row (not applied)

```text
| G-54 | A-10's daily-wage rest-day rule offers a flat JOD/hour amount in addition to a multiplier; JPMC daily-wage rest work uses 1.00 JOD/h | product | wrong money before PD-745 (0.00005 JOD/h approximation error) | FIXED — VERIFIED (PD-745) — DERIVED JPMC July browser case used an R-3/R-5 rest day for J01, recorded 4 hours through T-1/T-2, completed classification and sheet approval, forked the active system set in A-9, saved/activated A-10 flat_per_hour=1.0000, and verified P-4 `rest_day_work` = 4.0000 exactly; basic remained 0.0000 and J03 control remained 14.0000 with no rest line. P-2 period status was halted by 16 unrelated tax_brackets_empty reasons; the target line is present and SQL-verified. | 2026-07/jpmc-shadeeh, 2026-05/gas, 2026-05/golden | jpmc run-01 F-01; `data/stage1-site-rules.json`; QA-A 2026-10-16 A-10/P-2 template-only retest; gd-g54 browser run 2026-10-17; see also G-80 |`
```

G-54 in `qa/coverage/GAPS.md` remains unchanged pending the normal register update.

## Run state

- The explicit clone migration succeeded through migration 1292. The snapshot remains read-only; `tajwal_qa_gd_g54_jpmc07_browser3` is left in place.
- A-9 completeness, dry-run, preview and activation succeeded on system draft v4. The P-2 global halt is preserved in the report rather than misclassified as a G-54 pricing failure.
- Full trace archive and screenshots are sanitized. Temporary authenticated browser state was removed from the run artifacts.
- No push or merge was performed. The run report and evidence are on branch `issues/gd-g54`.
