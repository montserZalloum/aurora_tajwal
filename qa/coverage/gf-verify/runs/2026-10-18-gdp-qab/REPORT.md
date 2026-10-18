# GDP QA lane B — G-82 fixed-build recovery retest

**Date:** 18 Oct 2026  
**Lane / branch:** qab / `qa/gdp-verify-b`  
**Build:** merge `f72f899f` containing `issues/gdp-integration` @ `800cc4b7`, including fix `c1e480f9`  
**World:** Golden May 2026 snapshot `tajwal_qa_gold05_202605_snap_computed_r2`  
**Model note:** gpt-6-luna/max

## Verdicts

| Case | Result |
|---|---|
| 1. Not yet settled | **PASS.** Frozen sequence stayed immutable; stale operations were blocked; successor net was 380.7700 (+80.0000) and carried the prior -96.9800 component exactly once; new sequence closed with a separate approver. |
| 2. Already transmitted | **PASS for D4 recovery.** Old transfer stayed final; +10.0000 signed net difference was acknowledged with reason/note; P-12 kept B blocked while P-10 transmitted the other people; P-11 closed with a separate approver; P-7 linked the difference in June. Golden May had 13 eligible people besides B, one more than the brief’s expected 12. |
| 3. Proposed month | **PASS — refusal-first variant.** E-3 returned `PeriodProposed` and directs the operator to withdraw first. The owner ruled the prior expected stale-after-write behavior incorrect. |
| 4. Closed-month control | **PASS.** E-3 returned `PeriodClosed`; no reopen or run marker. |

The case ledger is [journey-log.md](journey-log.md). The confirmed prior product findings are now fixed: successor runs carry P-7 components, and P-10/P-12 guards are person/period scoped. No new product defect was found in the retested D4 paths.

## Setup and money oracles

Fresh clones came from the named Golden May snapshot and were migrated with explicit `DATABASE_URL`s to schema 1300, then seeded from the Golden May QA organization manifest. The snapshot itself was not written. The active test clones are:

- `tajwal_qa_gdpb_d1_notyet`
- `tajwal_qa_gdpb_d1_transmitted`
- `tajwal_qa_gdpb_d1_transmitted10`
- `tajwal_qa_gdpb_d1_transmittedfull`
- `tajwal_qa_gdpb_d1_notyet_after_case1` (snapshot)
- `tajwal_qa_gdpb_d1_transmittedfull_after_g19` (snapshot)

Case 1 uses the rule in `docs/requirements.md` BR-11: personal allowances are not prorated. Baseline A net 300.7700 + 80.0000 = expected 380.7700. SQL confirms sequence 1’s hash stayed `3249375ea6d2d2c9c4a09b13b4c18fcd`; the -96.9800 settlement component appears once in both sequence 1 and successor sequence 2. Only the target May run was marked (`unrelatedMarkedRuns=0`); the unrelated June run remained unmarked. Golden May has no second May department run to check.

For case 2, an initial 10.0000 gross allowance probe yielded +9.5000 net because the current seeded May tax band applies 5% marginal tax. To match the owner’s requested +10.0000 signed net delta, the full retest used 10.5263 gross: BR-11 applies no proration and the current seeded band gives 10.5263 − 0.5263 tax = 10.0000 net. The seeded `income_tax_bracket` rate is 0.050000 and `confirmed=false` (source label DD-5); this is the cloned QA configuration used for this oracle. Baseline net 876.9615; successor net 886.9615; recorded difference +10.0000. The earlier 10.0000 gross probe is retained as a calibration attempt, not the final case result.

## Case details

### 1. Not yet settled

HR created A’s recurring personal allowance after sequence 1 was frozen. P-2 marked that frozen May run changed and no unrelated run was marked. P-12 settlement, P-10 generation/transmit, and P-11 proposal were refused with Arabic new-sequence recovery copy. Readiness showed the block. Sequence 2 was recomputed and frozen; A’s net matched the independent oracle at 380.7700. The former -96.9800 component is present once in sequence 2, fixing the confirmed successor-omission defect. P-12 → P-10 → P-11 proposal → approval by a different HR user → closed. The original frozen run remains visible and unchanged.

Evidence: [full trace](traces/g82-b-primary-post-freeze-recovery.zip), [frozen and stale screenshots](screenshots/g82-b-primary-p2-outdated-frozen.png), [closed screenshot](screenshots/g82-b-primary-p11-closed.png), [audit/lifecycle SQL](sql/1792337137305-g82-primary-audit-and-lifecycle-readback.txt), [component occurrence check](sql/g82-b-d1-notyet-carry-component.txt), [case JSON](data/g82-b-primary.json).

### 2. Already transmitted

The first transfer remained transmitted at 876.96 with its original SHA-256. E-3 wrote B’s allowance as HR and the post-freeze input events were recorded. Before acknowledgement, P-11 showed one open difference, `proposeEnabled=false`, and the close proposal was refused. An HR account without `payroll.settlement.settle` received 403. Payroll acknowledged the +10.0000 difference with a reason and note. P-12 correctly continued to refuse B’s already-transmitted settlement, with the difference remedy visible; the other eligible people settled. P-10 transmitted those instructions with B absent (`aliasBCount=0`). The source clone contained 14 positive payslips including B, leaving 13 other eligible people; the brief expected 12. This is a Golden May fixture-count variance, not a guard failure.

P-11 then proposed and closed with a different user. P-7 showed the acknowledged difference outstanding and the action smoke linked it to an approved +10.0000 June `فروقات راتب` component. The component has a reason and separate create/approve actors. After linking, SQL reports the difference as acknowledged and linked. The old transfer was not changed.

The money trace, recovery payroll/HR traces, screenshots, and readbacks are linked in [journey-log.md](journey-log.md). Final combined SQL: [transmitted recovery readback](sql/g82-b-d1-transmittedfull-final-readback.json). G-19 readback: [link data](data/g82-b-g19-link.json), [P-7 maker trace](traces/g82-b-p7-g19-link.zip), [independent approval trace](traces/g82-b-p7-g19-checker-approval.zip).

The recovery runner’s first completed attempt closed May and then threw a harness `TypeError` while formatting `transmitted.status()` (the action returns a numeric `status` property). That access was corrected to `transmitted.status`; the corrected serializer was not rerun against the already-closed clone. The UI close screenshot, closed-period SQL, acknowledgement audit and G-19 link readback independently verify the business outcome. The transmitted case runner was also corrected to expect P-12 to keep B blocked and to settle the other eligible people, rather than treating B’s correct person-scoped refusal as a product failure.

### 3. Proposed month

E-3 returned 409 `PeriodProposed` with Arabic text instructing the operator to withdraw the proposal first. No allowance write or input-change event occurred; the period stayed proposed and did not reopen. Under the owner’s D4 ruling this is the correct refusal-first path and PASS. The optional withdraw → edit → marker → recover → repropose path was not repeated; prior refusal evidence is retained.

### 4. Closed-month control

E-3 returned 409 `PeriodClosed`. Before/after readbacks show the closed month and frozen payslips unchanged, with no allowance audit or input-change event. No run was marked and there was no automatic reopen.

## Audit and access

- Case 1 allowance audit records an HR create of 80.0000 with reason; an INSERT input-change event covers May. SQL shows only the target May run became stale.
- Case 2 allowance audit records an HR create of 10.5263 with reason. Input-change events were emitted for the affected May run versions. Difference events record payroll acknowledgement actor, reason code and note; the unauthorized HR attempt returned 403.
- P-10’s recovery file has 13 instructions and excludes B. The original 1-instruction B file remains transmitted with its original total and hash.
- G-19 component audit records create and approve, two actors, and reasoned events.
- Proposed and closed-month E-3 refusals wrote neither allowance audit nor input-change events.

## Proposed GAPS row text for G-82

Do not add a new G-number. Extend the existing G-82 row with this verified follow-on:

> **18 Oct D4 retest (PD-774): post-freeze allowance changes mark only the affected frozen run; stale P-12, P-10 and P-11 actions are blocked with Arabic new-sequence recovery guidance; the frozen snapshot remains unchanged; the successor carries prior P-7 components once; a transmitted amount remains final and its signed difference requires a reasoned payroll acknowledgement before close, then remains available for a human-classified G-19 component in a later open period. Verified fixed build `f72f899f` / fix `c1e480f9`; see [gdp-qab REPORT](gf-verify/runs/2026-10-18-gdp-qab/REPORT.md). Proposed-month E-3 edits are correctly refused until withdrawal; no automatic reopen.**

No product code, `qa/coverage/GAPS.md`, or decision document was edited.

## Actions, typecheck and smoke

No reusable business action was added or changed in this retest. The existing `smoke-g82-transmitted-difference-link.ts` type errors were fixed: use `HarnessError('DATABASE', ...)` and carry the typed `LinkReadback` through the `step` result so it does not narrow to `never`. The smoke’s guarded database allowlist was extended for fresh lane clones. The scenario runners now pass the difference key into P-11 acknowledgement and encode the correct person-scoped P-12 behavior. The recovery runner’s post-close status serialization was corrected.

Verification:

- `pnpm -C tools/e2e typecheck` — exit 0.
- `pnpm -C tools/e2e actions:smoke -- --only g82-transmitted-difference-link` — PASS for +10.0000, June 2026, human category, independent approval.
- API and app built from this worktree; both lane ports were run against explicit QA clone URLs.

## GitNexus checks

Before editing, the GitNexus impact check for `addComponent` reported MEDIUM impact across nine upstream symbols, limited to P-7 action/smoke callers. `settlePerson` reported LOW impact across three symbols. The recovery serializer’s `transmit` query was ambiguous/UNKNOWN; text search confirmed the changed property access is only in the lane recovery result formatter. Final `detect-changes --scope all` reported 37 files, 9 symbols, 9 affected flows and HIGH risk, with no partial/truncated result. All 9 paths start from the edited G-19 smoke and lead to generic harness/helper symbols (ArrayValue, HarnessError, FirstSet, RepoRoot, AmmanTimestamp, SafeSegment, ScreenshotPath, Required, IsoInstant); no payroll product symbols changed. The high risk is therefore reviewed as smoke/harness-only, not waived.

## Metrics

Lane metrics command: `rtk node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gdp/qab --run qa/coverage/gf-verify/runs/2026-10-18-gdp-qab --prefix g82-b --cases 4 --label 'gdp-qab G-82 fixed-build recovery retest' --json`.

The metric stream reports 169 minutes, 797 shell commands, 135 non-zero commands, 22 script reruns and 14 scripts created; it records 33 screenshots, 11 traces, 8 prefixed data files and four cases (199 commands/case). The lane folder currently contains 22 script files, 46 SQL evidence outputs, 33 screenshots, 11 traces and 9 data files including the metrics JSON. Non-zero commands include setup, diagnostics and expected refusal probes, not 135 failed business cases. [Raw metrics](data/gdp-qab-lane-metrics.json).

## Evidence retention and cleanup

The database clones remain for review. The lane API/app on ports 3762 and 4962 were stopped after capture. `.env` was retained.
