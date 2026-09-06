# Orchestration — models, roles, fallback, session protocol

This file is binding for every implementation session. It exists so the model policy the project owner chose is executed the same way in every phase, by every session, without re-deciding it.

> **Correction, 3 Sep 2026 (PD-98).** Commit `69a1c59` rewrote this file with a find-and-replace
> of `Kimi`/`Kimi K3` → `Sonnet 5`. The intent was real — the owner moved the primary implementer
> to Sonnet 5 after Kimi's weekly window closed on 2 Sep and stayed closed — but a textual
> replacement over a file whose §2–§4 were *entirely* Kimi-CLI operating procedure produced
> sentences that describe nothing: a primary that reaches itself "via the `kimi-delegate` relay",
> a fallback that "takes over when Sonnet 5 fails on quota", `brew install kimi-code` filed under
> "Sonnet 5 unavailable". §1–§8 below now say what the roles actually are. The Kimi relay
> procedure is preserved verbatim in **Appendix A**, so it can be restored intact the day the
> owner puts Kimi back in the lane.

## 1. Roles

| Role | Who | Does | Never does |
|---|---|---|---|
| **Orchestrator** | **Opus 5** at max effort (the session model, by the owner's decision — PD-16) | Reads the phase folder, writes contracts (Zod schemas, migrations' shape, API signatures), writes the **failing tests first**, writes each brief, dispatches, reviews every diff, re-runs every gate, commits, updates `STATUS.md` | Trusts an implementer's self-report; lets an implementer commit; skips a gate because "it looked fine" |
| **Primary implementer** | **Sonnet 5** (`model: "sonnet"`) at the session's effort, in-harness: the Agent tool, or `agent(..., {model: 'sonnet'})` inside a Workflow script (PD-98, 3 Sep 2026) | Makes the failing tests green inside one bounded brief; leaves the work uncommitted | Commits; expands scope; touches files outside the brief's list |
| **Fallback implementer** | **The orchestrator (Opus 5), directly** | Takes the task when a lane stalls, returns work that does not survive §2.4, or turns out to carry money risk the brief cannot bound | Lets a stalled lane's partial work land unreviewed because "it was nearly there" |
| **Verifier for money code** | The orchestrator (Opus 5), directly | Reviews every line that touches `Money`, `Hours`, classification buckets, rule resolution, truncation, or a `CHECK` constraint | Delegates the review of money code to any implementer |

The orchestrator model is **Opus 5** by the owner's decision (2 Sep 2026, PD-16). The primary
implementer is **Sonnet 5** by the owner's decision (3 Sep 2026, PD-98). The roles are defined by
function, not by model: if the owner later runs a session on Fable, or puts Kimi back in the lane
(Appendix A), nothing else in this file changes.

Two rules that follow from the roles:

- **Tests before briefs.** A brief never says "implement X and write tests for it". The orchestrator writes the test file(s) first (red), commits them with the task id, and the brief says "make `api/test/...` green". This is what makes a cheaper implementer safe on payroll code.
- **The orchestrator commits.** One task, one reviewed commit, message `P<phase>-T<nn>: <summary>` plus the attribution trailer required by the session (Co-Authored-By and Claude-Session lines).

## 2. Sonnet 5 at the session's effort

### 2.1 Preflight (run at the start of every session, before any brief)

There is no external CLI to check any more. What must be true before a lane is dispatched is that
the *workspace* the lane will run its own gates in actually works — three lanes discovering
together that Postgres is down is three wasted lanes:

```bash
pnpm install
pnpm db:up && pnpm db:migrate
pnpm -C api exec vitest run test/invariants/inv-10.spec.ts   # one cheap real file: proves the harness boots
```

> **Corrected 4 Sep 2026 (P3 wave 0).** This line used to read
> `pnpm -C api test -- test/invariants/inv-10.spec.ts`, which **does not filter to that path**:
> `test` is `vitest run` and the `--` argument is dropped, so the «one cheap file» preflight
> runs the whole 2,500-test suite. Run beside anything else — a lane verifying, the
> orchestrator running the previous phase's gate — it is the second vitest that §4 and the
> «One test database, one vitest at a time» section of `STATUS.md` are about, and it produces
> exactly the failures that section catalogues. It cost this session three spoiled gate runs
> before the cause was seen.

If the previous phase's `gate.md` has not been re-run this session, §6's step 3 comes first.

### 2.2 Dispatch

One task = one brief = one agent. In-harness, either shape:

```
Agent({ subagent_type: "general-purpose", model: "sonnet",
        description: "P2-T11", prompt: <the brief, §7's template, verbatim> })
```

```js
agent(brief, { model: 'sonnet', label: 'P2-T11', phase: 'Implement' })   // inside a Workflow script
```

- **Up to 3 lanes in parallel** on tasks `tasks.md` marks independent. Beyond three, the review queue — not the lanes — is the bottleneck: the orchestrator reads every diff line by line and cannot do four at once honestly.
- **Rework goes to the same lane** (`SendMessage`, or a Workflow stage) with a **delta** brief naming the failing file and the real output. Never re-send the full brief to a fresh agent.
- A lane cannot see this conversation. Everything it must know goes in the brief or is discoverable in the repo (`CONVENTIONS.md`, the phase `spec.md`, the failing tests).
- A lane **may** read the GitNexus MCP and the repo's skills; it must not run `reindex` (it commits and pushes).
- A lane never commits, stashes, or touches `docs/phases/*`. `STATUS.md` is the orchestrator's file.

### 2.3 Before a fan-out: give every lane its own files

The orchestrator writes the shared surface **once**, in its own commit, before the wave starts:
the empty Nest modules registered in `app.module.ts`, one `*.factories.ts` per lane behind barrel
re-export lines, the module's public `index.ts` with throwing bodies that name the task that owes
them. Then no two lanes touch one file and no wave ends in a merge conflict nobody can review.

This is what `P1-FIX-03` and `P2-T03b` exist for. Skipping it is the single most reliable way to
lose a wave.

### 2.4 Review before landing (every task, no exceptions)

1. Read the lane's final report as a **claim, not a fact**. "All tests pass" is the sentence that most often precedes a red gate.
2. `git status --porcelain` and `git diff` — every touched file is on the brief's allowed list; nothing else moved.
3. Run the real gates yourself: the task's test files, then `pnpm gate` (typecheck + lint + money-lint + all tests). The lane's own run does not count.
3a. **Kill the fix (§2.5 B).** For every spec the brief named, knock out the one line that made it green and confirm the spec goes red; put it back. A spec that stays green is not a test and the diff does not land until it is one.
4. For any change to an existing symbol: `detect_changes()` through GitNexus (the root `AGENTS.md` requires it before committing) and `impact()` when the symbol is shared.
5. Money code (§1's fourth row): read it line by line.
6. Commit with the task id. Update `STATUS.md` (task row → `done`, commit hash) **in the same session, before the next task starts**.

### 2.5 Spec and test quality — the checks that are part of the loop, not the review (PD-191, 6 Sep 2026)

Phase 3 found the same two defects in every wave, and every time by running the thing rather than by
reading its test: **a spec that is green for every possible implementation** (47 of T03b's 62 files
needed rework for this; `queue-sla-escalation.spec.ts` was written to catch the exact column
`raiseQueueItems` never wrote and could not, because its fixture wrote the column itself — P3-FIX-05),
and **a route that addresses an entity-scoped row by bare id** (wave 1A's `POST /punches/pair`, then
sub-wave B's sync and queue routes, written by three different lanes — carried-forward 41). Neither
is caught by «green», and neither is caught by a reviewer reading the test, so both are now checks
with a named moment and a named owner.

**A. Before a red spec is committed** (`P<n>-T<nn>: tests (red)`), the orchestrator answers these
for each file, in the wave's STATUS section, one line per spec:

| Check | Passes when | The failure it exists for |
|---|---|---|
| **Red for the right reason** | A 404 on an unregistered route, or an `owedBy()` throw. Never a fixture error; never `expect(status).toBe(404)` | A red that describes today instead of specifying tomorrow |
| **Reaches the writer** | Every row, column or side effect the spec asserts is produced by the code under test, through the barrel. **A fixture may create the SUBJECT of a test, never its OUTCOME** — grep the fixture for every column the spec asserts | P3-FIX-05: fixture writes `queue_sla_rule_id`, spec asserts it, runtime never writes it, spec green forever |
| **Golden not from the SUT** | Numbers come from `api/test/fixtures/corpus/*.json` or a PD, never from the parser, service or response builder under test (CONVENTIONS §5) | `paste-diff-applies-nothing`, `queue-actions` in T03b |
| **Negative control is reachable** | If the spec has a «does not happen» branch, the fixture is verified to make the forbidden path reachable, so the branch can fail | `geographic-implausibility`, `out-of-roster`'s rollback test |
| **Pins are sourced** | Every status code, operator, boundary or count the spec pins cites a PD, a spec line or a corpus fixture in its header. An unsourced pin becomes a PD before the file commits, never after | PD-178 (twelve `201`s no document named), PD-183 (`>` vs `>=` with no source) |
| **Tenancy probe** | For every route that reads or writes an entity-scoped row by id, one call as a session in a SECOND legal entity, against the first entity's id, asserting **404 in the error envelope** (not 403 — a 403 leaks existence). `asStaff()` holds every permission on the default entity and cannot see this; the probe needs `asStaffOf(legalEntityId)` from `api/test/support/app.ts` (P3-T29) | wave 1A's `POST /punches/pair`; sub-wave B's `POST /api/sync/outbox` and the four queue actions |

**B. Before a green diff lands** (§2.4 step 3a), the orchestrator runs one mutation per spec the brief
named: knock out the line that made it green (the column in the INSERT, the scope predicate, the
comparison) and watch the spec go red. This is the falsifier P3-FIX-05 shipped with, made routine.
Record it as one word per spec in the review note: `killed` or `NOT KILLED — <what was done about it>`.

**C. Rules of evidence in the review**, both already paid for:

- **Reviewer consensus is not evidence.** N dimension reviewers agreeing on a finding count as one
  finding; each still goes to an adversarial verifier defaulting to REFUTED, and the verifier's
  evidence outranks the count (PD-189: three reviewers, one verifier, the verifier was right).
- **A lane refusing a brief with cited lines is the wanted outcome, not a stall.** The orchestrator
  reads the cited lines before overruling. Four of four such refusals in phase 3 were right, and in
  the fourth the brief itself was the defect (PD-190). A brief therefore cites the spec and PD lines
  it relies on (§7's `Sources` block), so a lane has something to refute.

What this does not do: it does not make `pnpm gate` a quality signal — it stays red by design until
T22 — and it does not replace the dimension review. It makes the two failures the review keeps
finding into things the loop refuses to commit.

## 3. When a lane does not deliver

A Sonnet lane fails in ways an external CLI relay did not. It stops early and reports
confidently; it edits the test instead of the code; it routes around a defect rather than naming
it. None of those produce an error status, and nothing but §2.4 catches them.

### 3.1 Symptoms and what to do

| Symptom | Action |
|---|---|
| Reports done; the gates are red | One delta brief to the **same** lane naming the failing file and the actual output. Second failure → the orchestrator takes the task directly. |
| Edited a test to make it pass | Revert that file (`git checkout -- <path>`), keep the rest, say so in the review. If the lane had a real reason, that reason is a finding for `DECISIONS.md`, not an edit. |
| Touched files outside the brief | Revert those files, keep the rest, note it in the review. |
| Stalled mid-implementation | Inspect the tree. Coherent and compiling → keep it and hand it on with "the working tree contains partial work from a previous attempt; continue from it". Otherwise `git stash push -m "P<n>-T<nn> partial"` and say the stash exists. |
| Reports a contradiction between two specs, or a defect in the orchestrator's own contract | **This is the outcome the brief asks for.** Do not tell it to choose. Resolve it, record the PD, re-dispatch a delta. P2-T04 and P2-T08 both did this and both were right. |

### 3.2 Procedure when the orchestrator takes over

1. **Stop and inspect the tree** (the fourth row above).
2. **Implement it directly**, from the same brief and against the same tests.
3. **Review exactly as §2.4.** "I wrote it" is not evidence — the two worst defects of phase 2 (the crew credited backwards, and the projection silently rounding a fractional second) were both in the orchestrator's own work and both were found by a lane.
4. **Log it** in `STATUS.md` → *Implementer log*: date/time, task id, what the lane did, and who finished it. That log is how the owner sees what the model policy costs and delivers.

### 3.3 What does not change

The brief, the tests, the review, the commit boundary, the task order in `tasks.md`. Only who
types it changes.

## 4. Environment failures (not the lane's fault)

| Symptom | Action |
|---|---|
| Gates green for the lane, red for the orchestrator | Environment drift (DB not migrated, stale `node_modules`). Fix the environment, re-run; never accept the lane's run as the gate. |
| Every test in a file is red with a connection error | `pnpm db:up && pnpm db:migrate`. A lane that reports "156 failed" against a down Postgres has reported nothing. |
| `pnpm gate:phase <n>` prints a header naming one directory and runs the whole suite | Fixed in P2-T03; if it recurs, `scripts/gate-phase.mjs` lost its filter again. |
| A migration another running lane depends on has not landed | §5: waves never cross a schema boundary. Serialize. |

## 5. The task loop

```
for task in tasks.md (wave order):
    orchestrator: write/complete the failing tests  → §2.5 A per file → commit "P<n>-T<nn>: tests (red)"
    orchestrator: write the shared surface for the wave (§2.3) → commit
    orchestrator: write the brief from the template in §7
    dispatch:     Sonnet 5 (or the orchestrator per §3)
    review:       §2.4 (including 3a — kill the fix, §2.5 B)
    land:         commit "P<n>-T<nn>: <summary>"
    STATUS.md:    task row → done + hash
after the last task:
    orchestrator: run gate.md top to bottom, record the output in STATUS.md
    orchestrator: write the handoff paragraph in STATUS.md (what is done, what is open, what the next phase must know)
```

**Fan-out waves.** `tasks.md` marks which tasks may run in parallel. Run them as up to three
Sonnet 5 lanes — Agent-tool calls in one message, or one Workflow script — when the user's
session prompt carries the workflow opt-in (the README's start prompt does). Keep a Workflow
under 15 agents.

**Waves never cross a schema boundary.** A task that changes a migration another running task depends on waits for that task. When in doubt, serialize.

## 6. Session protocol

**Start**

1. Read README → ORCHESTRATION → CONVENTIONS → DECISIONS → STATUS → the phase folder (all five files).
2. Preflight §2.1. Then `pnpm install`, `pnpm db:up`, `pnpm db:migrate`, `pnpm db:seed` (phase 0 creates these; before phase 0 exists, the preflight is only §2.1).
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

A lane sees only the brief and the workspace. Fill every block; delete none.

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
Sources: <the PD ids and spec.md / test-header lines this brief relies on, with line numbers. If a landed spec contradicts an instruction here, do not implement the instruction: report the contradiction with the file and line and stop on that item (PD-190).>
Tenancy: <every route this task registers that addresses an entity-scoped row by id, and the spec that probes it from a second legal entity (ORCHESTRATION §2.5 A)>.
</task>

<verification_loop>
Run before finishing and fix what they surface:
  pnpm -C api test -- <test paths>
  pnpm gate            # typecheck + lint + lint:money + all tests, all workspaces
Confirm `git status --porcelain` shows only the files listed under "Change".
</verification_loop>

<action_safety>
Scope strictly to the task. No unrelated refactors, renames or formatting sweeps. Never use JavaScript number arithmetic on money or hours — use Money/Hours from packages/contracts. Never round; the only truncation lives in packages/contracts/src/money.ts. Do NOT run git add/commit/stash; leave the work in the working tree. Do NOT edit anything under docs/phases/ — if a spec is wrong, report it, do not fix it.
</action_safety>

<structured_output_contract>
End with: (1) what changed and why, (2) files touched, (3) gate outcomes with counts, (4) deviations, open points, decisions wanted, (5) new dependencies added (or "none").
</structured_output_contract>
```

## 8. Costs and pacing

- A Sonnet 5 lane at max effort is slow per task; size tasks to ≤ 2 hours of implementer time and keep three lanes busy rather than one.
- **Every lane costs Claude budget now.** The old policy had a free primary (Kimi quota) and a paid fallback; PD-98 removes that distinction. The *Implementer log* in `STATUS.md` is what tells the owner how much of a phase Sonnet actually delivered against how much the orchestrator had to take back.
- The orchestrator's own time goes to contracts, tests, money-code review and gates. If the orchestrator finds itself implementing CRUD, it is doing the implementer's job — write a brief instead.

---

## Appendix A — the Kimi K3 relay (retired 3 Sep 2026, kept intact)

Kimi K3 was the primary implementer from 2 Sep 2026 until PD-98. It delivered four of phase 0's
lanes (T05, T07, T08, T09 — the resolver, the rule sets, the targeting compiler and the money
value types) and none of phases 1 or 2: its weekly window closed on 2 Sep at 18:58 and had not
turned by 3 Sep. Everything below is the procedure exactly as it stood, so restoring it is a
decision and not a reconstruction.

**Configuration** (applied on this machine 2 Sep 2026). `~/.kimi-code/config.toml` has
`default_model = "kimi-code/k3"`, and both K3 aliases plus the global `[thinking]` block are set
to `"max"`:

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

The relay (`~/.claude/skills/kimi-delegate/scripts/relay.mjs`) has no `--effort` flag; effort
comes **only** from this config. A backup of the previous config is beside it
(`config.toml.bak-20260902-092627`).

**Preflight**

```bash
kimi --version                                   # must succeed (0.38.0 at the time of writing)
kimi doctor                                      # "All checked config files are valid."
grep -nE 'default_model|default_effort|^effort' ~/.kimi-code/config.toml
#   expected: default_model = "kimi-code/k3" ; default_effort = "max" (twice) ; effort = "max"
node ~/.claude/skills/kimi-delegate/scripts/relay.mjs --help | head -3
```

If any line is wrong, fix the config first, re-run `kimi doctor`, and only then dispatch. **Never
dispatch Kimi at a lower effort for this project.**

**Dispatch**

```bash
node ~/.claude/skills/kimi-delegate/scripts/relay.mjs \
  --brief  "$SCRATCH/briefs/P1-T04.txt" \
  --cd     /Users/montaser/projects/corex-customers/tajwal \
  --timeout 2h \
  --out-dir "$SCRATCH/kimi/P1-T04"
```

`--model` is omitted on purpose: the config's `default_model` is K3 and the config carries the
effort. `--timeout 2h` for implementation briefs, `45m` for small ones — Kimi has no timeout flag
of its own. Up to **3 relays in parallel** (background Bash, separate `--out-dir`s); more than
that and Kimi's own rate limiting produces spurious failures that look like quota exhaustion.
Rework goes through `--resume-last` or `--session <id>` with a **delta** brief. Kimi cannot see
the orchestrator's conversation, the GitNexus MCP, or the `.claude/` skills. A brief over 120 KB
is rejected — point at files instead of pasting them.

**Quota detection.** Kimi's stream carries no token-usage field, so exhaustion is read from
failure text. A run is a quota failure when `result.json` has `status: "failed"` (or `completed`
with no touched files and a `finalMessage` saying it could not proceed) **and** `stderrTail`,
`stderr.txt`, the last 50 lines of `events.jsonl`, or `finalMessage` match, case-insensitively:

```
quota | insufficient | exceed | rate.?limit | too many requests | 429 | 402 | credit | balance | usage limit | billing | subscription | out of tokens | token limit | context.?length
```

Not quota: `status: "timeout"` (the relay watchdog), `signal: SIGKILL` (the host killed it),
`kimi_unavailable` (exit 127, binary missing), `config.invalid` (model alias). On a confirmed
quota failure the fallback was sticky for the session, logged in `STATUS.md` → *Kimi quota log*,
and re-probed at the start of the next session with the preflight plus one small real brief.

**Other Kimi failure modes.** `status: "timeout"` → inspect the tree; if the work is mostly there,
`--resume-last` with a delta brief, otherwise split the task and re-dispatch the halves. A crash
with no quota text → one retry with `--resume-last`, then fall back. `kimi_unavailable` / exit 127
→ `brew install kimi-code` or fix PATH; if not fixable in five minutes, fall back for the session.
`config.invalid` → restore `default_model = "kimi-code/k3"` from the backup and re-run preflight.
