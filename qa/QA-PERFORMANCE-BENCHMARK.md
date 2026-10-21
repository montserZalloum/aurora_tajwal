# QA execution benchmark — one-off scripts vs the shared action library

Purpose: measure whether QA lanes get cheaper as `@tajwal/e2e/actions` grows, so every future run (Full-Lifecycle Run 03 first) can be compared with a fixed baseline. Rules behind the change: `.claude/skills/tajwal-qa-orchestration/SKILL.md`.

## How to measure a lane

```sh
node tools/e2e/bench/lane-metrics.mjs --lane <codex lane dir> [--lane <resumed lane dir> …] \
     --run <run folder> [--prefix <stage prefix>] --cases <business cases> --label "<name>" --json
```

It reads the relay's `result.json` (wall time, model) and `events.jsonl` (every shell command and file edit), plus the run folder (scripts, SQL, screenshots, traces, data). Definitions:
- **Shell commands / failed**: every `command_execution` event / those with a non-zero exit code (includes harmless probes such as `grep` with no match — compare lanes with each other, not with zero).
- **Script reruns**: extra executions of the same scenario script (a proxy for write → fail → patch → rerun).
- **Disposable scripts**: script files the lane left in the run folder (`.mjs/.ts/.mts/.sh/.py`); SQL files counted separately.
- **Selector calls in run scripts**: `grep -c "locator(\|getBy"` over the lane's run scripts. It should be ~0 when scenarios only call actions.
- **Shared actions used**: `<module>.<action>(` calls from the lane's scenario scripts.
- **Commands per case**: shell commands ÷ business cases in the lane's brief.
- **Harness vs product**: from the lane's own ledger, checked by the orchestrator.

Record every new run as a row in the tables below (same columns). A metric that cannot be reconstructed is written **unavailable**, never estimated.

## Baseline — QP-1 programme, 29 Sep 2026, build `e4e84ab0`

### A. Like-for-like: the same six business cases (#020/#021 contract-amendment retest)

The same six cases (A2, B2, C7, C4, C1 + B4 read), the same build, and the same expected values. Both lanes started from the same snapshot (`tajwal_qa_amend_rt01_snap_start`) and reproduced every payroll figure to the cent.

| Metric | Old style — Part 1 lane (29 Sep) | New style — L2a replay (29 Sep) | Change |
|---|---:|---:|---:|
| Model | gpt-6-luna / max | gpt-6-luna / high | — (confounder, see below) |
| Wall time | 170 min | 77 min | −55% |
| Shell commands | 442 | 200 | −55% |
| Failed commands | 70 | 36 | −49% |
| Script reruns | 20 | 17 | −15% |
| Disposable scripts in run folder | 54 (+17 SQL) | 7 (+1 SQL): 1 scenario + 6 stack/guard helpers | −87% |
| Lines of run-folder scenario code | 2,358 | 299 | −87% |
| Selector calls in run scripts | 242 | 0 | −100% |
| Shared actions used | 0 | 10 (6 unchanged, 4 fixed in the library) | — |
| Evidence artifacts (screenshots / traces / data) | 462 (270 / 135 / 57) | 26 (23 / 0 / 3) | −94% |
| Commands per business case | ~74 | ~33 | −55% |
| Harness vs product failures | 7 harness retry groups / 1 product (QP1-001) | final run 0 / 0; 4 action fixes during first reuse (harness class) | — |

**Confounders, stated honestly:**
- The model differs: max effort is slower per step than high.
- L2a was the first consumer of the actions, so its 77 minutes include fixing four of them (`e3.readContracts`, `p4.readPayslip` ×2, `r7.readMatloub`). A later consumer should not pay that again.
- The old lane also chose the cohort and built the expected values, which L2a reused.

The script, selector and evidence reductions do not depend on the model.

### B. Programme lanes (not like-for-like; recorded as the reference for later runs)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-1 Lane A: setup + oracle | old | luna/max | 281 min | 739 | 106 | 23 (+3) | unavailable | 0 | 39 / 0 / 27 | n/a (setup) | n/a | 2 harness retries / 0 product (QP1-020 withdrawn) |
| QP-1 Lane B: 51 attendance observations | new; built 8 attendance action modules while testing | luna/max 15 min, then sol/medium | 138 min | 558 | 64 | 63 (+45) | 19 | 28 | 31 / 0 / 112 | 51 | ~11 | 14 harness retries / 2 product (QP1-040, QP1-092 uncertain); +1 found in review (QP1-091) |
| L1: action library foundation + 10 modules | library build | sol/medium | 81 min (22 + 59) | 331 | 59 | — | — | — | — | — | — | 1 product (QP1-090) |
| L2b: 10 admin/roster modules | library build | luna/high | 27 min | 93 | 24 | — | — | — | — | — | — | 1 product note (A-11 clone) |

Lane B's 63 run scripts are thin scenario files: 1,101 lines in total and 19 selector calls, against Part 1's 2,358 lines and 242 calls.

### C. QP-1 fix retests, 30 Sep 2026 (first consumers of the library on a newer build)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| R1: QP1-040/090/001, T-8 history, T-6 observation on `702aea5b` (+ 3 smoke suites) | new | luna/high | 86 min | 216 | 45 | 8 (+0), incl. 4 stack helpers | 0 | 7 | 9 / 0 / 10 | 5 | ~43 | 2 harness (T-6 repeated-date read, T-7 rail timing — fixed in the library) / 0 product |
| R2: PD-621 (QP1-091) both orientations, T-6 cross-date repair, T-1 undo, on `aca13d96` | new; 3 DERIVED fixtures | sol/high | 89 min | 209 | 32 | 20 (+0), incl. fixture/redaction utilities | 0 | 17 | 16 / 3 / 19 | 4 | ~52 | 3 harness retries / 3 product filed (QP1-093, QP1-094 real; QP1-095 withdrawn in review) |
| R3: QP1-093/094 retest on `409d96a0` | new; reused R2 scripts | luna/high | 19 min | 60 | 10 | 6 (+0) | 0 | 7 | 19 total | 2 | ~30 | 3 harness retries / 0 product |

Every lane kept selector calls in run scripts at **0**. Commands per case (30–52) sit well under the old style's ~74 but above L2a's ~33: R1 re-ran all three smoke suites and fixed two actions on a build 98 commits newer than the one they were verified on, and R2 designed DERIVED fixtures for cases the real data cannot produce. R3, which reused R2's scripts unchanged, is the representative steady-state cost.

## Expectation for Run 03

With the E/P/A/R/T actions in the library, a Run 03 lane should show:
- selector calls in run scripts ≈ 0
- run-folder scripts ≈ number of scenarios, plus stack helpers
- commands per case well under the old ~74
- action fixes limited to newly touched screens

Record Run 03's lanes as new rows. If commands per case do not fall, the first place to look is the catalogue rows marked "read path smoke" or "no smoke case yet".

## Run 03 — Full Lifecycle, 30 Sep 2026

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| B: setup → attendance AC-1 | new; added/admin and attendance actions | unavailable | unavailable | 0* | 0* | 1 (+0) | 0* | 19 | 0 / 0 / 1 | 4 | 0* | 4 harness groups / 1 product (R03-002) |
| C: payroll → settlement → disbursement → close → post-close | new; reused 26 actions | unavailable | unavailable | 0* | 0* | 25 (+0) | 15† | 26 | 20 / 0 / 0 | 4 | 0* | 9 harness events / 1 new product (R03-003; R03-002 inherited) |
| RT: R03-002 residual / R03-003 / oracle + open-period delta on `41d78378` | targeted retest; shared T-5/T-7/P-11 actions | unavailable | unavailable | 0* | 0* | 11 (+1 SQL) | 14‡ | 11 | 7 / 0 / 16 | 4 | 0* | 0 harness / 1 known product workflow gap (approval route); R03-003 remains unverified; R03-004 pre-existing environment baseline |

\* `events.jsonl` was empty because these lanes were driven interactively. The event-derived zeros for commands, failures, reruns and commands/case are not total shell/work counts; wall time and model are unavailable.
† Static grep counted 15 run-script lines containing direct Playwright selectors, used for read-only control-state and form diagnostics. Business mutations still went through the shared actions. Lane C command output is preserved in `qa/full-lifecycle-runs/2026-09-30-run-03/data/lane-c-metrics.json`.

‡ RT's static selector scan counted 14 lines in its RT/RTD helper scripts; these inspected UI state, period options and gate text only. Business mutations still went through the shared actions. Full RT metrics output is in `qa/full-lifecycle-runs/2026-09-30-run-03/data/lane-rtd-metrics.json`.

### D. QP-8 setup lane, 1 Oct 2026, build `3dcd8d4a`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Lane A: environment, guard, data and oracle | setup-only | gpt-6-luna / high | unavailable (no relay `result.json`) | 74 | 19 | 8 (+0), all setup/guard helpers | 0 | 0 | 0 / 0 / 2 | n/a (setup) | n/a | API type-check build blocker (`PersonDayAlert` / `GridPersonAlert`); no UI outcomes |

Lane metrics were read from the QP8A relay events with `tools/e2e/bench/lane-metrics.mjs`. The result file was not available, so wall time is **unavailable**; the model/effort is from the explicit lane instruction. There were no business cases or UI selectors in this setup-only lane.

### E. QP-8 Lane B — approval-routing actions, 1 Oct 2026, build `3dcd8d4a`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Lane B: reusable approval-routing actions + 8 smoke tokens | new; shared action library | gpt-6-luna / max (instructed; relay unavailable) | unavailable (no relay `result.json`) | 321 | 45 | 0 (+0) in run folder; shared smoke runner | 0 | 0 run-script calls (12 action files touched) | 0 / 0 / 0 | 8 | 40 | 6 harness/setup/teardown reruns; 0 product defects; 1 unsupported requested capability (`a14.endChain`) |

Lane B metrics were read from QP8B relay events with the same script. The result file was not available, so wall time and relay model are **unavailable**; the model/effort above comes from the lane instruction. The eight smoke tokens ran through the shared smoke runner in `tools/e2e/actions/`, so run-folder script/action-call counts are zero; the metric recorded 12 shared action files touched.

### F. QP-8 Lane C — approval routing, 1 Oct 2026, build `3dcd8d4a`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Lane C: U1/U5/U6 workflow cases | new; shared actions | gpt-6-luna / high (instructed) | unavailable | 0* | 0* | 4 (+0) | 0 | 17 + 3 refusal probes | 35 / 13 / 0 (U1/U5/U6 prefix) | 3 | 0* | 1 T-16 completed-row read limitation + 1 initial P-11 timing miss + 1 T-8 fixture assumption corrected + 1 C-1 selector retry; U6 initial no-op reclassified harness in C3 |

* Lane C was driven interactively and has no delegate `result.json` or populated `events.jsonl`; the benchmark command reports event-derived zeros for commands, failures, reruns, model and commands/case. These zeros do not represent total shell work. Five shared action files were changed (`c1.ts`, `t2.ts`, `t8.ts`, `smoke-approval-routing.ts`, `smoke.ts`) plus two app files for the permitted T-8 kind-selector `data-testid`. U1 and U5 passed their exercised transitions; C-1 edit/reject refusals and the T-2 origin refusal passed; U6 exposed the filed product defect. J-walk, U2–U4, required-station skip and notification checks are blocked or unrun; see the QP-8 Lane C report and journey log.

### G. QP-8 Lane C2 — blocked cases and final unblock, 1 Oct 2026, build 3dcd8d4a

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Lane C2: U2/U3/U4, required-station skip, U1 reject-return and approval unblock | new; shared actions | gpt-6-luna / max (instructed) | unavailable | 0* | 0* | 4 (+0) | 0 | 26 + 5 action smoke tokens | 45 / 3 / 0 | 6 | 0* | Harness: route/timing retries, fixed T-2 resubmit waiter, one paced C-1 HTTP 429; product: P-11/B-1 no-chain omissions (QP8-C2-02/-03) and T-2 screen materialization gap (QP8-C2-01); B-1 has no package link, which explains filtering but not the requested signal |

* Lane C2 was driven interactively. lane-c2/events.jsonl is empty, so commands, failures, reruns, shared-action-file touches, model, wall time, and commands/case are event-derived zeros/unavailable, not total shell work. The 26 action count is from four C2 run-folder scripts. B-1's missing package link explains the query filter and is filed against the requested U4 oracle in QP8-C2-03. Five shared smoke tokens passed: a1, a2, a13, t2-u4-refusal, and t2-route-probe. Artifact counts use the c2 prefix. Raw output is qa/approval-routing-runs/2026-10-01-qp8/data/lane-c2-metrics.json.

### H. QP-8 Lane C3 — U6 retest and X6 negative control, 1 Oct 2026, build `3dcd8d4a`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Lane C3: U6 meaningful post-completion change + X6 identical-content no-op | existing script; shared actions | gpt-6-luna / high (instructed; lane result unavailable) | unavailable | 49 | 15 | 1 (+0), existing `u5-u6.ts` | 0 | 10 | 28 / 13 / 0 | 2 | 25 | 15 event-derived failed commands / 11 script reruns, all harness/environment assertion/setup recovery; 0 product defects |

Lane C3 reused ten existing actions and changed no shared action files. `lane-metrics.mjs` counted 26 screenshots and 13 traces under the `u6` prefix; the two X6 screenshots are `x6-*`, for 28 shots total. The tool's single-prefix action count was cross-checked with prefix `u5-u6` (10 actions). `events.jsonl` has no delegate `result.json`, so model and wall are unavailable from the tool; gpt-6-luna/high is the instructed setting. Failed commands include an initial wrong `tsx` package context, a C2-completed U5 inbox precondition, and assertion refinements for Arabic decimal display and the returned approval reason. U6 passed with exact payable-seconds read-back; X6 remained approved at 0 → 0. Invoice preview retained one approval blocker from other reasons after U6 reapproval, while its `returned` reason count cleared. Raw lane metrics and audit: `qa/approval-routing-runs/2026-10-01-qp8/data/lane-c3-metrics.json`.

### I. QP-8 Delta 2 — targeted closing-gap smoke, 2 Oct 2026, build `863af4a3`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| QP-8 Delta 2: missing-sheet materialisation, no-chain P-11/P-2, T-16 progression | new; shared actions | unavailable (no relay `result.json`) | unavailable | 95 | 11 | 1 (+0) | 0 | 9 | 8 / 0 / 0 | 4 | 24 | 2 environment-setup token preconditions (`t2`, `p11`); 1 corrected harness route attempt; 0 product defects |

Delta 2 metrics were read from `SMOKE-d2-out/events.jsonl`; relay model and wall time are unavailable because there is no `result.json`. The action count is from the scenario script and excludes the `n1` action exercised by the shared smoke runner. The failed commands were setup-token preconditions and one route-selection configuration retry; no product defect was found. Artifacts use the `delta2` prefix. The full run summary is in `qa/approval-routing-runs/2026-10-02-qp8-smoke/REPORT.md`.

### J. Run 04 - full lifecycle, 3-4 Oct 2026, build 6dba02f0

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| R04 full lifecycle UI lane | new; shared actions; interactive | unavailable | unavailable | 0* | 0* | 58 (+1) | 1 | 76 | 245 (176 / 9 / 60) | 4 | 0* | 13 HARNESS-RETRY rows plus C-1 resume; 2 expected safeguards; 2 uncertain response gaps; 1 harness/setup billing block; delta-2 retest blocked before DB creation because pinned E-3 has no work-package input; 0 reproduced product defects |
| Phosphate coverage run 01 UI lane (4–5 Oct, initial + deltas 2–6) | new world + 26 cases; shared actions; 5 orchestrator stops | gpt-6-luna / max | 1,207 min | 2,955 | 407 | 95 files (63 created this run) | 15 | 89 | 106 (18 / 2 / 86) | 26 | 114 | harness retries frequent (static app bundle missed new testids ×3, stop-helper order, selector ambiguity); product: F-01 F-02 F-03 F-04 F-05 F-07 (verified); input errors 7 (orchestrator caught 5 by review) |

* R04 was driven interactively and produced no relay result.json or populated events.jsonl. The empty events.jsonl under the run's lane-r04-metrics directory is an explicit empty metrics input; event-derived zeros for commands, failures, reruns and commands/case are not total shell work. Model and wall time are unavailable. One direct selector call reads body text in the C-1 recovery probe; business mutations use shared actions. The metrics script reported 76 call-like references; its parser includes the false positive r04.json. Raw output is in qa/full-lifecycle-runs/2026-10-03-run-04/metrics/lane-r04-metrics.json. Verdicts and issue classes are in qa/full-lifecycle-runs/2026-10-03-run-04/REPORT.md.

### K. Phosphate Run-01 fix retest — 6–7 Oct 2026, build `b3abd7b1`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| Phosphate Run-01 integrated-build retest, S1–S8 | interactive; shared actions; resumed after interruption | gpt-6-luna / max* | unavailable | 933 | 156 | 27 files (24 event-recorded creates, 14 edited; +0 SQL) | 0 | 33 actions (12 action files touched) | 29 (6 / 0 / 23) | 8 | 117 | S1 FAIL(product); S2/S6/S8 BLOCKED(env), S8 dependent on S1; S3/S4/S5/S7 PASS; 2 product defects; 156 non-zero command events are tool-level counts |

* The model comes from the completed initial segment. The resumed segment has `events.jsonl` but no matching `result.json`, so its model/effort and combined wall time are unavailable. There were zero direct Playwright selector calls in the final run scripts after action refactoring. Raw metrics and limitations are in `qa/phosphate-coverage-runs/2026-10-06-fix-retest-01/data/lane-metrics.json`.

### L. Lane oc-s2 — returned-sheet action and workflow, 7 Oct 2026, build `a455ba4c`

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---|---|---:|---:|---|
| oc-s2: T-2 action fix, T-16 returned edit, C-1 return/final | new; shared actions; interactive | gpt-6-luna / max (instructed) | unavailable | 0* | 0* | 10 (+0) | 53 | 20 in run scripts + T-16 segment-edit smoke | 15 / 1 / 15 | 1 | 0* | Harness: selector collision resolved; signed T-1 staging attempt reclassified expectation; workflow reasons seeded on restored clone; password-source setup corrected. Product: T-2 zero-height grid High (fixed 8 Oct, after-fix measurement in the run data); T-16 UTC clock display Medium. Low device-only editor affordance is UX observation, not a defect. |

* oc-s2 was driven interactively without relay `result.json` or command events. An explicit empty `scripts/events.jsonl` let `lane-metrics.mjs` count run-folder files, shared action references and artifacts; event-derived zeros for commands, failures and commands/case are not total shell work. The 53 selector call sites were counted statically from `getByTestId`, `getByRole`, `getByText`, `locator`, and `getByLabel` in run scripts; business mutations used shared actions, with one direct post-final refusal probe. Wall/model telemetry is unavailable; gpt-6-luna/max is the instructed configuration. Full output: `qa/phosphate-coverage-runs/2026-10-07-oc-s2/data/lane-metrics-s2.json`; run findings: `qa/phosphate-coverage-runs/2026-10-07-oc-s2/REPORT.md`.

### Code-field refactor L9 — real-UI verification (11 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| codes-L9 (`lanes-codes/L9-e2e`) | new; shared actions through the smoke registry | gpt-6-luna / max (orchestrator: new actions A-16/B-3/T-10/T-11 + product-vs-harness calls) | 99 min | 676 | 105 | 0 (+0) | 0 | 25 action files touched (metric reads 0: cases ran via `actions:smoke --only`) | 59 / 1 / 14 | 19 | 36 | 0 harness filed; 2 product (A-2 nameless refusal — fixed c3a740dc; A-4 all-grades clone 500 — pre-existing on main); 1 environment (full smoke needs C1 alias / `*att*` DB name) |

Cmds/case 36 is high for a 19-case lane: most cases needed a NEW action first (one-time cost); the next run on these screens should reuse them. The A-7 tier locator was repaired in the shared action after repeated hangs.

### Lane gx-chain — G-57 audit control, 13 Oct 2026

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gx-chain | interactive implementation + shared A-14 smoke | unavailable | smoke 10.1 s; total unavailable | unavailable | unavailable | 3 (+1) | 0 | 5 A-14 actions via smoke; final read reuses openClientChain | 2 / 1 / 1, plus SQL audit read-back and red/green logs | 1 browser control-change journey; 43 API + 21 UI specs | unavailable | Product G-57 reproduced red and fixed. Harness: missing preparer grant in regression setup, grouped coverage client heading, missing final JSON folder; repaired. Environment: seed-data build and inherited POSTGRES_DB; repaired. |

`lane-metrics.mjs --lane lanes-gx/chain --run lanes-gx/chain/ui --cases 1 --json` was attempted; interactive execution has no relay `events.jsonl`/`result.json`, so event-derived command counts and total wall time are unavailable. No event totals were fabricated. Three scripts are a minimal reference seed setup, guarded SQL runner, and an action-only final verification; the browser journey uses the shared smoke registry. Evidence and limitations are in `lanes-gx/chain/REPORT.md`.
### gx-c1 · G-30 approval evidence reconciliation (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Disposable scripts | Shared actions | Evidence | Cases | Cmds/case | Classification |
|---|---|---|---|---:|---:|---:|---|---|---:|---:|---|
| gx-c1 | API/SQL investigation + existing UI reads | inherited lane; no agents delegated | unavailable | 60* | 7* | 3 archived + 1 discarded setup probe | c1.readClientSheets, c1.readHistory; none changed | 1 screenshot, 5 result JSONs, no retained trace | 1 | 60* | Original discrepancy: harness chronology; no confirmed product defect. Probe harness errors corrected; optional extra-date setup refused by readiness. |

*Partial relay telemetry at reporting time from `lanes-gx/c1/evidence/lane-metrics.json`; wall/model/final command totals are unavailable until the relay finishes. Its artifact/action counters report zero/unavailable because this investigation stores sanitized JSON/PNG under `evidence/`, uses local ignored probes, and runs tools through orchestration. Counts above state the actual artifacts and actions, not those missing counters. Commands/case include graph indexing, documentation, builds and specs; disposable probes bind the supplied snapshot and reuse C-1 actions for every UI read. No new reusable UI flow was needed. Full findings: `docs/handoffs/gx-c1-investigation.md` and relay `REPORT.md`.*
### gx-adj — general financial adjustments (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gx-adj | shared action smoke, maker → checker → cancel | inherited gpt-6.1-sol/high lane; resumed interactive work | 25 min (partial relay telemetry) | 81 (partial) | 14 (partial) | 0 (+0) | 0 | p7.addComponent, p7.approveAdjustment, p7.cancelAdjustment, p4.readPayslip | 1 / 0 / 1 | 1 UI lifecycle | 81 (includes implementation/spec work) | product red proofs retained; own-worker overlap was harness; QA env guard/build setup misses were environment |

Metrics: sibling output `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/adj/evidence/lane-metrics.json`. Relay telemetry covers the inherited events only and is not the total of all resumed turns. The implementation tests cover the business matrix separately; commands/case is therefore not a pure UI-efficiency measure. No one-off selector scenario was added: the flow is registered in `tools/e2e/actions/smoke-p7-adjustment.ts`.

### gx-qb2 — Stage-B controls and UX verification, 13 Oct 2026

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gx-qb2 | shared actions; owning-role live journeys + focused smokes; native workers | parent inherited; new-flow workers gpt-6-luna/max | unavailable | 566 (partial parent stream) | 51 (partial) | 39 (+4), all namespaces; prefix tool 12 (+4) | 37 static diagnostic/privacy call sites | 70 static references; prefix tool34; 36 action/smoke files changed | 19 / 3 private sanitized / 59 | 8:5PASS/2BLOCKED/1FAIL | 71 (partial) | Harness selector/configuration/oracle retries corrected in shared actions or superseded; product Medium GX-B2-N02 and additional Low GX-B2-N01; scope/billing exact HTTP branches blocked by setup |

Metrics were run by root with the requested gx-b2 prefix. Parent `events.jsonl` is a real ongoing stream; its captured counts cover completed parent commands and do not guarantee native-child coverage. No finished `result.json` exists, so model/wall and complete totals are unavailable. Prefix counts omit scopeux artifacts and the classification namespace; all-run counts are a static inventory, not runtime action totals. Commands/case is high; remaining scenario selectors and repeated fixture diagnostics should move further into reusable actions. This lane does not claim an efficiency improvement. Raw and supplemental metrics are in `qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b2/data/`; the case report records monetary limits, five sign/readiness timings, original-clock preservation and action smokes.

### gx-qb1 — Stage-B money lifecycle, 13 Oct 2026

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector call sites | Shared actions | Evidence (shots/traces/data) | Cases | Cmds/case | Classification |
|---|---|---|---|---:|---:|---|---:|---|---|---:|---:|---|
| gx-qb1 | Shared business actions; isolated snapshot; reviewed interactive workers | gpt-6-luna/max workers (instructed); relay unavailable | unavailable | 168* | 12* | 17 (+2) | 6 evidence-only assertions/crop locators | 20 invoked; tool counts 15 static namespace refs | 43 / 4 / 28 local; 12 masked shots, no ZIP committed | 9 | 19* | 1 high product defect (client-final freshness); 1 FAIL + 8 BLOCKED groups; billing setup has no cohort work-package bindings |

*Measured by the parent with `lane-metrics.mjs`, using the existing real `lanes-gx/qb1/events.jsonl` and an empty prefix to cover all run prefixes. No `result.json` exists; counts are captured relay events, not total root/child/resumed work. Folder artifact counts include private/ignored originals, before metrics/audit metadata were added. Static action references include an unexecuted P-4 branch and miss named imports/shared smokes. Six direct selector call sites are five P-2 evidence assertions and one A-9 screenshot-region locator; business navigation and mutations use the library. Repeated harness errors prompted shared A-9/P-2 action repairs. A-10/A-9 and G-27 refusal smokes passed; P-7 edit and P-12 assembly smokes remain blocked, not verified. Raw metrics and limits: `qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b1/data/gx-b1-lane-metrics{,-notes}.json`; report in the same run folder.*

### M. AMCO Housekeeping July 2026 coverage run 01 — 11 Oct 2026, build `1edb58da` (SYNTHETIC punches)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| AMCO-REF: reader, reference, expected, synthetic punch generator (no stack) | relay; no UI | gpt-6-luna / max | see lane | — | — | 3 shared tools in `qa/coverage/tools/` | 0 | — | — | 10 | — | 0 / 0 |
| AMCO-UI stage 1 (world) | relay; shared actions | gpt-6-luna / max | 36 min | 132 | 22 | 6 created | 0 | 4 action files touched | — | 10 | 13 | harness retries only |
| AMCO-UI delta 1 (attempt 1: contracts → sheets → compute) | relay; shared actions | gpt-6-luna / max | 197 min | 841 | 142 | 36 created, 23 edited | 1 (`page.screenshot`) | 12 action files touched | — | 10 | 84 | ended at P-2 409 = our sequencing (G-41 residue) |
| AMCO-UI delta 2 (redo from `_snap_imported`) | relay; shared actions | gpt-6-luna / max | 90 min | 366 | 50 | 24 created | 0 | 2 action files touched | — | 10 | 37 | 1 product (G-42) |
| AMCO-UI delta 3 (first-day package, tax workaround, invoice) | relay; shared actions | gpt-6-luna / max | 36 min | 133 | 12 | 11 created | 0 | 2 action files touched | — | 10 | 13 | 1 missing-feature (G-43) |
| **UI total** | | | **359 min** | **1,472** | **226** | 77 | 1 | 20 | see run folder | 10 | 147 | |

The metrics script found no prefixed evidence files (`evidence` = 0) because the lane's file names do not carry the stage prefix;
the run folder holds the screenshots, traces (local only) and data files. Delta 1's commands per case (84) came from the
attempt that later had to be redone: one sequencing error (rules activated after client-final) cost a full redo. Briefs for a
client with billing rules must order **work package → rule set/profile → contracts → import → sheets** from the start.

### N. Tadamon July 2026 coverage run — r2 delta 2 (12 Oct 2026, synthetic punches)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| TAD-UI delta 2 (`lanes-tadamon/ui/out-d2`) | relay; shared actions | unavailable (`result.json` absent) | unavailable | 346 | 74 | 6 created / 4 edited (event data) | 0 | 4 shared action files touched; 0 action references discovered by the `stage1` filename prefix | 34 / 0 / 30 | 30 | 12 | 74 non-zero command events are raw relay telemetry, not a count of failed business cases. T-7 zero-row suspicion was reclassified as harness and fixed; no product defect filed at this checkpoint. |

The delta-2 lane metrics are [`delta2-lane-metrics.json`](coverage/2026-07/tadamon/runs/2026-10-12-run-01/data/delta2-lane-metrics.json). Model and wall time are unavailable because `out-d2` has no `result.json`. The `stage1` prefix yields 64 run-folder artifacts (34 screenshots and 30 data files); the lane script name filter finds no stage-prefixed run scripts, so its action-reference count is 0. Delta 3 later resolved the hire-date input, posted the advances, and completed the single r2 P-2.

### O. Tadamon July 2026 coverage run — r2 delta 3 final (12 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| TAD-UI delta 3 (`lanes-tadamon/ui/out-d3`) | relay; shared actions | unavailable (`result.json` absent) | unavailable | 77 | 9 | 2 created / 0 stage1 files in run folder | 0 | 0 references found by the stage1 run-script scan | 35 / 0 / 36 | 30 | 3 | 9 nonzero command events are raw relay telemetry, not failed business cases; no new shared actions changed and no product defect was filed. |

The final lane metrics are [`stage1-lane-metrics.json`](coverage/2026-07/tadamon/runs/2026-10-12-run-01/data/stage1-lane-metrics.json). `out-d3` has no `result.json`, so model and wall time are unavailable. The metrics scan found 71 stage-prefixed artifacts and no stage-prefixed run-folder scripts or SQL files; the authorized E-2 action calls and other business actions are documented in the journey log and evidence rather than discovered from those run-script names. P-2 was run once and the stack was stopped after the computed snapshot.

### P. Tadamon July 2026 coverage run — whole programme (orchestrator, 12 Oct 2026)

All lanes Codex `gpt-6-luna` / `max` (owner's instruction for this run). Wall times from the relay `result.json` files (written after the lane rows above).

| Lane | Wall (min) | Outcome |
|---|---:|---|
| TAD-MERGE (main + AMCO branch, 6 conflicts in shared actions) | 21 | merge 759fb550; tools/e2e + app typecheck green |
| TAD-REF (salary-family reader, cases, expected, synthetic punches) | 44 | 36 people, 900/900 formulas, 164 SIs, K-037…K-044 |
| TAD-UI stage 0 (stack + merged-action smokes) | 21 | 7 PASS (2 after harness fixes), rest N/A on p0 |
| TAD-UI delta 1 (world → import → sheets → P-2) | 134 | P-2 halted 35/36 — **our input** (BR-6a rest proration left on) |
| TAD-UI delta 2 (redo from `_snap_world` with Tadamon pay rules) | 76 | stopped at E-9 (no hire date) |
| TAD-UI delta 3 (hire dates, advances, P-2) | 36 | 27 computed, 9 halted (no SS bound) |
| TAD-UI delta 4 (P-8 bound, recompute, compare) | 30 | 36/36 computed; G-48, G-49 product (orchestrator-verified) |
| **Total** | **362** | 2 avoidable rounds (delta 1 input, delta 3 prerequisite) → PROMPT.md lessons 15–18 |

### Q. JPMC & Shadeeh July 2026 coverage — UI stage 0 (12 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---|---|---:|---:|---|
| JPMC-UI stage 0: isolated stack + T-10 smoke | interactive; Tadamon stack recipe; shared smoke registry | unavailable (primary Codex session; no relay telemetry) | unavailable | 0* | 0* | 16 setup/lifecycle scripts in folder; 0 stage-prefixed script matches (+0 SQL scripts) | 0 | `t10.inspectUnprovisionedCapture` (smoke registry; metric reference scan = 0) | 1 / 0 / 5 | 1 | 0* | 1/1 smoke PASS; runner cleanup handled with held shell; one relative tsconfig invocation corrected; 0 product defects |

* This was driven interactively without delegate `result.json` or populated `events.jsonl`. `lane-metrics.mjs` therefore reports event-derived zero command counts and zero action references; these are not the total shell work. Its stage0-prefix scan counted the smoke screenshot and five data files. The model choice was the current primary Codex session because this was routine stack setup plus one existing shared-action smoke; no delegation or action changes were needed. Raw metrics: `qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/stage0-lane-metrics.json`.

### R. JPMC & Shadeeh July 2026 coverage run — whole programme (orchestrator, 12 Oct 2026)

All lanes Codex `gpt-6-luna` / `max` (owner's instruction). Wall from relay `result.json`; commands from `lane-metrics.mjs` per delta out-dir
(the stage-0 row above under-reports: the lane read no events). No merge lane: the branch fast-forwarded onto the Tadamon branch.

| Lane | Wall (min) | Commands / failed | Outcome |
|---|---:|---:|---|
| JPMC-REF (reader map, cases, expected, synthetic punches) | 51 | — | 27 people, 799/799 formulas, SI-001…032, K-045/K-046 |
| JPMC-UI stage 0 (stack + t10 smoke) | 25 | — | stack 3580/4753, `_snap_p0` |
| JPMC-UI delta 1 (world → rules → import → sheets) | 186 | 584 / 76 | stopped before P-2 to ask the per-site run scope (by design: one run per department cell) |
| JPMC-UI delta 2 (P-2 per site, compare, deliverables) | 74 | 187 / 23 | 27/27 computed; allowances missing = **our input** (brief did not list them) |
| JPMC-UI delta 3 (allowances, BR-6a adjudication) | 21 | 102 / 14 | did not recompute (read "new sequence" as a new run) → G-55 |
| JPMC-UI delta 4 (sequence-2 recompute, final compare) | 19 | 65 / 10 | 27/27; G-49 completed-run variant (orchestrator-verified) |
| **Total** | **376** | 938 / 123 | 2 avoidable rounds (allowances not briefed; recompute = next P-2 sequence not stated) → PROMPT.md lessons 19–20 |

### S. Cementra Other July 2026 coverage — UI stage 0 (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| CEMO-UI stage 0: isolated stack + T-10 smoke | interactive; JPMC stack recipe; shared smoke registry | unavailable (primary Codex session; no relay telemetry) | unavailable | 0* | 0* | 16 setup/lifecycle scripts in folder; 0 stage-prefixed script matches (+0 SQL scripts) | 0 | `t10.inspectUnprovisionedCapture` (smoke registry; metric reference scan = 0) | 1 / 0 / 5 | 1 | 0* | 1/1 smoke PASS; one relative `tsx` path invocation corrected; 0 product defects |

* This was driven interactively without delegate `result.json` or populated `events.jsonl`. `lane-metrics.mjs` therefore reports event-derived zero command counts and zero action references; these are not the total shell work. Its stage0-prefix scan counted the smoke screenshot and five data files. The model choice was the current primary Codex session because this was routine stack setup plus one existing shared-action smoke; no delegation or action changes were needed. Raw metrics: `qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/stage0-lane-metrics.json`.

### T. Cementra Other July 2026 coverage — UI delta 1, pre-import world (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| CEMO-UI delta 1: world → `_snap_world`; import not run | interactive; shared actions | unavailable (primary Codex session; no relay telemetry) | unavailable | 0* | 0* | 32 files under `scripts/`; 801 under `sql/` (0 stage1-prefix matches) | 4 direct refusal-text reads in the one-time E-3 probes | shared action library; new E-4 manual identifier action + smoke (metric reference scan = 0) | 49 / 0 / 12 | 1 | 0* | C12 same-title second contract HTTP 409 → primary-only fallback; 1/1 new-action smoke PASS; no import; 0 confirmed product defects |

* This was driven interactively without delegate `result.json` or populated `events.jsonl`. `lane-metrics.mjs` reports event-derived zero command counts, zero action references, and zero commands/case; those are not the total shell work. Its stage1-prefix scan counted 49 screenshots and 12 data files. The four selector reads were limited to capturing the unique E-3 refusal text after the shared action submitted each probe. Metrics: `qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/stage1-lane-metrics.json`; world readback: `qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/system/world.json`.

### U. GX-QB1 Delta 2 — money lifecycle on G-63 fix (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| GX-QB1 R2: merge verification and full money lifecycle | shared actions; parent review + four workers | workers gpt-6-luna/max; metric telemetry unavailable | unavailable | 306* | 20* | 38 (+5) prefix matches; 41 (+6) whole R2 folder | 4 evidence reads/crops | 29 static references; additional registered readers/smokes listed in REPORT | 77 / 4 / 48 prefix scan; commit selects 12 shots / 0 traces / 43 SQL readbacks | 9 | 34* | 4 PASS / 2 product FAIL / 3 BLOCKED; shared harness repairs and setup/source limits documented |

* Parent command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gx/qb1-r2 --run qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b1/r2 --prefix gx-b1-r2 --cases 9 --json`. Raw metrics/limits: `r2/data/gx-b1-r2-lane-metrics.json` and `gx-b1-r2-lane-metrics-notes.json` under the run. Counts are partial relay events; one static script rerun does not count every root/worker retry, and model/wall values require a `result.json` deliberately absent from the out-dir. Prefix counts exclude generic registered-smoke artifacts, merge-smokes and timestamped SQL evidence. Four direct selectors only capture business-outcome evidence, with reusable UI flows in the library. Workers used luna/max for new actions, merge review, oracle adjudication and defect diagnosis. Rising commands/case signals harness/setup cost, but incomplete telemetry cannot prove a comparable efficiency change. Product F01 is inconsistent current-slip selection after concurrent starts; F02 is P-2 row money serialized as `undefined`. Reopen/billing setup and missing-source visibility remain explicitly blocked. P-12 assembly measured 9.33656 seconds for 11 rows; this is not a scale benchmark.

### gx-qb2 delta 3 — shared-action merge validation

| Lane | Scope | Wall/model | Parent commands / non-zero exits | Validation | Evidence / limits |
|---|---|---|---|---|---|
| gx-qb2-r3 | Merge12 shared-action/catalogue/benchmark conflicts; no new business cases | unavailable; native Luna/max reconciliation workers |69 /6 at capture, partial;1 rerun | contracts/seed-data builds; harness/root/API typechecks;7 requested smoke invocations PASS | Registry invokes shared actions;2 shell wrappers and0 run-selector calls. Live U104 fork/targeting on B2 only; other requested smokes are existing synthetic DOM fixtures. Raw logs/screenshots/IDs stay private. |

The real parent event stream is ongoing; full totals and native-child coverage are unavailable. Prefix counters omit registry action references and shell wrappers and are not zero-action claims. Initial missing E3 exports and A10 assertion narrowing were harness merge errors, corrected before the final passing checks. All pre-existing benchmark rows from both merge parents remain. Full report: `lanes-gx/qb2-r3/REPORT.md`; curated validation: `qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-b2-r3/data/merge-validation.json`.

### gx-qb3 — final operational retest (money + controls), 13–14 Oct 2026

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots/traces/data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---|---|---:|---:|---|
| gx-qb3 | shared actions only; two isolated worlds; stage snapshots | gpt-6.1-sol/high (owner choice) | 45 min (relay stopped by owner before the report) | 164 | 20 | 19 (+0) | 0 | 42 distinct (p2/p3/p4/p7/p10/p11/p12/c1/t2/t16/a13/a18); none changed | 29 masked / 4 (not committed) / 22 | 7 | 23 | 6 harness retries (alias vs label, UTC vs Amman oracle, NULL-station trim, stale strip getter, click timeout, zsh wrapper); 0 product FAILs; G-67 found by orchestrator review |

`lane-metrics.mjs --lane lanes-gx/qb3 --prefix b3 --cases 7` gave the relay counts; its script/action counters read 0 (scripts are outside the scanned prefix), so those columns are a static read. Signal: `t2.readApprovalStrip` returned a stale status before render — fix the shared action's wait rather than the scenario.

## GX verification lane A — 13 Oct 2026, build `f7dabc26`

| Lane | Model | Recorded relay wall | Commands / failed | Run scripts (+SQL) | Selector lines | Shared actions referenced | Cases | Commands/case | Outcome |
|---|---|---:|---:|---|---:|---:|---:|---:|---|
| gx-qa-a, four relay segments | luna/high + luna/max | 193 min (subtotal) | 812 / 133 (subtotal) | 47 (+15) | 0 | 38 | 5 | 162 (subtotal) | G13 PASS (T6 derived); G18 filter FAIL/projection PASS; G03 dual blocked/noT2 PASS; no-holder prerequisite blocked;22/31 completed,9 source/decision blockers; same-dayA18 offboard500 new candidate |

The exact root-lane `--prefix gx-a --cases 5` command was run by the parent; it covers only the initial 23-minute relay segment (92 commands/20 failed). Aggregate evidence is in `qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-a/data/gx-a-lane-metrics-aggregate.json`. Native follow-up workers and parent execution have no relay event stream, so total wall/commands are **unavailable**, not zero. Static action references include historical attempted fixtures, including the invalid super-admin dual-access setup; they are not a count of passing actions. Actual shared action files reviewed:7 (event stream recorded4). No direct Playwright selectors remain in the run scenarios.

Harness overhead was high:64 recorded script reruns and numerous scenario wrappers. E4 selection, C1 render waits and T2 signed-sheet readiness were fixed in the shared library. New reusable A18 offboard and A13 deactivation actions have owning-role smokes; product offboard500 is kept separate from harness failures. Oversized traces/unmasked screenshots were removed for privacy; sanitized JSON/SQL evidence remains. This run is not a like-for-like performance comparison with the baseline.


## GX lane A — Delta 2 fixture/snapshot preflight (13 Oct 2026)

| Lane | Model | Wall / commands / failed | Run scripts (+SQL) | Selector calls | Shared action references | Cases | Outcome |
|---|---|---|---|---|---|---|---|
| gx-qa-a2, native follow-up | luna/high routine reads; luna/max no-clock adjudication | unavailable; native telemetry not exported | 2 local (+0), includes unrun gated draft | 0 | 5 static; 4 actually used, discard draft unrun | 1 | Partial snapshot saved at22completed; full sheets snapshot blocked by reason-recording clarification and originalU171b private credential source. One date-join harness failure corrected; no business mutation or product defect filed. |

Metrics command used external `lanes-gx/qa-a2`, prefix `gx-a2`, cases1. Raw tool event-derived zeros from a metadata-only native telemetry file are **not execution totals**; normalized unavailable fields and scope are retained in `data/gx-a2-lane-metrics.json` under the GX-A run. No sign actions executed; no median/max is invented. The read-only absence review identifies the existing policy-derived no-clock route; live post-discard verification remains pending.


## GX lane A — Delta 3 sheets-ready fixture (13 Oct 2026)

| Lane | Model | Wall / commands / failed | Run scripts (+SQL) | Selector calls | Shared actions | Cases | Outcome |
|---|---|---|---|---|---|---|---|
| gx-qa-a3, native follow-up | luna/high, routine reuse | unavailable; native telemetry not exported | 3 gx-a3 + reused gx-a2 disposition script (+1 SQL) | 0 | 13 executed; 9 gx-a3 static references | 1 | 14 discards,9 signs,18 internal approvals,9 C-1 approvals;31 completed instances; sheets snapshot saved; active U171a3 retained. Parent optional quoting precheck corrected (harness); no business nonpass. T-7 reason-input absence is product-observation, not blocker. |

Sign action timing: Delta3 n=9 median1.143s/max1.180s/>10s0; fullJuly n=31 median1.111s/max1.180s/>10s0. Exact metric command uses external `lanes-gx/qa-a3`, prefix `gx-a3`, cases1; no result.json created. Raw event-derived zeros are not execution totals. Coverage and executed-action list: `qa/coverage/2026-07/phosphate/runs/2026-10-13-gx-verify-a/data/gx-a3-lane-metrics.json`. No shared-action/product source changes.

### U. Cementra May 2026 coverage — UI stage 0 (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| CEM05-UI stage 0: isolated stack + T-10 smoke | interactive; Cementra Other stack recipe; shared smoke registry | unavailable (primary Codex session; no relay telemetry) | unavailable | 0* | 0* | 15 setup/lifecycle scripts in folder; 0 stage0-prefixed script matches (+0 SQL scripts) | 0 | `t10.inspectUnprovisionedCapture` (smoke registry; metric script scan = 0) | 1 / 0 / 5 | 1 | 0* | 1/1 smoke PASS; first non-PTY launcher lost listeners before UI and was restarted in a held PTY; 0 product defects |

* This was driven interactively without delegate `result.json` or populated `events.jsonl`; `lane-metrics.mjs` therefore reports event-derived zero command counts and zero action references, not total shell work. Its stage0 scan found one screenshot and five data files. Wall time and model are unavailable. Metrics: [`stage0-lane-metrics.json`](coverage/2026-05/cementra/runs/2026-10-13-run-01/data/stage0-lane-metrics.json); scope: [`scope-and-environment.md`](coverage/2026-05/cementra/runs/2026-10-13-run-01/scope-and-environment.md).

### V. Cementra May 2026 coverage — UI delta 1 pre-import world (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| CEM05-UI delta 1: build world → `_snap_world`; import not run | interactive; shared actions | unavailable (primary Codex session; no relay telemetry) | unavailable | 0* | 0* | 1 stage1-prefixed script (+1 stage1 SQL) | 0 | shared action library; new `a8.createHolidayCalendar` action and A-10 null-clearing change | 55 / 0 / 18 | 1 setup lane | 0* | 1/1 A-8 action smoke PASS on disposable p0 clone; A-10 exercised; P-7 environment block deferred 10 adjustments; M33 leave skipped for missing dates; A-10 scalar-array editor limitation G-40; no import |

* This lane was driven interactively without delegate `result.json` or populated `events.jsonl`. `lane-metrics.mjs` therefore reports event-derived zero commands, failures, shared-action references and commands/case; these are not total shell work. Its `stage1` scan counted 55 screenshots and 18 data files. The shared-action reference scan only reads stage-prefixed run scripts, so its zero does not represent the UI actions recorded in the journey log. Model and wall time are unavailable. Metrics: [`stage1-lane-metrics.json`](coverage/2026-05/cementra/runs/2026-10-13-run-01/data/stage1-lane-metrics.json); complete readback: [`world.json`](coverage/2026-05/cementra/runs/2026-10-13-run-01/system/world.json); scope and evidence: [`scope-and-environment.md`](coverage/2026-05/cementra/runs/2026-10-13-run-01/scope-and-environment.md).

### W. Cementra May 2026 coverage — UI delta 3 attempt 2 (13 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---|---|---|---:|---:|---|
| CEM05-UI delta 3 attempt 2: PH acceptances, sheets, BE, P-2 seq 1+2; stop after seq2 | interactive; shared actions and read-only DB evidence | unavailable (primary Codex session; no relay telemetry) | unavailable | 207 | 23 | 2 created; 12 files in run folder; 0 SQL; 2 edited after creation | 18 script reruns (selector-call count not emitted) | 13 named shared actions; 0 shared action files touched | 14 / 0 / 23 | 22 | 9 | 21/31 sheets approved; 10 remain T-2 blocked; both P-2 sequences completed 60/60 with zero halts; G-49 reproduced; G-23/G-55 rechecked; G-63/G-64 proposed |

* Lane-metrics JSON: [stage3-lane-metrics.json](coverage/2026-05/cementra/runs/2026-10-13-run-01/data/stage3-lane-metrics.json). The 23 failed command events and 18 script reruns are not product counts by themselves; readiness blockers and every comparison difference are separately classified in the run [report](coverage/2026-05/cementra/runs/2026-10-13-run-01/REPORT.md) and [findings](coverage/2026-05/cementra/runs/2026-10-13-run-01/findings.md). Shared actions used: a17.createPersonDayAuthorization, a21.addReasonCode, c1.approveSheet, p2.readBlockers, p2.runPayroll, p2.selectPeriod, p7.addComponent, t16.approve, t2.acceptOutOfRosterViaDailySheet, t2.materialiseDailySheetFromT2, t2.signAndSend, t7.listQueueByKind, t7.readQueueOverview.

### X. Cementra Other May 2026 coverage run-01 (14 Oct 2026)

| Lane | Style | Model | Wall (relay) | Commands | Failed | Run scripts created | Shared actions used | Screenshots | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| CEMO05-REF: reference, oracle, synthetic punches | file-only; shared reader/generator | gpt-6-luna/max | 35 min | — | — | — | — | 0 | 24 | — | 0 / 0 |
| CEMO05-UI stage 0: isolated stack + T-10 smoke | Cementra May recipe | gpt-6-luna/high | 7 min | — | — | — | 1 | 1 | — | — | 0 / 0 |
| CEMO05-UI delta 1: world to `_snap_world` | shared actions + WC-API | gpt-6-luna/max | 90 min | 385 | 53 | 11 | 0 counted (4 action files touched) | 46 | — | — | verifier fix (harness) / 0 |
| CEMO05-UI delta 2: import → P-2 attempt 1 | shared actions | gpt-6-luna/max | 63 min | 297 | 36 | 13 | 14 | 10 | 24 | 12 | A-17 waits (harness) / G-75 |
| CEMO05-UI delta 3: attempt 2 (PM OT auth, sheets, P-2) | shared actions only | gpt-6-luna/max | 37 min | 119 | 21 | 0 | 11 | 8 | 24 | 5 | helper ReferenceError retry (harness) / 0 |

Metrics: `data/stage{1,2,3}-lane-metrics.json` in [the run folder](coverage/2026-05/cementra-other/runs/2026-10-14-run-01/). Attempt 2 reused every attempt-1 script (0 new), and commands per case fell from 12 to 5. Stage 1's 46 screenshots exceed proportional evidence (one per checkpoint); next run, brief «one screenshot per setup screen».

### GAS May 2026 run-01 (14 Oct 2026)

| Lane | Style | Model | Wall (relay) | Commands | Failed | Run scripts created | Shared actions used | Screenshots | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| GAS05-REF: reference, oracle, synthetic punches | file-only; shared reader/generator | gpt-6-luna/max | 56 min | — | — | — | — | 0 | 23 | — | 0 / 0 |
| GAS05-REF delta 1: conventions, OT/acceptance lists | file-only | gpt-6-luna/max | 21 min | — | — | — | — | 0 | — | — | 0 / 0 |
| GAS05-UI stage 0: isolated stack + smoke | Cementra Other May recipe | gpt-6-luna/high | 7 min | — | — | — | 1 | 0 | — | — | `a1` token harness / 0 |
| GAS05-UI delta 1: world to `_snap_world` | shared actions + adapted scripts | gpt-6-luna/max | 103 min | 492 | 73 | 5 | 0 counted (4 action files touched) | 64 | — | — | A-11 long-title selector (harness, action fixed) / 0 |
| GAS05-UI delta 2: import → sheets → P-2 → compare | shared actions | gpt-6-luna/max | 65 min | 239 | 42 | 10 | 19 | 21 | 23 | 10 | 0 / G-64, G-77 (ruling) |

Metrics: `data/stage{1,2}-lane-metrics.json` in [the run folder](coverage/2026-05/gas/runs/2026-10-14-run-01/). One P-2 was enough this time (setup order + lessons 25/29 held), versus two attempts in each earlier May run. Stage 1 still took 64 screenshots and 66 script reruns: brief «one screenshot per setup screen» and reuse the previous run's setup scripts verbatim where the shape matches.

### SHUT-UI — Shutdown Apr–May 2026, delta 3 (15 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in stage-3 scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| SHUT0405-UI delta 3: OT authorization, sheets, cycle recompute, payment freeze, P-12 settlement | interactive; shared actions + read-only API/DB evidence | unavailable (primary Codex session; no model telemetry) | unavailable | 355 | 47 | 16 created; 17 in run folder (+0 SQL); 3 edited after creation | 0 | 13 named actions | 27 / 0 / 24 | 20 | 18 | 31 OT dates/136.5 h authorized and 35 sheets completed; seq 3 priced 85 slips and 41 settlements frozen/settled; G-86 successor UI gap, G-87 historic A-17 person picker, G-88 missing P-9 advance batch, proposed G-89 BR-18 route and G-90 exchange-house route; Q-59 counters remain 0 |

Metrics: [`stage3-lane-metrics.json`](coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/data/stage3-lane-metrics.json); final report: [`REPORT.md`](coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/REPORT.md). Model and wall time are unavailable because this was an interactive primary Codex session. The 47 non-zero command events include diagnostic probes and business refusals; the delta-3 run scripts contain no direct Playwright selector calls.

### GF verification lane A — money/payroll retests (16 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (shots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| gf-qa-a | Isolated browser retests; shared actions + read-only SQL | unavailable | unavailable | 1,063 | 139 | 38 (+0) | 7 | 28 | 46 / 19 / 35 | 8 | 133 | 4 environment blocks (fixture/readiness), 1 product failure (G-84 annual follow-up); G-58 independently verified within the G-60/G-58 journey |
| gf-qa-a Delta 1 | Integrated-build retests; shared actions + read-only SQL | unavailable | unavailable | 433 | 56 | 14 (+0 SQL; 10 edited after creation) | 2 evidence-only refusal selectors | 19 names; 0 action files touched | 35 / 8 / 13 | 5 | 87 | G-64/G-82/G-84 verified; G-54 blocked by fixture; G-60 full-attendance retest blocked by fixture, prior Golden shortfall reclassified G-90 and one-absence delta noted as G-91 candidate |
| gf-qa-a Delta 3 | Read-only fixture eligibility audit; no browser journey because no full-attendance monthly candidate | unavailable | unavailable | 21 | 5 | 1 (+2 SQL read-backs) | 0 | 0 | 0 / 0 / 2 | 1 | 21 | G-60 blocked by fixture; one-absence behaviour proposed as G-91 owner question |

Metrics: [`lane-metrics.json`](coverage/gf-verify/runs/2026-10-16-qa-a/data/lane-metrics.json); detailed findings: [`REPORT.md`](coverage/gf-verify/runs/2026-10-16-qa-a/REPORT.md). The relay has no `result.json`, so model and wall time are unavailable. The 139 non-zero exits include harness retries and diagnostics; they are not failed business cases. The seven static selector lines are evidence/readback only. The lane recorded 59 script reruns and 28 distinct shared action names.

Delta 1 metrics: [`delta1-lane-metrics.json`](coverage/gf-verify/runs/2026-10-16-qa-a/data/delta1-lane-metrics.json). Delta 3: `delta3-lane-metrics.json` in the [run folder](coverage/gf-verify/runs/2026-10-16-qa-a/data/delta3-lane-metrics.json). This stage stopped at fixture eligibility: all five monthly candidates in both imported Phosphate clones had at least one absent rostered workday; no browser payroll journey or shared action was run. Its 5 non-zero command events were diagnostic/setup probes, not business failures.

The Delta 1 relay has no `result.json`, so model and wall time remain unavailable. Its 56 non-zero command events include probes, expected refusals and corrected harness attempts; the report keeps those separate from business verdicts. All Delta 1 business mutations used the shared action library.

### GF-VERIFY-B — configuration, attendance and workflow retests (16 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| GF-VERIFY-B: G-40, G-63, G-43, G-62 creation, G-75, G-87, G-73, G-74, G-61 | interactive; `@tajwal/e2e/actions`; dedicated lane B stack and QA clones | unavailable (interactive lane has no `result.json`) | unavailable | 81 | 14 | 1 created; 26 `g*` run scripts counted (+0 SQL); 1 edited after creation | 4 refusal-evidence selectors | 34 | 79 / 30 / 33 | 9 | 9 | 9 VERIFIED, including G-43 closed-month refusal after Delta 2; 0 confirmed product defects; non-zero commands include setup and harness retries, not business-failure counts |

Metrics JSON: [`lane-metrics.json`](coverage/gf-verify/runs/2026-10-16-qa-b/data/lane-metrics.json); run report: [`REPORT.md`](coverage/gf-verify/runs/2026-10-16-qa-b/REPORT.md). The latest 14 non-zero commands include stack lifecycle, exploratory reads and harness/setup corrections; all assigned business cases have separate verdicts in the report. A-9’s 25 no-evaluator rule-kind skips are recorded separately from the zero pricing skips. Delta 2 used four selectors only to verify and crop the browser’s Arabic closed-month refusal; the submission itself uses shared `e3.amendContract`.

### GF QA lane C — 16 Oct owner decisions and integrated smoke

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---|---|---:|---|---|
| GFVC-C: G-84 sick/proration, G-88 cycle recovery, G-62 correction, integrated July smoke | interactive; shared actions + browser and read-only SQL oracle | unavailable (primary Codex session; no relay telemetry) | unavailable | unavailable | unavailable | 52 in run folder; 0 SQL scripts | 59 named actions | 149 / 43 / 48 | 5 | unavailable | G-84 sick balance/wage withholding and S-1 labels (product); G-88 true nonparticipant monthly recovery blocked by fixture; G-62 verified; integrated C07 JOD 8.40 matches existing G-28 |

Metrics: [lane-metrics.json](coverage/gf-verify/runs/2026-10-16-qa-c/data/lane-metrics.json); final report: [REPORT.md](coverage/gf-verify/runs/2026-10-16-qa-c/REPORT.md). The lane-metrics script ran with an empty events file because this was interactive; unmeasured relay counters are reported as unavailable, not zero.

### G-54 browser verification — DERIVED JPMC July rest-day case (17 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-g54: R-3/R-5 rest day → T-1/T-2 → classification/sheet approvals → A-10/A-9 → P-2/P-4 | interactive; shared actions; isolated migrated JPMC clone | unavailable (primary session; no relay `result.json`) | unavailable | 403 | 45 | 3 `g54` scripts (+0 SQL scripts; 5 created in lane events) | 0 | 19; `a9.ts::dryRun` changed | 8 / 1 / 9 | 1 | 403 | 1 environment block: A-9 `NoRuleResolves` for daily-wage `pay_model`; 0 confirmed product defects |

The metric command was `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/g54 --run qa/coverage/gf-verify/runs/2026-10-17-gd-g54 --prefix g54 --cases 1 --label 'gd-g54 browser verification' --json`. The 45 non-zero command events include setup, diagnostics and expected blocker probes; they are not business-failure counts. Raw output: [g54-lane-metrics.json](coverage/gf-verify/runs/2026-10-17-gd-g54/data/g54-lane-metrics.json); run report: [REPORT.md](coverage/gf-verify/runs/2026-10-17-gd-g54/REPORT.md).

### GD QA lane 2 — G-94 and G-88 browser verification (17 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-qa2: G-94 read-only reconciliation; G-88 advance ownership/net cap | interactive Playwright; `@tajwal/e2e/actions`; isolated migrated Shutdown clones | unavailable (interactive primary session; no relay result file) | unavailable | 153 | 38 | 14 scripts (+0 SQL scripts; 3 created, 2 edited in lane events) | 0 | 29 named actions; 3 action files touched | 61 / 19 / 11 | 2 | 77 | G-94 verified; G-88 full recovery and zero recovery verified, June follow-up blocked (no June sheets); P-4 partial-override UI blocked by frozen fixture; replacement preserves one active deduction; P-12 settlement action blocked by disabled assemble button |

Metrics: [lane-metrics.json](coverage/gf-verify/runs/2026-10-17-gd-qa2/data/lane-metrics.json); run report: [REPORT.md](coverage/gf-verify/runs/2026-10-17-gd-qa2/REPORT.md). The 38 failed commands include stack/setup and diagnostic/harness attempts; they are not failed business cases. Metrics are interactive-session estimates: wall time and model telemetry are unavailable. Scenario scripts use shared actions for business flow; no direct selector call sites were found.

### GD QA lane 1 — G-91, G-92, G-82 browser verification (17 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-qa1: G-91 paid-leave carry, G-92 amendment, G-82 allowance staleness (completion) | interactive; isolated browser journeys; shared actions + read-only SQL | gpt-6-luna/max | 121 min relay; continuation unavailable | 870 | 136 | 10 created; 13 in folder (+0 SQL scripts) | 31 | 18 named actions; 3 shared action files touched | 97 (74 / 10 / 13) | 3 | 290 | G-91/G-92/G-82 VERIFIED; four G-92 P-2 runs had environment tax/SS halts but P-4/SQL money matched; 0 product defects |

Metrics: [`gd-qa1-lane-metrics.json`](coverage/gf-verify/runs/2026-10-17-gd-qa1/data/gd-qa1-lane-metrics.json); run report: [`REPORT.md`](coverage/gf-verify/runs/2026-10-17-gd-qa1/REPORT.md). The `lane-metrics.mjs` run reads the relay `result.json`/`events.jsonl` (121 minutes, gpt-6-luna/max, 870 commands, 136 non-zero exits); the G-92 completion continued interactively, so its wall time is unavailable. The non-zero exits include setup/harness corrections, diagnostics and expected P-2 halts, not business-case failures. There are 31 static selector lines in run scripts, used for screenshot masks/crops and read assertions; mutations use shared actions. There are six SQL read-back text outputs across G-91, four G-92 clones and G-82, so the metric counts 0 SQL scripts.

### G-93 QA lane 3 — sick leave vs attendance (17 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| gd-qa3 G-93: fixed-build retest on `89a1557f`; case 2 plus case 1 copy check | interactive; isolated Maint May clones; `@tajwal/e2e/actions` | gpt-6-luna/max | 125 min | 752 | 126 | 14 created; 15 in folder (+0 SQL); 10 edited after creation | 0 | 40 named actions; 10 shared action files touched | 86 / 30 / 14 | 6 | 125 | Core G-93 conflict/hold/correction behavior verified; line-price comparison uncertain (standalone 25.8064 vs PD-767 carry 25.8065); freeze blocked by 22 unrelated negative-net slips; no conflict remains open |

Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/qa3 --run qa/coverage/gf-verify/runs/2026-10-17-gd-qa3 --prefix g93 --cases 6 --label 'gd-qa3 G-93 fixed-build retest' --json`. The relay events include setup, graph review, diagnostics, expected refusals and harness retries; 126 non-zero commands are not business-case failures. The run scripts contain no direct selector calls. Raw metrics: [lane-metrics-fixed-r3.json](coverage/gf-verify/runs/2026-10-17-gd-qa3/data/lane-metrics-fixed-r3.json). Lane report: [REPORT.md](coverage/gf-verify/runs/2026-10-17-gd-qa3/REPORT.md); journey ledger: [journey-log.md](coverage/gf-verify/runs/2026-10-17-gd-qa3/journey-log.md).

### G-93 GDP QA lane A — paid leave, correction, freeze/close final retest (18 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| gdp-qaa: annual/paid-leave conflict, approved-leave correction, sick R8 and close controls | interactive shared-action journeys; migrated editable Golden May clone | gpt-6-luna/max | ≈170 min (timestamp estimate) | unavailable (346 at checkpoint) | unavailable (58 at checkpoint) | 63 in folder (55 TS + 7 shell + 1 mjs; create/rerun totals unavailable; +0 SQL scripts; 365 readback files) | 0 direct selector calls | 53 action names referenced; 1 action source touched | 59 / 27 / 41 | 5 | unavailable | 4 PASS / 1 product FAIL (correction balance); open-conflict P-11 assertion gated by settlement readiness; freeze and final P-11 close passed; 3 harness issues classified; no unrelated close blockers |

Metrics: [`lane-metrics.json`](coverage/gf-verify/runs/2026-10-18-gdp-qaa/data/lane-metrics.json); final report: [`REPORT.md`](coverage/gf-verify/runs/2026-10-18-gdp-qaa/REPORT.md); case ledger: [`journey-log.md`](coverage/gf-verify/runs/2026-10-18-gdp-qaa/journey-log.md). The relay did not export continuation command events; command totals are therefore unavailable, and the 346 / 58 values are explicitly checkpoint-only. Wall time is an approximate timestamp-based measurement. The run folder contains 27 sanitized traces, including the required case 2, case 3, and case 4 freeze/close traces. The correction balance is the sole product failure; P-11 could not expose a conflict-specific pre-resolution rejection because settlement readiness disabled proposal first.

### GDP QA lane B — G-82 post-freeze recovery (18 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| gdp-qab: G-82 fixed-build recovery retest | interactive; fresh isolated Golden May clones; shared actions + read-only SQL | gpt-6-luna/max | 169 min | 797 | 135 | 14 created; 22 in folder; 50 SQL evidence outputs | 42 locator call sites, mainly run-local evidence/masking plus the P-11 reason preview | E-3/P-2/P-4/P-7/P-10/P-11/P-12; 8 action/smoke files touched across the lane | 33 / 11 / 8 | 4 | 199 | 0 product; 1 post-close harness serialization corrected; 1 Golden May count variance (13 others vs expected 12) |

The 135 non-zero commands include setup, diagnostics and expected refusal probes; they are not business-case failures. The raw metric prefix counters do not count run-folder scripts or SQL evidence files, so the report gives the actual folder counts separately. Metrics: [gdp-qab-lane-metrics.json](coverage/gf-verify/runs/2026-10-18-gdp-qab/data/gdp-qab-lane-metrics.json); findings: [REPORT.md](coverage/gf-verify/runs/2026-10-18-gdp-qab/REPORT.md); journey ledger: [journey-log.md](coverage/gf-verify/runs/2026-10-18-gdp-qab/journey-log.md).
### GDP QA lane C — G-88 June carry recovery (18 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in run scripts | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---|---:|---:|---|---:|---|---|---:|---:|---|
| gdp-qac: G-88 May zero recovery, June carry owner, rerun and settlement | interactive Playwright; `@tajwal/e2e/actions`; isolated migrated Shutdown clones | gpt-6-luna/max requested; metrics telemetry unavailable | unavailable | 567 | 104 | 24 scripts (+0 SQL; 24 created, 18 edited) | 0 | 32 named actions; 0 shared action files touched | 103 / 38 / 77 | 1 | 567 | G-88 VERIFIED through P-12; P-5/T-7/P-10/P-11 downstream checked; 104 non-zero commands include setup/harness retries and diagnostics; no product defect |

Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gdp/qac --run qa/coverage/gf-verify/runs/2026-10-18-gdp-qac --prefix g --cases 1 --json`. Raw metrics: [g88-lane-metrics.json](coverage/gf-verify/runs/2026-10-18-gdp-qac/data/g88-lane-metrics.json); lane report: [REPORT.md](coverage/gf-verify/runs/2026-10-18-gdp-qac/REPORT.md); case ledger: [journey-log.md](coverage/gf-verify/runs/2026-10-18-gdp-qac/journey-log.md).

### Coverage presentation lane — Phosphate July, Delta 1 history (21 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in case scenarios | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---|---|---:|---:|---|
| Coverage walks: engine extraction, C02/C09/C13/C14 plus manual regression | interactive authoring and real UI journeys; isolated per-walk clones | gpt-6.1-sol/high (owner's explicit lane choice) | 56 min checkpoint | 265 | 25 | reusable walk definitions; legacy script count unavailable | 0 | 43 named actions; C-1/P-4 readiness changes | 3 / 0 / 44 case JSON | 4 | 66 | Delta 1 superseded: off-cohort people, workbook oracle and inherited tax configuration; manual PASS; C-1 harness repair retained; corrected Delta 2 results recorded below |

[Initial lane report, superseded by Delta 2](../.e2e-artifacts/walks/REPORT-delta1.md), [coverage index](../tools/e2e/walks/COVERAGE.md). Command: `node tools/e2e/bench/lane-metrics.mjs --lane .e2e-artifacts/walks/lane-metrics --run .e2e-artifacts/walks --cases 4 --label 'Coverage presentations: shared engine and four Phosphate July cases' --json`. Metrics are an interactive telemetry checkpoint including engine construction, source investigation, interrupted time, diagnostics and expected failing checks; not a pure execution comparison. The legacy metrics layout does not count nested walk artifacts/action references, so actual counts come from `.e2e-artifacts/walks/lane-metrics/walk-layout-inventory.json`; raw output is `metrics.json` alongside it. Non-zero commands include harness/setup corrections and intentionally loud oracle failures. Four case walks retain all source punches and immutable expectations; no case was dropped to improve the metric.

### Coverage presentation lane — Phosphate July, Delta 2 (21 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Run scripts (+SQL) | Selector calls in case scenarios | Shared actions used | Evidence (screenshots / traces / data) | Cases | Cmds/case | Harness / product |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| C02 E39 / C09 E20 / C13+C14 E25, written-rule expectations | interactive shared-action walks; isolated tax-free Phosphate base | gpt-6.1-sol/high | 48 min checkpoint | 240 | 14 | reusable walk definitions; legacy script count unavailable (+0 SQL scripts) | 0 | 59 named actions | 4 / 0 / 62 final case JSON | 4 | 60 | All six gates PASS; setup/harness corrections documented; no numeric mismatch; tax-scope missing-brackets halt remains |

[Delta 2 report and gate tails, superseded](../.e2e-artifacts/walks/REPORT-delta2.md), [coverage index](../tools/e2e/walks/COVERAGE.md). Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane .e2e-artifacts/walks/delta2-metrics --run .e2e-artifacts/walks --cases 4 --label 'Coverage walks Delta 2' --json`. Real command telemetry is normalized in `delta2-metrics/events.jsonl`; raw metrics and nested-layout inventory are adjacent. Counts include investigation, diagnostics and setup/harness retries; nonzero exits are not case failures. SI-033 and G-32 remain explicit source conditions. The zero-bracket environment generates a documented payroll halt while all twelve asserted numeric fields match; this is not release-readiness evidence.

### Coverage presentation lane — Phosphate July, Delta 3 (21 Oct 2026)

| Lane | Style | Model | Wall | Commands | Failed | Disposable scripts / SQL | Scenario selectors | Shared actions | Evidence shots / traces / JSON | Cases | Commands/case | Outcome |
|---|---|---|---:|---:|---:|---|---:|---:|---|---:|---:|---|
| TAX-JO2026 + computed-status gates | interactive shared-action walks; exact-name clone | gpt-6.1-sol/high | 21min checkpoint | 95 | 5 | 2 ignored orchestration scripts;0 UI scripts;0 SQL | 0 | 59 | 4 / 0 / 66 | 4 | 24 | six gates PASS; completed/computed; no tax mismatch |

[Current report, comparisons and tails](../.e2e-artifacts/walks/REPORT.md), [coverage index](../tools/e2e/walks/COVERAGE.md). Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane .e2e-artifacts/walks/delta3-metrics --run .e2e-artifacts/walks --cases 4 --label 'Coverage walks Delta 3 TAX-JO2026' --json`. Raw telemetry and nested artifact inventory are in delta3-metrics; nonzero commands include investigation/diagnostics. The previous Delta2 report is preserved as `.e2e-artifacts/walks/REPORT-delta2.md`; its zero-bracket environment is superseded.
