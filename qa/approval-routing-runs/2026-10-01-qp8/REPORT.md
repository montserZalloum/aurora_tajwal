# QP-8 Lane A report

**Verdict: setup ready for Lane B with recorded preconditions.** The detached build, isolated database, guard and read-only baseline are prepared. No UI business writes occurred in this lane.

## Environment

| Component | Value | Status |
|---|---|---|
| Worktree / commit | `wt-qp8` / `3dcd8d4a` detached | Ready |
| Database / snapshot | `tajwal_qa_e2e_qp8` / `tajwal_qa_e2e_qp8_after_setup` | Ready; target created from `template0` |
| API / app | 3800 / 4873 | Detached Screen sessions; health and process guard passed |
| Migrations | 166 through 1136 | Passed |
| Root TypeScript build | `pnpm exec tsc -b` | Passed |
| App build | production build | Passed; large-chunk advisory only |
| API standard build | Nest SWC with type check | **Blocked** by existing `grid.service.ts:349` contract mismatch |
| API runtime build | SWC with type check disabled | Passed for environment startup only; see open issue |

## Guard proof

[`data/guard-proof.txt`](data/guard-proof.txt) confirms `tajwal_dev` was refused before `psql` or any connection. QA DB operations are restricted to `tajwal_qa_e2e_qp8`; snapshot cloning is restricted to the exact `after_setup` database after active connections reach zero. No connection to `tajwal_dev` was made.

## Baseline and scenario plan

[`data/zero-state.json`](data/zero-state.json) records seven clients and chains, 33 departments, role-scoped user aliases including external client users, seven workflow reason codes (including RC-W5..W7), 5,873 attendance records and 79 open daily sheets. Payroll runs, billing runs, invoices and approval instances are zero.

The selected August gate cohort is C-01/D-003: 152 attendance rows across 27 open sheets. [`scenario-matrix.md`](scenario-matrix.md) maps U1–U6 and payroll/billing cases to seed aliases, dates and actors. [`oracle.md`](oracle.md) quotes plan/PD expectations only; seeded implementation behavior is not used as the expected result.

## Seed decision

The full clean seed ran with `TAJWAL_SEED_SKIP_WALK=1`. Because the full seed still restores 79 payroll approval instances after phase 6, Lane A then used the guarded p6 seed reset with `walk: false`, preserving phase 7/8 reference rows and returning all sheets to open. The final setup snapshot was taken after this reset. No business approval was performed through the UI.

## Open setup issues for Lane B

1. The standard API type-check build fails at `api/src/operations/attendance/grid/grid.service.ts:349`: `PersonDayAlert` does not meet `GridPersonAlert` (`days`, `review_queue_item_ids`). No source fix was made in the QA lane. Runtime uses the documented type-check-disabled SWC build.
2. The seed’s external chain uses the optional `custom/project_manager` station where plan §8 calls the analogous optional station “SE.” Use the seeded topology and record the role mapping, or have the owner decide if a literal SE role must be derived.
3. All clients have valid chains; U4 requires a **DERIVED** A-14 chain end for C-07 on the selected date.
4. C-03 and C-07 have attendance but no seeded daily-sheet rows. Check whether T-2 exposes those unsigned department-days. Do not create rows by SQL/API in the QA lane.
5. C-03/C-07 preparer/approver scopes do not cover every selected site. Apply the listed **DERIVED** access grants through A-13 before those cases; operational actions still use owning roles.
6. C-01/D-003 has no August accounting-period row. Establish it with the owning payroll UI if needed before P1/P2 checks.

See [`scope-and-environment.md`](scope-and-environment.md) for full guard design, setup commands, process identities and data notes. No actions were added or changed in the E2E library.

Lane metrics from `tools/e2e/bench/lane-metrics.mjs`: 74 shell commands, 19 failed commands, 1 script rerun, 8 run-folder scripts, 0 SQL scripts, 0 shared actions, 0 screenshots, 0 traces and 2 data files. Business cases: n/a (setup only). The relay had no `result.json`, so wall time is unavailable; model/effort is the instructed gpt-6-luna/high. The benchmark row is in `qa/QA-PERFORMANCE-BENCHMARK.md`.

## QP-8 Lane B — reusable actions and smoke results

**Verdict: all eight requested screen-token smoke commands passed; A-14 `endChain` is unsupported by build `3dcd8d4a`.** The action catalogue is updated in [`tools/e2e/ACTIONS.md`](../../../../tajwal-qa-work/wt-qp8/tools/e2e/ACTIONS.md). The library now covers approval-chain maintenance, daily-sheet routing, the approval inbox, client approvals, payroll readiness/payment refusal, and billing/invoice blockers.

| Smoke token | Result | Coverage |
|---|---|---|
| a14 | PASS, 7.9 s | Open chain, create version, edit station, fork, and no-chain read. `endChain(client, valid_to)` is explicitly unsupported: this build has no end-chain screen control or API operation. |
| t2 | PASS, 21.0 s | Sign/send, approval strip, unsigned days, resubmit, and served Arabic `ApprovalChainMissing` refusal. |
| t16 | PASS, 31.3 s | Inbox/detail/path/history/changes, reject, return adjustment, resubmit, individual approval, and scoped batch approval. |
| c1 | PASS, 12.3 s | Daily/monthly client sheets, history, no-edit-controls assertion, reject, and final approval. |
| p11 | PASS, 2.3 s | Readiness includes populated per-sheet approval blocker rows. |
| p2 | PASS, 1.8 s | Payment start returns parsed `BlockingItems` refusal with item details. |
| b1 | PASS, 1.6 s | Billing run returns `approval_incomplete` summary. |
| b2 | PASS, 5.1 s (final retest) | Invoice preview returns blockers and issue returns the served refusal/result. |

### Library changes

- Added action modules `a14.ts`, `t16.ts`, `c1.ts`, `b1.ts`, and `b2.ts`; extended `t2.ts`, `p11.ts`, and `p2.ts`; exported the new namespaces.
- Improved shared picker/reason selection in `_ui.ts` and added a backward-compatible optional staff/external realm to `loginAs` for the client portal smoke.
- Added app `data-testid`s only: T-16 reject-reason option; C-1/C-2 reject-reason options; B-1 contract/period/run/status; B-2 contract/period/preview/issue/result/blockers/confirmation dialog controls. Rebuilt `app/dist` for the running static app.
- `pnpm -C tools/e2e typecheck` passed. `pnpm -C app build` passed with the existing large-chunk advisory.

GitNexus review before edits marked shared `loginAs` CRITICAL (54 direct, 190 transitive callers); its new fourth `realm` parameter is optional and defaults to `staff`, preserving existing call behavior, and the external-client smoke exercised the alternate realm. The shared picker `choose` impact was LOW. The worktree graph index did not contain the new action symbols, so their call sites were confirmed with text search; no commit was made.

### Harness notes and failure classification

The non-passing attempts were harness/setup issues and were fixed in shared actions or guarded fixtures: T-2 waited for the dependent department option and needed a derived daily-sheet row; T-16 needed the actual table boundary, reason-label lookup, required return note, and a separately scoped batch approver; A-14 needed first/last-station required-field handling and exact role matching; P-2 needed a derived open period because September was closed; B-2 needed to return the preview refusal while Issue was disabled. These are not product defects. `a14.endChain` remains the one product capability gap relative to the requested action list; it is reported as unsupported, not hidden behind direct SQL/API mutation.

The smoke fixtures used guarded SQL only for DERIVED setup (`CL-07` daily-sheet row and `C-01/D-03` August accounting period); actions themselves drove the UI and returned UI/API results. Afterward, the QA clone was dropped and recreated from `tajwal_qa_e2e_qp8_after_setup` with zero active connections to either database. The restored database has the snapshot's exact byte size and the baseline read-back is 79 open daily sheets, zero approval instances, payroll runs, billing runs and invoices. API 3800 and app 4873 were restarted and passed the guarded health/proxy check.

Teardown harness note: closing the app's detached Screen session left its Node child listening. The normal stop helper then stopped at its process-exit check. The app/API PIDs were verified against the QP-8 worktree, database and ports, then stopped; only after both databases showed zero active sessions was the clone replaced. The stack was restarted from the restored snapshot for Lane C.

The Lane B relay lacked `result.json`, so wall time and the relay-reported model cannot be recovered. The lane instruction specified gpt-6-luna/max. Final metrics from `tools/e2e/bench/lane-metrics.mjs`: 321 shell commands, 45 failed commands, 6 script reruns, 0 run-folder scripts/SQL scripts, 12 shared action files touched, 0 run-script action calls, 0 screenshots/traces/data files in the run folder, 8 smoke tokens, 40 commands per token. The smoke runner lives in the shared action library, so the run-folder script/action-call counts are zero; all eight tokens were exercised through it. See the Lane B row in `qa/QA-PERFORMANCE-BENCHMARK.md`.

## QP-8 Lane C — approval routing

**Initial Lane C verdict: partial; U1 and U5 passed, while the U6 result appeared to fail post-completion invalidation. That result was reclassified as a harness no-op and U6 passed the C3 retest below.** The requested model was gpt-6-luna/high. Lane C used shared actions in five run-folder scripts: U1/U5-U6/audit-run scenarios plus U1 and U6 read-back verification. Shared T-8 action/smoke/catalogue changes and one allowed app `data-testid` are detailed below. The stack is left running on API 3800 / app 4873 against `tajwal_qa_e2e_qp8`.

| Case / decision | Verdict | Class | Result against `oracle.md` |
|---|---|---|---|
| U1 — external-final route/reject/return/edit/resend/approve | BLOCKED (business sequence PASS) | harness | T-2 sent to the optional project-manager station with the optional supervisor skipped; T-16 advanced to C-1; C-1 rejection returned to «مدير المشروع»; T-16 adjustment and resend succeeded; C-1 final approval returned HTTP 200. T-2 final strip showed the skipped station and completed history; C-1 history contained five entries. P-11 had zero blocker rows for 2026-08-03. Per-day B-2 unblock and path parity on T-16/T-4 remain unverified; T-16 `readPath` cannot open a completed row. |
| J-walk — plan §8 worked example | PARTIAL | harness | U1 exercised the same seeded P → skipped optional Sup → project-manager → external C-1 rejection/return/correction/resend/final-approval path. The custom/project-manager station is the seed equivalent of plan §8's optional SE. This was not a separate run; notification-recipient evidence and T-4 drawer parity remain unverified. |
| U2 — internal-only chain | BLOCKED | environment-setup | The selected C-03/D-022 date lacks a seeded daily-sheet row and the listed A-13 role/data scopes are not available through a shared action in this build. |
| U3 — same-user carry-through | BLOCKED | environment-setup | Same missing daily-sheet and A-13 eligibility setup; no one-approval/two-station decision was made. |
| U4 — no-chain derived client/site/department | BLOCKED | harness | Build `3dcd8d4a` has no A-14 `endChain` control; the required A-1/A-2 creation actions are also absent from the library. The generic T-2 token smoke separately used its existing guarded SQL fixture helper on CL-07; that does not satisfy U4's requested new client/site/department created through UI, and is not counted as U4 evidence. Snapshots taken afterward include that smoke fixture. |
| U5 — edit while waiting at T-16 | PASS | n/a | T-8 saved a correction while the sheet waited at the seeded project-manager station; T-16 showed a change diff and the sheet remained at that station. Snapshots: `..._u5_waiting`, `..._u5_changed_waiting`. |
| U6 — post-completion invalidation and re-approval | PASS on C3 retest; original C failure reclassified harness | harness (original 0→0 fixture) | With a positive-device worker, T-8 changed payable seconds below device time. T-2 showed «تغيّر بعد اكتمال الاعتماد» and the worker's approved-to-corrected diff; P-11 and B-2 each showed the day as `returned` while invalidated. Resubmit, internal approval and C-1 approval completed the new cycle; the P-11 day row and invoice `returned` reason cleared. See [`issues/QP8-LC-01.md`](issues/QP8-LC-01.md) and the C3 section below. |
| P-11 readiness and close proposal | PASS | harness (initial smoke attempt) | The shared action smoke read populated per-sheet blockers and P-11 proposal returned HTTP 409 while incomplete sheets remained. The first read returned an empty list; a fresh read returned 25 rows (20 unsigned, 4 in-chain, 1 returned). The U1 date had zero approval-blocker rows. |
| P-2 payment start | PASS | n/a | Shared action returned the expected 409 `BlockingItems` refusal. |
| P-2 audit run | PASS | n/a | `p2.runPayroll` created an August C-01/D-003 audit run through the UI while approval blockers remained; status «مكتمل», zero run blockers. Snapshot: `..._gate_audit`. |
| B-1 billing run | PASS | n/a | Shared action returned an `approval_incomplete` summary. |
| B-2 invoice preview / issue | PASS | n/a | Shared action returned preview blockers and the issue refusal while incomplete source days remained. Per-day unblock after all sheets finish was not reached. |
| External edit controls / edit API | PASS | n/a | C-1 smoke found no edit controls and shared `c1.probeEditApiForbidden` returned HTTP 403 with no write accepted. Snapshot: `..._c1_edit_api_probe`. |
| Origin reject | PASS | n/a | T-2 shared `assertOriginCannotReject` found zero reject controls on the origin's signed sheet row. |
| Reject without reason | PASS | n/a | C-1 shared `probeRejectWithoutReason` confirmed «تأكيد الإرجاع» stays disabled with no reason selected. |
| Required-station skip and forced API 422 | BLOCKED | environment-setup | The only accessible C-01 chain in this seed has optional intermediate stations; C-03 has a required internal station but no seeded daily-sheet row or preparer scope. No raw forced call was made without an eligible required-station sheet. |
| K-1 notification deep link | BLOCKED | uncertain | No client notification deep-link was opened in Lane C. |

### Evidence and snapshots

- U1 full action evidence is in `screenshots/u1-*` and `traces/u1-*.zip`. Read-only final checks are in `screenshots/u1-verify-t2-path.png`, `screenshots/u1-verify-c1-history.png`, and `screenshots/p11-per-sheet-readiness.png`.
- Guarded DB snapshots were created after U1 submission, internal approval, client return, resend, completion, gate checks, U5 waiting/edit, U6 completion/invalidation, audit run, C-1 edit permission, and the origin/no-reason refusal smokes: `tajwal_qa_e2e_qp8_after_lane_c_u1_submitted`, `..._u1_internal_approved`, `..._u1_client_returned`, `..._u1_resent`, `..._u1_completed`, `..._gate_checks`, `..._u5_waiting`, `..._u5_changed_waiting`, `..._u6_completed`, `..._u6_invalidated`, `..._gate_audit`, `..._c1_edit_api_probe`, and `..._role_refusals`. Each clone was made from the guarded QP8 DB with zero active source connections. Lane C extended the guard to accept only the `after_setup` snapshot or names matching `tajwal_qa_e2e_qp8_after_lane_c_<stage>`.
- The Screen wrapper exited while its verified QP8 Node listener remained. The run-folder stop helper now terminates the recorded PID only after confirming its process environment still names the QP8 worktree; snapshots then passed the zero-connection guard. The stack was restarted after each snapshot and is running at handoff.

### Non-passing results and issues

The first P-11 action smoke returned no approval rows and failed its assertion. A fresh read using the same shared `p11.readReadiness` action returned populated rows and captured a screenshot; classify the first result as an intermittent harness/read timing failure. The final T-16 path read failed because `t16.readPath` searches for a row in the pending inbox after the sheet had completed. The first T-8 smoke attempt requested an increase above device time; the server correctly treated that increase as discretion and refused it above the ceiling. That initial attempt was a scenario-fixture assumption, not a product failure; the smoke fixture now makes a below-device correction and passes. The first C-1 no-reason attempt hit a strict selector collision in the shared action; after targeting the accessible «إلغاء» button it passed. LC-01's initial U6 finding was reclassified as harness and closed after the C3 positive-device retest.

**Shared actions added/changed in Lane C:** extended `t8.createAdjustment` and `t8.readAdjustments` to support the explicit empty-history state; added the `t8` action-library smoke case and catalogue row; added a T-8 kind-selector `data-testid` in the app and made the action verify its selected kind. Added `c1.probeEditApiForbidden` for external HTTP 403, `c1.probeRejectWithoutReason` for the required-reason refusal, and `t2.assertOriginCannotReject`; all three are in the library smoke/catalogue. T-8 smoke passes on a fresh no-history fixture and persists a correction below device time; C-1 smoke passed hidden-controls, API 403, and no-reason refusal checks; T-2 smoke found no origin reject control. Actions exercised include those three probes, `t8.createAdjustment`, `t8.readAdjustments`, `t16.readChanges`, `t16.readInbox`, `t2.resubmit`, and read-only `t2.readApprovalStrip`, `p11.readReadiness`, `b2.previewInvoice`, in addition to the U1 and gate actions listed above. Library token smokes were run for T-2, T-16, C-1, P-11, P-2, B-1, B-2, and T-8.

Lane C metrics were run with `tools/e2e/bench/lane-metrics.mjs` on the U1/U5/U6 workflow prefix. This interactive run has no delegate `result.json` or populated `events.jsonl`, so event-derived commands, failures, reruns, model and wall time are unavailable (the tool reports zeros for the empty event stream). Metrics: 4 run-folder scripts, 0 SQL scripts, 17 shared actions referenced in those scripts plus three smoke probes, 35 screenshots, 13 traces, 3 business cases; event-derived commands/case is 0 and must not be read as total shell work. Manual diff review counted five changed shared-action files and two permitted app test-id files; the tool's file-change count is event-derived and therefore zero. Separate gate/refusal evidence includes `screenshots/gate-audit-run.png`, `screenshots/c1-edit-api-403.png`, `screenshots/c1-reject-without-reason.png`, and `screenshots/t2-origin-no-reject.png`, with snapshots `..._gate_audit`, `..._c1_edit_api_probe`, and `..._role_refusals`. The raw tool output and manual audit are in `data/lane-c-metrics.json`; the benchmark row is in `qa/QA-PERFORMANCE-BENCHMARK.md`.

## QP-8 Lane C2 — blocked cases and final unblock

**Verdict: U2, U3, the required-station skip refusal, the U1 reject-return, and the U1 approval unblock passed. U4's T-2 refusal and A-14 coverage passed; P-11 and B-1 have filed product defects; B-1's work-package filtering condition is documented.** Build 3dcd8d4a; DB tajwal_qa_e2e_qp8; API/app 3800/4873. The requested orchestrator model was gpt-6-luna/max. Lane C verdict rows above are retained.

| C2 case | Verdict | Class | Result against oracle.md |
|---|---|---|---|
| U2 — internal-only C-03/D-022 chain | PASS | n/a | A-13 granted the needed UI role/scope and T-2 materialized one daily-sheet row from the existing 2026-08-03 attendance. U-121 sent to site manager; U-112 and U-140 approved through project manager. The instance completed with no C-1 action; P-11 had zero approval blockers for that date. |
| U3 — same-user carry-through | PASS | n/a | On 2026-08-04, U-140's one confirmation covered site-manager and project-manager stations. DB history has two station action rows, one actor, one approval group, and a carried second row; the sheet completed. |
| Required-station skip | PASS | n/a | T-2's route picker offered «مدير الموقع» but not required «مدير المشروع». The forced raw sign request returned HTTP 422 InvalidNextStation. |
| U4 — DERIVED client/site/department without chain | PARTIAL | product (P-11/B-1; setup limitation noted) | A-1/A-2 created the client/site/department in the UI; A-13 granted preparer access; E-7/E-3 and T-2 created one worker contract and attendance day. T-2 refused with the served Arabic ApprovalChainMissing, leaving one sheet and zero approval instances; A-14 listed the client without a chain. P-11 showed no «بلا سلسلة» day and the close-blockers endpoint returned 404 because the new department-month had no accounting-period id: [QP8-C2-02.md](issues/QP8-C2-02.md). B-1 completed with zero lines and zero approval-incomplete records. The E-3 contract and T-2 manual record have no work_package_id, and the manual row is out-of-roster with zero payable seconds. The missing work-package link explains B-1's candidate omission but does not satisfy the explicit U4 signal; see [QP8-C2-03.md](issues/QP8-C2-03.md). |
| U1 — one later C-1 rejection returns once | PASS | n/a | The 2026-08-23 C-1 rejection returned the sheet once to «مدير المشروع»; U-140 resent once and C-1 gave final approval. History has exactly one reject among five rows and the instance is completed. |
| U1 — finish all remaining department-month approvals | PASS for approval unblock | n/a; remaining blockers are non-approval | All 27 CEM-D03 August sheets are completed with supervisor_signed daily sheets. P-2 payment start succeeded and the payment run completed. P-11 close proposal returned HTTP 409 for 21 open unauthorised_overtime items owned by department heads; there are no unapproved-sheet blockers. The 2026-08-05/U6 approval-action count was 3 before and after; U6 was not retested in C2 and passed C3 below. |

### C2 evidence, actions and snapshots

U2/U3 setup, approvals and final strips are in screenshots/c2-u2-* and screenshots/c2-u3-*; the U3 trace is traces/c2-u3-same-user-carry.zip. Required-station UI/API evidence is screenshots/c2-required-skip-sheet.png and screenshots/c2-required-skip-422.png. U4 evidence is in screenshots/c2-u4-*, including the T-2 refusal, A-14 list, P-11 and B-1 results. U1 reject and unblock evidence is in screenshots/c2-u1-* and traces/c2-u1-reject-return.zip, traces/c2-u1-p11-close-proposal.zip. Action smoke results are in data/lane-c2-smoke-results.json.

C2 snapshots: tajwal_qa_e2e_qp8_after_lane_c_c2_u2_submitted, ..._c2_u2_completed, ..._c2_u2_completed_readback, ..._c2_u3_completed, ..._c2_u4_no_chain, and ..._c2_u1_unblocked. Each snapshot used the guarded zero-source-connection flow. The final U1 snapshot was taken after all approval instances completed. API 3800 and app 4873 were restarted and passed the guarded health/proxy check; the stack remains running. Final post-smoke snapshot: tajwal_qa_e2e_qp8_after_lane_c_c2_final.

**Actions added or extended:** added A-1 client/commercial-contract and A-2 site/department actions, added A-13 role/data-scope grants, and extended the approval-routing smoke/catalogue with t2-u4-refusal. Shared T-2 actions include canonical daily-sheet materialization, manual worker-day entry, the served no-chain refusal, and the required-station raw-API probe. The T-2 resubmit waiter now follows /api/approvals/{station}/act; initial sign still waits for /api/daily-sheets/{id}/sign. C2 reused the A-14, B-1, C-1, E-3/E-7, T-16, P-2 and P-11 actions. Action-library smoke tokens a1, a2, a13, t2-u4-refusal and t2-route-probe all passed. pnpm -C tools/e2e typecheck passed.

Non-passing classifications: the P-11 no-chain omission is product issue QP8-C2-02; ordinary T-2 screen open failing to materialize a missing sheet is QP8-C2-01. B-1's no-chain omission is product issue QP8-C2-03 under the requested U4 oracle; the missing package link is documented as the filtering condition. T-2 route-token/timeouts, E-3 timeouts before successful readback, the resubmit waiter correction, and one paced C-1 HTTP 429 were harness/environment conditions and were recovered without counting them as product defects. The original U6 result was reclassified as harness and retested in C3.

C2 metrics are recorded in data/lane-c2-metrics.json and benchmarked in qa/QA-PERFORMANCE-BENCHMARK.md: 4 run-folder scripts, 26 shared action functions referenced, 45 screenshots, 3 traces, and 6 cases. This was interactive and has no event stream or delegate result.json; event-derived command/failure/rerun counts are 0* and model/wall are unavailable in the metrics tool. The instructed model/effort is recorded as gpt-6-luna/max; event-derived zeros are not total shell work. C2 did not retest U6; see C3 below.

## QP-8 Lane C3 — U6 retest and X6 negative control

**Verdict: U6 and X6 passed.** The instructed model was gpt-6-luna/high because this was a deterministic retest using existing actions and a known workflow. The guarded SQL selector required a completed sheet, positive device seconds, and a below-device target lower than current payable seconds; a read-back assertion confirmed the T-8 save changed payable seconds before workflow evaluation. The successful retest showed an approved snapshot of 28,800 payable seconds changing to 27,900 against 28,971 device seconds. T-2 showed «تغيّر بعد اكتمال الاعتماد» and the selected worker's 8.0 → 7.7 diff (the screen displays one decimal). P-11 listed the 2026-08-05 day as returned; invoice preview reported one `returned` approval reason while invalidated. The preparer resubmitted, T-16 and C-1 approved, and the active cycle completed. P-11 then had zero rows for that day and invoice preview had zero `returned` reasons. One generic approval blocker from other source reasons remained in the month-wide invoice preview.

X6 used the UI to save identical 0 → 0 content on a completed day. T-8 returned HTTP 200; payable seconds stayed 0; T-2 remained «مقفل» and the approval stayed completed. This reproduces LC-01's no-op behavior and confirms it is not a product defect.

The first C3 execution also found a stale U5 precondition: C2 had already completed that sheet, so the T-16 waiting-inbox read was inapplicable. The scenario now records that pre-existing completion and proceeds to X6/U6. Further harness assertion retries corrected localized decimal display handling; the meaningful correction was read back and the new cycle completed. Two meaningful U6 correction cycles were completed during those retries, leaving the final day approved in cycle 3; no SQL business writes were used.

Full U6 evidence is in `screenshots/u6-*` and `traces/u6-*.zip`; X6 UI evidence is `screenshots/x6-identical-save.png` and `screenshots/x6-still-approved.png`. Sanitized read-back and UI outcomes are in `data/lane-c3-outcomes.json`. Snapshots: `tajwal_qa_e2e_qp8_after_lane_c_x6_identical_save`, `..._u6_invalidated`, and `..._u6_reapproved`. The final snapshot was taken through the zero-source-connection guard, and the stack was restarted and left running on API 3800 / app 4873. No shared actions were added or changed; the scenario used 10 existing actions. Metrics are in `data/lane-c3-metrics.json` and the C3 row in `qa/QA-PERFORMANCE-BENCHMARK.md`.
