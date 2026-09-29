---
name: tajwal-qa-orchestration
description: How to plan, delegate and review Tajwal UI QA runs (lifecycle runs, focused QA programmes like QP-1…QP-9, fix retests) — worker-model selection per lane, the shared @tajwal/e2e business-action library, reuse-before-rewrite, evidence proportionality, harness-vs-product failure classification. Use whenever you orchestrate or execute a Tajwal QA run, write a QA lane brief, or delegate QA/Playwright work to Codex or another worker.
---

# Tajwal QA orchestration — standing operating rules (owner, 29 Sep 2026)

These rules are permanent. They exist because QA lanes spent most of their time rebuilding Playwright flows and producing mechanical evidence (a 23-case lane: 739 shell commands, 106 failed, ~4 h), not testing. The target is **less harness overhead and repeated work with the same business coverage**.

## 1. Pick the worker model per task — never one default for every lane

Choose the cheapest configuration that is still adequate for THAT task; decide it yourself (the owner does not specify it), and state the choice + one-line reason in the lane record.

| Config | Use for |
|---|---|
| `gpt-6-luna` / `high` | **Default for routine work:** deterministic UI flows, running existing `@tajwal/e2e` actions, scenario execution where the actions exist, evidence collection, porting a flow into the action library following an existing pattern, simple fixes, repetitive QA. |
| `gpt-6-sol` / `medium` | Stronger debugging: designing a NEW Playwright flow/action for a screen nobody automated, understanding unfamiliar code/UI behaviour, investigating product-vs-harness failures, ambiguous results, adjudicating a mismatch against the oracle, implementation fixes with real reasoning. |
| `gpt-6-luna` / `max` | **Exceptional only** — when deeper reasoning is genuinely needed and sol/medium is insufficient (e.g. a subtle payroll-rule oracle nobody can reproduce). Never because the task is "important". |

- **Escalate, don't grind:** if a luna/high lane fails the same step 3 times for a reasoning/debugging reason, or reports it cannot tell harness from product, resume it (same thread, `--session <threadId>`) on sol/medium. A lane already running is left on its model unless it is stuck.
- Split a mixed job into lanes by difficulty (e.g. sol/medium builds the first action for a new screen; luna/high then runs the 20 cases with it).
- Dispatch mechanics: `node ~/.codex/skills/codex-delegate/scripts/relay.mjs --brief <file> --cd <dir> --model <m> --effort <e> --sandbox danger-full-access --timeout <t> --out-dir <lane>` under `nohup … & disown` (localhost DB/API needs danger-full-access).

## 2. Business actions, not one-off scripts

- QA scenarios call **`@tajwal/e2e/actions`** (`tools/e2e/actions/<screen>.ts`, contract + catalogue in `tools/e2e/ACTIONS.md`): `e3.amendContract`, `p2.runPayroll`, `p4.readPayslip`, `t7.resolveItem`, … The action owns navigation, testids, dialogs, waits and the API response; the scenario owns the oracle comparison, SQL read-back and evidence choice.
- **Reuse before rewrite.** Before writing any Playwright code: search `ACTIONS.md`, `tools/e2e/actions/`, then earlier run scripts (`qa/*-runs/*/scripts/`). Generalise an existing action rather than adding a second implementation.
- **A missing action is added to the library, not to the run folder**, when it is reusable (almost always): add it per the contract → run its smoke (`pnpm -C tools/e2e actions:smoke -- --only <token>`) → use it from the scenario → record it in the catalogue with the build it was verified on. A disposable one-off script needs a stated reason (truly one-time probe).
- Missing `data-testid`s are added in the app without asking (standing rule), with an Arabic-text fallback kept in the action for older builds.
- Every QA lane brief says: "use `@tajwal/e2e/actions`; add missing reusable actions there; list actions added/changed in the report". The orchestrator merges library changes to main after review so the next run starts with them.

## 3. Evidence proportionality

Keep evidence that proves something; drop mechanical duplicates. Business coverage never shrinks to save time.

- **Capture** (screenshot `'shot'`, one read-only SQL read-back, JSON result): setup state at the checkpoint, each important state transition, each business outcome compared with the oracle, each refusal/permission denial, every suspected defect, final verification.
- **Full trace** (`'full'`): suspected defects (repro), the highest-risk cases of the programme, final verification of a fix retest.
- **Do not capture:** before/after pairs for navigation or reads, a screenshot per click, SQL after every step, traces for passing routine steps. Journey-log = one row per case/decision.
- Snapshots of the QA DB per major stage stay (they make retests cheap).

## 4. Harness vs product failures

Every non-PASS carries a class: **product** (UI/API behaves wrongly vs the written rule/oracle), **harness** (selector, timing, navigation, script), **environment/setup** (stack, DB, data, config), **uncertain**. `HarnessError` / `ProductError` from `@tajwal/e2e` map onto the first two.
- Repeated harness failures on the same screen = improve the shared action (or add the testid), not patch the scenario again.
- A harness failure is never filed as a product defect; a product defect needs a clean repro, fresh evidence, expected vs actual, role, downstream impact, severity.
- Lane verdicts are reviewed against the DB/oracle by the orchestrator before they are reported (lanes have misfiled harness failures as BLOCKED and halted runs as PASS).

## 5. Measure every QA lane

After each QA lane, run `node tools/e2e/bench/lane-metrics.mjs --lane <lane dir> --run <run folder> --prefix <stage> --cases <n> --json` and add a row to `qa/QA-PERFORMANCE-BENCHMARK.md` (wall, commands, failed, disposable scripts, selector calls in run scripts, shared actions used, evidence, commands/case, harness vs product). A lane whose run scripts contain selector calls, or whose commands per case rise, is a signal to add or fix actions — say so in the run report.

## 6. Unchanged QA principles (still binding)

Real customer data first; DERIVED cases change one variable and are labelled; independent expected values from the written rules (never from implementation code); owning roles, not super-admin; isolated `tajwal_qa_*` DB behind a guard; never fix product code inside a QA run; no real names/IDs in run folders; run folders are untracked. See `tools/e2e/README.md` for the harness, `qa/screen-coverage-after-run-02.md` for coverage, and the latest run folder's `REPORT.md` for state.
