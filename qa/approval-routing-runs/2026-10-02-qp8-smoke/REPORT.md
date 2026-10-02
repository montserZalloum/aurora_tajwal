# QP-8 final pre-landing smoke

**Run date:** 2026-10-02  
**Target:** detached worktree HEAD `bb4ff889`  
**Overall (latest):** The original `bb4ff889` run found SMK-1; Delta 1 verified its fix on `3a8e3ffc`. Delta 2 on `863af4a3` passed cases A, B and D; two library-token preflights were blocked by missing CEM-D03 fixtures. See the appended Delta 2 section.

## Environment

- Tested only from `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s`, detached at `bb4ff889`.
- Installed with `pnpm install --prefer-offline`; `pnpm exec tsc -b`, the standard `pnpm -C api build`, and `pnpm -C app build` passed. No fallback API build configuration was needed.
- Cloned `tajwal_qa_e2e_qp8s` from `tajwal_qa_e2e_qp8_after_setup`; the setup baseline was 79 open sheets and 0 approval instances. Applied migrations `1112_classification_run_failure_record`, `1137_cross_phase_approval_seams`, and `1140_person_day_overlap`; final migration ledger: 169 rows through 1140.
- The copied guard refused `tajwal_dev` and `tajwal_fresh` before invoking psql or opening a connection. Evidence: `data/guard-proof.txt`. No other database was used.
- API/app ran on ports 3810/4883 in `qp8s-api` / `qp8s-app`. The stack is running at report time.
- Used the seeded C-01 / CEM-D03 sheet dated 2026-08-05 and owning preparer, internal project-manager, external client-representative, and payroll/billing roles. No super-admin was used.

## Results

| Step | Verdict / class | Result and evidence |
|---|---|---|
| 1. T-2 sign and send | PASS | Approval path entered at the internal project-manager station; optional supervisor was not stored as an actual-path step. `screenshots/step1-sign-send-strip.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_1`. |
| 2. Internal approval | PASS | Owning PM approved through T-16; the instance advanced to the client station. `screenshots/step2-internal-approval.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_2`. |
| 3. Client rejection, return, correction and resend | PASS | C-1 history and guarded readback show exactly one reject. It returned to the immediately prior PM group: active path groups went from 3 to 2, one logical step back. The old PM/client history rows were closed and a fresh PM visit appended. Corrected and resent from PM. Evidence: `screenshots/step3-client-reject-history.png`, `screenshots/step3-corrected-resend.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_3`. |
| 4. First cycle completion | **FAIL / product** | Client approval completed cycle 1, but T-2 still shows «الكشف في مسار الاعتماد» and the sheet as «مقفل», with no completed strip state. Issue [SMK-1](issues/SMK-1.md). Evidence: `screenshots/step4-completed-strip.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_4`. |
| 5. T-8 invalidation | PASS | On a worker with positive device time, the correction set payable time below both device time and the prior payable time. It invalidated cycle 1, created cycle 2 at the preparer, and showed «تغيّر بعد اكتمال الاعتماد» with the before/after diff in T-2. Evidence: `screenshots/step5-t2-changed-after-approval.png`; the single full trace is `traces/step5-completed-sheet-invalidation.zip`. Snapshot `tajwal_qa_e2e_qp8s_after_step_5`. |
| 6. Payroll block | PASS | P-2 audit materialized the open August period. P-11 showed 2026-08-05 as returned; P-2 payment start refused with `BlockingItems`. Evidence: `screenshots/step6-p11-returned-day-blocker.png`, `screenshots/step6-p2-payment-refused.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_6`. |
| 7. Billing block | PASS | B-1 showed 1,614 approval-incomplete source records. B-2 preview/issue was blocked with `InvoiceBlocked` and an `approval_chain_incomplete` returned reason. Its response groups by reason and count, without a day field; P-11 provides the day-level 2026-08-05 state. Evidence: `screenshots/step7-b1-approval-incomplete.png`, `screenshots/step7-b2-invoice-refused.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_7`. |
| 8. Re-approval and blocker clearance | **FAIL / product** | Cycle 2 completed. P-11 no longer lists 2026-08-05, and B-2 returned count is 0. B-2 still has unrelated blockers (`no_sheet=1453`, `unsigned=155`; 1,608 records total); P-11 still shows unrelated unsigned days 2026-08-15 and 2026-08-25. T-2 again showed «الكشف في مسار الاعتماد» / «مقفل» instead of complete, the same SMK-1 issue. Evidence: `screenshots/step8-cycle2-complete-strip.png`, `screenshots/step8-p11-target-day-cleared.png`, `screenshots/step8-b2-target-day-cleared.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_8`. |
| 9. Notification links | PASS | At first client arrival after step 2, the external recipient clicked the notification and reached `/portal/client-daily` with the expected department/date sheet and approve/reject available. The staff recipient link opened T-16. Evidence: `screenshots/step9-client-notification-link.png`, `screenshots/n1-staff-arrival-t16.png`. Snapshot `tajwal_qa_e2e_qp8s_after_step_9`. |

Step 9 was exercised at the first client arrival, between steps 2 and 3, so the notification was clicked while actionable.

## Issue and harness findings

- Filed [SMK-1](issues/SMK-1.md) for the completed-state presentation in T-2. The approval instance completed successfully in both cycles; only the T-2 completion presentation failed.
- Resolved harness-only mismatches during the run: the actual-path assertion now counts active groups rather than historical rows closed during return; C-1 history labels rejection as «إرجاع»; the T-2 change marker is in the change panel rather than the sheet-status badge; and date matching uses digit boundaries so 2026-08-15/25 do not match 2026-08-05. No unresolved harness or environment failures remain.
- B-2 exposes approval blockers as period-level counts and reason counts, not per-day rows. The returned reason cleared after cycle 2; the exact target date was confirmed in P-11.

## Shared actions

- The original `bb4ff889` run added `n1.followApprovalNotification` in `tools/e2e/actions/n1.ts`, exported it, and added staff-route smoke coverage and a catalogue row. It follows recipient-realm links and checks that the expected destination sheet is visible; that original run did not change app test IDs or product code.
- Fixed-build commit `b3979434` extended shared `t2.readApprovalStrip` to return the completed callout text; Delta 1 re-ran the `t2` smoke token against that behavior. The `tools/e2e/ACTIONS.md` rows now record `t2` and `n1` as verified on `3a8e3ffc`.
- `pnpm -C tools/e2e typecheck` passed. `pnpm -C tools/e2e actions:smoke -- --only n1` passed.

## Delta 1 — SMK-1 retest on 3a8e3ffc

### Environment

- Retested detached worktree HEAD `3a8e3ffc` (`bb4ff889` plus the T-2 completed-state fix and N-1 action commit); the worktree remained clean.
- `pnpm exec tsc -b` and `pnpm -C app build` passed. API code was unchanged; the run-folder scripts restart API and app as a guarded pair on ports 3810/4883.
- Reused `tajwal_qa_e2e_qp8s`; no migrations or seed changes were made for this delta. All database access ran through the QA guard.

### Results

| Check | Verdict / class | Result and evidence |
|---|---|---|
| Step 4 re-verdict — completed-state presentation | **PASS** | As Sheet Preparer, 2026-08-05 cycle 2 is `completed`; T-2 shows «اكتمل اعتماد الكشف», the ApprovalPath final «مكتمل» treatment, no «الكشف في مسار الاعتماد» callout, and «مقفل» with all six hour cells disabled. `screenshots/delta1-step4-step8-cycle2-completed-t2.png`. |
| Step 8 re-verdict — completed cycle 2 | **PASS** | Same current cycle-2 state and screenshot as step 4: the T-2 completion presentation is now correct. The P-11/B-2 blocker-clearance checks remain the original step-8 PASS and were not repeated in this UI-focused delta. |
| Fresh-cycle waiting regression — 2026-08-08 | **PASS** | Started a new cycle from the open CEM-D03 sheet; it waited at the owning project-manager station. T-2 showed the in-path callout and waiting path treatment, with the sheet locked. `screenshots/delta1-fresh-cycle-waiting-in-path-t2.png`. |
| Fresh-cycle completion — 2026-08-08 | **PASS** | Owning U-140 approved in T-16, then the external C-01 representative approved in C-1. The instance completed cycle 1; T-2 showed the completed callout/path and remained locked. `screenshots/delta1-fresh-cycle-completed-t2.png`. |
| Action smoke token `t2` | **PASS** | Guarded command `pnpm -C tools/e2e actions:smoke -- --only t2`; `PASS t2`, `SUMMARY 1/1 PASS`. |
| Action smoke token `n1` | **PASS** | Guarded command `pnpm -C tools/e2e actions:smoke -- --only n1`; `PASS n1`, `SUMMARY 1/1 PASS`. |

One initial run-script preflight stopped before any browser action because its assertion expected station kind `client`; the seeded chain reports `client_rep`. This was a **harness** mismatch, corrected in the run-folder script, and the full retest then passed. No product issue or new issue was filed in Delta 1. [SMK-1](issues/SMK-1.md) is marked fixed and verified.

No shared action code changed during Delta 1; only the action catalogue verification stamps changed.

## Snapshots

Created guarded zero-source-connection snapshots: `tajwal_qa_e2e_qp8s_after_setup`, then `tajwal_qa_e2e_qp8s_after_step_1` through `tajwal_qa_e2e_qp8s_after_step_9`, and `tajwal_qa_e2e_qp8s_after_delta1`.

## Stop command

The API and app are intentionally still running. The orchestrator can stop them with:

```sh
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke/scripts/stop-rt-stack.sh
```

## Delta 2 — closing gaps on 863af4a3

### Environment and oracle

- Tested only from `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8s`, detached at `863af4a3` (`main 52b3bdf1` plus `b3b8c126` and `dd3f16cc`). Lockfiles were unchanged, so no install was needed. `pnpm exec tsc -b`, contracts build, standard `pnpm -C api build`, and `pnpm -C app build` passed; no API build fallback was used. `pnpm -C tools/e2e typecheck` passed; no shared action code was changed.
- Recreated `tajwal_qa_e2e_qp8s` from `tajwal_qa_e2e_qp8_after_lane_c_c2_u4_no_chain`; the source had zero connections. The guarded migration run applied `1112_classification_run_failure_record`, `1137_cross_phase_approval_seams`, and `1140_person_day_overlap` (non-contiguous versions); the ledger has 169 rows through `1140`.
- `data/guard-proof.txt` proves the guard rejected `tajwal_dev` and `tajwal_fresh` before invoking `psql`. The target clone, migrations, setup/readback SQL, UI actions and snapshots used the run-folder guard. One initial read-only catalog query used the `postgres` maintenance database directly before the guard proof; it returned no matching DB names and did not connect to either prohibited DB. No `tajwal_dev` or `tajwal_fresh` connection was made.
- The no-chain fixture had no August `accounting_period`; an open August period for `QP8-C2-NC-DEPT` was inserted through the guarded runner for P-11/P-2. The source day was 2026-08-03 with one worker-day and no active client chain.
- Oracle: plan revision 4, especially §6.4 and §10 P1/P2/P9, plus PD-650/651/652/656/659. Missing-chain rows remain approval blockers; the no-chain owner is the chain administrator. T-16 is the internal inbox. No expected result was inferred from the implementation.
- Stack health passed on API 3810 and app 4883, sessions `qp8s-api` / `qp8s-app`; the stack remains running.

### Results

| Case | Verdict / class | Result and evidence |
|---|---|---|
| A. Missing-sheet day → approval | **PASS** | CL-01 / CEM-D01, 2026-08-05: guarded `before` readback was 9 attendance rows and 0 `daily_sheet` rows. U-121 opened T-2 normally; the sheet appeared with rows and sign/send enabled, `after=1`. Reopening through T-2 twice plus another screen open left exactly one sheet. Sign/send started cycle 1 at the configured first internal station «مدير الموقع»; owning U-140 saw it in T-16. `screenshots/delta2-a-materialised-open-t2.png`, `screenshots/delta2-a-signed-t2-strip.png`, `screenshots/delta2-a-first-station-t16-inbox.png`. |
| B. No-chain day in P-11 | **PASS** | As payroll accountant U-104, P-11 showed 2026-08-03, client «عميل QP8 C2 بلا سلسلة», department «قسم QP8 C2 بلا سلسلة», «بلا سلسلة اعتماد سارية» and the chain-admin guidance. U-104 had no A-14 link; chain-reader U-140 saw «إعداد سلسلة الاعتماد». Both observed `/close-blockers` responses were HTTP 200. P-2 payment start and P-11 close proposal each returned 409 `BlockingItems`; both details named `no_chain` for 2026-08-03 (`reason_counts.no_chain=1`). Delta 3 replaced the inadequate viewport-only P-11 captures with element screenshots `screenshots/delta3-b-p11-no-chain-payroll-row.png` and `screenshots/delta3-b-p11-no-chain-chain-reader-row.png`, plus full P-11 content captures `screenshots/delta3-b-p11-no-chain-payroll-full.png` and `screenshots/delta3-b-p11-no-chain-chain-reader-full.png`. Refusal screenshots remain `screenshots/delta2-b-p2-payment-refusal.png` and `screenshots/delta2-b-p11-close-proposal-refusal.png`; the earlier viewport-only P-11 screenshots are superseded. |
| C. Library smoke tokens | **PARTIAL / environment-setup** | `n1` passed (`SUMMARY 1/1 PASS`). `t2` stopped at its fixture preflight: the restored snapshot has no untouched open CEM-D03 sheet in the token's required date range; its remaining sheets are already `supervisor_signed`. `p11` reached the screen but its CEM-D03 period had no approval-blocker rows, so the token's fixture assertion stopped. These are missing token fixtures, not product failures; case A independently passed the ordinary T-2 materialisation action, and case B passed the targeted P-11 behavior. No issue filed. |
| D. One internal T-16 approval | **PASS** | U-140 approved the case A sheet at «مدير الموقع» in T-16. It advanced to the next required station, «ممثل العميل»; optional project-manager station was skipped, and the instance remained `at_station`. `screenshots/delta2-d-internal-approval-t16.png`. |

The first D runner attempt specified only the optional project-manager carry-through route. The shared route action correctly stopped before submission with a harness configuration error because another destination remained. The scenario was corrected to select the next required station and rerun successfully; the first attempt did not mutate the sheet. The expected 409s in case B appear as API non-2xx rows in `journey-log.md`; the case asserted their exact blocker payloads and treats them as the expected refusal outcome.

### Delta 3 — case B evidence correction (no product edits)

- Reopened P-11 as owning users U-104 (payroll accountant) and U-140 (chain reader), selected «قسم QP8 C2 بلا سلسلة» / 2026-08, and captured the target `TESTIDS.p11.unapprovedDay` element and the complete P-11 content panel for each actor. Row screenshots include the guidance box. The A-14 link «إعداد سلسلة الاعتماد» is absent for U-104 and visible for U-140.
- Row text for both: «1 عامل؛ العميل: عميل QP8 C2 بلا سلسلة؛ القسم: قسم QP8 C2 بلا سلسلة؛ اليوم: 03/08/2026 (2026-08-03) — بلا سلسلة اعتماد سارية؛ المالك: مسؤول سلاسل الاعتماد؛ على مسؤول سلاسل الاعتماد إعداد المسار قبل اعتماد الكشف أو بدء الرواتب.» U-140 additionally sees «إعداد سلسلة الاعتماد».
- At 1440×900 with initial `scrollY=0`, the blocker section begins at y=3061.9 px (340.2% of viewport height); its day row begins at y=3101.9 px. There are 50 period-list rows above the blocker section. The row is not visible without scrolling. The main content scroller is 706 px high within the 900 px viewport, with 3,358 px of content.
- **Product UX observation (not a functional failure):** the required no-chain blocker and guidance are present and permission-filtered correctly, but users must scroll past 50 period rows to reach them. No product code was changed. Case B remains **PASS**.
- **Harness correction:** the first runner invocation did not resolve `tsx` from the workspace root, and its first selection attempt supplied the department code where the shared P-11 action expects the displayed department label. Both were corrected in the run-folder capture script; final captures completed for both roles. No shared action or product code changed.

### Issues and actions

- No product defect was found and no new `issues/SMK-<n>.md` was filed. Existing [SMK-1](issues/SMK-1.md) remains fixed and verified from Delta 1.
- No shared action was added or changed. Actions used: `t2.materialiseDailySheetFromT2`, `t2.readDailySheet`, `t2.signAndSend`, `t2.readApprovalStrip`, `t16.readInbox`, `t16.approve`, `p11.readReadiness`, `p11.propose`, `p2.runPayroll`, and the `n1` smoke token.
- Run-folder guard scripts were extended to allow only the requested source snapshot and to drop only the exact QP8S target after a zero-connection check. The negative guard proof passed for both forbidden database names.

### Snapshots and lane metrics

- Guarded zero-source-connection snapshots: `tajwal_qa_e2e_qp8s_after_delta2_setup`, `..._after_delta2_a`, `..._after_delta2_b`, `..._after_delta2_c`, and `..._after_delta2_d`.
- `lane-metrics.mjs` for `SMOKE-d2-out` (no relay `result.json`): model/wall unavailable; 95 shell commands, 11 failed command events, 6 script reruns, 1 run script (+0 SQL), 0 selector calls, 9 actions referenced by the scenario script, 8 screenshots / 0 traces / 0 data files, 4 cases, 24 commands per case. Failures comprise setup-token preconditions and the corrected harness route attempt; 0 product defects. The benchmark row is in `qa/QA-PERFORMANCE-BENCHMARK.md` in the worktree.

At the end of Delta 2, the API and app were intentionally left running. The stack was stopped after Delta 4 below.

The Delta 2 stop command was:

```sh
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-02-qp8-smoke/scripts/stop-rt-stack.sh
```

## Delta 4 — verify P-11 top summary on a9b3e9e0

### Environment

- Tested from `wt-qp8s` at `a9b3e9e0`. `pnpm -C app build` passed. The guarded API/app pair was restarted on 3810/4883 and the health check passed; `tajwal_qa_e2e_qp8s` was unchanged. The pre-existing uncommitted `qa/QA-PERFORMANCE-BENCHMARK.md` edit was left untouched.
- Viewport was 1440×900. Both no-chain cases began at `main.scrollTop=0`; viewport captures were taken before clicking or scrolling. No product code or shared action was changed.

### Results

| Case | Verdict | Result and evidence |
|---|---|---|
| U-104 payroll summary | **PASS** | P-11 for QP8-C2-NC-DEPT / 2026-08 showed «أيام محجوبة: بلا سلسلة اعتماد سارية», 1 day, 2026-08-03 / «عميل QP8 C2 بلا سلسلة» / «قسم QP8 C2 بلا سلسلة», and the chain-admin guidance. The A-14 link was absent. Summary top y=182 px from the viewport top; no scrolling. `p11.readReadiness.noChainSummaryText` matched the visible text. Screenshot: `screenshots/delta4-p11-summary-u-104-viewport.png`. After clicking «عرض التفاصيل», the 2026-08-03 detailed row was fully in the viewport at y=798.6–878.6 px. Screenshot: `screenshots/delta4-p11-details-u-104-viewport.png`. |
| U-140 chain-reader summary | **PASS** | Same period, count, day, client, department and guidance. «إعداد سلسلة الاعتماد» was visible. Summary top y=182 px; no scrolling. `p11.readReadiness.noChainSummaryText` matched the visible text. Screenshot: `screenshots/delta4-p11-summary-u-140-viewport.png`. After clicking «عرض التفاصيل», the detailed row was fully in the viewport at y=804.5–884.5 px. Screenshot: `screenshots/delta4-p11-details-u-140-viewport.png`. |
| Period without no-chain days | **PASS** | U-104 selected «التشغيل / مشروع الغاز» / 2026-08 through P-11. `p11.readReadiness.noChainSummaryText` returned `null`; `p11-no-chain-summary` was absent. Screenshot: `screenshots/delta4-p11-summary-absent-viewport.png`. |

The stack was stopped after this verification with `scripts/stop-rt-stack.sh`, as requested.
