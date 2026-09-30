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
