# Phosphate Run-01 fix retest — 2026-10-06 / 07

Build under test: `b3abd7b17180082ec1988a64c944ee012d85e735` (`issues/pf-qa`). Retest continued on 2026-10-07 after the prior stream was interrupted. Times use Asia/Amman. Evidence keeps employee references to aliases E04–E40 and actors to owning roles.

## Environment and data

- DB A `tajwal_qa_pfr_a` was cloned from `tajwal_qa_phosphate_snap_attendance_imported` for attendance and leave scenarios.
- DB B `tajwal_qa_pfr_b` was cloned from `tajwal_qa_phosphate_snap_payroll_rerun_final` for the E40 opening balance and payment-close scenarios. That snapshot contains the older advance batch and payroll rerun state needed by S5.
- Both clones were migrated with `DATABASE_URL` explicitly set to the selected clone. Clone/migration proof is in [data/database-clones.json](data/database-clones.json); source snapshots were not modified.
- The B checkpoints include [snapshots/tajwal_qa_pfr_b_after_s5.json](snapshots/tajwal_qa_pfr_b_after_s5.json) and [snapshots/tajwal_qa_pfr_b_after_s6.json](snapshots/tajwal_qa_pfr_b_after_s6.json). A checkpoints include the restored [post-S3/S4 baseline](snapshots/tajwal_qa_pfr_a_after_s3_s4.json), [post-S7 state](snapshots/tajwal_qa_pfr_a_after_s7.json), and the post-S8 read-only [snapshot](snapshots/tajwal_qa_pfr_a_after_s8.json).
- API/app ran sequentially on 3520/4693. The current A-bound stack was stopped and port ownership checked after the final probes.

## Scenario results

| Scenario | Verdict / class | Result | Evidence |
|---|---|---|---|
| S1 T-2 readiness gate | **FAIL(product)** | On Jul 2, 12, 29, 30 and 31, T-2 rendered eight employee/day/problem blockers per day, all resolver links, and a disabled sign control with a reason. The direct preparer sign request was correctly refused with 409 `DailySheetNotReady`. The linked workflow could not clear the E18 cross-reader punch blockers: T-6 returned zero repair candidates/pairs while T-7 retained open `unpaired_punch` rows and rendered only a discard control. The sheet therefore could not be signed through C-1. | [data/s1-readiness-ui-api.json](data/s1-readiness-ui-api.json), [screenshots/s1-readiness-02.png](screenshots/s1-readiness-02.png), [screenshots/s1-readiness-30.png](screenshots/s1-readiness-30.png), [data/action-smoke-t2-readiness-links.json](data/action-smoke-t2-readiness-links.json), [data/s1-direct-sign-refusal.json](data/s1-direct-sign-refusal.json), [data/s1-e18-t6-probe.json](data/s1-e18-t6-probe.json), [data/s1-t7-detail-inspection.json](data/s1-t7-detail-inspection.json), [data/s1-t7-queue-probe.json](data/s1-t7-queue-probe.json), [data/s1-t7-punch-inventory.json](data/s1-t7-punch-inventory.json) |
| S2 returned-sheet edit | **BLOCKED(env)** | The corrected T-16 inbox action read zero returned and zero pending July sheets. None of the seven open prepared days was signable, so the clone had no returned sheet to edit/resubmit and no client-final row for the post-approval lock probe. The returned-cell edit and final C-1 immutability transitions were not reached. | [data/s2-returned-preflight.json](data/s2-returned-preflight.json), [data/s2-open-sheet-readiness-scan.json](data/s2-open-sheet-readiness-scan.json), [data/action-smoke-t16-inbox-read.json](data/action-smoke-t16-inbox-read.json) |
| S3 E-4 one badge, two readers | **PASS** | HR used the default site-wide scope; the device-only scope was visibly labelled as an exception. E18's nine Karaj quarantined punches resolved after mapping. Readback showed 43 Restaurant punches resolved and three active cross-reader pairs, with Restaurant IN → Karaj OUT on Jul 2, 12 and 29. | [data/s3-e4-cross-reader.json](data/s3-e4-cross-reader.json), [data/action-smoke-e4-map-scope.json](data/action-smoke-e4-map-scope.json), [sql/1791319767730-s3-e4-quarantine-before.txt](sql/1791319767730-s3-e4-quarantine-before.txt), [sql/1791320144242-s3-e4-active-cross-reader-pairs-readback.txt](sql/1791320144242-s3-e4-active-cross-reader-pairs-readback.txt) |
| S4 E-3 first-day rate correction | **PASS** | HR corrected E40's daily rate effective Jul 1 with a reason. The same single contract row remained, no extra contract day was created, and readback found one audit event. Rate changed from 1,131.0000 to 36.4839 per day. | [data/s4-e3-rate-baseline.json](data/s4-e3-rate-baseline.json), [data/s4-e3-rate-correction.json](data/s4-e3-rate-correction.json), [sql/1791319213940-s4-e3-contract-audit.txt](sql/1791319213940-s4-e3-contract-audit.txt), [screenshots/s4-e3-rate-correction.png](screenshots/s4-e3-rate-correction.png) |
| S5 E-9 opening balance | **PASS** | Payroll posted the older E40 batch (201), then replayed it (201). Readback stayed at one plan and one advance, nine installments, one plan audit and one batch audit; the as-of date remained 2026-07-01. | [data/s5-opening-balance.json](data/s5-opening-balance.json), [data/action-smoke-e9-read.json](data/action-smoke-e9-read.json), [snapshots/tajwal_qa_pfr_b_after_s5.json](snapshots/tajwal_qa_pfr_b_after_s5.json) |
| S6 freeze → P-12 → P-10 → P-11 | **BLOCKED(env)** | The latest July run was sequence 4. P-12 showed settlement unavailable pending freeze; P-11 showed proposal disabled pending P-2/P-12 prerequisites. Payroll's P-2 freeze attempt with a reason was refused with 409 `BlockingItems`: 29 days had `changed_after_approval` status. The seeded approval basis prevented the freeze, so settlement, file generation, proposal/approval, month closure and frozen-run comparison were not reached. The required client-final T-2 write probe passed: PM write returned 409 `DailySheetImmutable` on E18 Jul 16. | [data/s6-preflight.json](data/s6-preflight.json), [data/s6-freeze-refusal.json](data/s6-freeze-refusal.json), [data/action-smoke-p12-readiness.json](data/action-smoke-p12-readiness.json), [data/action-smoke-t2-immutable.json](data/action-smoke-t2-immutable.json), [snapshots/tajwal_qa_pfr_b_after_s6.json](snapshots/tajwal_qa_pfr_b_after_s6.json) |
| S7 leave guard | **PASS** | A-7 refused a paid leave type with an empty tier schedule (422). P-5 refused approval of the incomplete SICK request and linked to A-7. The explicit 0.00% ANNUAL schedule approved for E40, and the approved request had no cancel control. | [data/s7-a7-empty-schedule.json](data/s7-a7-empty-schedule.json), [data/s7-final-guards.json](data/s7-final-guards.json), [data/s7-zero-tier-approval.json](data/s7-zero-tier-approval.json), [data/s7-ui-state.json](data/s7-ui-state.json), [snapshots/tajwal_qa_pfr_a_after_s7.json](snapshots/tajwal_qa_pfr_a_after_s7.json) |
| S8 no-rounding default | **BLOCKED(env; S1 dependency)** | For E18 Jul 2/12/29, active punch pairs totalled 29.7000 exact hours (11.7833 + 5.5000 + 12.4167), +29.7 hours of raw paired duration compared with Run 01's zero active pairs. T-2 and T-4 both had no attendance record, no segments and null hours on all three unlocked days; T-2 displayed a roster suggestion. The payable-hours rounding behavior therefore could not be compared. | [data/s8-hours-readback.json](data/s8-hours-readback.json), [data/action-smoke-t2-grid-cell.json](data/action-smoke-t2-grid-cell.json), [sql/1791354212354-s8-exact-punch-hours.txt](sql/1791354212354-s8-exact-punch-hours.txt) |

## Product defects

1. **S1 — T-6/T-7 cannot safely resolve the E18 pairing blocker (High).** Repro: as preparer U-121, open T-2 Jul 2 and follow the E18 unpaired-punch blocker; as PM U-140, inspect the linked T-6/T-7 rows. Expected: the resolver offers the valid cross-reader pair repair, clears the blocker and permits the sheet chain to continue. Actual: T-6 exposed two punch events but zero pair candidates; T-7 kept the item open and showed only “discard”, although its API listed `paired` and `discarded` as admissible. T-2 remained not ready; direct sign correctly returned 409. Impact: the targeted attendance days cannot progress to C-1/payroll.
2. **S7 setup — A-7 cannot create a leave type and then configure its first tier (Medium).** Repro: as HR U-133, open A-7's new-type flow and submit the explicit 0% unpaid type before any tier exists. Expected: the flow allows an initial tier to be entered or saved so a valid zero-rate type can be configured. Actual: the modal submits an empty tier list and the API returns 422 `ValidationFailed` directing the user back to A-7; there is no tier editor before the first save. The requested guard behaviors still passed using the existing explicit 0% schedule.

No product code or application test IDs were changed in this QA lane.

## Shared actions and smoke results

New reusable action modules: `a7.ts`, `e9.ts`, `p5.ts`. Added `t2.readDailySheetGridCell`, `t2.assertDailySheetImmutable`, `p12.readRunReadiness`, and `t7.readResolutionControls`; expanded T-2 readiness/link/sign-refusal coverage. Changed `t16.readInbox` to exclude the DataTable empty-state placeholder; changed T-7 pairing resolution to fail closed when the UI does not offer that operation; expanded E-4 mapping-scope inspection; adjusted the shared UI wait helper. The E-9 and T-16 probes now consume shared actions; duplicate UI probes were removed. Updated action exports, smoke token routing and the `tools/e2e/ACTIONS.md` catalogue. No `data-testid` additions were needed.

| Smoke token | Result |
|---|---|
| `a7-read` (DB A) | PASS |
| `e4-map-scope` (DB A) | PASS |
| `e9-read` (DB B), `e9-read-db-a` (DB A) | PASS |
| `p5-read` (DB A) | PASS |
| `p12-readiness` (DB B) | PASS |
| `t2-readiness-links` (DB A) | PASS |
| `t2-grid-cell` (DB A) | PASS |
| `t2-immutable` (DB B) | PASS |
| `t16-inbox-read` (DB A) | PASS |
| `t7-paired-fails-closed` (DB A) | PASS |

`pnpm -C tools/e2e typecheck` passed after the action changes. The GitNexus impact CLI was unavailable because `.gitnexus/run.cjs` is missing in this worktree. Text searches were used instead; `readDailySheet` callers were found in `smoke-attendance.ts`, `smoke-admin-roster.ts`, `smoke-approval-routing.ts`, and `smoke.ts`; `openItem` callers were found in `smoke-fix-retest.ts` and `smoke-attendance.ts`; `settle` callers were found in `smoke.ts`. Run-folder scripts now contain zero direct Playwright selector calls. No shared action change was committed.

## Metrics (§5)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots / traces / data) | Cases | Commands/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| Phosphate fix retest, S1–S8 | Interactive; shared actions; continuation after interruption | gpt-6-luna/max* | unavailable | 933 | 156 | 27 files (24 recorded created, 14 edited; +0 SQL) | 0 | 33 actions used; 12 shared-action files touched | 6 / 0 / 23 | 8 | 117 | 1 product failure (S1), 3 environment-blocked cases (S2/S6/S8; S8 depends on S1), 2 product defects including the A-7 setup defect |

Raw metrics and source-segment details are in [data/lane-metrics.json](data/lane-metrics.json). The model comes from the completed initial segment; the resumed segment has an `events.jsonl` but no matching `result.json`, so its model/effort and combined wall time are unavailable. The 155 non-zero command events are tool-level counts, not scenario failures; scenario classes are assigned in the results table. There were zero direct selector calls in the remaining run scripts after the shared-action refactor. The metrics artifact uses both `lanes-pf/qa` event segments and records these limits. *Initial segment model only.

## R2 — fixed-build retest (2026-10-07)

Build under test: 856c5c9a234779cbc2426bc833e1d1c2abe7642d (worktree branch issues/pf-qa). Fresh clones tajwal_qa_pfr2_a and tajwal_qa_pfr2_b came from the specified pre-branch snapshots and were migrated with each clone URL explicitly selected. No source snapshots or earlier pfr clones were changed or dropped. Snapshot references: [A after migration](snapshots/tajwal_qa_pfr2_a_after_migration.json), [B after migration](snapshots/tajwal_qa_pfr2_b_after_migration.json), [B after freeze](snapshots/tajwal_qa_pfr2_b_after_freeze.json), [B after P-10](snapshots/tajwal_qa_pfr2_b_after_p10_file.json), [B after S6](snapshots/tajwal_qa_pfr2_b_after_s6.json), [A after S1/S2 attempts](snapshots/tajwal_qa_pfr2_a_after_s1_s2.json). API/app were stopped after the run; ports 3520 and 4693 were clear.

| Scenario | Verdict / class | R2 result | Evidence |
|---|---|---|---|
| S3 E-4 mapping (S8 setup) | **PASS** | HR U-133 used the default site-wide scope; device-only scope was explicit. E18 Karaj resolved 9/9 punches (0 quarantined), Restaurant resolved 43/43, and Jul 2/12/29 each formed one cross-reader pair. | [data/s3-r2-e4-readback.json](data/s3-r2-e4-readback.json) |
| S8 no-rounding default | **PASS** | T-2 and T-4 have one unlocked attendance record for E18 Jul 2/12/29. Stored payable seconds exactly equal raw pair seconds: 42,420; 19,800; 44,700. UI hours show one decimal (11.8, 5.5, 12.4); stored seconds preserve exact durations, with no quarter-hour rounding. Mapped raw duration is +29.7 h against Run 01's zero active paired hours. | [data/s8-r2-hours-readback.json](data/s8-r2-hours-readback.json) |
| S1 T-2 readiness gate | **FAIL(product)** | Jul 2 readiness listed five employee/day/problem blockers with links; sign was disabled with a reason and direct sign returned 409 DailySheetNotReady. A-17 authorization cleared four OT items. T-6 replacement left an active 10-hour pair, but T-6 still displayed the superseded 22.3-hour pair; repeating its visible replacement returned 409 ValidationFailed. T-2 still had one over-20-hour blocker, so sign and the C-1 chain were unreachable. Payroll-safe final state was not achieved. | [data/s1-r2-readiness.json](data/s1-r2-readiness.json), [data/s1-r2-jul2-resolution.json](data/s1-r2-jul2-resolution.json), [data/s1-r2-a17-setup.json](data/s1-r2-a17-setup.json), [data/s1-r2-stale-t6-repro.json](data/s1-r2-stale-t6-repro.json), [data/s1-r2-t7-kinds.json](data/s1-r2-t7-kinds.json) |
| S2 returned-sheet edit/resubmit/final lock | **BLOCKED(env/setup; S1 product dependency)** | On the fresh A clone, the full Jul 1–31 readiness scan found no signable day; T-16 had zero returned and zero pending rows. A returned state could not be created through the UI chain, so cell edit/resubmit and post-C-1 direct-write refusal were not reached. | [data/s2-r2-ready-day-scan.json](data/s2-r2-ready-day-scan.json), [data/s2-r2-inbox.json](data/s2-r2-inbox.json) |
| S6 freeze → P-12 → P-10 → P-11 | **PASS** | On B, P-11 propose/approve and P-12 settlement were disabled before P-2 freeze. Payroll froze the latest July run (sequence 4) with a reason; P-12 processed 11 instructions; P-10 saved synthetic QA cash-channel data for 11 rows and generated the file (201); U-104 proposed and U-140 approved, closing the month. Frozen-run sequence/version/status/start time were unchanged. T-2 write to client-final E18 Jul 16 returned 409 DailySheetImmutable. | [data/s6-r2-preflight.json](data/s6-r2-preflight.json), [data/s6-r2-freeze.json](data/s6-r2-freeze.json), [data/s6-r2-settlement.json](data/s6-r2-settlement.json), [data/s6-r2-p10-file.json](data/s6-r2-p10-file.json), [data/s6-r2-p11-close.json](data/s6-r2-p11-close.json) |

### R2 product defect

**T-6 leaves a superseded pair visible and the T-2 readiness blocker cannot be cleared (High).** As PM U-140 on fresh A, follow the Jul 2 over-20 blocker to T-6. Expected: after replacing the automatic span, the current 10-hour pair is shown and the blocker clears, or an available T-7 decision closes the review item. Actual: the screen/API continued to show the 80,280-second superseded pair while a read-only database join showed its 36,000-second active replacement; the visible replacement POST returned 409 ValidationFailed (already superseded), no E04 Jul 2 over-20 row appeared in the T-7 queue, and T-2 remained blocked. This prevents signing and carrying the sheet through C-1/payroll.

### R2 actions, build and metrics

- Added reusable t6.replaceExistingPair to [tools/e2e/actions/t6.ts](/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/actions/t6.ts) and its catalogue row to [tools/e2e/ACTIONS.md](/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-pf-qa/tools/e2e/ACTIONS.md). It was exercised through T-6; the initial correction was accepted, and the later duplicate attempt reproduced the product 409. Existing T-2, T-4, T-6, T-7, A-17, A-21, E-4, P-2, P-10, P-11, P-12, and T-16 actions were reused. pnpm -C tools/e2e typecheck passed. No app data-testid was added. Full action list and metrics: [data/r2-lane-metrics.json](data/r2-lane-metrics.json).
- pnpm -C app build passed. Standard pnpm -C api build stopped on two existing TS6059 rootDir errors for api/db/seed/ids.ts and api/db/seed/p1/keys.ts. API dist was rebuilt with SWC transpilation (type check disabled for that build), and those two seed dependencies were compiled to their expected dist paths. The API booted against each guarded clone.
- R2 metrics (gpt-6-luna/high, instructed; wall unavailable): 191 shell commands, 40 non-zero command events, 20 script reruns, 21 run scripts, 0 executed SQL scripts, 0 selector calls in run scripts, 29 shared actions used, 17 R2 data/checkpoint artifacts, 4 business cases, 48 commands/case. Non-zero command events include retries and diagnostics; they are not 40 scenario failures. Raw metrics are in data/r2-lane-metrics.json and row K in qa/QA-PERFORMANCE-BENCHMARK.md.
- R2 did not retest S4/S5/S7 per instruction; their R1 rows remain above.


## R3 — retest e1b6d028, 2026-10-07

Build under test: `e1b6d02813ef6aceb18c6eb7553f782fa4c6a8e4`. Fresh DB A `tajwal_qa_pfr3_a` was cloned from `tajwal_qa_pfr2_a_after_s3_s8_s1_scan`, migrated with the clone URL set (182 migrations, up to date), and snapshotted after migration and after R3. The source snapshot and all prior `pfr_*` DBs were left untouched. App build passed. Plain `pnpm -C api build` reproduced TS6059 for `api/db/seed/ids.ts` and `api/db/seed/p1/keys.ts`; the API dist was rebuilt using SWC with type checking disabled plus the two seed outputs, and booted against the guarded clone. API and app were stopped; ports 3520 and 4693 were verified clear. Build/DB evidence: [data/r3-build.json](data/r3-build.json), [data/r3-database-clone.json](data/r3-database-clone.json), [snapshots/tajwal_qa_pfr3_a_after_r3.json](snapshots/tajwal_qa_pfr3_a_after_r3.json).

| Scenario | Verdict / class | Result | Evidence |
|---|---|---|---|
| S1 T-2 readiness gate and approval chain | **FAIL(setup; corrected in R4)** | Jul 2 reached the client station, but seeded U-171 has no `external_user_link`; C-1 resolves the client through that link. The empty C-1 state was not a product defect. R4 provisioned linked representative U-171b and completed client-final approval. | [data/s1-r3-readiness.json](data/s1-r3-readiness.json), [data/s1-r3-jul2-resolution.json](data/s1-r3-jul2-resolution.json), [data/s1-r3-approval-chain.json](data/s1-r3-approval-chain.json), [data/s1-r3-c1-followup.json](data/s1-r3-c1-followup.json), [data/r4-a18-invite-activation.json](data/r4-a18-invite-activation.json), [data/r4-s1-c1-approve.json](data/r4-s1-c1-approve.json) |
| S2 returned-sheet edit/resubmit and post-final lock | **FAIL(setup; corrected in R4 follow-up)** | R3 did not have a linked PHOSPHATE client representative, so C-1 return/final routing could not be exercised. R4 established client-final for S1 and passed both T-2 and manual-attendance immutable-write probes on that final cell, but did not complete a separate S2 return/edit/resubmit cycle. | [data/s1-r3-approval-chain.json](data/s1-r3-approval-chain.json), [data/s1-r3-c1-followup.json](data/s1-r3-c1-followup.json), [data/s2-r3-reviewer-inbox.json](data/s2-r3-reviewer-inbox.json), [data/s2-r3-final-guards.json](data/s2-r3-final-guards.json), [data/r4-s2-outcome.json](data/r4-s2-outcome.json) |

### R3 setup finding (reclassified in R4)

**Seeded U-171 lacked the required external client link.** C-1 derives the client from `external_user_link`; the active seeded account had no link even though it had PHOSPHATE data scope. The missing link explains the empty C-1 portal. This was setup, not a product defect; R4 created and activated U-171b through A-18.

PD-708 itself retested successfully at the readiness boundary: after T-6 replacement, the active pair was 36,000 seconds, OT blockers cleared, and Jul 2 readiness no longer contained `over_20h_span`. Direct sign remained correctly refused while not ready.

### R3 actions and metrics

No shared action or app testid was added or changed in R3. Existing `t2`, `t6`, `t7`, `a17`, `a21`, `t16`, and `c1` business actions were reused; R3 scripts contain no direct selector calls. The earlier R2 addition `t6.replaceExistingPair` remains listed in the R2 section. R3 metrics: gpt-6-luna/high (instructed); wall time unavailable; 81 recorded shell commands, 16 non-zero command events, five script reruns, seven R3 run scripts, zero SQL files, 18 shared action calls referenced by R3 scripts, 10 R3 data JSON artifacts plus two snapshot JSON files, two business cases, 41 commands per case. Non-zero events include setup and diagnostic retries, not 16 scenario failures. Lane event artifact counts are cumulative because R1–R3 share this run folder; R3-specific counts are separated in [data/r3-lane-metrics.json](data/r3-lane-metrics.json). Benchmark row L records this retest.

## R4 — client link setup, S1 final approval, S2 follow-up (2026-10-07)

Build under test: `e1b6d02813ef6aceb18c6eb7553f782fa4c6a8e4`. Continued on `tajwal_qa_pfr3_a` and recorded the requested pre-R4 snapshot at `snapshots/tajwal_qa_pfr3_a_before_r4.json`. No product source was changed.

R3 correction: the empty C-1 state was setup, not a product defect. Seeded U-171 has no `external_user_link`, so C-1 could not resolve its PHOSPHATE client. An administrator used A-18 to invite and activate linked representative U-171b with PHOSPHATE scope; the activation readback is in [data/r4-a18-invite-activation.json](data/r4-a18-invite-activation.json).

| Scenario | Verdict / class | Outcome and evidence |
|---|---|---|
| S1 — Jul 2 C-1 final approval | PASS | U-171b saw one approvable Jul 2 sheet in C-1 and approved it; T-2 showed the sheet locked. [data/r4-s1-c1-approve.json](data/r4-s1-c1-approve.json) |
| S2 — returned edit, resubmit, final lock | FAIL(harness) | No other Jul 1–31 day was ready at scan time. Jul 29 was selected; the return/edit chain did not start because the shared T-2 out-of-roster action did not complete through its UI route. The alias lookup initially missed the displayed worker row; retrying with the displayed value found the control, but Playwright timed out because page content intercepted the click. One linked OT item was also not visible in the default T-7 queue read. The return/edit journey was not established. Post-final probes passed on the S1 Jul 2 final cell: T-2 segment write and manual-attendance write each returned 409 `DailySheetImmutable`; these do not substitute for S2 completion. [data/r4-s2-outcome.json](data/r4-s2-outcome.json), [data/action-smoke-t2-immutable.json](data/action-smoke-t2-immutable.json), [data/action-smoke-t2-manual-immutable.json](data/action-smoke-t2-manual-immutable.json) |

R4 action changes in `tools/e2e/actions/` and `tools/e2e/ACTIONS.md`:

- Added `a18.inviteClientRepresentative` and an A-18 invite/activation/link/scope smoke. Smoke passed.
- Added `t2.assertManualAttendanceImmutable` and the `t2-manual-immutable` smoke. It passed with 409 `DailySheetImmutable`.
- Extended `t2.readDailySheetGridCell` readback with segment clocks for returned-cell edits.
- Extended `t2-immutable` smoke date candidates to include Jul 2; it passed with 409 `DailySheetImmutable`.
- No app `data-testid` was added. `pnpm -C tools/e2e typecheck` passed. No product defect was confirmed in R4.

### R4 metrics

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Commands/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| Phosphate R4: S1 C-1 approval; S2 return/edit/final guards | targeted retest; shared actions; interactive | gpt-6-luna / high (instructed) | unavailable (no relay `result.json`) | 90 | 21 | 7 files (+0 SQL) | 0 | 14 counted by metrics; A-18 and T-2 guard actions also exercised | 0 retained / 0 traces / 7 R4 JSON | 2 | 45 | S1 pass; S2 harness failure; 0 product defects |

R4 counts use `out-r4/events.jsonl`; non-zero command events include diagnostics and retries and are not scenario failures. Wall/model telemetry is unavailable because the relay has no `result.json`. R4 outcome evidence is the linked alias-only JSON above. Temporary screenshots with employee details used for diagnosis were removed from the run folder.
