# Orchestration — models, roles, fallback, session protocol

This file is binding for every implementation session. It exists so the model policy the project owner chose is executed the same way in every phase, by every session, without re-deciding it.

## 1. Roles

| Role | Who | Does | Never does |
|---|---|---|---|
| **Orchestrator** | **Opus 5** at max effort (the session model, by the owner's decision — PD-16) | Reads the phase folder, writes contracts (Zod schemas, migrations' shape, API signatures), writes the **failing tests first**, writes each brief, dispatches, reviews every diff, re-runs every gate, commits, updates `STATUS.md` | Trusts an implementer's self-report; lets an implementer commit; skips a gate because "it looked fine" |
| **Primary implementer** | **Sonnet 5 at max effort** via the `kimi-delegate` skill relay | Makes the failing tests green inside one bounded brief; leaves the work uncommitted | Commits; expands scope; touches files outside the brief's list |
| **Fallback implementer** | **Sonnet 5** (`model: "sonnet"`) via the Agent tool, or `agent(..., {model: 'sonnet'})` inside a Workflow script, or the `claude-delegate` skill (`claude -p --model sonnet`) | Takes over a brief when Sonnet 5 fails on quota (§3); may also take **parallel** tasks in a fan-out wave when Sonnet 5's lanes are saturated | Replaces Sonnet 5 while Sonnet 5 is still available for a task that is not blocked |
| **Verifier for money code** | The orchestrator (Opus 5), directly | Reviews every line that touches `Money`, `Hours`, classification buckets, rule resolution, truncation, or a `CHECK` constraint | Delegates the review of money code to any implementer |

The orchestrator model is **Opus 5** by the owner's decision (2 Sep 2026, PD-16). The roles are defined by function, not by model: if the owner later runs a session on Fable, nothing in this file changes.

Two rules that follow from the roles:

- **Tests before briefs.** A brief never says "implement X and write tests for it". The orchestrator writes the test file(s) first (red), commits them with the task id, and the brief says "make `api/test/...` green". This is what makes a cheaper implementer safe on payroll code.
- **The orchestrator commits.** One task, one reviewed commit, message `P<phase>-T<nn>: <summary>` plus the attribution trailer required by the session (Co-Authored-By and Claude-Session lines).

## 2. Sonnet 5 at max effort

### 2.1 Configuration (already applied on this machine on 2 Sep 2026)

`~/.kimi-code/config.toml` has `default_model = "kimi-code/k3"`, and both K3 aliases plus the global `[thinking]` block are set to `"max"`:

```toml
[models."kimi-code/k3"]
support_efforts = [ "low", "high", "max" ]
default_effort = "max"

[models."kimi-code/k3-256k"]
default_effort = "max"

[thinking]
enabled = true
effort = "max"
```

The relay (`~/.claude/skills/kimi-delegate/scripts/relay.mjs`) has no `--effort` flag; effort comes **only** from this config. A backup of the previous config is beside it (`config.toml.bak-20260902-092627`).

### 2.2 Preflight (run at the start of every session, before any brief)

```bash
kimi --version                                   # must succeed (0.38.0 at the time of writing)
kimi doctor                                      # "All checked config files are valid."
grep -nE 'default_model|default_effort|^effort' ~/.kimi-code/config.toml
#   expected: default_model = "kimi-code/k3" ; default_effort = "max" (twice) ; effort = "max"
node ~/.claude/skills/kimi-delegate/scripts/relay.mjs --help | head -3
```

If any line is wrong, fix the config first (the values above), re-run `kimi doctor`, and only then dispatch. **Never dispatch Sonnet 5 at a lower effort for this project.**

### 2.3 Dispatch

```bash
# one task = one brief file = one relay run; run in the background and wait for result.json
node ~/.claude/skills/kimi-delegate/scripts/relay.mjs \
  --brief  "$SCRATCH/briefs/P1-T04.txt" \
  --cd     /Users/montaser/projects/corex-customers/tajwal \
  --timeout 2h \
  --out-dir "$SCRATCH/kimi/P1-T04"
```

- `--model` is omitted on purpose: the config's `default_model` is K3 and the config carries the effort.
- `--timeout 2h` for implementation briefs; `45m` for small ones. Sonnet 5 has no timeout flag of its own.
- Up to **3 relays in parallel** (background Bash, separate `--out-dir`s). More than that and Sonnet 5's own rate limiting produces spurious failures that look like quota exhaustion.
- Rework goes through `--resume-last` or `--session <id>` with a **delta** brief, never a re-send of the full brief.
- Sonnet 5 cannot see this conversation, the GitNexus MCP, or the `.claude/` skills. Everything it must know goes in the brief or is discoverable in the repo (`CONVENTIONS.md`, the phase `spec.md`, the failing tests).
- A brief over 120 KB is rejected. Point at files instead of pasting them.

### 2.4 Review before landing (every task, no exceptions)

1. `result.json` → `status` must be `completed`; read `finalMessage` as a claim, not a fact.
2. `git status --porcelain` and `git diff` — every touched file is on the brief's allowed list; nothing else moved.
3. Run the real gates yourself: the task's test files, then `pnpm gate` (typecheck + lint + money-lint + all tests). Sonnet 5 reporting "tests pass" does not count.
4. For any change to an existing symbol: `detect_changes()` through GitNexus (the root `AGENTS.md` requires it before committing) and `impact()` when the symbol is shared.
5. Money code (§1's fourth row): read it line by line.
6. Commit with the task id. Update `STATUS.md` (task row → `done`, commit hash).

## 3. Quota exhaustion → Sonnet 5 fallback

Sonnet 5's stream carries **no token-usage field**, so exhaustion is detected from failure text, not from a counter.

### 3.1 Detection — a run is a *quota failure* when all of these hold

- `result.json` has `status: "failed"` (or `completed` with no touched files and a `finalMessage` saying it could not proceed), **and**
- `stderrTail`, `stderr.txt`, the last 50 lines of `events.jsonl`, or `finalMessage` match, case-insensitively:
  `quota | insufficient | exceed | rate.?limit | too many requests | 429 | 402 | credit | balance | usage limit | billing | subscription | out of tokens | token limit | context.?length`

Do **not** treat these as quota: `status: "timeout"` (the relay watchdog), `signal: SIGKILL` (the host killed it), `kimi_unavailable` (exit 127, binary missing), or a `config.invalid` model-alias error. Those have their own handling in §4.

### 3.2 Procedure

1. **Stop and inspect the tree.** `git status --porcelain`. If Sonnet 5 left partial edits:
   - coherent and compiling → keep them, and tell the fallback "the working tree contains partial work from a previous attempt on this task; continue from it";
   - otherwise → `git stash push -m "P1-T04 kimi-partial"` and tell the fallback the stash exists.
2. **Re-dispatch the identical brief to Sonnet 5.** Preferred, in-harness:
   ```
   Agent({ subagent_type: "general-purpose", model: "sonnet",
           description: "P1-T04 (fallback)", prompt: <the brief text, verbatim, plus the tree note from step 1> })
   ```
   Inside a Workflow script: `agent(brief, { model: 'sonnet', label: 'P1-T04:fallback', phase })`. Outside the harness: the `claude-delegate` skill with `--model sonnet`.
3. **Review exactly as §2.4.** The fallback's output gets the same scrutiny as Sonnet 5's.
4. **Log it** in `STATUS.md` → *Sonnet 5 quota log*: date/time, task id, the matched error text, what the tree state was, and that Sonnet 5 took over.
5. **Sticky for the session.** After one confirmed quota failure, route **all remaining tasks in this session to Sonnet 5**. Do not keep probing Sonnet 5 task by task; each failed probe burns time and can leave half-edits. Exception: the error text names a reset time that falls inside the session — then re-probe Sonnet 5 with one small brief after that time.
6. **Re-probe at the start of the next session** with the preflight plus one small real brief. If Sonnet 5 is back, it is primary again.

### 3.3 What does not change under fallback

The brief, the tests, the review, the commit boundary, the task order in `tasks.md`. Only the implementer changes. Sonnet 5 runs at the session's effort and gets the same "do not commit" instruction; it works in the same tree.

## 4. Other failures

| Symptom | Action |
|---|---|
| `status: "timeout"` | Inspect the tree. If the work is mostly there, `--resume-last` with a delta brief "finish and run the gates"; otherwise split the task in `tasks.md` and re-dispatch the halves. |
| `status: "failed"` with a stack trace or a Sonnet 5 crash, no quota text | One retry of the same brief with `--resume-last`. Second failure → fallback (§3.2) and log it as *non-quota fallback*. |
| `kimi_unavailable` / exit 127 | `brew install kimi-code` or fix PATH; if not fixable in five minutes, fallback for the session and log it. |
| `config.invalid` model alias | The config was edited; restore `default_model = "kimi-code/k3"` from the backup and re-run preflight. |
| Sonnet 5 touched files outside the brief | Revert those files (`git checkout -- <file>`), keep the rest, note it in the review. |
| Gates green for Sonnet 5, red for the orchestrator | Environment drift (DB not migrated, stale `node_modules`). Fix the environment, re-run; never accept the implementer's run as the gate. |

## 5. The task loop

```
for task in tasks.md (wave order):
    orchestrator: write/complete the failing tests  → commit "P<n>-T<nn>: tests (red)"
    orchestrator: write the brief from the template in §7
    dispatch:     Sonnet 5 (or Sonnet 5 per §3)
    review:       §2.4
    land:         commit "P<n>-T<nn>: <summary>"
    STATUS.md:    task row → done + hash
after the last task:
    orchestrator: run gate.md top to bottom, record the output in STATUS.md
    orchestrator: write the handoff paragraph in STATUS.md (what is done, what is open, what the next phase must know)
```

**Fan-out waves.** `tasks.md` marks which tasks may run in parallel. Run them as: up to 3 Sonnet 5 relays in the background **plus** Sonnet 5 agents through the Agent tool or a Workflow script for the remainder, when the user's session prompt contains the workflow opt-in (the README's start prompt does). Keep the Workflow under 15 agents. Sonnet 5 cannot run *inside* a Workflow script's `agent()` (Claude models only); it runs beside it through the relay.

**Waves never cross a schema boundary.** A task that changes a migration another running task depends on waits for that task. When in doubt, serialize.

## 6. Session protocol

**Start**

1. Read README → ORCHESTRATION → CONVENTIONS → DECISIONS → STATUS → the phase folder (all five files).
2. Preflight §2.2. Then `pnpm install`, `pnpm db:up`, `pnpm db:migrate`, `pnpm db:seed` (phase 0 creates these; before phase 0 exists, the preflight is only §2.2).
3. **Re-run the previous phase's `gate.md`.** If it is red, fixing it is the first task of this session and goes into `STATUS.md` as `P<n-1>-FIX-<nn>`.
4. Confirm the DD decisions the phase needs (`DECISIONS.md`). Where a value is still unconfirmed, build with the shipped default and tag the parameter `unconfirmed` in the seed — never block on it, never invent a different value silently.

**During**

- `STATUS.md` is updated after every landed task, not at the end.
- A decision that only the project owner can make (scope, money semantics with no shipped default, a customer deliverable) is written into `STATUS.md` → *Open blockers* with the exact question; work continues on everything that does not depend on it.
- If the GitNexus index is stale after new packages appear, run `node .gitnexus/run.cjs analyze` (or `npx gitnexus analyze`) once; do not use the `reindex` skill, it commits and pushes.

**End**

1. `gate.md` run in full; output pasted into `STATUS.md`.
2. Phase row → `done` (or `partial` with the last green task named).
3. Handoff paragraph: what the next phase inherits, any deviation from `spec.md` and why, any parameter left `unconfirmed`.
4. Final commit. Nothing is pushed unless the user asked.

## 7. Brief template for this repo

Sonnet 5 sees only the brief and the workspace. Fill every block; delete none.

```xml
<task>
Task P<phase>-T<nn> — <title>.
Repo: /Users/montaser/projects/corex-customers/tajwal (pnpm workspace: api/, app/, packages/contracts, packages/seed-data).
Read first: docs/phases/CONVENTIONS.md, docs/phases/phase-<n>-<slug>/spec.md §<x>, and the failing tests listed below.
Goal: make these tests green: <api/test/... paths>.
Current state: <what exists, what is stubbed, what the tests assert>.
Change: <files to create/modify, exact module/paths>.
Leave untouched: <files/dirs>. Do not add dependencies without listing them in the report.
Domain constraints that matter here: <the 3–6 rules from spec.md that this task must honour, verbatim ids: PRD-INV-x, BR-x, FR-x>.
</task>

<verification_loop>
Run before finishing and fix what they surface:
  pnpm -C api test -- <test paths>
  pnpm gate            # typecheck + lint + lint:money + all tests, all workspaces
Confirm `git status --porcelain` shows only the files listed under "Change".
</verification_loop>

<action_safety>
Scope strictly to the task. No unrelated refactors, renames or formatting sweeps. Never use JavaScript number arithmetic on money or hours — use Money/Hours from packages/contracts. Never round; the only truncation lives in packages/contracts/src/money.ts. Do NOT run git add/commit/stash; leave the work in the working tree.
</action_safety>

<structured_output_contract>
End with: (1) what changed and why, (2) files touched, (3) gate outcomes with counts, (4) deviations, open points, decisions wanted, (5) new dependencies added (or "none").
</structured_output_contract>
```

## 8. Costs and pacing

- Sonnet 5 at max effort is slow per task; size tasks to ≤ 2 hours of implementer time and keep three lanes busy rather than one.
- Sonnet 5 fallbacks cost Claude budget; log every fallback so the owner can see how much of a phase Sonnet 5 actually delivered.
- The orchestrator's own time goes to contracts, tests, money-code review and gates. If the orchestrator finds itself implementing CRUD, it is doing the implementer's job — write a brief instead.
