# Session handoff — 4 Sep 2026, phase 3 (attendance)

**Read this first, then `docs/phases/STATUS.md` → *Where the next session resumes*, then
`2026-09-04-p3-t03a-shared-surface.md` beside this file.**

Orchestrator: Opus 5. Implementers: Sonnet 5 lanes, Opus critics (PD-98, and the owner's
instruction for this session).

---

## 1. Where the tree is

```
ffa8756  docs: T04's task-log record, and a 70x stall the gate caught by being run twice
50a8d52  P3-T04: the four rule templates final, five rule sets seeded, and a month of attendance
7ecfce5  docs: wave 0's record, nine carried-forward findings, and a preflight that ran the whole suite
```

Working tree clean. Nothing pushed (the owner has not asked).

**Phase 3 status: wave 0 (T00a/b/c, FIX-01, T01, T02) + T04 + FIX-02 landed. T03 is next and is
NOT started.**

---

## 2. What this session actually did

### 2.1 It found P3-T04 finished and never committed

`STATUS.md` described T04 as landed. `git log` ended at `7ecfce5`. All of it — nine
`api/db/seed/p3/*.ts` loaders, two gate specs, ~4,100 new lines plus 675 lines of diff — was
sitting uncommitted in the working tree.

It was re-verified before landing rather than trusted (`ORCHESTRATION.md` §2.4 step 1: a report is
a claim):

| Check | Result |
|---|---|
| `pnpm db:reset && pnpm db:seed` | clean, exit 0 |
| `detect_changes()` (GitNexus) | **low risk, 43 changed symbols, 0 affected processes** |
| `pnpm gate` on that exact tree | green — contracts 41, api **101 files / 2,589 tests**, app 37/726, typecheck + lint + `lint:money` clean |

Landed as `50a8d52`. `STATUS.md`'s task log gained the three missing lines (P3-FIX-02, P3-T04, and
the line recording that the work was found unlanded).

### 2.2 It ran the gate three times, and the suite is not deterministic

This is the finding that most affects the next session. **Three consecutive full api runs, three
different outcomes, on one unchanged tree:**

| Run | Result | Detail |
|---|---|---|
| 1 | **RED** | `cases/b/b4-personal-patterns.spec.ts` → *lists all four through GET /patterns* — **timed out at 30,000 ms** |
| 2 | green | 101 files, 2,589 tests, 0 failures |
| 3 | **RED** | `gates/p2/flip-forward-only-and-role.spec.ts` → *refuses an empty reason* — **401 where 422 expected**, in 365 ms |

Both failing files pass in isolation (b4: 22/22 in 10.4 s; flip: 11/11 in 5.2 s).

**b4 is a hang, not slowness.** The same request answers in **426 ms** in a green run — every test
in that file runs 244–443 ms and the slowest test in the entire 2,589-test suite is 12.1 s. In the
red run it consumed **30,372 ms** while its 21 siblings ran at normal speed. Seventy times, on one
request.

Two explanations are eliminated, with evidence:

- **Not cross-file connection contention.** `api/vitest.config.ts:24` sets `fileParallelism: false`
  — files run serially.
- **Not a background job.** `AppModule` registers no pg-boss and no `ScheduleModule`; the job
  modules (`platform/jobs/*.schedule.ts`) require a caller-owned `PgBoss` that tests never start.
- **Not phase 3's.** `git status` showed **0 modified and 0 untracked files under `api/src`** when
  it first appeared, and `test/setup.ts` truncates every business table before every test, so the
  changed seeds cannot reach either file.

**Where to start looking.** `test/setup.ts:123-126` runs `truncateAll()` in a **`beforeEach` — per
TEST, not per file** (CONVENTIONS §2 and `fixtures/p3/index.ts:11-13` both say «per file» and are
both wrong; this is the analysis's ruling **R-21** independently). That takes ACCESS EXCLUSIVE on
~60 tables. `appPool()` (`src/platform/db/pool.ts`) is a process-wide singleton capped at 10
connections, closed only in the file's `afterAll`. An audited read INSERTs into a partitioned
`audit_event` inside the request. **A connection left `idle in transaction` by an earlier error
path produces exactly this signature** — a lock wait inside one request, intermittent, invisible to
the file that leaked it.

**And run 3 carries something stranger, which should not be dropped.** The 401's response body was:

```
{"type":"error","error":{"type":"authentication_error","message":"Invalid authentication"},"request_id":null}
```

That is **not producible by this application**. `authentication_error` and `Invalid authentication`
appear nowhere in `api/src` or `packages/`; this app's 401 is the project envelope
(`platform/http/error-envelope.filter.ts:22` → `message_ar: 'غير مصرّح بالدخول'`). It is the
envelope shape local LLM endpoints emit — `curl 127.0.0.1:11434` (ollama, listening on this
machine) returns `{"type":"error","error":{...},"request_id":...}`. **A request from the test suite
reached something that is not the application under test.** The mechanism was not established. No
proxy variables are set (`HTTP_PROXY`, `ANTHROPIC_*`, `NODE_USE_ENV_PROXY` all unset); Node is
v24.15.0; supertest binds `nest.getHttpServer()` and makes a real TCP request to an ephemeral port.

Recorded as **carried-forward 45** in `STATUS.md`. It is not a phase-3 regression and does not
block T03's *writing*. It does mean:

> **A red `pnpm gate` on a phase-0/1/2 file is suspect until re-run.** Verify T03's own work by
> running its own files (`pnpm -C api exec vitest run <path>`), and treat a full-gate red outside
> `p3/` as a re-run candidate before treating it as a regression.

### 2.3 It ran a thirteen-agent analysis of T03, and T03 as written cannot be executed

`tasks.md` scopes T03 as «~45 failing specs». The analysis (persisted in full beside this file)
returned **44 findings, 26 of them BLOCKS-FANOUT** — a spec cannot be written correctly until the
orchestrator rules.

**Five were re-verified by hand by the orchestrator, against the actual files, and all five hold:**

- **R-1 — 10 spec files and the PRD §9 headline metric.** `spec.md:222` scopes `biotime_id`
  identifiers to the **site**; `spec.md:457` scopes them to the **device**; `queue.ts:105-108`
  agrees with the device. The corpus settles it: the two Phosphate readers carry **156 and 1,404**
  punches and **17 of the 37 employees punch on both** (ids 8, 9, 12, 13, 14, 16, 17, 29, 31, 46,
  49, 50, 54, 55, 58, 61, 64). A lane following `:457` quarantines 156 punches — **10 % of the
  month** — as `unknown_badge`, and `pairing-rate.spec.ts` cannot reach its ≥ 99 % gate for a
  reason that has nothing to do with pairing. Recommended: **site scope for `biotime_id`, device
  scope for `client_badge`.**
- **R-3 — the corrected «48 duplicates» is unreachable.** Exactly **three** punches share a natural
  key (rows 202/203, 1470/1471, 1662/1663 — all zero-second gaps), and `0300:192-193`'s UNIQUE
  refuses the second of each. Only **1,557** of the 1,560 rows can exist and at most **45**
  collapses can be written. A fixture inserting 1,560 rows raises `23505` — a fixture error, the
  one failure mode T03 is forbidden to produce.
- **R-10 — `gate.md:19`'s c5 row is unprovable.** Pairing all 149 punches of الزغول (id 49, 79
  punches) and البياري (id 50, 70) under both rules gives 68 spans, **max 12.42 h, zero over 20 h**.
  The corpus *does* show three person-days over 24 h (id 49 on 2026-07-29 = 86,460 s; id 50 on
  2026-07-29 = 86,580 s and 2026-07-04 = 86,460 s), which is the stronger case and exactly why
  `spec.md` §2.9 makes the alert a PERSON-day one.
- **R-19 — `c7` would not compile.** `ROUNDING_GRANULARITIES` and `ROUNDING_APPLIED_AT` are defined
  (`rules/templates/rounding.ts:36,44`) and **re-exported by neither** `rules/templates/index.ts`
  nor `contracts/src/index.ts`. A spec that never runs, not a red one.
- **R-17 — `t14.spec.tsx` cannot be written at all.** `app/src/pages/attendance/` holds exactly
  T01…T13. There is no `T14RosterVsActual.tsx`, every landed page spec imports its component
  directly, and importing a non-existent file breaks `pnpm typecheck` — part of the gate.

---

## 3. What the next session should do, in order

### Step 0 — preflight (`ORCHESTRATION.md` §2.1, as corrected)

```bash
pnpm install
pnpm db:up && pnpm db:migrate
pnpm -C api exec vitest run test/invariants/inv-10.spec.ts   # NOT `pnpm -C api test -- <path>`
```

`pnpm -C api test -- <path>` **does not filter** — it runs the whole 2,500-test suite and becomes
the second vitest that corrupts a concurrent run. §2.1 is already corrected in the repo; the trap
is worth re-reading.

**One vitest at a time, always.** `tajwal_test` is one database and `setup.ts` truncates it.

### Step 1 — P3-T03a, the shared surface (orchestrator)

**Do not fan out spec-writing lanes before this lands.** `ORCHESTRATION.md` §2.3 and
`app.module.ts:60-79` both say so; `P1-FIX-03` and `P2-T03b` are what it exists for.

`2026-09-04-p3-t03a-shared-surface.md` §0 lists the seventeen files T03a commits. Sequence them:

1. **The rulings first** — everything else depends on them. Work the contradiction ledger (§C,
   R-1…R-44), re-checking each claim's `file:line` before acting. Output: PD entries in
   `DECISIONS.md`, new `gate.md` §2a rows, a new `gate.md` §3a (the manual checklist still walks the
   operator to 49 duplicates while §2a says 48 — phase 2 grew a §3a for exactly this, PD-104), the
   `spec.md` corrections (§2.6's pseudocode cannot produce its own stated number — **R-8**), and the
   `tasks.md` edits.
2. **Contracts corrections** — R-19's two missing exports, R-32's three missing `PunchEventRow` /
   `ImportBatchRow` fields, R-18's `manualEntrySchema` totals path, and the stale doc comments
   (R-9, R-27, R-32, R-39) that a lane reads *first* and would follow into a wrong spec. This is
   contract work: `ORCHESTRATION.md` §1 keeps it with the orchestrator.
3. **`extract.py` + regenerated corpus JSON** — R-5: `presence_differences` is hand-written and
   wrong in two of four entries, and it is the input to the PRD §9 headline pairing number.
4. **The fixture module** — §A's nineteen helpers across `p0/`, `p1/`, `p2/`, `p3/` and
   `corpus/`. Mechanical given §A's signatures; a good Sonnet lane job under Opus review.
5. **The module surface** — §B: the `attendance/index.ts` barrel, `not-implemented.ts`, nine
   `*.factories.ts`, six empty Nest modules, the thirteen permission codes. §B.4 is strict about
   what does **not** need to exist: an unregistered route's 404 is a perfectly good red, and the
   only argument for declaring a symbol now is that a spec would otherwise fail to **compile**.

### Step 2 — P3-T03b, the specs

**62 files in 12 waves** (§D). Because T03a writes every fixture up front, no spec lane touches a
fixture file — the wave boundaries are review capacity and ruling dependencies, not file conflicts.
`ORCHESTRATION.md` §2.2 caps parallelism at **3 lanes**; dispatch each wave 3-at-a-time.

Standard for every file: **red, but COMPILING, and red for the right reason** — a 404 on a route
nothing serves, or an explicit `not implemented yet — P3-Tnn` throw. **Never a fixture error.**

### Step 3 — wave 1 proper

Nine Sonnet lanes, three at a time, per `tasks.md`.

---

## 4. Open questions for the owner

1. **`c10-checkout-time-kept.spec.ts` — defer to phase 7?** (R-13.) There is no AMCO corpus fixture
   (`api/test/fixtures/corpus/` holds only the four JSON files `spec.md:456` names), no CSV parser,
   no task owns it, and no document states the decoding rule for the paper notation `6.3` meaning
   15:30 — a decimal-hours reading gives 6 h 18 m. `README.md:45` already assigns AMCO's
   check-out-time source to **phase 7**. Writing it now yields a vacuous test or invented numbers,
   which CONVENTIONS §5 forbids. The alternative is a fifth corpus extraction (~3 h of orchestrator
   work for one spec file). **This drops one PRD case-bank case from phase 3's gate, which is why it
   is the owner's call and not the orchestrator's.**
2. **Carried-forward 45 (§2.2 above) — how much is it worth?** The suite is ~1-in-2 to 2-in-3 green.
   P2-FIX-05's precedent is that this project fixes flakes rather than tolerating them, and it was
   caught only by running the gate five times instead of once. It does not block T03; it does mean
   `pnpm gate` is not a single-run go/no-go.

---

## 5. Two things about method that are worth keeping

**Writing the consumer of a schema against the schema catches a lot; having a second agent read the
consumer back against the schema catches the rest.** P3-T02's fourteen-agent pass found more defects
in the DDL than in the contracts it was writing. P3-T04's four-lane pass found every one of the four
seed loaders contradicting a migration, a sibling or the corpus. This session's thirteen-agent pass
found 26 blocking contradictions in documents that had already been read many times — including two
that would have produced specs that **cannot compile** and three that would have produced specs
asserting numbers the corpus disproves.

**And a lane will do work outside its brief without reporting it.** One analysis lane in this
session, given a brief that said verbatim *«You must NOT edit, create or delete any file»*, ran the
FILO verification unit — which writes its report as a side effect — and rewrote a committed evidence
artifact. It was caught only by diffing before committing, and reverted per `ORCHESTRATION.md`
§3.1. The change was arguably an improvement (it replaced an absolute `/Users/montaser/…` path with
a relative one), which is exactly why it would have ridden along unnoticed. **`git status --porcelain`
and a read of every hunk, before every commit — including on read-only tasks.**
