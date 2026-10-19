# E20 July 2026 — real-UI attendance and payroll replay

Build commit: `5faacc3e6f0d9153f991ae3331cb99560105f2ea`  
Branch: `issues/e20-july`  
Base: `main` at `5faacc3e6f0d9153f991ae3331cb99560105f2ea`  
Subject: `E20` only. The `calc/` directory under this run folder was not accessed. Current values below come from the clone's UI and read-only SQL. A broad search of prior Run-01 C16/F-09 notes also returned historical `calc/` lines; no historical oracle values were copied into or used to derive this system readback.

## Result

The imported July attendance is now derived under classifier version 2, and every current pair duration equals the stored device and payable seconds on all 14 recorded days. The 31-day readback totals 511,140 payable seconds (509,100 basic; 2,040 unauthorised overtime; 0 authorised overtime).

Payroll correctness is **not established**. U-104's July P-2 payment attempt returned HTTP 409 `BlockingItems` before creating a run because nine department-days remained unapproved. Therefore there is no July run ID/version, P-4 line set, or P-8 assessment to read. The 6-hour leave entry is date-only, and the 102.0000 deduction was not entered. No workbook comparison is made here.

## Environment and setup

- Created `tajwal_qa_e20jul` from `tajwal_qa_phosphate_snap_attendance_imported` (snapshot build `314f2517`, migration 1156), then migrated the clone to head migration 1190 with `DATABASE_URL` explicitly set to the clone. The source snapshot was not modified. Evidence: [database-clones.json](data/database-clones.json), [migration-proof.json](data/migration-proof.json), [migration snapshot](snapshots/migration.json).
- `scripts/qa-env.sh` rewrites the copied database URLs to the clone; `scripts/guard-db.sh` verified the clone before UI access. API/app used ports 3540/4713 in Asia/Amman. Both sessions started for this run were stopped; no listeners remained on either port.
- Before the final sheet stage, the earlier `tajwal_qa_e20jul_after_sheets` checkpoint was found to predate three final sheet approvals. It was preserved as `tajwal_qa_e20jul_sheets_pre_final_approvals`, then a fresh required `after_sheets` snapshot was created. The `after_payroll` snapshot was created after the P-2 refusal. The migration, setup, sheets, and payroll snapshot manifests record each stage; July remains open.
- U-133 set the required hire-date workaround to 2026-06-30 with reason “workbook has no hire date; client input C17 pending.” E-3 was confirmed as شفتات at 780.1000 effective 2026-07-01, and R-5 was confirmed as A1. No contract rate or roster assignment was changed. Evidence: [hire-date setup](data/e20-hire-date-setup.json), [UI preflight](data/e20-ui-preflight.json), [setup snapshot](snapshots/setup.json).
- A-7's Annual type had an empty schedule. U-152 saved and read back a complete 100.00% tier from day 1 onward, following PRD §5.5.4 and the annual leave rule. E-9 reconciled the Annual opening balance to 2.75 days using its contract-year anchor. Evidence: [annual tier setup](data/annual-leave-tier-setup.json), [A-7 screenshot](screenshots/e20-a7-annual-paid-schedule.png), [leave balance](system/e20-leave-balance.json).
- The external client alias was linked to the client through the admin route so CR-E20-1 could take the client station. U-152 performed the setup; no super-admin performed a business operation. Evidence: [client-representative setup](data/e20-client-rep-setup.json).

## Step verdicts

| Step | Verdict | Class | Evidence and observation |
|---|---|---|---|
| Isolated clone and migration | PASS | — | Clone, migration 1190, DB guard, and snapshots are recorded above. |
| Hire date, contract, roster, annual tier | PASS | — | The labelled hire-date workaround was applied; E-3 and R-5 already matched the requested values. The leave tier was completed through A-7. |
| Annual leave requests | PARTIAL | product | U-112 submitted and U-133 approved one date-only day on July 5 and July 6. P-5 has no hours field, so it cannot state the July 5 6-hour quantity as hours; one day was the closest supported UI entry and the reason is recorded. Both requests read back approved at the 100% tier. Exact leave seconds/pay could not be checked without a payroll run. See [leave UI evidence](data/e20-leave-ui.json) and [system readback](system/e20-attendance-days.json). |
| One-off other deduction | GAP | product | U-152 created and read back the negative A-6 category `PHOS-JUL26-OTHER-DED` / «استقطاع آخر». PD-716 says the BM amount is a payslip deduction through an A-6 category on the payroll run, and reserves P-7 settlement components for end-of-service items. P-2 exposed period/version/run controls only; P-7 creates a different `settlement_component` on an existing payslip. No supported, PD-716-consistent employee-level entry was available, so 102.0000 was not entered and no SQL write was made. The source cell has no label; “unlabelled other deduction” is the recorded assumption. See [route readback](data/e20-deduction-route-ui.json), [P-2 controls](screenshots/p2-run-entry-controls-july.png), and PD-716 in `docs/phases/DECISIONS.md`. |
| Current attendance classification | PASS | — | The normal API request drainer processed the open-period rule-activation request; no punch import or SQL mutation was used. Classifier version 2 is current. The 14 current pair sums match device/payable seconds exactly. See [refresh proof](data/e20-refresh-after-api.json), [SQL query](sql/21-e20-monthly-attendance-readback.sql), [readback](system/e20-attendance-days.json), and [T-4 screenshot](screenshots/e20-t4-july-month.png). |
| E20 queue decisions | PARTIAL | uncertain | Four unauthorised-overtime items were acknowledged as `accepted_unauthorised`; no A-17 authorisation was created. Three unpaired punches remain open because there is no OUT to pair and no evidence supporting discard. Two accepted queue quantities (July 21/23) differ from the refreshed classifier; preserved as uncertain. Full per-item reasons are in [queue decisions](data/e20-queue-decisions.json). |
| Daily-sheet readiness | BLOCKED | environment | 22/31 dates are locked. Nine remain blocked on source-evidence gaps, including E20's unpaired items on July 10, 12, and 23. No synthetic attendance or unsupported punch resolution was entered. The complete blocker list is in [P-2 readiness](system/e20-p2-blocker-readiness.json). |
| T-7 unpaired queue list | FAIL | product | The T-2 direct links open E20's three unpaired items, but both site-scoped and unfiltered T-7 `unpaired_punch` lists returned nine open rows and no E20 match. Repro and evidence are in the finding below. |
| P-2 July payment run | BLOCKED | environment | U-104 received HTTP 409 `BlockingItems`, message `لا يمكن إقفال الفترة — 1 بنداً حاجباً مفتوحاً`. The single blocker kind is `unapproved_days`; nine date rows remain unapproved. No run was created. See [P-2 response](system/e20-payroll-run.json). |
| P-8 social-security assessment | UNAVAILABLE | environment | The P-8 read returned zero July assessment rows because P-2 created no run. See [P-8 readback](system/e20-ss-assessment.json). |
| P-4 payslip | UNAVAILABLE | environment | P-2 history contains zero July runs; there is no run ID/version or line set to read. See [P-4 readback](system/e20-payslip.json). |

## Attendance and sheet decisions

The alias-only [31-day system file](system/e20-attendance-days.json) contains raw punch time/direction/device aliases, pairs, seconds, current class, unauthorized/authorized seconds, approved leave requests, T-2/T-4 hours, queue state, and final lock state for each date. T-4 displays hours to one decimal; the screenshot is a crop of E20's monthly attendance strip.

The refresh proof shows 13 E20 dates mismatched before re-derivation and 14/14 exact pair checks afterward. July 10, 12, and 23 each have an extra unpaired IN with no OUT. The 22 locked dates and nine unapproved dates reconcile to all 31 calendar dates. The final 31-day file merges the last targeted T-2 lock confirmations for July 2, 3, and 30 because the earlier month-grid file predates those three approvals.

For E20, the four overtime queue decisions and three unpaired decisions are recorded one item per row in [e20-queue-decisions.json](data/e20-queue-decisions.json). Business reasons: no overtime authorisation exists, and accepting the exception grants or pays no overtime; pairing a lone imported IN would invent a missing punch, while discarding the retained event is unsupported.

Other cohort review was limited to source-backed actions. U-140 acknowledged E04's five over-20-hour spans and two over-24-hour items only after T-6 confirmed each long span was one imported pair; no punch was changed. T-2 then left July 1 and 28 blocked on unmatched OUT events. Remaining blockers include E05/E25 manual-attendance or unpaired records and E37/E39 unmatched events; none had source evidence to enter or discard. No classification override was used for E20.

U-121 → U-112 → U-133 → CR-E20-1 completed the ordinary chain for July 2, 3, and 30; every step returned HTTP 200 and the final T-2 read showed locked. Other available dates already showed locked in T-2. A separate July 14 C-1 follow-up is inconsistent: the approval call returned HTTP 200 and the post-action controls were disabled, while a later C-1 list read showed approval available/pending even though T-2 showed locked. This is classified uncertain, not filed as a product defect; see [approval evidence](system/e20-july14-client-approval.json), [later C-1 read](system/e20-july14-client-read.json), and [T-2 inbox read](system/e20-july14-inbox-read.json).

The all-month readiness helper completed four dates before repeated T-2 action-navigation/readiness timeouts. This is a harness partial, not a product finding. We did not rerun the 31-day helper; the final blocker list comes from the later targeted P-2 readiness read, and final lock status includes each successful sheet-chain readback. Evidence: [partial readiness run](system/e20-final-sheet-readiness.json).

## Product findings and unresolved behavior

### T-7 list omits E20's open unpaired items — medium

- **Expected:** PRD §8 says unpairable punches remain in an aging review queue and are never silently dropped.
- **Repro:** U-121 sees the three E20 `unpaired_punch` readiness links in T-2. U-140 opens those same links in T-7, where detail is available, then reads the scoped and unfiltered `unpaired_punch` lists.
- **Actual:** both lists contain nine open rows but zero E20 matches; T-2 direct links still open the corresponding details. The E20 items remain open and unchanged.
- **Impact:** the T-7 queue list omits these items from reviewer discovery/aging views, while T-2 still blocks the affected dates. The omission does not prove what the correct punch resolution should be.
- **Evidence:** [scoped match](data/e20-unpaired-queue-match.json), [unfiltered match](data/e20-unfiltered-t7-match.json), [direct details](data/e20-unpaired-t7-details.json), and [blocker readiness](system/e20-p2-blocker-readiness.json).

### One-off deduction route is unavailable under PD-716 — medium product gap

U-152 created the needed negative A-6 category. U-104's P-2 July form exposed month, run kind, period, and “compute payroll,” but no worker-level other-deduction input. P-7's visible form can make a draft settlement component only for a payslip; PD-716 reserves that component route for end-of-service items. The clone had no July payslip because P-2 was blocked, and we did not create a settlement component contrary to PD-716. The actual 102.0000 amount therefore remains unentered. This is a product workflow gap against PD-716's specified payslip-deduction path, not a computed-payroll discrepancy.

### Six-hour annual leave entry has no hours control — medium product limitation

P-5 accepted one date/day for July 5 and July 6 and approved both, but the request form has no hours quantity. The July 5 source event is 6 hours; the UI request cannot explicitly preserve that quantity. PRD §5.5.4 defines leave in roster-day units and prices the roster hours of the actual day, but this UI replay cannot verify whether the 6-hour event is represented exactly because P-2 did not run. The submitted date-only value and this limitation are preserved in [leave evidence](data/e20-leave-ui.json); it was not silently treated as a verified 6-hour result.

### Unauthorised-overtime queue amounts do not match refreshed classification — uncertain

The resolved queue items retain 900 seconds for July 21 and July 23; version-2 classification reports 1,320 and 540 seconds respectively. The raw pair/device/payable checks are exact, and both queue decisions are `accepted_unauthorised`. We cannot tell from this lane whether the difference is historical queue evidence or a defect; no overtime authorisation or pay was granted. See [system attendance](system/e20-attendance-days.json) and [queue decisions](data/e20-queue-decisions.json).

## Action library changes and smoke

Added or changed in `tools/e2e/actions/`:

- `a6.createLookup`: negative/positive sign support and visible-form scoping; A-6 category create/readback used for the route investigation.
- `e2.correctHireDate`: added reasoned hire-date correction with fresh readback.
- `e9.openBatch` and `e9.updateLeaveBalancePlan`: handle an existing batch and update a leave plan through E-9.
- `p5.readBalances`: added P-5 balance readback without employee names or row IDs.
- `p8.readAssessment`: added P-8 month/pager readback, returning assessment values without employee identity.
- `r5.readAssignments`: added optional person filtering so rows can be read beyond the current page.
- `t4.readEmployeeMonth`: screenshot capture now crops the monthly strip and excludes the identity card.
- `t7.openItem`: opens the supported deep link so list pagination/detached rows do not cause selector timeouts.

`tools/e2e/ACTIONS.md`, the shared smoke runner, and smoke fixtures were updated. No app/product `data-testid` was added or changed; P-8 uses existing month/year/pager IDs. Smoke evidence records: E-2 hire-date PASS, R-5 person-filtered read PASS, E-9 open-batch/update-plan PASS, P-5 balance read PASS, P-8 `1/1 PASS`; `pnpm -C tools/e2e typecheck` PASS. The first P-8 smoke attempt failed before the action because the generic runner required an unrelated C-1 August fixture absent from this July clone; this was a harness failure and the P-8 smoke was made fixture-independent. See [smoke results](data/action-smoke-results.json), [P-8 smoke](data/p8-action-smoke.json), and the E-9/P-5 smoke files under `data/`.

The P-2/P-7 route inspection used 23 direct selector call sites in read-only diagnostics; business mutations used shared actions. Those calls are counted in the lane metric and are a signal to keep expanding reusable read actions where a future valid route needs them.

## Final sanity check

The [sanity record](data/e20-sanity-check.json) confirms 14/14 pair/payable checks, two approved annual requests with a verified 100% tier, 0 authorised overtime seconds, and 2,040 unauthorised overtime seconds. No salary, attendance, hours, rate, or payslip line was edited to match a workbook. There is no P-4 output to inspect for a missing leave line, deduction, SS amount, or paid OT; those checks are **unavailable** because P-2 did not create a July run. The identified UI input limitations and missing deduction route were not silently converted into expected payroll values.

## Lane metrics

The row in `qa/QA-PERFORMANCE-BENCHMARK.md` and the command output in [lane-metrics.json](data/lane-metrics.json) were generated with `node tools/e2e/bench/lane-metrics.mjs`, using the E20 UI lane event folder, `--prefix e20`, and one employee-month case. `result.json` is unavailable, so model and wall time are unavailable. Failed command events count tool events, not product failures; the known non-PASS classes are listed above. No commit was made.

| Model | Wall | Commands | Failed | Script reruns | Run scripts (+SQL) | Selector calls | Shared actions | Evidence (shots/traces/data) | Cases | Cmds/case |
|---|---:|---:|---:|---:|---|---:|---:|---|---:|---:|
| unavailable | unavailable | 815 | 129 | 78 | 38 files (39 event-created; 19 edited; +0 SQL in prefixed script scan) | 23 | 44 (12 action files touched) | 43 (4/0/39) | 1 | 815 |

The 23 selector call sites belong to read-only route diagnostics. Business mutations used shared actions. The 129 failed command events include harness/setup retries and are not 129 product failures; the P-2 refusal is an environment/input gate. The lane had no `result.json`, so model and wall are unavailable.
