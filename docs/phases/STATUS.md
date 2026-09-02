# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | **done** | 2026-09-02 | 2026-09-02 · c6c4d9e | c6c4d9e | DD-1 confirmed at kickoff: PD-1 shipped default (Node 24 · NestJS 11 · Drizzle · PostgreSQL 16) |
| 1 | Org, identity, access | in progress (last green: P1-T02) | 2026-09-02 | | 9739484 | wave 0 done. T03/T04/T05 landed as WIP and are NOT done — resume there |
| 2 | Rostering | not started | | | | س6 open — ships `split_at_handover` |
| 3 | Attendance | not started | | | | needs BioTime credentials for the live pull only; the importer works on the export files in `docs/files-sent-from-them` |
| 4 | Classification | not started | | | | |
| 5 | Payroll | not started | | | | needs the corpus fixtures (venv + openpyxl, see phase-5/gate.md) |
| 6 | Workflow & portals | not started | | | | may run in parallel with 5 |
| 7 | Billing | not started | | | | area not yet client-reviewed |
| 8 | Reporting & migration | not started | | | | waits for customer report templates |

Status values: `not started` · `in progress (last green: P<n>-T<nn>)` · `partial (gate red: <what>)` · `done`.

## Task log

Append one line per landed task: `YYYY-MM-DD HH:MM · P<n>-T<nn> · <implementer: kimi-k3 | sonnet-5 | opus-5 (orchestrator did it directly)> · <commit> · <one-line note>`

2026-09-02 10:30 · P0-T01 · opus-5 (orchestrator did it directly) · ee11ed9 · pnpm workspace, PostgreSQL 16 compose, NestJS 11 api skeleton, packages/contracts + packages/seed-data (PD-7 move); install · db:up · typecheck · lint · test · app build · api boot all green
2026-09-02 10:35 · P0-T02 · opus-5 (orchestrator did it directly) · 7263268 · db platform: migration runner (checksum-locked, advisory-locked, one transaction each), migrations 0001–0003, app role with no DELETE grant, platform/time.ts (Asia/Amman, asOf, excludeOverlap), test harness against tajwal_test; 8/8 platform specs green, db:reset rebuilds both databases from scratch
2026-09-02 10:45 · P0-T03 · opus-5 (orchestrator did it directly) · 138786f · Money/Hours contract with throwing bodies, 17 contract specs + INV-5 suite + lint:money skeleton and 14 fixtures; RED by design — `pnpm gate` stays red until P0-T05 implements them (CONVENTIONS §7 sanctions `tests (red)` commits)
2026-09-02 10:55 · P0-T04a · opus-5 (orchestrator did it directly) · c4fb215 · kernel schema: migrations 0004 audit · 0005 iam · 0006 rules · 0007 partitions · 0008 platform (added; T06's trigger becomes 0009); rules/targeting/trace/error contracts; kernel API signatures with throwing bodies; INV-10 (10 specs), INV-15 (8) and partitions (10) all GREEN against the real database
2026-09-02 11:45 · P0-T04b · opus-5 (orchestrator did it directly, 13-agent workflow drafted the specs) · d164a7c · 22 gate specs + 3 invariant suites + authz matrix + shared fixtures = 611 tests, 117 green / 494 red on P0-T06…T14 stubs; closed 9 contract gaps as PD-22…PD-30
2026-09-02 12:05 · P0-T05 · kimi-k3 (max effort) · f1d00b3 · Money/Hours/truncate + lint:money implemented; 24/24 contract specs and 18/18 INV-5 green, lint:money clean on the repo. Orchestrator review changed one thing: Money.toString() now THROWS on a value carrying more decimals than its scale instead of silently cutting it — a display method that cuts is a second truncation point, which is what INV-6 forbids
2026-09-02 12:40 · P0-T11 (tests) · opus-5 (orchestrator did it directly) · 53f1aa5 · api-client and auth-boundary specs written red; tasks.md named them but nothing had written them
2026-09-02 12:55 · P0-T06 · sonnet-5 (Kimi's three lanes saturated) · 87a7f6f · audit writer, override service, migration 0009 override_to_ledger trigger; 29/29 green. Orchestrator review found approve()/reject() dropping their reason — a sensitive action leaving no record of why — now required and written to audit_event in the same transaction
2026-09-02 13:00 · P0-T09 · kimi-k3 (max effort) · 0264535 · targeting compiler, resolver, trace store; 57/57 green incl. 14 trees x 1,000 subjects agreeing across matches() and toSql(). Orchestrator review restricted resolution to the SYSTEM set: an activated site_profile would have silently overridden it
2026-09-02 13:20 · P0-T08 · kimi-k3 (max effort) · e0f4b2c · rule sets, rules, the 24 template schemas, fork/diff/versionHash; 47/47 green
2026-09-02 14:20 · P0-T13 · kimi-k3 then sonnet-5 (quota) · 8d09afe · dry run, activation guardrails, pay_model.monthly at 576.9230; 16/16 green. Orchestrator found saveRule() never moved rule_set.version_hash, so the stale-report guard could never fire from a real edit
2026-09-02 14:55 · P0-T10 · kimi-k3 then sonnet-5 (quota) · 0d71394 · the platform chain: idempotency with an in_flight claim, the error envelope, trace ids, pagination with totals, SSE, the test harness; 29/30
2026-09-02 14:55 · P0-T12 · sonnet-5 (quota fallback) · 0d71394 · the completeness check, its cohort source over every targetable attribute incl. person_id, and the BR-3 pair; 18/18 green
2026-09-02 15:20 · P0-T14 · sonnet-5 · 8f0a336 · the seed: 24 templates, the system rule set v1 activated through the real path, the four profiles, 10 kinds tagged `unconfirmed`; 28/28 green. Orchestrator found the shipped ot_rule default was itself BR-3-invalid
2026-09-02 15:40 · P0-T15 · sonnet-5 · 9402127 · app/src/api/rules.ts and screens A-9, A-12; 35/35 green
2026-09-02 15:55 · P0-T18 · sonnet-5 · 4422be1 · backups with a restore run for real (24/24 tables), the partition job, capacity, threat model, a11y audit; 21/21 green. Found SESSION_SECRET falling back to a repo literal
2026-09-02 16:05 · P0-T16 · sonnet-5 · 17e8876 · screen A-10, the targeting builder over the contracts grammar; 13/13 green
2026-09-02 16:05 · P0-T17 · sonnet-5 · 17e8876 · screens A-11 and A-16; 29/29 green
2026-09-02 16:30 · P0-T19 · opus-5 (orchestrator did it directly) · c6c4d9e · ran gate.md. Found and fixed: the auth endpoints did not exist at all, loadEnv() resolved a different path from the build than from source, main.ts never loaded .env, and a ZodError became a 500 instead of a 422

2026-09-02 17:30 · P1-T01 · opus-5 (orchestrator did it directly, 6-agent workflow drafted the contract modules) · 1a874a1 · migrations 0101–0106, the six contract modules, the phase-1 seed frame, `fingerprint_exempt` as a targeting attribute, and the authorisation matrix extended by 2 roles / ~60 permissions / 5 sensitive fields. `pnpm gate` 1714 tests green (was 826). Orchestrator review changed three things: `amendContractSchema.reason` became required (§7 makes amendment reason-mandatory and the permission is sensitive, so the refusal belongs at the validation pipe, not the write path); `employment_contract.tags[]` was dropped in favour of the existing `tag_membership`; and `seedUser()` stopped inferring `is_sensitive` from the action verb, which was right for phase 0's two codes only by coincidence of their names

2026-09-02 18:05 · P1-T02 · opus-5 (orchestrator; a 4-agent workflow drafted the module skeletons and fixtures, a 10-agent workflow drafted the specs) · 2d4000d + ac70ef9 · the phase-1 kernel module public APIs with throwing bodies, `api/test/fixtures/p1` (2,249 lines, a builder per case-A witness), and the 30 failing spec files: `cases/a/a01..a10`, `invariants/inv-08`, and 18 files under `gates/p1`. 1,841 tests total — 1,626 passing, 215 red by design, zero phase-0 files failing. Migration 0107 (three audit actions, the invitation moved to `user_account`) and six domain error codes were added because writing the signatures proved they were missing. PD-33..PD-44 recorded
2026-09-02 18:55 · P1-FIX-01 · opus-5 (orchestrator did it directly) · 0ce0d52 · the permission guard. `gates/p1/scoped-external-rep.spec.ts` found that NO controller had ever checked a permission: `SessionGuard` was the only APP_GUARD and it only authenticates, so all 24 phase-0 endpoints answered any authenticated session of either realm — an external client rep could read `GET /api/users` and enumerate every staff account. `can()` was implemented and matrix-tested 1,196 ways and called by nothing. Second APP_GUARD added, failing closed, with all 24 endpoints annotated

2026-09-02 19:45 · P1-T03, P1-T04, P1-T05 · sonnet-5 (Kimi's weekly window closed — see the quota log) · 9739484 · WORK IN PROGRESS, NOT DONE. All three lanes were stopped mid-implementation; their files are committed so nothing is lost and the tree is clean. Phase 0 re-verified green on a clean database (32 files, 1,539 tests) with all three lanes' code present, so nothing landed is a regression. Their own specs are still red: org + lookups 10/35 passing, identity 0/18
2026-09-02 19:20 · P1-FIX-02 · opus-5 (orchestrator did it directly) · 9739484 · migration 0108 and the INV-10 strengthening. P1-T04 proposed a SECURITY DEFINER function to let the A-4 matrix drop a price cell, and its own comment noted that `has_table_privilege(app_role, …, 'DELETE')` — what inv-10.spec.ts asserts — would stay false. Refused: it routes around the invariant through the gap between what INV-10 means and what its test measures. Replaced with archival (surrogate id + `archived_at` + a partial unique index on the live business key, the `person_national_id_live` idiom); `inv-10.spec.ts` now fails on ANY SECURITY DEFINER routine in `public`

## Kimi quota log

Append one entry per fallback (ORCHESTRATION.md §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

2026-09-02 14:35 · P0-T10 · matched text: "403 You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends." (matches `quota`, `usage limit`, `billing`, `subscription`) · tree: kept partial — `api/src/platform/http/http-request.ts` and `session.guard.ts` were written, compile cleanly and are on the right track, so they were left for the fallback to continue from (§3.2 step 1) · fallback: sonnet-5 · sticky for session: YES. The message names no reset time inside this session, so §3.2 step 5's re-probe exception does not apply; every remaining task goes to Sonnet 5. P0-T12 and P0-T13 were already in flight when the window filled and were left to run.

2026-09-02 14:50 · P0-T12 · matched text: same 5-hour usage limit · tree: clean — the lane was still reading when the window closed and had written nothing · fallback: sonnet-5 · sticky: yes
2026-09-02 14:50 · P0-T13 · matched text: same 5-hour usage limit · tree: kept partial — monthly-evaluator.ts, dry-runner.ts and activation.service.ts (~37 KB) were written and compile, but dry-run.factories.ts was never wired to them, so the three gate specs were still red · fallback: sonnet-5 · sticky: yes

All three lanes in flight at 14:35 hit the same account-wide window. Kimi K3 delivered T05, T07, T08 and T09 before it closed — the four hardest lanes of wave 1, including the resolver and the money value types.

2026-09-02 18:58 · P1-T03, P1-T04, P1-T05 (all three lanes, one window) · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." (matches `quota`, `usage limit`, `403`, `subscription`) · tree: CLEAN — all three read the repo and wrote nothing · fallback: sonnet-5 · sticky for session: YES.

This is a different limit from phase 0's. Phase 0 hit the FIVE-HOUR window, which reset overnight — and it did: the re-probe at the start of this session succeeded, Kimi accepted all three briefs and began work. What it hit this time is the SEVEN-DAY window, which by definition cannot reset inside this session and will not reset inside the next one either. §3.2 step 5's re-probe exception ("the error text names a reset time that falls inside the session") therefore does not apply, and neither does step 6's "re-probe at the start of the next session" in any useful sense until the week turns.

**Consequence the owner should weigh (PD-16, ORCHESTRATION §8):** the model policy makes Kimi K3 the primary implementer and Sonnet 5 the fallback. With the weekly window closed, ALL of phase 1's implementation — waves 1 and 2, sixteen tasks — runs on Sonnet 5 and costs Claude budget rather than Kimi quota. Kimi delivered four of phase 0's hardest lanes (T05, T07, T08, T09) and, so far, none of phase 1's. Nothing is blocked; this is a cost question, not a correctness one.

## Phase 0 gate evidence (gate.md §5)

Commit: `c6c4d9e`. `pnpm gate` exits 0.

| Suite | Files | Tests |
|---|---|---|
| `packages/contracts` | 1 | 24 |
| `api` | 30 | 630 |
| `app` | 8 | 172 |
| **total** | **39** | **826** |

**PRD §9 exit gate, clause by clause**

| Clause | Where it is proved |
|---|---|
| `INV-5` green | `inv-05.spec.ts` — `lint:money` rejects all 10 bad fixtures by rule, accepts the ok set, trips INV-2 on the same file without the projection exemption, exits 2 rather than 0 when the linter itself cannot run, and NUMERIC arrives as a string |
| `INV-10` green | `inv-10.spec.ts` — DELETE, TRUNCATE and CREATE all raise `insufficient_privilege` as the app role; the three append-only tables refuse UPDATE while still accepting inserts |
| `INV-15` green | `inv-15.spec.ts` — the freeze holds against the OWNER role, a draft still edits freely, activation cannot be faked past its constraints |
| overlapping targeting across ≥3 scope levels incl. person resolves deterministically | `resolution-three-scopes.spec.ts` — four scope levels, four subjects each landing on a different rule, 100 identical resolutions, `not_in` leaving the excluded person on the next scope down, and an activated site profile NOT winning |
| a deliberate tie halts naming both rules | `tie-halts.spec.ts` — 9 cases incl. 50 concurrent resolutions halting on the same pair, no fall-through to the system rule beneath, and a different priority on the same overlap resolving cleanly |
| completeness rejects a seeded gap and a seeded ambiguity with the cohort named | `completeness-gap-and-ambiguity.spec.ts`, `completeness-person-scope.spec.ts` — including a person-scope finding reported for that person's cohort ONLY |
| a dry run reports a per-employee money difference | `dry-run-money-difference.spec.ts` |
| a template version change leaves an activated snapshot resolving unchanged | `template-version-snapshot.spec.ts` |

**§4 performance** — trace retrieval median **0.3 ms**, worst **0.6 ms** over 100,000 rows across 12 partitions (budget 200 ms). Completeness check **14 ms** over 240 cohorts × 24 kinds (budget 5 s).

**§3.9 backup and restore, run for real** — `ops/backup.sh` then `ops/restore.sh` into `tajwal_restore`: **24/24 tables match row for row**. The refusals were tested too: pointing `restore.sh` at `tajwal_dev` exits 1 and leaves it untouched.

**§3 manual checklist** — items 1 and 9 were exercised against the running server and the real database (login 201 with an HttpOnly signed cookie, `/auth/me` returning realm `staff` with `payroll_accountant` and 21 permissions, `/rule-sets` returning `total_row_count` 5, `/auth/me` 401 immediately after logout; and the restore above). Items 2–8 are covered by the five screen specs at component level with a stubbed fetch, which is strong evidence but is NOT the same as a person clicking through the built app. **A human should still walk items 2–8 before the phase is shown to the customer.**

## Open blockers

Questions only the owner can answer, with the exact question and what is blocked. Everything else continues.

(none — nothing in phase 0 was blocked on a decision only the owner could make)

## Carried into phase 1 (not blockers, but do not lose them)

1. **`api/Dockerfile` does not exist.** `docker-compose.prod.yml`'s `build: ./api` fails until it lands. No phase-0 task owned it.
2. **The dry run is synchronous.** spec §4 describes it as a pg-boss job whose report arrives over SSE; the landed controller answers inline. Fine at seed scale, wrong at 650 employees × a real payroll. Reconcile before A-9 is demonstrated on a large dataset.
3. **74 screen permission codes were invented** by P0-T11 for the phase 1–8 screens, since only 7 are backed by `api/test/authz/matrix.ts`. Each phase should correct its own screens' codes as the matrix grows.
4. **The a11y audit has open FAILs** (`docs/ops/a11y-tokens.md`): `text-slate-400` on white 2.56:1 and on slate-50 2.45:1 against a 4.5:1 threshold, `text-slate-300` on white 1.48:1, and DS-33's locked-field pairing 4.34:1 — the mechanism DS-59 depends on. §8.5 says these are DS notes, not silent changes; somebody who owns `design-guidelines.md` has to weigh them.
5. **The two production volumes share one filesystem** until an operator partitions the 320 GB disk, so they are not yet the capacity firewall third meeting §5.5 asked for.
6. **Capacity re-check in early 2029** against real numbers. The base case says the disk fills ~March 2042; if attachments are undercounted by 2.5× it is ~December 2033, and attachments are the term the PRD never quantified.
7. **PD-32** — a site profile's rules carry `$PROFILE` as `site not_in ['$PROFILE']`, not the `eq` spec §1.4's wording implies. Phase 1's `apply(profile, site)` must find them by the TOKEN.
8. **`TemplateRegistry.retire()` is a no-op on the unpinned path** — `rule_template` has no retirement column and the app role cannot write the table. The refusal half is implemented and tested. Runtime withdrawal needs a migration and a column-level grant.

## Handoff notes

One paragraph per finished phase: what the next phase inherits, deviations from `spec.md` and why, parameters left `unconfirmed`.

**Phase 0 → phase 1.** Phase 1 inherits a running system with an empty business. The migration runner refuses a merged migration that has been edited, and numbers migrations per phase, so phase 1 starts at `0100`. `Repository.writeAudited()` is the single write path and already joins the request transaction and writes its `audit_event`; `scoped()` throws `MissingScopeContext` rather than answering an unscoped query, and `project()` applies field visibility server-side with a missing row meaning VISIBLE (PD-25), guarded by an authorisation matrix that fails when a sensitive field has no explicit row. The rules engine resolves against the SYSTEM set only, halts on a tie naming both rules, and its targeting compiler produces one predicate twice — in memory and in SQL — with a property test holding the two together across 14 trees and 1,000 subjects; PD-22 and PD-23 are where they would otherwise diverge and both are settled. `CohortSource` is the seam phase 1 replaces: swap `SeedCohortSource` for one backed by `employment_contract` and the completeness check starts seeing real people, which is the whole point of third meeting §5.3. `app/src/api/rules.ts` is the reference data module, and its one non-obvious property is deliberate — every hook survives being rendered with no `QueryClientProvider`, because `render.test.tsx` mounts all 81 screens bare and TanStack Query throws at render without a client.

Deviations from `spec.md`, all recorded as PD entries rather than left in the code: `MoneyScale` is `2 | 3 | 4` so PD-17's invoice scale needs no second truncation function; migration `0008_platform.sql` was added because CONVENTIONS §3 wants one concern per migration, which moved the override trigger to `0009`; a site profile's placeholder is `not_in` rather than `eq` (PD-32); and the masked-field marker is a map rather than a list (PD-26, corrected to match the shipped contract rather than the other way round).

Parameters left `unconfirmed` in the seed, each against the DD that owns it: DD-3 qualifying day, DD-4 the OT base, DD-5 income-tax brackets, DD-6 end of service, DD-8 billing recognition, DD-14 the allowance denominator, DD-15 leave tiers, DD-16 rounding, DD-17 midnight/PH, DD-18 the correction policy. Every one ships the plan's default and is tagged; none of them blocked a session and none was silently changed.

Three defects are worth carrying forward as lessons rather than as items, because each was found by a different means and none by the thing that should have found it. The shipped `ot_rule` template defaulted `premium_denominator` ABOVE `basic_denominator`, so a rule set on pure defaults tripped BR-3 and could never be activated — the first thing anyone did with the engine would have been to hit an error the engine created; it came from a test fixture and was mirrored faithfully into the real template. `saveRule()` never moved `rule_set.version_hash`, so activation's stale-report guard could only fail when a test rewrote the column by hand — the guard was present, green, and dead. And the auth endpoints did not exist at all: two lanes each deferred the controller to the other, every auth test called the service directly, 826 tests passed, and nobody could log in. That last one was found by starting the server and trying.

## Where the next session resumes (phase 1, wave 1)

**Start here.** Wave 0 is complete and committed: the schema (migrations 0101–0108), the six contract
modules, the kernel module public APIs with throwing bodies, `api/test/fixtures/p1`, and all 30 phase-1
spec files. `pnpm gate`'s non-test half is clean and phase 0 is green; the phase-1 specs are red by
design and they are the specification wave 1 works to.

**Three lanes are half-built and committed as WIP** (`9739484`). Do not treat any of them as done:

| Task | State | What is left |
|---|---|---|
| P1-T03 org | services + controllers written, registered in `app.module.ts` | `org-crud-dated.spec.ts` still red; the lane never finished its own verification loop |
| P1-T04 lookups + price lists | lookups services written; `price-list.service.ts` written and its `apply` path REWRITTEN BY THE ORCHESTRATOR against migration 0108 | no `lookups.module.ts` and nothing wired into `app.module.ts`; `lookups.spec.ts` and `price-list-preview-diff.spec.ts` still red |
| P1-T05 persons + identifiers | services + controllers written, `identity.module.ts` wired by the orchestrator | all 18 target tests still red; the lane never finished |

**Two process lessons, both learned the expensive way this session.**

1. *Do not run wave-1 lanes in parallel against one database.* Three concurrent vitest processes
   deadlock each other's per-test `TRUNCATE`, and a `db:reset` racing a concurrent `migrate()` left
   `tajwal_test` holding a migration's columns with no `schema_migration` row. Every reading taken
   while lanes were running was untrustworthy; four phase-0 files "failed" and then passed 32/32 in
   isolation. Either run one lane at a time, or give each lane its own database by setting
   `TEST_DATABASE_URL` to a throwaway (create it, let `setup.ts` migrate it, drop it after).
2. *An implementer stopped by a monitor does not report.* Both Sonnet lanes ended their turn waiting on
   a background test run and never produced their structured report, so the orchestrator had to review
   the diff cold. Tell the lane to run its specs in the FOREGROUND and report, however long it takes.

**Kimi is out until the weekly window turns.** All three lanes hit the 7-day quota, not the 5-hour one,
so the next session's re-probe will almost certainly fail too. Wave 1 and wave 2 on Sonnet 5 is a real
budget change against PD-16 and the owner has been told.

**Two carried items became this session's own work, and are done:** the 74 invented screen permission
codes (phase 1's sixteen are corrected) and the matrix-generator clause gate.md asked for
(`permission-coverage.spec.ts`). **One new carried item:** the GitNexus index is stale, so the
`detect_changes()` the root AGENTS.md requires before committing has been returning 0 changed symbols
all session — it cannot see any phase-1 file. Run `node .gitnexus/run.cjs analyze` before relying on it.
