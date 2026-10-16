# GF QA lane B — configuration, attendance and workflow retests

- **Date:** 2026-10-16 (Asia/Amman)
- **Branch:** `qa/gf-verify-b`
- **Worktree:** `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gf-qa-b`
- **Run folder:** `qa/coverage/gf-verify/runs/2026-10-16-qa-b/`
- **Stack:** API `:3742`, app `:4942`; both stopped after the run.
- **Database prefix:** `tajwal_qa_gfvb_`.

## Result

Eight gaps are **VERIFIED**. G-43 is **BLOCKED** before its browser scenario because AMCO migration 1230 refused duplicate live Arabic job titles. No product defect was confirmed in the completed browser journeys; G-43 has no product verdict because the correction and closed-month refusal were not reached.

The independent expectations came from the assigned GAPS rows, PDs, category reports and original evidence. No changes were made to `qa/coverage/GAPS.md` or the Decisions register.

## Gap results

| Gap | Expected | Actual | Verdict / evidence |
|---|---|---|---|
| G-40 | A-10 stores Friday as a scalar-array number; the May 8 rule produces the holiday classification and T-4 effect. | Browser save/readback stored `weekday_as_holiday: [5]` as a numeric array. With the companion billing-OT rule active, May 8 classified 8 h holiday / 0 basic; T-4 May totals were 8 h basic + 8 h holiday over two 8 h days. The direct `billing_classification` query returned no rows, so the demonstrated downstream result is the day-classification plus T-4 rollup. | **VERIFIED** — `data/g40-a10-weekday-array.json`, `data/g40-checkout-pair-downstream.json`, `sql/1792134936674-g40-t2-final-verified-readback.txt` |
| G-63 | With May selected, `pay_model.daily_wage` is priced from the contract rate; no “could not price” or `period_before_effective` pricing skip; values match the independent rate oracle. | A-9 report completed for 60 contracts. The target daily-wage skip count was 0 and `period_before_effective=false`. M01’s contract rate was 9.0000 JOD/day; the two-day employee delta was 18.0000 JOD. The report also lists 25 other rule kinds as skipped because phase 0 has no evaluator for them; those are not pricing or period-before-effective skips. | **VERIFIED** — `data/g63-contract-rate-dry-run.json`, `traces/g63-a9-cementra-may-dry-run.zip` |
| G-43 | E-3 first-day correction sets package and grade from the contract start; earlier T-4 records lose the −336 / −81 h effects; refuse an overlap with a closed month. | The isolated AMCO clone stopped at migration 1230: `Cannot remove job_title.code` because live Arabic names `Housekeeping` and `housekeeping` collide after case-folding. No E-3 correction, T-4 readback or closed-month refusal was attempted. | **BLOCKED — environment/setup** — `logs/migrate-tajwal_qa_gfvb_amco.log`; original evidence `qa/coverage/2026-07/amco/runs/2026-10-11-run-01/` |
| G-62 creation | E-8 mobilization and new E-3 contracts retain their device work codes; the Cementra Other May double-shift import attributes by code without `attribution_ambiguous`. | E-8 and E-3 SQL readbacks retained their separate selected codes. The UI import accepted 208 events, created 104 pairs and produced no ambiguous-attribution gate items. O04’s Friday primary/second shifts each attributed by unique `CEMO-P` / `CEMO-S` code at 8 h; O02’s May 30 S shift was 16 h through May 31 08:00, then P began at 08:00. Existing-contract code correction was not tested. | **VERIFIED** — `data/g62-create-work-codes.json`, `data/g62-import-2p.json`, `sql/1792135486194-stage2-cemo05-t5-two-person-segment-readback.txt` |
| G-75 | A department-only department head can authorize overtime in A-17 for Cementra Other May using a distinct scoped requester. | The department-scoped department head created a person-day authorization for O02 on May 23. API returned 201; SQL shows `authorised`, a 2.00 h ceiling, attachment present and a separate site-supervisor requester. The SALARY row 30 oracle was 18 h total: 16 basic + 2 overtime. | **VERIFIED** — `data/g75-a17-department-head.json`, `sql/1792135585752-g75-a17-authorization-readback.txt`, `traces/g75-a17-department-head-authorization.zip` |
| G-87 | For a past window, A-17’s person picker can find a person whose site contract ended before today. | Department-scoped department head set Apr 27 before selecting Shutdown alias S009. API returned 201; SQL shows a 4.00 h authorization for the past date, while the contract ended May 18 and is not live today. | **VERIFIED** — `data/g87-shutdown-person-picker.json`, `sql/1792135967373-g87-shutdown-authorization-readback.txt`, `traces/g87-shutdown-historic-person-picker.zip` |
| G-73 | T-7 discard requires and stores a reason; a deferral note is persisted. | On two open Phosphate July `unknown_badge` items, both actions returned 201. SQL readback shows the exact Arabic discard text in `resolution_note`, the exact defer text in `defer_note`, and a defer-until of Oct 30, 2026 at 12:00 Asia/Amman. | **VERIFIED** — `data/g73-t7-discard-defer.json`, `sql/1792136856702-g73-t7-discard-defer-readback.txt`, both G-73 traces |
| G-74 | `db:seed:qa` ensures close/payroll reason vocabularies; an authorized role can reopen a closed month without manual loaders. | QA seed exposed both “إعادة فتح شهر مقفل” vocabularies with required note/approval. U-140 reopened Phosphate July through P-11; SQL shows `reopened` and the seeded payroll reason. | **VERIFIED** — `data/g74-p11-reopen.json`, `data/g74-seed-qa-org-closed.json`, `traces/g74-p11-reopen.zip` |
| G-61 | Boot sweep resolves ended-contract September predecessor warnings as `condition_cleared` when there is no contract day or attendance in that month; live successors stay open. | The boot sweep closed all 19 orphan predecessor rows. SQL shows 0 open predecessors and 19 live successor warnings still open. T-7 showed 19 September successors and no September predecessor rows (36 roster-mismatch items were open across all periods). | **VERIFIED** — `data/g61-cemo-july-preflight.json`, `data/g61-cemo-july-readback.json`, `data/g61-t7-after-auto-close.json`, `sql/1792136323558-g61-cemo-july-boot-sweep-readback.txt` |

## Approval-chain observations

- T-1 created the May 7 and May 8 clock segments. T-2 materialized and submitted the May 8 sheet, followed by department-head, HR and external C-1 approvals. The approval instance is `completed`, and four submit/approve audit actions are present.
- The day-classification and attendance readback show the May 8 workflow as completed. The legacy `daily_sheet.status` still reads `supervisor_signed`, while all four `approval_instance_step.popped` fields remain false/null in the SQL readback. This is an **uncertain consistency observation**, not a G-40 failure; it needs workflow-owner review.
- A-17 authorization succeeded for both the department-scoped Cementra Other case (G-75) and the historical Shutdown person-picker case (G-87). Both have distinct requester/authorizer accounts and persisted authorization rows.

## Non-PASS and setup classifications

| Attempt / observation | Class | Resolution |
|---|---|---|
| AMCO migration stopped at 1230 before G-43’s UI scenario. | Environment/setup | Kept G-43 blocked; the source snapshot was not changed. |
| First G-74 P-11 attempt used `QA-GFVB-G74-PAYROLL` and got 403. | Environment/setup / role mismatch | Retried with the authorized U-140 project-manager role; P-11 passed. |
| E-8 action smoke first reported a UI-feedback mismatch; first A-9 fork timed out. | Harness | Reused the shared action and retried; both passed. |
| A-9 activation before its companion `billing_ot` rule was present was refused. | Environment/setup / incomplete rule fixture | Added the required companion rule; completeness, dry run and activation passed. |
| E-3 creation first supplied hidden `payRateKind: daily` for the locked «يوميات» selection. | Harness input mismatch | Omitted that hidden field on retry; E-3 code persisted. |
| Original Shutdown QA login did not accept the cloned account credentials. | Environment/setup | Seeded run-local scoped QA actors; the historical A-17 picker journey passed. |
| G-61 preflight assumed an `employment_contract.updated_at` column; the first T-7 count compared the all-period rail (36) with the September subset (19). | Harness / QA-oracle oversight | Corrected the SQL preflight and filtered the shared T-7 list by September and predecessor contract IDs; final counts matched. |
| First G-73 browser process ended with its detached launcher; initial fixture checks looked for a top-level `period` and a work-date field that `unknown_badge` does not project. | Environment, then harness | No T-7 decision was submitted in those attempts. Held the stack session open and used `subject_ref.period`; final discard/defer actions passed with SQL readback. |
| P-2 was used to create the May period for G-63 and reported 11 negative-net halts. | Environment/data setup observation | The A-9 May dry run still completed for all 60 contracts; those halts were not counted as G-63 pricing outcomes. |
| T-2 approval audit is complete while legacy sheet/step fields remain stale. | Uncertain | Preserved above for workflow-owner review; no product defect filed in this lane. |

## Actions added and changed

- Added reusable `e8.createAndCommitMobilizationBatch` in `tools/e2e/actions/e8.ts`, exported it from `actions/index.ts`, added the `e8-device-work-code` smoke to `actions/smoke.ts`, and documented it in `tools/e2e/ACTIONS.md`.
- Added scoped E-8 data-test IDs in `app/src/pages/employee/E08Mobilization.tsx` and `app/src/testids.ts`; these are test hooks only. The screen’s business behavior was not changed.
- G-73 reused the existing `t7.listQueueByKind`, `t7.openDeepLinkedItem`, `t7.resolveItem` and `t7.deferItem` actions. No T-7 action change was needed.
- E-8 action smoke and `pnpm -C tools/e2e typecheck` passed. There were **0 direct Playwright selector calls** in the `g*` run scripts; those scripts call the shared actions.

## Databases and snapshots

All lane-created DBs use `tajwal_qa_gfvb_`. The full clone/snapshot inventory and source templates are in [`data/database-snapshots.json`](data/database-snapshots.json). Stage snapshots preserve G-40/G-63/T-1/T-2, G-62/G-75, G-61, G-74, G-73 and G-87 readbacks. The AMCO clone has no `after_migrate` snapshot because migration failed before it could be taken. Leave the databases for the orchestrator; only this lane’s API/app processes were stopped.

## Lane metrics

Metrics command: `rtk node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gf/qa-b --run qa/coverage/gf-verify/runs/2026-10-16-qa-b --prefix g --cases 9 --json`. The lane has `events.jsonl` but no `result.json`, so model and wall time are unavailable. The metrics count 653 shell commands, 100 non-zero exits, 28 script reruns, 23 run scripts created, 29 shared actions used, 76 screenshots, 26 traces and 28 `g*` data files. These non-zero exits include setup, inspection and harness retries; they are not 100 failed business cases. Command count is 73 per assigned gap. Full metrics are in `data/lane-metrics.json`; the aggregate row is in `qa/QA-PERFORMANCE-BENCHMARK.md`.

## GitNexus / commit review

The `wt-gf-qa-b` worktree is not registered in the available GitNexus index and has no `.gitnexus/run.cjs`. The MCP index is 111 commits behind this checkout, so its results are limited. Upstream impact for E-8 `Screen` returned **UNKNOWN** with zero resolved callers; as required for UNKNOWN, text search confirmed the route registration at `app/src/nav/screens.ts:106`. GitNexus context shows the screen’s API dependencies and six participating flows: WorkPackages, Departments, Sites, KeepPreviousWithin, Qs and UseAmbientClient.

The final pre-commit `detect_changes(scope: all)` found 8 changed symbols across 6 files, 6 affected flows and aggregate **HIGH** risk. The high result is recorded, not waived: review of the source diff shows only E-8 data-test IDs were added in the app; the other changes are the reusable action, smoke case, catalogue entry and QA evidence/metrics. No E-8 business logic changed. Because the index is stale and upstream callers are UNKNOWN, this graph result is not treated as a clean all-clear.
