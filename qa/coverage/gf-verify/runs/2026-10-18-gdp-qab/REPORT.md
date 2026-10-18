# GDP QA lane B — G-82 post-freeze recovery

**Date:** 18 Oct 2026  
**Lane / branch:** qab / qa/gdp-verify-b  
**World:** Golden May 2026 snapshot tajwal_qa_gold05_202605_snap_computed_r2  
**Model note from brief:** gpt-6-luna/max

## Result

The run found three product failures and one passing closed-month control. The not-yet-settled path detected the allowance change, kept the frozen sequence immutable, blocked its later operations, and completed the new-sequence lifecycle, but the successor net failed the independent money oracle. The transmitted path recorded and acknowledged a signed difference and linked it to a human-classified later component, but the current P-10/P-11 workflow still could not reach close. E-3 refused the proposed-month write before the expected P-11 approval recheck could occur.

| Case | Expected | Observed | Verdict |
|---|---|---|---|
| 1. Not yet settled | A increases by exactly 80.0000; new sequence completes P-12 → P-10 → P-11 close | Net increased by 176.9800; successor omitted a payable carry line of -96.9800. The sequence did otherwise close, and old frozen money stayed unchanged. | FAILED — product |
| 2. Already transmitted | Signed difference +10.0000; acknowledge, close with another approver, then link later | Signed difference -51.4600. Old transfer stayed unchanged. A payroll user acknowledged with reason and note; P-7 later linked the approved -51.4600 component. P-10/P-11 still blocked close. | FAILED — product |
| 3. Proposed month | Allowance change is detected; approval refuses; withdraw and recover | E-3 returned 409 PeriodProposed; no input event was created, so approval refusal and recovery could not be exercised. No automatic reopen occurred. | FAILED — product |
| 4. Closed-month control | Reject a dated write without reopening or marking runs | E-3 returned 409 PeriodClosed; the closed period and frozen payslips stayed unchanged, with no audit/input event. | PASS |

The single-row-per-case ledger is [journey-log.md](journey-log.md).

## Setup and scope

All working clones were created from Golden May; the snapshot itself was not written. The main primary and transmitted journeys used the source snapshot. Fresh clones were used for the proposed-month retry and the transmitted-link trace replay. Case 2's person B had no existing personal allowance, so the E-3 step created a recurring 10.0000 allowance rather than amending or ending one. Case 4 used a closed May clone.

QA databases retained for the orchestrator:

- tajwal_qa_gdpb_notyet
- tajwal_qa_gdpb_notyet_after_primary
- tajwal_qa_gdpb_proposed
- tajwal_qa_gdpb_proposed_after_recovery
- tajwal_qa_gdpb_proposed_trace
- tajwal_qa_gdpb_proposed_trace_after_refusal
- tajwal_qa_gdpb_transmitted
- tajwal_qa_gdpb_transmitted_after_g19
- tajwal_qa_gdpb_transmitted_trace
- tajwal_qa_gdpb_transmitted_trace_after_g19
- tajwal_qa_gdpb_zerodelta

The zerodelta-named clone was used for a proposed-month retry; it was not a zero-delta transmitted case. A second May department was not present in Golden May, so that control was unavailable. The unrelated June run was present and remained unmarked/fresh after the May allowance change.

## Case findings

### 1. Not yet settled — recovery completed; successor money failed oracle

E-3 created a recurring personal allowance of 80.0000 for alias A, effective 1 May. BR-11 says personal allowances are never prorated, so the independent oracle is baseline net 300.7700 + allowance 80.0000 = expected net 380.7700, delta +80.0000. Source: docs/requirements.md, BR-11. No proration was applied.

P-2 marked the frozen May sequence 1 as changed after freeze. The unrelated June run stayed unmarked and fresh. No other May department run existed in this snapshot. The frozen payslip/line hash was 3249375ea6d2d2c9c4a09b13b4c18fcd before and after the edit. P-12 settle, P-10 generate/transmit, and P-11 propose/approve attempts against the outdated run were refused with Arabic new-sequence recovery copy.

The recovery ran through a new sequence: recompute, freeze sequence 2, P-12 settle, P-10 generate/transmit, then P-11 propose and separate HR approval. May closed, and the old frozen run remained visible and outdated. The independent successor net was 477.7500, a +176.9800 increase. Its allowance line was exactly 80.0000, but the old sequence had an eligible payable settlement component of -96.9800 that was absent from sequence 2. Dropping that negative payable raises the successor by another 96.9800. The mismatch contradicts PD-748's instruction to include eligible carried components.

Evidence: [full trace](traces/g82-b-primary-post-freeze-recovery.zip); [P-2/E-3/P-12/P-10/P-11 screenshots](screenshots/g82-b-primary-frozen-before-change.png), [allowance write](screenshots/g82-b-primary-e3-post-freeze-allowance.png), [outdated marker](screenshots/g82-b-primary-p2-outdated-frozen.png), [stale operation refusals](screenshots/g82-b-primary-p12-outdated-refusal.png), [screenshots/g82-b-primary-p10-transmit-refused.png), [screenshots/g82-b-primary-p10-generation-refused.png), [screenshots/g82-b-primary-p11-close-block.png), [successor and closure](screenshots/g82-b-primary-successor-frozen.png), [screenshots/g82-b-primary-p12-successor-ready.png), [screenshots/g82-b-primary-p10-successor-transmitted.png), [screenshots/g82-b-primary-p11-closed.png), [old run retained](screenshots/g82-b-primary-old-run-retained.png). SQL: [audit and lifecycle readback](sql/1792329409482-g82-primary-audit-and-lifecycle-readback.txt).

### 2. Already transmitted — acknowledgement and later link worked; close recovery failed

The original transfer was one instruction for 876.96 with SHA-256 0dd1f00e7fa7fd7228f30890b3be94c8419e3acf734c1a0f7db6a5061809c931. Its amount and bytes stayed unchanged. E-3 created B's recurring personal allowance of 10.0000 for May. BR-11 says no proration. The independent expected successor net is 876.9615 + 10.0000 = 886.9615; applying the documented bank truncation gives 886.96, so the expected signed difference from the old transferred amount is +10.0000. Sources: docs/requirements.md BR-11 and BR-13.

The actual successor net was 825.5000. Against the old 876.96 transfer, the stored difference was -51.4600. The raw payroll-net movement from 876.9615 to 825.5000 is -51.4615; the transmitted-difference record compares the cents actually transferred and stores four decimals. The successor also lost an eligible payable settlement component of +64.1700. The old P-10 transfer remained final.

P-12 settled the 12 other eligible aliases; B was excluded because the old transfer had already been transmitted. P-10 generation for the successor returned 409 payroll_transmitted_difference_already_disbursed. P-11 first displayed the open difference and blocked close. An HR attempt without payroll.settlement.settle returned 403. Payroll then acknowledged through P-11 with an active reason code (إقرار فارق وعاء الضمان) and a note; SQL showed the acknowledgement actor, reason and note. After acknowledgement, close still failed: P-10 could not generate a current file for the other 12 instructions, and P-11 proposal returned 409 disbursement_pending. The refusal was not shown with the P-10 recovery copy in the reader result. This leaves the required transmitted recovery with a product dead end.

The later P-7 link did work. The acknowledged -51.4600 difference was proposed as a signed -51.4600 June component in the human-selected category خصم يدوي — GOLD05 May 2026, then approved by a second actor. P-7 showed it linked; the June period was open. This proves the human-classified component path and maker/checker approval, but does not repair the blocked May close. The zero-delta case was omitted: it would have required another clean transmitted lifecycle clone and was not cheap within this run.

Evidence: [money path trace](traces/g82-b-transmitted-post-freeze-money-path.zip), [payroll acknowledgement](traces/g82-b-transmitted-acknowledgement-recovery-payroll.zip), [unauthorized HR attempt](traces/g82-b-transmitted-acknowledgement-recovery-hr.zip), [P-10 refusal](traces/g82-b-transmitted-p10-stale-refusal.zip), [P-11 close block, payroll](traces/g82-b-transmitted-p11-close-block-payroll.zip), [P-11 close block, HR](traces/g82-b-transmitted-p11-close-block-hr.zip), [P-7 link](traces/g82-b-p7-g19-link.zip), [P-7 checker approval](traces/g82-b-p7-g19-checker-approval.zip). Screenshots: [old transfer](screenshots/g82-b-transmitted-old-transfer.png), [E-3 change](screenshots/g82-b-transmitted-e3-change.png), [open difference](screenshots/g82-b-transmitted-open-difference.png), [after acknowledgement close block](screenshots/g82-b-transmitted-p11-after-ack-block.png), [P-10 refusal](screenshots/g82-b-transmitted-p10-generation-refused.png), [P-7 linked component](screenshots/g82-b-p7-g19-link-after.png), [independent approval](screenshots/g82-b-p7-g19-checker-approved.png). SQL: [transmitted audit/lifecycle](sql/1792332427181-g82-b-transmitted-audit-lifecycle-readback.txt), [G-19 link and audit](sql/1792333536235-g82-b-g19-link-readback.txt).

### 3. Proposed month — E-3 write denied before P-11 recheck

With May proposed, E-3 returned 409 PeriodProposed and Arabic copy instructing the operator to withdraw the close proposal first. SQL confirmed that the period remained proposed, unapproved and not reopened; no allowance row, allowance audit, or input-change event was written. Therefore this run could not reach the specified sequence of changed-input detection, P-11 approval refusal, reasoned withdrawal, recompute/freeze, reproposal and approval. The current behavior conflicts with DESIGN.md §5(d), which says the input change is detected while proposed and P-11 approval refuses. No automatic reopen was observed.

Evidence: [full payroll trace](traces/g82-b-proposed-payroll-money-path.zip), [full HR trace](traces/g82-b-proposed-hr-money-path.zip), [E-3 refusal screenshot](screenshots/g82-b-proposed-e3-refused.png), [SQL lifecycle](sql/1792333368187-g82-b-proposed-retry-audit-lifecycle.txt).

### 4. Closed month — control passed

The May allowance write returned 409 PeriodClosed with Arabic copy directing post-close adjustments to فروقات. The period remained closed; the frozen sequence stayed unchanged at 14 payslips and net sum 8936.3553, with hash 04ac0de0b7e83284ad8b648269605110 before and after. There were no input-change events or allowance audit rows. No automatic reopen or run marker occurred.

Evidence: [E-3 refusal screenshot](screenshots/g82-b-closed-month-e3-write.png), [before](sql/1792331500460-g82-b-closed-control-before.txt), [after](sql/1792331504764-g82-b-closed-control-after.txt), [allowance audit](sql/1792331504790-g82-b-closed-control-allowance-audit.txt).

## Audit and access checks

- Case 1: one HR allowance-create audit row for personal 80.0000, with reason and actor; one May allowance INSERT input-change event. SQL marked only the frozen May run; June stayed fresh. Case 2: one HR allowance-create audit row for 10.0000 and one May source event in the final lifecycle readback.
- Case 2 difference history had an actor for creation and an actor/reason/note for acknowledgement. The unauthorized HR attempt returned 403 and did not acknowledge it. The P-7 component had separate create/approve actors and reasoned audit events.
- Case 3: E-3 refusal left zero allowance rows, allowance audit rows, or input-change events; period remained proposed.
- Case 4: E-3 refusal left zero allowance audit rows or input-change events; period remained closed.

## Proposed defect register entries

1. **G-82 successor omits an eligible carried payable component.** Class: product. After an 80.0000 personal allowance is added, the successor omits a prior payable settlement component of -96.9800 and raises net by 176.9800 instead of the BR-11 oracle of 80.0000. The old frozen snapshot remains unchanged. Impact: a fresh sequence can close with incorrect employee net pay.
2. **Acknowledged transmitted difference still leaves the period unable to close.** Class: product. After the permitted operator acknowledges the nonzero difference, P-10 refuses to generate the current successor file for the remaining 12 instructions and P-11 refuses proposal with disbursement_pending. Impact: the required no-dead-end recovery does not reach the approved close state even though the transmitted amount stays final and the difference is acknowledged.
3. **E-3 blocks an allowance write while the close is proposed.** Class: product. The required proposed-month scenario cannot record a post-proposal input change; P-11 therefore cannot demonstrate the expected approval refusal or withdrawal/recovery path. Impact: the decided §5(d) recovery is unreachable through the UI.

No product code or gap/decision documents were changed in this QA lane.

## Shared actions added or changed

- P-2 readOutdatedFrozenState now waits for the recovery callout and Arabic new-sequence copy.
- P-12 settlePersonCycle waits for the payroll-runs response and stable readiness text before reading stale/fresh state.
- P-10 readOutdatedFrozenRefusal navigates to P-10 when needed and waits for the Arabic stale-run recovery copy.
- P-11 acknowledgeTransmittedDifference accepts an optional returned difference key and supports historical-period scope resolution.
- P-7 addComponent now requires an owner search before creating a component and can select a transmitted difference. Added linkTransmittedDifference for the owner-first link flow.
- Added smoke-g82-transmitted-difference-link.ts and registered its smoke selector; the smoke passed for signed -51.4600, June 2026, human category, and independent approval. Updated the payroll-reader smoke to pass its selected difference key; its auxiliary run ended when the lane stack processes exited before P-2 navigation. Class: environment, not a business-case failure.
- Updated tools/e2e/ACTIONS.md. Eight shared action/smoke source files were touched; no product source was changed.

## GitNexus impact and change review

The pre-edit impact check against the stale lane index returned UNKNOWN for addComponent and the G-82 smoke entry point. Text search confirmed every existing addComponent call supplied the required person search; there was no HIGH or CRITICAL warning at that point. After bootstrapping and indexing this worktree, addComponent impact was MEDIUM: 9 upstream symbols (6 direct, 2 at depth 2, 1 at depth 3). Its affected flows were the P-7 adjustment smoke and G-82 link smoke. Direct callers include linkTransmittedDifference, the P-7 adjustment and refusal smokes, and smoke.ts cases p7-add and b5-c16-p7.

Other changed readers were LOW: the P-2 and P-10 readers are called by runG82PayrollReadersSmoke; P-12 readiness is used by runG82PayrollReadersSmoke and runFixRetestActionSmoke; linkTransmittedDifference is called by its G-82 smoke. acknowledgeTransmittedDifference returned UNKNOWN, so I checked references with text search; callers include the payroll-reader smoke and the two transmitted-run scripts in this lane.

The final staged detect-changes review reported 47 changed symbols across 91 files, risk HIGH, with 9 affected process paths and no partial/truncated flag in the change result. This HIGH warning is recorded and reviewed: all 9 paths start at the new G-82 link smoke and lead to generic harness/helper symbols (ArrayValue, HarnessError, FirstSet, RepoRoot, AmmanTimestamp, SafeSegment, ScreenshotPath, Required, IsoInstant). Context for the smoke shows calls to the E2E browser/config/evidence helpers and P-7 actions; no product payroll source changed. The change is confined to action helpers, smoke code, evidence and documentation. The full repository reindex also logged process-extraction truncation, so the process graph is incomplete and its empty or synthetic process entries do not establish that other flows are unaffected.

## Lane metrics

The required command was run and its JSON is saved at [gdp-qab-lane-metrics.json](data/gdp-qab-lane-metrics.json). It reported 4 cases, 30 screenshots, 11 traces, and 8 data files. The interactive run had no relay result.json or event stream, so model/wall time and command counts are unavailable; the metric's zeros do not represent total UI/SQL work. There are 11 lane scripts in the run folder; no scripts were counted from relay events.

| Lane | Style | Model | Wall | Commands | Failed | Run scripts | Shared actions | Evidence (screens / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---|---|---:|---:|---|
| GDP QA-B: G-82 stale freeze, transmitted difference, proposed and closed-month controls | Interactive browser; isolated Golden May clones; shared actions + read-only SQL | gpt-6-luna/max requested; metric telemetry unavailable | unavailable | 0 reported | 0 reported | 11 in folder; 0 counted from events | P-2/P-7/P-10/P-11/P-12; 8 action/smoke files touched | 30 / 11 / 8 | 4 | 0 reported | 1 environment auxiliary-smoke termination; 3 product failures |

## Evidence index and cleanup

The data directory contains sanitized case summaries and the lane-metrics result. The SQL directory retains the case-level audit/lifecycle readbacks referenced above; retry-only SQL artifacts were removed. Traces are full for all three non-PASS money paths and the acknowledgement/link subflows. The run uses aliases A and B and redacted traces.

The API and app processes started for ports 3762 and 4962 were stopped; both ports were clear. QA databases remain in place for the orchestrator.
