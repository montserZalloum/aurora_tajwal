# Status — updated by every session, after every landed task

## Phases

| # | Phase | Status | Started | Gate run | Last commit | Notes |
|---|---|---|---|---|---|---|
| 0 | Foundation | in progress (last green: P0-T09) | 2026-09-02 | | 0264535 | DD-1 confirmed at kickoff: PD-1 shipped default (Node 24 · NestJS 11 · Drizzle · PostgreSQL 16) |
| 1 | Org, identity, access | not started | | | | |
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

## Kimi quota log

Append one entry per fallback (ORCHESTRATION.md §3.2 step 4): `YYYY-MM-DD HH:MM · P<n>-T<nn> · matched text: "<…>" · tree: <clean | kept partial | stashed as …> · fallback: sonnet-5 · sticky for session: yes/no`

2026-09-02 14:35 · P0-T10 · matched text: "403 You've reached your 5-hour usage limit. Your quota will reset when the current 5-hour window ends." (matches `quota`, `usage limit`, `billing`, `subscription`) · tree: kept partial — `api/src/platform/http/http-request.ts` and `session.guard.ts` were written, compile cleanly and are on the right track, so they were left for the fallback to continue from (§3.2 step 1) · fallback: sonnet-5 · sticky for session: YES. The message names no reset time inside this session, so §3.2 step 5's re-probe exception does not apply; every remaining task goes to Sonnet 5. P0-T12 and P0-T13 were already in flight when the window filled and were left to run.

2026-09-02 14:50 · P0-T12 · matched text: same 5-hour usage limit · tree: clean — the lane was still reading when the window closed and had written nothing · fallback: sonnet-5 · sticky: yes
2026-09-02 14:50 · P0-T13 · matched text: same 5-hour usage limit · tree: kept partial — monthly-evaluator.ts, dry-runner.ts and activation.service.ts (~37 KB) were written and compile, but dry-run.factories.ts was never wired to them, so the three gate specs were still red · fallback: sonnet-5 · sticky: yes

All three lanes in flight at 14:35 hit the same account-wide window. Kimi K3 delivered T05, T07, T08 and T09 before it closed — the four hardest lanes of wave 1, including the resolver and the money value types.

## Open blockers

Questions only the owner can answer, with the exact question and what is blocked. Everything else continues.

(none yet)

## Handoff notes

One paragraph per finished phase: what the next phase inherits, deviations from `spec.md` and why, parameters left `unconfirmed`.

(none yet)
