# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | **done** | 2026-09-02 | 2026-09-02 · c6c4d9e | c6c4d9e | DD-1 confirmed at kickoff: PD-1 shipped default (Node 24 · NestJS 11 · Drizzle · PostgreSQL 16) |
| 1 | Org, identity, access | **done** | 2026-09-02 | 2026-09-03 · e9f8a6b | 2ba3cb4 | `gate.md` green: automated (api 1,870/62 files, app 511/24 files, contracts 24, matrix 1,090 cells) and all twelve §3 items walked against the running server. Evidence in `gate.md` §6 |
| 2 | Rostering | in progress (last green: P2-T11-2) | 2026-09-03 | | 14baddd | س6 open — ships `split_at_handover`. Waves 0–2 and the seed landed; T10's own gate was red on arrival and is fixed (P2-FIX-02, migration 0207). Wave 3's thirteen specs are written red. Remaining: T12–T14 wiring · T15 gate, whose FIRST task is the harness (see «The harness»). Q-P2-1 open; two shift types missing from the catalogue |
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
2026-09-03 05:25 · P1-T19 · opus-5 (orchestrator did it directly) · 2ba3cb4 · ran `gate.md`. Automated green (api 1,870/62 files, app 511/24, contracts 24/24, matrix 1,090 cells) and all twelve §3 items walked against the running server over a real database, cookies from `POST /auth/login`. Nothing needed a code change — every refusal was the right refusal. Evidence in `gate.md` §6 and STATUS «Phase 1 gate evidence»; phase 1 set to **done**, handoff to phase 2 written
2026-09-03 09:10 · P2-T01 · opus-5 (orchestrator did it directly) · c912110 · migrations 0200/0201 — the twelve rostering tables, the projection materialisation, and the guard that makes `transition_day_override` writable only from inside a flip. The generator model these CHECKs describe was verified against the corpus BEFORE any TypeScript existed: it reproduces all eight Phosphate patterns cell for cell across the 403-day plan, A1 = 168/168/198/192/198/168/168/186/192/204/174/168 and 58/58 boundary Sundays. Eleven PDs (PD-58…PD-68) and six corpus findings that correct `gate.md`. `movers-registered.spec.ts` found the two new person columns within minutes of the migration landing, which is what it is for
2026-09-03 10:12 · P2-T02 · opus-5 (orchestrator did it directly) · e56a049 · rostering contracts (eleven modules), the `RequiredHours`/`RosterHours` brands, `Hours.scale()`, seven domain error codes and twenty-six permissions across all ten roles (260 new matrix cells). The brands nearly became a hole: a branded `Hours` is an INTERSECTION and `isMoneyType` walked unions only, so `a + b` on two of them reported nothing — `lint:money` now walks intersections and refuses a cast into either brand outside the mint file, and `inv-05` proves that exemption is a path rule. The p2 gate fixture (`phosphate-roster-2026.json`, extracted with the venv) rode along in this commit rather than T03's
2026-09-03 11:15 · P2-T03 · opus-5 (orchestrator wrote the fixtures, the module surface, the corpus numbers and the briefs; thirty specs drafted in two reviewed fan-outs) · 1e8ef2d · fixtures + 30 failing specs, 375 cases: 245 red, 130 green, and **every one of the 245 is a 404 on a route nothing serves or a `not implemented yet — P2-Tnn` throw** — no fixture error, no constraint violation, nothing red for a reason other than the missing implementation. Red but COMPILING, which is phase 1's own standard («none of them red because it fails to compile»), so `api/src/operations/rostering/index.ts` ships the module's public surface first: the service interfaces, the `AbsenceSource`/`ApprovalReopenSource`/`PayImpactEvaluator` seams with their honest no-op implementations, and three functions that throw naming the task that owes them. Writing the specs found nine wrong clauses in `gate.md` (recorded in its new §2a), sixteen more plan decisions (PD-72…PD-87), three schema facts that needed migration `0202`, and one harness defect: `pnpm gate:phase <n>` had never filtered — it ran the whole suite while printing a header claiming it ran one directory, and phase 1 never noticed because the whole suite was green

2026-09-03 12:01 · P2-T03b · opus-5 (orchestrator did it directly) · 49becf5 · seven lane Nest modules registered EMPTY in app.module.ts and seven `*.factories.ts` behind barrel re-export lines written once, so five parallel lanes never touch a shared file; each unimplemented factory throws `owedBy(service, task)`. lint:money rejected the projection factory at the rostering root for naming `required_hours` in a comment — INV-2's CI grep catching its own author
2026-09-03 12:01 · P2-T06 · sonnet-5 (Kimi quota) · 6faa0e9 · dated assignment segments; overlap refused by the EXCLUDE and translated, never pre-checked. REVIEW FOUND: a PUT on the segment's own first day shrank it to an empty range and returned a raw 500 — now 409 (PD-90, open question Q-P2-1), with a regression test proved by watching it fail. inv-03 8/8; split 14/17, three reds are T09's `/required-hours`
2026-09-03 12:01 · P2-T05 · sonnet-5 (Kimi quota) · 59903ca · pattern registry, BR-14 identity, dedup finder comparing DAY ROWS not monthly totals. dedup-finder 14/14; b1+b2 48 passed / 13 failed, every failure a T09 `/required-hours` 404
2026-09-03 12:01 · P2-T07 · sonnet-5 (Kimi quota) · f9c2692 · holidays, per-client recognition, archival, special-period windows; `special-period.ts` is a pure function so T09's walk imports the face precedence rather than copying it. Money reviewed line by line: `Hours.scale()` for ratios, `fromDecimalHours()` for explicit values, no raw duration arithmetic. 28 passed / 19 failed, all nineteen T09 projection 404s
2026-09-03 12:01 · P2-T08 · sonnet-5 (Kimi quota) · d984868 · declaration import with its preview, mapping, heads/seconds variance with no `priced` field. THE LANE FOUND A CONTRADICTION BETWEEN TWO ORCHESTRATOR SPECS on the sign of `head_gap` and reported it rather than choosing; the gate file wins because its `seconds_gap` constants are provably declared-minus-roster (PD-91). b6 13/13; variance 24 passed / 3 failed, all three T09 `/roster-hours` 404s

2026-09-03 13:05 · P2-T04 · sonnet-5 (Kimi quota) · dd25362 · shift types, cycles, `POST /cycles/{id}/generate`, `POST /patterns/{id}/slices`. The 403-day plan regenerates cell for cell against the customer's own Roster sheet: 3,224 cells, eight crews, A1 = 168/168/198/192/198/168/168/186/192/204/174/168, 58 six-hour Sundays for A1 and B1 and none for A2/B2. THE LANE FOUND A DEFECT IN THE ORCHESTRATOR'S OWN CONTRACT: `boundarySplit()` collapsed the two window edges into one reading, so a handover at a window's END credited the ARRIVING crew — invisible to every check on the sum (`outgoing + incoming = nominal` holds either way) and therefore invisible to all 3,224 corpus cells, because Phosphate's evening handover sits on the window's START where the two readings coincide. PD-69 routes the flip's `split_at_handover` through the same function, so this was the hours-vanish-at-a-flip failure that `transition_day_override` exists to prevent, sitting inside the thing meant to prevent it. Fixed at the root (PD-92), verified by watching the old implementation fail the strengthened test. Migration 0203 adds `cycle_definition.name_en` (PD-93) — declared in the contracts, asserted by 0202's comment, and never a real column, so a POSTed English name was validated and silently discarded. generator-handover-split 10/10, generate-idempotent 10/10, b3 8/8; 51 passed / 7 failed, every failure a T09 projection 404
2026-09-03 13:40 · P2-T04b · sonnet-5 (Kimi quota) · a830e05 (tests) + b521946 · spec §2.1's last pseudocode step, which T04 did not implement and the retroactive path does not cover: `holiday.service.ts` converted pattern days when a HOLIDAY was created, and nothing ran when a PATTERN was generated. A plan generated into a year whose calendar was already populated came out with every day `work`, and no later event repaired it — so `pnpm db:seed` was correct in one of its two possible orders and nothing in the corpus fixture could tell, because PD-66 moves `day_kind` and leaves `seconds` alone. Both mechanisms now exist, which is what makes the seed order SAFE rather than accidentally right. `slices.ts` deliberately untouched: a slice inherits the converted plan, so a holiday becomes a day kind in one place, not two
2026-09-03 14:05 · P2-T09 · sonnet-5 (Kimi quota) · 1207a2e · the walk (spec §2.4) as one set-oriented SQL function, migration 0204: override read FIRST per date, then the covering segment's `pattern_day`, then the special period in force, restricted to `employed_days`. Both faces, both quantities, one pass. **THE CASE BANK WENT GREEN — all nine corpus files, 156/156**, and thirty-five assertions across ten spec files that had been waiting on these two endpoints since wave 1 came green with them. `refreshRosteringProjection(tx, scope)` takes the transaction handle as a PARAMETER and never opens one: that is INV-2's mechanism 2 as the shape of the code rather than a comment about it, and it is what lets phase 5's payroll run refresh inside its own snapshot. TWO DEFECTS FOUND IN THE ORCHESTRATOR'S OWN WORK: two spec files read the response flat where the interface's own signature returns the list envelope (PD-94, the lane implemented the convention and reported the files rather than bending the response); and `adjust_value`'s four decimal places are 0.36 s of an hour — finer than the unit this schema stores durations in — which `Hours.fromDecimalHours` REFUSES and the new SQL silently ROUNDED, so one window could be 23,400 s to the projection and a thrown `RangeError` to every TypeScript caller of the same row (PD-95). The perf fixture had never run at all: `perf-shutdown-456.ts` queried a table it did not need and omitted a NOT-NULL column, so `pnpm perf` died in `beforeAll` and took all three budgets with it. Repaired, and PRD §7.1 is now MEASURED: المطلوب recompute 456 contracts × one month **626 ms** / 2,000; the 403-day plan for eight crews **56 ms** / 3,000; a year of monthly slices **20 ms** / 1,000. Deliberately not implemented: spec §3's `threshold_diverges` warning — `all_or_prorate` and `threshold_hours` exist in no rule kind, template or parameter schema until phase 5, and building it now would need `kernel/rules` to import `operations/rostering`, inverting PRD §2.3
2026-09-03 14:25 · P2-T09b + P2-FIX-01 · sonnet-5 (Kimi quota) · e0751e3 · **two places wanted a DELETE they could not have, and INV-10 produced a better design in both.** T09b: a request that changed what a day demands returned 200 with the stored projection still holding the old number — 0201 had built the queue and five enqueue triggers and nothing drained it. `drainRefreshQueue(tx)` now does, inside the caller's own transaction, so a write that rolls back takes its refresh with it. Then the queue could never be emptied (no DELETE grant on any table, ever): ~11,400 rows nothing could clear, 32,605 ms against a 3,000 ms budget. The lane refused both workarounds — a DELETE grant would widen a control to fit the code, and SECURITY DEFINER is a shape 0108 already rejected — and migration 0205 answers with CONVENTIONS §3's own prescription, `consumed_at` (PD-96). Asked to re-measure after the fix it got 4,151 ms, KEPT its guard, and recorded the new number: a decision made on a measurement taken after the fix. P2-FIX-01: `IdempotencyInterceptor.release()` ran `DELETE FROM idempotency_key` when a handler threw, the delete threw instead, and ITS rejection replaced the handler's — so every domain refusal raised under an `Idempotency-Key` reached the caller as `500 permission denied for table idempotency_key`, since phase 0. It had never run in a test, because a key conflict is raised BEFORE the handler and that is the only error path phase 0's suite covers. Migration 0206, `released` (PD-97); both new cases verified by watching them fail
2026-09-03 14:47 · P2-T10 · sonnet-5 (Kimi quota) · 69a1c59 · the flip: `flip/preview.ts` builds the report, `flip/confirm.ts` lands it, `flip/transition.ts` applies the three transition-day rules, with `pay-impact.ts` and `approval-reopen-source.ts` as deps; one controller handler for `POST /flips?preview=true`, `POST /flips`, `GET /flips` and `GET /flips/{id}`, because the router matches path and verb and never the query string. The transition-rules spec follows PD-81. **This commit did NOT record its gate counts and did not update this file** — the session ended inside it, and the same commit carried a find-and-replace of `Kimi`→`Sonnet 5` across `docs/phases` that broke `ORCHESTRATION.md` §2–§4 into sentences describing nothing. Both are repaired in the P2-DOC-01 commit below; T10's own verification is re-run and recorded there

2026-09-03 15:10 · P2-DOC-01 · opus-5 (orchestrator did it directly) · 91b7cc2 · the find-and-replace in 69a1c59 broke `ORCHESTRATION.md`. §2–§4 were ENTIRELY Kimi-CLI procedure, so replacing the noun produced text that describes nothing — «Sonnet 5 at max effort via the `kimi-delegate` relay», «takes over when Sonnet 5 fails on quota», `brew install kimi-code` filed under «Sonnet 5 unavailable» — and every phase's `tasks.md` line 3, the first sentence a session reads, became «Sonnet 5 at max effort (Sonnet 5 fallback per §3)». It also rewrote the HISTORY: the quota log said Sonnet 5 hit a window Sonnet 5 then took over from, three lines under «Sonnet 5 delivered T05, T07, T08 and T09». §1–§8 rewritten around the owner's re-confirmed decision (PD-98), Kimi preserved verbatim in Appendix A, the log restored byte for byte from e0751e3. The five landed tasks 69a1c59 never recorded are in the log above
2026-09-03 15:20 · P2-FIX-02 · opus-5 (orchestrator did it directly) · acf7aff · P2-T10 landed WITHOUT RUNNING ITS OWN GATE. Six of the tree's nineteen reds were its file and G4's, and they were two different defects. (a) PD-94 again, twice more: `transition-rules.spec.ts` and `g4-single-employee-midmonth-flip.spec.ts` read the projection body FLAT instead of unwrapping the list envelope — missed on 3 Sep because they were still red on a `/required-hours` that returned 404, and the difference between «no route» and «wrong shape» is invisible from a 404. THE HEADLINE CASE OF THE PHASE GATE — «the transition day's outgoing hours appear in المطلوب» — was failing with the implementation entirely correct. (b) A real one, migration 0207: 0204 hard-coded `breakdown[].boundary_split` FALSE on the override path, so the one day in a man's month that IS two crews' halves reached R-4 and R-7 as an ordinary whole day. المطلوب was never wrong; what was lost is the ability to SAY WHY the day is twelve hours. The rule NAME cannot be the test — `split_at_handover` gives 21,600 + 21,600 inside the window and 0 + 43,200 at its edge — so it reads the two halves the flip stored (PD-99). Found by the positive control whose own comment predicted it: «a `boundary_split` hard-coded false would pass there and fail here»
2026-09-03 15:25 · P2-T11a + P2-T11b · opus-5 (orchestrator did it directly) · 65dc31b + bf41243 · the seed's shared surface, written before the fan-out (ORCHESTRATION §2.3). `RowIdSource` (PD-100): spec §6 makes the seed run the REAL generator and the REAL flip service, both of which mint `ulid()`, while `seed-idempotent`'s third case truncates the database and demands every id back — and a seed-side idempotency key cannot work, because `truncateAll()` empties `idempotency_key` too. Threaded through three write paths, optional at each, defaulting to ULIDs. Then `api/db/seed/p2/`: `keys.ts`, `index.ts` in its dependency order, six loader files one lane each. THE STUBS ARE NO-OPS THAT SAY SO ON STDERR, NOT THROWS — the first attempt threw, and `seedAll()` is what phases 0 and 1's own seed gates call, so 28 tests in three finished files went red for a task that had not started
2026-09-03 15:55 · P2-T11-1 · sonnet-5 · c6c2e06 · shift types, cycles, the eight yearly plans through the GENERATOR and A1's twelve slices through the slicer, the authored and personal patterns, the A3≡A1 pair. **`seed-phosphate-plan-matches-fixture.spec.ts` 7/7** — 3,224 cells against the customer's own Roster sheet. The fix was one character of data and it was invisible twice over: `SH-D12`'s `handover: '06:00'` sits on the window's own start, so the boundary day never splits and A1's year reads 168·168·204·192·204 — every month plausible, every month wrong; and `@tajwal/seed-data` reaches the api through its BUILT `dist/`, so the correction changed nothing until `pnpm -C packages/seed-data build`. The lane died on a 529 before its verification loop, so the orchestrator ran it. TWO THINGS THE LANE REFUSED TO INVENT and both are real gaps: GAS1/GAS2 and Golden S1/S2 need a GAS-scoped 12 h shift and a 16 h shift that `SHIFT_TYPES` does not carry, and BR-20's «declared 12-hour day» has no column on `cycle_definition`. PD-101 is the orchestrator's: spec §6 wants the seeded flip dated 2026-06-16 THROUGH THE FLIP SERVICE and PD-79 refuses a backdated flip, both asserted by different gate specs — `assertForwardOnly` now takes an optional DATE (not a clock), because the seed is reconstructing a decision rather than making one
2026-09-03 16:10 · P2-T12…T14 (tests, red) · opus-5 (orchestrator; a 26-agent workflow drafted and adversarially critiqued the thirteen files) · ed9210a · `app/test/pages/{a08,r01…r11}.spec.tsx` + `app/test/r07-has-no-mutations.spec.ts`. **209 red across 13 files, 0 import or syntax errors, the 24 pre-existing app files still green at 517 passing.** The critics killed four real defects the authors had shipped — a helper counting `DataTable`'s own totals row as a holiday, so three golden counts were reachable only by deleting the INV-9 footer from an approved screen; a fallback detector listing names A-8 renders only in a `title=` attribute, so it returned zero against the exact screen it exists to catch; a `toMatch` whose second alternative was guaranteed by a control the same test demanded three lines earlier; and a switch-presser that clicked the `Toggle`'s outer span AND its knob, toggling it on and straight back off. **TEN OF THE TWELVE PHASE-2 SCREENS WERE GATED ON A PERMISSION THAT EXISTS NOWHERE** — phase 0's carried-forward item 3 coming due, found independently by six different spec authors, none of whom could fix it from a test file. `can()` fails closed, so each of those screens was hidden from EVERYBODY including the roles the matrix grants it to, and the failure was indistinguishable from a deliberate decision. All twelve corrected; `api/test/authz/screen-permissions.spec.ts` now fails in BOTH directions — on a landed phase's wrong code, and on a later phase landing its permissions without correcting its screens — verified by reverting R-7 and watching three of its four cases name the screen. The other ~30 findings are in «What writing the thirteen screen specs found»
2026-09-03 17:05 · P2-T11-2 · sonnet-5 · 14baddd · the 2026 holiday calendar one row per DAY with its 83 recognition rows, the five special-period windows, one open-ended segment per contract (297) and eleven second segments created THROUGH THE FLIP SERVICE with their eleven `transition_day_override` rows, and the Cementra declaration. **`seed-idempotent` 7/7, `seed-phosphate-plan-matches-fixture` still 7/7, `gates/p1/seed-idempotent` 10/10 — each run in its OWN vitest invocation, because a shared one is not currently trustworthy (see «The harness»).** The lane worked out from first principles which of the eight crews can produce a genuine 6+6 split on 2026-06-16 (`daysBetween('2026-01-04','2026-06-16') = 163`; B1 at `156 mod 14 = 2` and B3 at `142 mod 28 = 2` are the only two working a MORNING shift that day) and gave the resting crews an explicit `enforced_rest` override, because `split_at_handover` reads `pattern_day` and would throw on a rest day. It also reported that the ~30 % is of JPMC's own population, not the estate: no other site's authored pattern spans 2026-06-16 at all. ORCHESTRATOR FOUND AND FIXED (PD-102): the first version of `drainAssignmentRefreshBacklog` computed a «meaningful» slice and marked the rest consumed, and it was measured before being replaced — **7,705 queue rows pending, 0 consumed, 22 projection rows**. The marking never took effect, so the backlog grew by the whole population every seed: P2-T09b's 32,605 ms failure returning by another door. `projections/read.ts` calls `refreshProjection` BEFORE it selects — every read refreshes — so the seed has no obligation to warm the cache at all. Now it marks the queue consumed and computes nothing: **2.0 s fresh, 1.2 s repeat, queue pending 0**. Also stripped the lane's leftover `console.time` instrumentation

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

## Kimi quota log (closed 3 Sep 2026 — PD-98)

Kimi K3 is retired to `ORCHESTRATION.md` Appendix A and this log takes no further entries. It is
kept because it is the evidence behind PD-98: a primary implementer that delivered four lanes of
phase 0 and nothing afterwards. Lane failures from here are logged in *Implementer log* below.

The entry format was (ORCHESTRATION.md §3.2 step 4, as it then stood): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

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

2026-09-03 11:36 · P2-T04, P2-T05, P2-T06 (all three lanes, one window) · matched text: "403 You've reached your **weekly (7-day)** usage limit. Your quota will reset when the current 7-day window ends." (matches `quota`, `usage limit`, `403`, `subscription`) · tree: CLEAN — all three relays failed at authentication and touched zero files (`result.json` → `touchedFiles: []`, `status: "failed"`) · fallback: sonnet-5 · sticky for session: YES.

The preflight passed — `kimi --version` 0.38.0, `kimi doctor` valid, `default_effort = "max"`
on both K3 aliases — which is worth recording because it means the preflight cannot detect
this failure. Kimi's config is correct and its binary works; the account's weekly window is
closed. §2.2 checks the configuration, and quota is not configuration.

The weekly window that closed on 2 Sep has still not turned, so §3.2 step 5's re-probe
exception does not apply and phase 2's remaining lanes (T07, T08 and everything in waves 2
and 3) went straight to Sonnet 5 without a probe — the sticky rule, applied at the top of
the wave rather than task by task. **Kimi K3 has now delivered none of phase 1 and none of
phase 2.** Phase 0's four lanes remain the only work it has done on this project.

One thing this session does differently from the last: the previous session recorded that
its Sonnet lanes «stalled mid-implementation on these same briefs» and ran phase 1's lanes
on Opus 5 instead. Phase 2's lanes start on Sonnet 5 as PD-16's fallback rung specifies,
and the orchestrator reviews every diff against the tests before anything lands — if a lane
stalls or returns work that does not hold up, the orchestrator takes that task directly
rather than re-dispatching it down the same rung.

## What writing the thirteen screen specs found (3 Sep 2026)

Twenty-six agents — one author and one adversarial critic per file — wrote `app/test/pages/{a08,r01…r11}.spec.tsx`
and `app/test/r07-has-no-mutations.spec.ts` against the LANDED api. None of the findings below
was fixable from inside a test file; every one was reported rather than worked around, which is
what the brief asked for. **Ten of them were found independently by more than one author**, which
is the strongest signal in the list.

Fixed in the same commit (`ed9210a`): the ten screen permission codes. Everything else is open
and belongs in T12/T13/T14's briefs or in the gate.

### The one that is a control failing on the screen it was written for

- **`Segmented touch` renders `min-h-[40px]`** (`app/src/ui/Tabs.tsx:81`), four pixels under
  DS-54's 44. R-6 is the phase's ONLY `device: 'touch'` screen and uses `Segmented touch` for both
  the scope and the transition rule, so `gate.md` §3.6's «≥ 44 px targets» is false on the screen
  the clause was written for. `Button touch` (`min-h-[44px]`) and `IconButton touch` (`w-11 h-11`)
  are correct — it is one primitive, one character. `app/src/ui/` is DO-NOT-EDIT (PD-6), so this
  needs the owner's word before the R-6 lane runs.

### Validation that is not there (a 500 where the envelope promises a 422)

- **`TransitionDayController.list` applies no query schema.** `listTransitionDaysQuerySchema` is
  exported and used nowhere, while its sibling `ProjectionController` validates with
  `@Query(zodBody(...))`. A malformed `period` reaches `read.ts`, is interpolated as
  `${period}-01` and cast `::date` — a Postgres error, so a 500 instead of a 422, and unknown
  filters are silently dropped.
- **`PatternController.duplicates` validates nothing.** `query['period'] ?? ''` bypasses
  `periodString`, so `2026-13` reaches `periodStartOf` → `$1::date` → 500; `department` and
  `include_retired` are dropped though the list endpoint beside it accepts them.
- **One BR-14 refusal, two codes.** `GET /patterns` answers `422 PatternScopeRequired`;
  `GET /patterns/duplicates` answers `422 ValidationFailed` with a different Arabic message. A UI
  branching on `code` has to know both.

### Round trips that cannot round trip

- **`GET /shift-types` returns `HH:MM:SS`; `updateShiftTypeSchema`'s `timeString` accepts `HH:MM`
  only.** Read a shift type, change its name, PUT it back — 422 on a field nobody touched.
- **`PgShiftTypeService.list` appends `site_id = $1` with no `OR site_id IS NULL`**, so the
  every-site catalogue entries migration 0200's own comment describes are invisible the moment
  R-1 filters by site.
- **Nothing maps `23505` on `shift_type_code_live` to a 409** though `calendar-support.ts` has the
  pattern; **`ShiftTypeRepository.create` returns a literal `0 AS usage_count`**; and **a 24-hour
  window** is CHECKed in 0200 and branched in `boundarySplit` but refused by
  `createShiftTypeSchema.superRefine`, and would compute `nominal_seconds = 0` in `create`.

### The projections, and what R-7 cannot say

- **`rosterHoursQuerySchema` has no `face` field** while `requiredHoursQuerySchema` does, and
  Zod's non-strict object SILENTLY STRIPS it — so `gate.md` §3 check 8's «switching the face»
  moves المطلوب and can never move `roster_hours`. A lane that sends `face` to both gets no 422
  and watches one number sit still.
- **Neither projection query schema accepts `site`** (silently stripped), **neither response
  carries a name or job number** — so R-7 must join `GET /persons`, which has no id-batch filter —
  and **`read.ts` returns `totals: {}`** for both, so INV-9's totals are empty on the two endpoints
  the phase is named for.
- **`GET /transition-days` carries no name or job number either**, while the approved R-11 layout
  has an «الموظف» column. `read.ts` already joins `employment_contract`; `p.name_ar,
  p.master_job_number` is one line.
- **`spec.md` line 294 describes `breakdown` with a `seconds` field**; the landed contract has
  `required_seconds` AND `roster_seconds` (PRD-INV-22 is the whole point) and
  `special_period: {id, name_ar, adjust_kind, adjust_value, face}`. The spec must follow the
  contract, or the R-7 lane invents `seconds`.
- **`spec.md` §5's R-7 row against `gate.md` §3.8.** §3.8 asks the breakdown for «6 + 6» and the
  outgoing/incoming pattern; after migration 0207 `boundary_split` says the day IS two crews'
  halves but never which two or how big — those live only on `TransitionDayRow`. Either §5's R-7
  row names `/transition-days`, or §3.8 relaxes to «this day is split». One of the two is wrong.

### Filters and columns the screens need and the API does not have

- **`listPatternsQuerySchema` has no `period_kind`**, so R-4 must filter yearly plans in the
  browser; and **no `cycle`**, so R-2's «الأنماط المستخدِمة لهذه الدورة» card has no endpoint at
  all. Either add the filters or drop the card — a decision, not a wiring task.
- **`PatternRow` carries no member or assignment count**, so R-3's «إجمالي الأعضاء المُصرَّح بهم»
  cannot be wired to anything.
- **`findDuplicateCandidates` has no `dedup_of_pattern_id` filter**, so the finder keeps proposing
  a pair somebody has already marked. Whether the drawer should settle after a mark is decided by
  neither `spec.md` §2.7 nor `gate.md` §3.4.
- **`varianceQuerySchema` and `VarianceRow` have no site dimension**, so R-10's «الفروقات مجمَّعة
  حسب الموقع» card is not buildable from this endpoint (the department→site join is INV-8's), and
  nothing gives R-10 a period control.
- **`raw_source` is write-only** — neither `DeclarationRow` nor `DeclarationImportPreview['rows']`
  returns it — so nothing in phase 2 can render a D/N/OFF grid.
- **There is no bare `GET /commercial-contracts`**, so A-8's recognition matrix costs one call per
  client.
- **`special_period_adjustment.archived_at` has no route that sets it**; spec §4 ships GET/POST/PUT.
- **`PgHolidayService.list()` has no `archived_at IS NULL` filter** while `calendars()`'s
  `holiday_count` excludes archived, so the two disagree; and `holiday_one_per_date` plus
  `findExistingHoliday()` together make an archived date impossible to re-enter.

### Shapes and labels that contradict each other

- **`DataTable`'s footer prints «الإجمالي عن {rows.length}» over the rows it was handed.** A wired
  screen that feeds `col.total` from the server's `totals` prints the whole-set figures under a
  label saying they were computed over the page. Affects R-3, R-5, R-9, R-10 and R-11 alike.
  `app/src/ui/` is DO-NOT-EDIT: either `DataTable` gains a `totalRowCount` prop or paged screens
  stop using its footer.
- **`R06Flip.tsx:39` offers «تقسيم 6/6» · «ساعات كاملة لليوم الداخل» · «ساعات كاملة لليوم الخارج»**
  against `TRANSITION_DAY_RULES = double_shift | enforced_rest | split_at_handover`. Two offered
  values name nothing the enum contains and two enum values have no control anywhere in the app.
  R-2 and R-4 render the same seed strings, so the gap is phase-wide.
- **`flip.ts`'s `cutover_moment` comment says «midnight for `enforced_rest` and `double_shift`»**;
  `computeTransitionDay` returns `null` for both. The comment is the wrong half of the pair, and a
  `null` rendered as `00:00` would be a cut-over the operator was never shown.
- **`preview.ts` computes exactly one month** (`periodOf(input.effective_from)`), while spec §5's
  R-6 row and README §6 promise Δالمطلوب and Δ`roster_hours` PER MONTH — and a mid-month flip
  changes every later month.
- **R-11's «أيام الانقسام 6/6» tile contradicts migration 0207**: 0207 counts any day two crews
  worked, which includes a `double_shift` 12 + 6. One line of the spec or the label settles it.
- **`RecognitionWarning` is exported from nowhere.** `HolidayController.list` widens it to
  `unknown[]`, and the shape is now hand-copied in three places. It belongs in
  `packages/contracts`.
- **`gate.md` §2's app row is stale twice over**: «the twelve wired pages against **msw** with
  **OpenAPI examples**» — msw is not installed (phase 1 established `vi.stubGlobal` instead) and
  there is no OpenAPI document (`openapi.controller.ts` serves `paths: {}`, recorded in §2a) — and
  it says R-7 «renders no button that posts» where `spec.md` §5 says a test «greps the page». Only
  the grep is verifiable.
- **`gate.md` §3.3's Cementra 6×1 cannot legally carry a `boundary_day`** — segment two starts on
  day six, and both `createCycleSchema`'s refinement and `cycle_boundaries_aligned()` refuse it —
  so §2's «58/58 boundary Sundays» is a property of 7-on/7-off only.
- **`spec.md` §4's generate row** (`period_kind: yearly_plan | monthly_slice`, no `pattern_codes`)
  contradicts the landed `generateSchema`, where `pattern_codes` is required.
- **`spec.md` §5's R-4 «per-month المطلوب»** is `roster_hours`, not المطلوب (PRD-INV-22).
- **`b6` and `spec.md` §2.7 write «mapping `"12*2"` → …» as if `12*2` were the CODE**, while
  `code`'s regex in `packages/contracts/src/common.ts` forbids `*`. Landed, `D`/`N` are the codes
  and `12*2` is the duty string — so the unmapped set is `N` and `OFF`, not `6*1`.
- **`spec.md` §4 annotates the declaration import `(multipart)`** while `DeclarationController.import`
  is `@Body(zodBody(importDeclarationSchema))` with no `FileInterceptor` anywhere, and
  `declaration.ts`'s comment describes a parser that does not exist. One of the two documents has
  to move; the spec assumes browser-side parsing.
- **A-8's landing year is specified nowhere.** The fixture seeds 2026/2027/2028 and
  `HolidayCalendarController.list` orders `year DESC`, so a wiring that opens on the newest
  calendar opens on an empty 2028. Correct today by accident; rots on 2027-01-01.

### Two that are decisions, not defects

- **R-9's «نسبة التطابق» and «الفروقات بين إعلان العميل والإسناد الداخلي» cards** have no data
  behind them and the spec deletes them by assertion. Removing surface from an approved screen is a
  PD-6 change and wants a decision record.
- **Where R-9's `(contract, department)` scope comes from** is named by neither `spec.md` §5 nor
  README §6. The spec makes it reachable, not specified.

## The harness: seed-heavy spec files interfere with each other (3 Sep 2026, NOT DIAGNOSED)

**The symptom, reproduced many times.** Every seed gate passes when its file is the ONLY one
in the vitest invocation, and fails when it shares a run with another seed-heavy file:

| Run | Result |
|---|---|
| `gates/p2/seed-idempotent.spec.ts` alone | **7/7** |
| `gates/p2/seed-phosphate-plan-matches-fixture.spec.ts` alone | **7/7** |
| `gates/p1/seed-idempotent.spec.ts` alone | **10/10** |
| `gates/p0` + `gates/p1` + `gates/p2` + `invariants` + `cases` together | p0 13/13 red, p1 7/10 red |
| `gates/p0/seed-idempotent` + `gates/p2/seed-idempotent` together | 4 red |

**The failures are never assertions.** They are always database errors that only a
half-applied seed can produce, and they move around between runs:

```
insert or update on table "role_permission" violates foreign key constraint
  "role_permission_permission_id_fkey"        ← in seedRolePermissions
duplicate key value violates unique constraint "permission_code_key"
duplicate key value violates unique constraint "reason_code_domain_code_key"
conflicting key value violates exclusion constraint "user_role_no_overlap"
deadlock detected                              ← inside truncateAll's TRUNCATE
```

The first one is the most informative: `role_permission` cannot reference a `permission` row
that does not exist unless something removed it BETWEEN `seedPermissions()` and
`seedRolePermissions()`, two consecutive awaits in `seedAll()`. The only thing in the harness
that removes it is `truncateAll()`.

**What changed, and what did not.** `api/vitest.config.ts` has set `fileParallelism: false`
since phase 0, and phase 1's gate ran 20 files green under it — so whatever this is, it is
LATENT and phase 2 did not introduce it. What phase 2 changed is the DURATION of `seedAll()`:
about 2 s before this phase, and **17–20 s** on a from-scratch database now (the generator's
3,224 `pattern_day` cells, 297 assignment segments and eleven real flips through the flip
service). If the mechanism is a window, phase 2 widened it from 2 s to 20 s. Phase 5's seed
will be larger again.

**NOT DIAGNOSED, and deliberately not guessed at.** The obvious candidate — two vitest
workers seeding one database concurrently — is exactly what `fileParallelism: false` exists to
prevent, and the experiment that would have confirmed or refuted it (forcing a single fork)
could not be run: from roughly 16:50 every foreground `vitest run` in this session began
returning a non-zero exit with NO OUTPUT AT ALL — not the test summary, not an error, and not
even an `echo` chained after it, with the redirect target left empty at 0 bytes. `vitest
--version` worked throughout; PostgreSQL was healthy with no stuck sessions and no ungranted
locks; ~4.7 GB of memory was free and swap was empty. One earlier whole-surface run exited
**137** (SIGKILL) after printing only its header. So the tooling failure and the interference
could not be told apart, and the mechanism is left open rather than asserted.

**Two things a later session must not repeat, both learned the expensive way:**

1. **Never run `pnpm db:reset` while any vitest is alive.** `api/src/platform/db/reset.cli.ts`
   reads `TEST_DATABASE_URL` as well as `DATABASE_URL` and drops BOTH databases
   `WITH (FORCE)`, which terminates every open connection. Doing it once, to time the seed,
   produced four consecutive runs of the same file reporting 13, 6, 3 and 4 failures and a
   `database "tajwal_test" does not exist` mid-run — and cost an hour of chasing a defect in
   a lane's code that was not there.
2. **A SIGKILLed run poisons the next one.** Its backends can still hold locks, and the next
   run's `TRUNCATE` deadlocks against them. Check
   `SELECT count(*) FROM pg_stat_activity WHERE datname = 'tajwal_test'` before believing a
   red run.

**What P2-T15 must therefore do before it records anything.** Run each seed gate in its own
vitest invocation, or fix this first. `pnpm gate` in one process is not currently a
trustworthy signal, and neither is `pnpm gate:phase`. Phase 1's own notes already record the
mechanism this project used when it needed isolation — per-lane databases
`tajwal_test_l1…l8` through `TEST_DATABASE_URL` — and about twenty of them are still on the
server; whether the answer is that, an advisory lock around `truncateAll()` plus the test
body, or `poolOptions.forks.singleFork`, is the first decision of that task.

## Implementer log (from PD-98, 3 Sep 2026)

One line per lane that did not deliver, and who finished the task
(`ORCHESTRATION.md` §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · <what the lane did> ·
finished by: <sonnet-5 delta | opus-5 orchestrator>`. This is how the owner sees what the model
policy costs against what it delivers — the Kimi quota log above is the same record for the
policy it replaces.

2026-09-03 15:45 · P2-T11-1 · the lane wrote all four files and died on `API Error: 529 Overloaded` — a server-side fault, not quota and not its own — one step before its verification loop · finished by: opus-5 orchestrator (ran the gates, found the `dist/` rebuild the lane never reached, reviewed the diff line by line). The work itself needed no change.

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

## Phase 1 gate evidence (gate.md §5)

Run 3 Sep 2026 at `e9f8a6b`. Full record, including every status code the walk produced, is
`docs/phases/phase-1-org-identity-access/gate.md` §6.

**Suites.** `pnpm gate` green: typecheck, lint (0 errors), `lint:money`, contracts 24/24,
**api 1,870 tests across 62 files**, **app 511 tests across 24 files**. `pnpm gate:phase 1` green.

**Tests per group.** Group A **81** — A1 8, A2 12, A3 7, A4 6, A5 9, A6 5, A7 7, A8 13, A9 8,
A10 6. `invariants/` **52** — INV-5 18, INV-8 16, INV-10 10, INV-15 8. `gates/p1` **240** across
20 files (largest: `external-lifecycle` 30, `merge` 21, `scoped-external-rep` 17, `seed-witnesses`
16, `identity-resolution` 15, `mobilization-preview` 15). `gates/p0` **283** (still green — the
cohort rewiring and the reason-code superset were the two it needed). `authz/` **1,206** —
`matrix.spec.ts` 1,202 plus 4 coverage cases. `platform/` **8**.

**Matrix rows asserted: 1,090** — 10 roles × 109 permissions, every cell written out in
`api/test/authz/matrix.ts`. The ten roles are the PRD's eight plus the two this phase seeded:
**`internal_auditor`** and **`data_entry`**.

**§4 timings** (recorded, not gated — no PRD §7.1 budget names this phase). `GET /persons` first
page, 50 of 281: **6–20 ms** against a «< 600 ms locally» expectation. Completeness check over
`ContractCohortSource`: **21–27 ms** for **302 cohorts, 0 errors, 0 warnings**, against phase 0's
5 s. Both measured on the real server over the seeded dev database, after the walk had grown
the population by 20.

**Read audit events from the manual walk: 9** (`action='read'`, `entity_type='person'`), within
83 audit events for the whole walk — 48 `create`, 16 `update`, 9 `read`, 4 `login`, 2
`login_failed`, and one each of `import`, `approve`, `suspend`, `apply`.

**INV-17 deviation (PD-14).** PRD §9 gates `INV-17` («every advance voucher carries a person
key» — `NOT NULL` + FK on `advance`) in phase 1. `advance` is created in **phase 5**, so
`INV-17` is asserted there and phase 5's `gate.md` lists `inv-17.spec.ts`. This gate does not
claim it, and §1 of `gate.md` says so verbatim.

**What the walk itself found.** Nothing that needed a code change — every refusal was the right
refusal. Three are worth naming because a walk is the only thing that could have produced them:
`rules.site_profile.apply` is held by `hr` and `payroll_accountant` while `rules.rule_set.activate`
is held by `project_manager` and `super_admin`, so applying a profile and activating the result
are genuinely two pairs of eyes; a **renewal** of a commercial contract suspends nobody, and only
ending a client's last live contract cascades; and setting a field to *hidden* takes effect on a
session that is already open, with no re-login, because the visibility matrix is read per request.

## Open blockers

Questions only the owner can answer, with the exact question and what is blocked. Everything else continues.

(none — nothing in phase 0 was blocked on a decision only the owner could make)

**Q-P2-1 · What should `PUT /assignments` do when the date equals the standing segment's own start?**
Found in review of P2-T06, not by a test — no test and no line of `spec.md` covers it. The
segment cannot be split there: shrinking it to its own start makes an empty range and
migration 0200's `pattern_assignment_valid_range CHECK (valid_from < valid_to)` refuses it,
so the request came back `500` rather than in the error envelope. It is reachable from R-5 by
dragging a boundary onto the day the segment begins, or by re-assigning a contract on the
same day its current segment started — correcting a mistake the same day it was made.
Shipped behaviour is now an explicit `409 AssignmentOverlap` naming the standing segment
(PD-90). The alternative the owner may prefer is REPLACE-IN-PLACE: change the standing
segment's pattern and keep one row, which is what someone correcting a same-day mistake
probably means. That is a data-model question — replace-in-place loses the fact that the
first pattern was ever assigned, and this project's other tables all keep it — so it is not
being decided in a lane. Nothing is blocked: the refusal is honest and the tests are green
either way.

## Carried forward (not blockers, but do not lose them)

1. **`api/Dockerfile` does not exist.** `docker-compose.prod.yml`'s `build: ./api` fails until it lands. No phase-0 task owned it.
2. **The dry run is synchronous.** spec §4 describes it as a pg-boss job whose report arrives over SSE; the landed controller answers inline. Fine at seed scale, wrong at 650 employees × a real payroll. Reconcile before A-9 is demonstrated on a large dataset.
3. **74 screen permission codes were invented** by P0-T11 for the phase 1–8 screens, since only 7 are backed by `api/test/authz/matrix.ts`. Each phase should correct its own screens' codes as the matrix grows.
4. **The a11y audit has open FAILs** (`docs/ops/a11y-tokens.md`): `text-slate-400` on white 2.56:1 and on slate-50 2.45:1 against a 4.5:1 threshold, `text-slate-300` on white 1.48:1, and DS-33's locked-field pairing 4.34:1 — the mechanism DS-59 depends on. §8.5 says these are DS notes, not silent changes; somebody who owns `design-guidelines.md` has to weigh them.
5. **The two production volumes share one filesystem** until an operator partitions the 320 GB disk, so they are not yet the capacity firewall third meeting §5.5 asked for.
6. **Capacity re-check in early 2029** against real numbers. The base case says the disk fills ~March 2042; if attachments are undercounted by 2.5× it is ~December 2033, and attachments are the term the PRD never quantified.
7. **PD-32** — a site profile's rules carry `$PROFILE` as `site not_in ['$PROFILE']`, not the `eq` spec §1.4's wording implies. Phase 1's `apply(profile, site)` must find them by the TOKEN.
8. **`TemplateRegistry.retire()` is a no-op on the unpinned path** — `rule_template` has no retirement column and the app role cannot write the table. The refusal half is implemented and tested. Runtime withdrawal needs a migration and a column-level grant.

Added by phase 1 (the nine below survived the gate; none is reachable damage today, all are real):

9. **`contracts.forPerson` and `listIdentifiersFor` scope on `legal_entity` only.** Spec §2.7's «خارج نطاقك» placeholder count on E-3 has no implementation, and the identifier list would need the person predicate the day a `portals.*` identifier read exists.
10. **`ContractService.list()` — the department/site headcount — is not audited.** §2.7 enumerates the person read paths and does not name it; it does return person ids. Worth a ruling before phase 3 builds on it.
11. **The commercial contract behind a cohort is picked `LIMIT 1`** when a client has two versions live in one period, so the earlier version never enters `missing_correction_policy`'s denominator. The walk made two-live-in-a-period ordinary on CL-01, so this is now easy to reproduce.
12. **`POST /identity/resolve` has no HTTP test** — the service is covered fifteen ways, the route only by the app booting with `ResolveModule` in it. `wired-routes-exist.spec.ts` proves the path is *registered*, not that it answers.
13. **`reverify()` does not un-suspend a lapsed account** and nothing in phase 1 moves one back to `active`. §5.8 describes the lapse and never the recovery. The walk left CL03-REP2 suspended and there is no endpoint that would revive them.
14. **The client's delegated admin cannot reach `offboard` over HTTP** — the service admits them and the gate proves it, but `iam.external.offboard` is a staff code and `permissionRealm()` derives the realm from the module (PD-34). §5.8's «the client offboards its own person» needs a `portals.*` code with a matrix row.
15. **`PriceListItemsDiffResponse` lives in the controller**, not in `packages/contracts`.
16. **A submitted onboarding draft is still editable** through `PUT /onboarding/{id}` — HR can correct a draft between submit and approve, which is probably right and is nowhere written down. `identity.onboarding.create` guards it, so a field engineer can edit a draft they already submitted.
17. **The GitNexus index is stale.** `detect_changes()` returned nothing all through phases 0 and 1 and cannot see a single phase-1 file. Run `node .gitnexus/run.cjs analyze` before relying on it.


Added by phase 2 (found by the lanes, all real, none blocking):

18. **Two shift types the corpus needs are not in the catalogue.** `SHIFT_TYPES`
    (`packages/seed-data/src/roster.ts`) carries no 12-hour shift scoped to GAS and no
    16-hour shift at all, so spec §6's GAS1/GAS2 (mirrored 13×12 / 12×12) and Golden S1/S2
    (the 16-hour guards) have no seeded cycle and no seeded pattern. Cases `b9` and `b5`
    build their own fixtures and are green; what is missing is the DEMO DATABASE, so R-3
    and R-4 show neither roster. Adding the two shift types is a `packages/seed-data` change
    plus two cycles in `api/db/seed/p2/cycles.ts`.
19. **BR-20's «declared 12-hour day» has nowhere to live.** Spec §6 gives the Shutdown 7×0
    cycle «a declared 12-hour day (BR-20, phase 4 reads it)», and `cycle_definition` has no
    column for a DECLARED length distinct from the shift actually worked. The seeded cycle
    runs the real 10-hour shift. Most likely this belongs on `client_roster_declaration`
    (what the client says it is buying) rather than on the cycle; phase 4 should settle it
    before it reads the number.
20. **`previewFlip` mints a `ulid()` for every `flip_preview` row, including the seed's.**
    `flip_preview` is not one of the twelve tables `seed-idempotent` fingerprints, so this
    breaks nothing today — but a re-seed accumulates preview rows rather than reusing them,
    and the table has a TTL nothing prunes. Worth a look when phase 6 touches the flip.

## Handoff notes

One paragraph per finished phase: what the next phase inherits, deviations from `spec.md` and why, parameters left `unconfirmed`.

**Phase 0 → phase 1.** Phase 1 inherits a running system with an empty business. The migration runner refuses a merged migration that has been edited, and numbers migrations per phase, so phase 1 starts at `0100`. `Repository.writeAudited()` is the single write path and already joins the request transaction and writes its `audit_event`; `scoped()` throws `MissingScopeContext` rather than answering an unscoped query, and `project()` applies field visibility server-side with a missing row meaning VISIBLE (PD-25), guarded by an authorisation matrix that fails when a sensitive field has no explicit row. The rules engine resolves against the SYSTEM set only, halts on a tie naming both rules, and its targeting compiler produces one predicate twice — in memory and in SQL — with a property test holding the two together across 14 trees and 1,000 subjects; PD-22 and PD-23 are where they would otherwise diverge and both are settled. `CohortSource` is the seam phase 1 replaces: swap `SeedCohortSource` for one backed by `employment_contract` and the completeness check starts seeing real people, which is the whole point of third meeting §5.3. `app/src/api/rules.ts` is the reference data module, and its one non-obvious property is deliberate — every hook survives being rendered with no `QueryClientProvider`, because `render.test.tsx` mounts all 81 screens bare and TanStack Query throws at render without a client.

**Phase 1 → phase 2.** Phase 2 inherits a populated business and, more importantly, the
seams it has to stand on. `employment_contract` is the spine: half-open `[effective_from,
effective_to)`, one row per (person, site, department, title) period, enforced by a gist
`EXCLUDE` that returns 409 `DatedRowStarted` rather than letting two rows cover one day, and
amended through `POST /contracts/{id}/amend` which closes the predecessor and opens a successor
carrying `supersedes_contract_id` — never by an `UPDATE` of the dates. Rostering keys on
contracts, so `ContractCohortSource` is already the rules engine's population and the
completeness check already runs over 302 real cohorts in 27 ms; phase 2 adds rows to that
population and should not need to touch the source. Identity is settled and phase 2 should not
re-derive it: `resolve(kind, value, scope, asOf)` is the only way from a badge to a person,
`person_identifier` is dated and scoped, and INV-8 has a static test that fails the build on a
name-keyed join. Access is settled too: `scoped()` fails closed per dimension, `project()`
applies field visibility server-side with `hidden` meaning the key is absent and `masked` meaning
`•••` plus a `_masked` sibling (PD-26), and the matrix states all 1,090 cells explicitly — a new
phase-2 permission with no row fails `permission-coverage.spec.ts` rather than defaulting open.
Every write goes through `Repository.writeAudited()`, which joins the request transaction; there
is no second write path and phase 2 should not create one.

Deviations phase 1 recorded rather than left in the code, all as PD entries: **PD-42** — case A6's
last clause («the scanner then lists the four as `pending`») is not satisfiable, because a
`merge_candidate` names two persons, `person_national_id_live` makes a national id unique across
live persons, and commit deliberately creates nobody for the four; the queue the four arrive in is
the batch's own uncommitted rows, and the spec asserts that instead, plus that the scanner still
proposes a genuine live-vs-archived pair so «proposes nothing» cannot be satisfied by a scanner
that has stopped working. **PD-52** — a mover registers plural person columns, because eight
tables carry nine of them. **PD-53** — the pg DATE parser is set globally to return the string, so
a `DATE` column crosses the boundary as `'2026-09-01'` and never as a `Date` in the server's
timezone. **PD-56** — `rules.site_profile.apply` is its own permission rather than borrowed from
`rules.rule_set.fork`. And the sixteen screen specs T12–T18 named did not exist when wave 3
started; they were written first, and the route gate (`gates/p1/wired-routes-exist.spec.ts`) that
was written alongside them found **eight** client hooks calling routes no controller served.

The lesson phase 1 adds to phase 0's three is the same lesson in a fifth costume: **a control that
is present, green and dead**. It happened six times. `can()` was matrix-tested 1,196 ways and
called by no controller. The completeness report was wired to `createSeedCohortSource()` and so
reported perfect health over fixtures while the real population went unchecked. `useRoles()` and
seven sibling hooks pointed at routes that answered 404 against a real server, so three surfaces of
A-13 were correct in tests that stub `fetch` and empty in the running app. Every one was found by
running the thing rather than by testing it, which is why `wired-routes-exist.spec.ts` now reads
`app/src/api/*.ts` as text, extracts every call path, and matches it against the Express layer stack
of an initialised Nest app — with an anti-tautology guard so it cannot pass by finding nothing —
and why `gate.md` §3 makes somebody start the server and log in.


Deviations from `spec.md`, all recorded as PD entries rather than left in the code: `MoneyScale` is `2 | 3 | 4` so PD-17's invoice scale needs no second truncation function; migration `0008_platform.sql` was added because CONVENTIONS §3 wants one concern per migration, which moved the override trigger to `0009`; a site profile's placeholder is `not_in` rather than `eq` (PD-32); and the masked-field marker is a map rather than a list (PD-26, corrected to match the shipped contract rather than the other way round).

Parameters left `unconfirmed` in the seed, each against the DD that owns it: DD-3 qualifying day, DD-4 the OT base, DD-5 income-tax brackets, DD-6 end of service, DD-8 billing recognition, DD-14 the allowance denominator, DD-15 leave tiers, DD-16 rounding, DD-17 midnight/PH, DD-18 the correction policy. Every one ships the plan's default and is tagged; none of them blocked a session and none was silently changed.

Three defects are worth carrying forward as lessons rather than as items, because each was found by a different means and none by the thing that should have found it. The shipped `ot_rule` template defaulted `premium_denominator` ABOVE `basic_denominator`, so a rule set on pure defaults tripped BR-3 and could never be activated — the first thing anyone did with the engine would have been to hit an error the engine created; it came from a test fixture and was mirrored faithfully into the real template. `saveRule()` never moved `rule_set.version_hash`, so activation's stale-report guard could only fail when a test rewrote the column by hand — the guard was present, green, and dead. And the auth endpoints did not exist at all: two lanes each deferred the controller to the other, every auth test called the service directly, 826 tests passed, and nobody could log in. That last one was found by starting the server and trying.

## Where the next session resumes (phase 2 — rostering)

**Phase 1 is done.** `gate.md` is green end to end: every automated item, and all twelve §3
items walked against a real server over a real database, recorded in `gate.md` §6. Nothing in
phase 1 is blocked on a decision only the owner can make.

**Open the phase-2 folder and run its preflight.** `docs/phases/phase-2-rostering/README.md`,
then `spec.md`, `tasks.md`, `gate.md`. Before any brief: re-run phase 1's gate
(`pnpm gate && pnpm gate:phase 1`) so phase 2 starts from a known-green tree, and reset the dev
database (`pnpm db:reset && pnpm db:migrate && pnpm db:seed`) — the phase-1 walk deliberately
mutated it (20 mobilization persons, 2 onboarding drafts, three commercial-contract versions on
CL-03, one suspended external rep, `CEM-D05` closed).

**س6 is the open question phase 2 ships against** — `split_at_handover`. It is a `DD`, not a
blocker: the plan's default ships and is tagged `unconfirmed` like the other ten.

**Migrations start at `0200`.** Phase 1 used `0100`–`0110` (`0109_allowance_type_deduction.sql`
and `0110_grant_withdrawal.sql` were the last two). Never edit a merged migration — the runner
refuses one whose hash has moved.

**What phase 2 should copy rather than reinvent.** The orchestration pattern that worked in this
phase: per-lane test databases (`tajwal_test_l1`…`l8` via `TEST_DATABASE_URL`), a per-lane empty
Nest module registered in `app.module.ts` and a per-lane factory file so lanes never collide in
the same file, briefs that point at files rather than pasting them, and foreground test runs with
a structured-schema report. And the two artefacts that earned their place:
`api/test/gates/p1/wired-routes-exist.spec.ts` — extend it, do not fork it, when phase 2 adds
client hooks — and `gate.md` §3, which is the only thing in this repo that has ever caught a
control that was present, green and dead.

**Before the first commit of phase 2:** `node .gitnexus/run.cjs analyze`. The index has been
stale since phase 0 and `detect_changes()` cannot see a single phase-1 file, so the CLAUDE.md
pre-commit check is currently answering from nothing.
