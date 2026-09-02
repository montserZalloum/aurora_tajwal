# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | **done** | 2026-09-02 | 2026-09-02 · c6c4d9e | c6c4d9e | DD-1 confirmed at kickoff: PD-1 shipped default (Node 24 · NestJS 11 · Drizzle · PostgreSQL 16) |
| 1 | Org, identity, access | in progress (last green: P1-T10c) | 2026-09-02 | | 8a95ad2 | **the whole backend is done and `pnpm -C api test` is green: 61 files, 1,867 tests.** What is left is the screens — and the sixteen screen SPECS, which had never been written |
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

2026-09-02 21:20 · P1-FIX-03 · opus-5 (orchestrator did it directly) · c23ffe2 · one line of test fixture. `api/test/fixtures/p1/index.ts` still inserted `price_list_item` without an `id`, against 0108's surrogate key, so every spec that seeds a price list died inside `seedContractFixture` in eleven different-looking ways. 270 failures → 174, and five specs the plan had down as unstarted turned out to be finished: org-crud-dated (T03), lookups (T04's catalogue half), title-rate-not-in-money-path, audited-reads and a10. Also registered one empty Nest module per remaining lane in `app.module.ts`, and split identity's factory block into per-lane `*.factories.ts` files, so six lanes could work in one tree without colliding on two files

2026-09-02 23:55 · P1-T04b · opus-5 orchestrator + one implementer lane · 92e9e2e · price lists: the factory, the seven routes, the preview/apply diff, active-list immutability, clone. 12/12. Orchestrator changed two things — `storedItems()` in the gate spec asserted that a removed cell physically LEAVES the table, which is what INV-10 forbids and what 0108 was written to avoid; and `computeDiff` compared rates as TEXT, so re-posting the current matrix with "2.5" against a stored "2.5000" reported every cell as changed and wrote that fiction into the audit event. It compares through `Money.of(...).eq(...)` now
2026-09-02 23:55 · P1-T05b · opus-5 orchestrator + one implementer lane · 9eda9a9 · the §2.7 data-scope predicate over `employment_contract` and the hidden-field projection; 17/17. Orchestrator found `GET /persons/by-job-number/{n}` reading UNSCOPED while `GET /persons/{id}` read scoped — a man's whole record, reachable by a number printed on the client's own paperwork. `update` and `archive` had the same shape
2026-09-02 23:55 · P1-T06 · opus-5 orchestrator + one implementer lane · 8f6a884 · employment contracts: concurrent, amend as close+successor in one transaction, close, primary, cross-site warnings, contract tags, and `GET /tags/{id}/members` which did not exist at all. 65/67 (two need T10). Orchestrator added the upper-bound guard on `close()`: it could push `effective_to` FORWARD and re-open an amended predecessor across its own successor — thirty-two days on which a man is live on two contracts at two rates, which the exclusion constraint cannot see because it keys on the title
2026-09-02 23:55 · P1-T07 · opus-5 orchestrator + one implementer lane · a4bde1e · `resolve()` verbatim per PRD §3.5 and `ContractCohortSource`; 48/48. **And it was wired to nothing** — `createContractCohortSource()` had no caller in `api/src`, so all three production routes still enumerated `packages/seed-data`'s flat array and the check that GATES ACTIVATION examined a fixture. Rewired (PD-50) and the gate now asserts through the route
2026-09-02 23:55 · P1-T09 · opus-5 orchestrator + one implementer lane · 1d72bdd · the client-rep lifecycle, A-13 user administration, delegations, the two pg-boss jobs; 30/30. Orchestrator added migration 0110 `withdrawn_at`: a grant the complete-set PUT no longer named stayed LIVE until midnight when it started today, and came into force on its start day when it was future-dated, while the endpoint reported success
2026-09-02 23:55 · P1-T11 · opus-5 orchestrator + one implementer lane · d0e9298 · the whole phase-1 seed — org, lookups, price lists, 240 persons, the ten witnesses, duplicates, sightings, account links; 26/26. Orchestrator added the `data_scope` rows §6 step 8 asks for and the lane wrote none of: `scoped()` fails closed, so a clean seed left 261 persons that no seeded login could see, and manual gate §3.1 could not pass for any account. Migration 0109 gives `allowance_type.kind` its `deduction` member, because five of the customer's ten catalogue rows are استقطاعات

2026-09-03 01:05 · P1-T08 · opus-5 orchestrator + one implementer lane · 2d35d65 · duplicate merge: the id-only scanner, the recomputed preview hash, the one-transaction execute, the redirect, nine movers; 21/21 + movers 5/5 + a05 9/9. Orchestrator made `Mover.personColumns` plural (PD-52) — `movers-registered.spec.ts` was asking for nine columns out of eight tables while asking for one mover per table, and no implementation could satisfy both — and added `MergeConflict` 409 (PD-55), because an unmergeable pair was reaching the operator as a raw constraint failure on the most dangerous write in the module
2026-09-03 01:05 · P1-T10a · opus-5 orchestrator + one implementer lane · 0387b69 · field onboarding, documents, dated disbursement, the badge queue — **and the ObjectStore, which did not exist at all**: phase 0 shipped PD-2 and the `stored_object` table and zero TypeScript. 9/9 + draft-person-guard 6/6 + a07 7/7. Orchestrator landed the DATE type parser the lane proposed and measured (PD-53) and put the adapter back on phase 0's `TAJWAL_OBJECT_ROOT` (PD-57)
2026-09-03 01:05 · P1-T10b · opus-5 orchestrator + one implementer lane · dc409c7 · bulk mobilization: the server-side preview, its hash, a commit that applies exactly that; 15/15 + a06 5/5. Orchestrator added `no_pay_rate` to the invalid-reason set (PD-54) so a row that cannot become a contract is refused in the PREVIEW rather than at commit, and rewrote a06's fourth case, which required something the schema forbids (PD-42, now recorded in gate.md)
2026-09-03 01:05 · P1-T10c · opus-5 orchestrator + one implementer lane · 8a95ad2 · `site_profile.apply`: the `$PROFILE` rewrite, the successor draft, the guardrails still standing in front of it; 11/11. Orchestrator gave it its own permission (PD-56)

## Wave 2 (3 Sep 2026) — and what the four lanes found

Every one of the four reported something the plan had not seen, and three were real:

- **`api/src/platform/object-store/` was empty.** Phase 0 shipped the decision and the ledger
  table and no adapter; `onboarding.spec.ts`'s own header said so and nobody had read it. E-7
  could not have stored a photograph.
- **pg turns a DATE into a JS `Date` at local midnight**, so a `2031-01-01` expiry read in
  Asia/Amman is `2030-12-31T21:00:00Z`. The lane found it, measured the one-line fix against
  1,586 tests, and REVERTED it rather than change a file shared by three other running lanes
  — then reported it. That is the behaviour the brief asked for and it is worth naming.
- **`gate.md`'s A6 clause is not satisfiable**, which PD-42 had already recorded and the spec
  file had gone on asserting anyway. A `merge_candidate` names two persons; there is only ever
  one.
- And `movers-registered.spec.ts` contained two assertions that could not both pass — found by
  a lane that proved it rather than working around it.

**`pnpm -C api test` is green: 61 files, 1,867 tests.** typecheck, lint, lint:money,
`packages/contracts` (24) and `app` (172) are all green too.

## Wave 1 review (2 Sep 2026)

A five-dimension adversarial review over the ~5,500 uncommitted lines — money and dates,
authorisation and scope, resolution and cohorts, seed and transactional integrity, dead
controls — raised **30 findings**; each was then handed to three independent refuters with
distinct lenses (does the path exist · what else already prevents it · does anything actually
break). **Six survived**, and all six were real:

| Severity | Finding | Where it hid |
|---|---|---|
| critical | `ContractCohortSource` had no caller; every production completeness check and dry run still enumerated phase 0's seed array | every spec built its own checker |
| high | the seed wrote no `data_scope` rows, so every seeded login saw zero of 261 persons | every fixture writes its own scope rows |
| high | the price-list diff compared money as text, reporting rate changes that never happened | the gate spec only ever wrote canonical 4-decimal strings |
| high | a withdrawn role grant or data scope stayed live for a day, or came into force later | nothing asserted the resolved principal after a withdrawal |
| medium | `close()` could extend a contract forward, across its own successor | the exclusion constraint keys on the job title |
| medium | `GET /persons/by-job-number/{n}` bypassed the scope predicate | the scoped list in front of it looked like the boundary |

Four of the six are the same shape the project keeps producing — a control that is present,
green and dead — and the critical one is the fourth instance this session. Each fix now
carries a regression case in the spec file that owns it, and each case was verified by
SABOTAGE: the fix was reverted one line at a time and the case confirmed red, then restored
byte for byte. 24 findings were refuted by two or three refuters and are recorded in the
review transcript rather than acted on.

## Kimi quota log

Append one entry per fallback (ORCHESTRATION.md §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

2026-09-02 14:35 · P0-T10 · matched text: "403 You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends." (matches `quota`, `usage limit`, `billing`, `subscription`) · tree: kept partial — `api/src/platform/http/http-request.ts` and `session.guard.ts` were written, compile cleanly and are on the right track, so they were left for the fallback to continue from (§3.2 step 1) · fallback: sonnet-5 · sticky for session: YES. The message names no reset time inside this session, so §3.2 step 5's re-probe exception does not apply; every remaining task goes to Sonnet 5. P0-T12 and P0-T13 were already in flight when the window filled and were left to run.

2026-09-02 14:50 · P0-T12 · matched text: same 5-hour usage limit · tree: clean — the lane was still reading when the window closed and had written nothing · fallback: sonnet-5 · sticky: yes
2026-09-02 14:50 · P0-T13 · matched text: same 5-hour usage limit · tree: kept partial — monthly-evaluator.ts, dry-runner.ts and activation.service.ts (~37 KB) were written and compile, but dry-run.factories.ts was never wired to them, so the three gate specs were still red · fallback: sonnet-5 · sticky: yes

All three lanes in flight at 14:35 hit the same account-wide window. Kimi K3 delivered T05, T07, T08 and T09 before it closed — the four hardest lanes of wave 1, including the resolver and the money value types.

2026-09-02 18:58 · P1-T03, P1-T04, P1-T05 (all three lanes, one window) · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." (matches `quota`, `usage limit`, `403`, `subscription`) · tree: CLEAN — all three read the repo and wrote nothing · fallback: sonnet-5 · sticky for session: YES.

This is a different limit from phase 0's. Phase 0 hit the FIVE-HOUR window, which reset overnight — and it did: the re-probe at the start of this session succeeded, Kimi accepted all three briefs and began work. What it hit this time is the SEVEN-DAY window, which by definition cannot reset inside this session and will not reset inside the next one either. §3.2 step 5's re-probe exception ("the error text names a reset time that falls inside the session") therefore does not apply, and neither does step 6's "re-probe at the start of the next session" in any useful sense until the week turns.

**Consequence the owner should weigh (PD-16, ORCHESTRATION §8):** the model policy makes Kimi K3 the primary implementer and Sonnet 5 the fallback. With the weekly window closed, ALL of phase 1's implementation — waves 1 and 2, sixteen tasks — runs on Sonnet 5 and costs Claude budget rather than Kimi quota. Kimi delivered four of phase 0's hardest lanes (T05, T07, T08, T09) and, so far, none of phase 1's. Nothing is blocked; this is a cost question, not a correctness one.

2026-09-02 21:12 · re-probe · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." · tree: CLEAN (the probe brief only reads one file) · fallback: the session's own model · sticky for session: YES.

The weekly window has not turned, exactly as the previous entry predicted, so §3.2 step 6's
re-probe was run and failed as expected. **The owner had already been told this is a cost
question and delegated the decision, so this session ran every implementer lane on the
session model (Opus 5) rather than on Sonnet 5.** That is a deliberate departure from PD-16's
fallback rung, taken because the previous session's Sonnet lanes stalled mid-implementation
on these same briefs and phase 1 is the identity and authorisation kernel that phases 2–8
build their scope predicates on. Kimi K3 has delivered none of phase 1.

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

## Where the next session resumes (phase 1, wave 2 review · then the screens)

**Wave 2 was dispatched at the end of this session**: P1-T08 (merge), P1-T10a (onboarding,
documents, disbursement, unresolved badges), P1-T10b (bulk mobilization) and P1-T10c
(`site_profile.apply`). If its work is in the tree uncommitted, review it the way wave 1 was
reviewed — the lane reports are the claim, `pnpm -C api test` is the fact — and land one
commit per task. After wave 2 the whole backend of phase 1 is done and `api` should be green.

**The screens are wave 3, and they are BLOCKED ON TESTS THAT DO NOT EXIST.** `tasks.md` rows
T12–T18 name `app/test/pages/a01.spec.tsx … e08.spec.tsx` as the tests each lane makes green,
and gate.md §2's last row requires all sixteen. **None of them has been written.** `app/test/pages/`
holds only a09–a12 and a16, from phase 0. Wave 0's "failing tests" task (P1-T02) wrote the
thirty API specs and never the sixteen screen specs, and nothing has noticed until now
because no screen lane has run. ORCHESTRATION §1 is explicit that the orchestrator writes the
tests before any brief, so the next session's FIRST job is those sixteen files — the phase-0
precedent is P0-T04b, where a 13-agent workflow drafted the specs and the orchestrator
reviewed and landed them. `app/test/pages/a09.spec.tsx` (36 KB) is the shape to copy: msw
over the OpenAPI examples, `total_row_count` in the footer, masked values rendered verbatim,
and every hook surviving a render with no `QueryClientProvider` (`render.test.tsx` mounts all
81 screens bare).

**Then the seven screen lanes** (T12–T18) can run in parallel: they touch `app/` only, need
no database, and `app/src/api/rules.ts` is the reference module they copy.

**Carried into wave 2 and beyond, from the wave-1 review and the lane reports:**

1. **`contracts.forPerson` and `listIdentifiersFor` still scope on `legal_entity` only.**
   Spec §2.7's «خارج نطاقك» placeholder count on E-3 has no implementation, and the
   identifier list would need the person predicate the day a `portals.*` identifier read
   exists. Neither is reachable today; both are real.
2. **`ContractService.list()` — the department/site headcount — is not audited.** §2.7
   enumerates the person read paths and does not name it, so the lane left it; it does return
   person ids. Worth a ruling before phase 3 builds on it.
3. **The commercial contract behind a cohort is picked `LIMIT 1`** when a client has two
   contract versions live in one period, so the earlier version never appears in
   `missing_correction_policy`'s denominator. Successor rows make two-live-in-a-period normal.
4. **`POST /identity/resolve` has no HTTP test** — the service is covered fifteen ways, the
   route is proven only by the app booting with `ResolveModule` in it. Phase 0's lesson was
   that the auth endpoints did not exist at all behind 826 passing tests.
5. **`reverify()` does not un-suspend a lapsed account**, and nothing in phase 1 can move one
   back to `active`. §5.8 describes the lapse and never the recovery, so the lane refused to
   invent it. Today the only way back is a DBA.
6. **The client's delegated admin cannot reach `offboard` over HTTP.** The service admits
   them and the gate proves it, but `iam.external.offboard` is a staff code and
   `permissionRealm()` derives the realm from the module (PD-34), so no external session can
   satisfy it. §5.8's «the client offboards its own person» needs a `portals.*` code with a
   matrix row.
7. **`PriceListItemsDiffResponse` lives in the controller**, not in `packages/contracts`, so
   A-4's client will have to restate it when T12 wires the screen.
8. **Everything phase 0 carried forward is still carried** (`api/Dockerfile`, the synchronous
   dry run, the a11y FAILs, the two production volumes on one filesystem, the 2029 capacity
   re-check, `TemplateRegistry.retire()`), except the two this session closed: the invented
   screen permission codes and the matrix-generator clause.
9. **The GitNexus index is stale** — `detect_changes()` has returned nothing all session and
   cannot see a single phase-1 file. Run `node .gitnexus/run.cjs analyze` before relying on it.
