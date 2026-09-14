# Phase 4 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Sonnet 5 (PD-98; the orchestrator takes the task back per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours (≤ 2 h each). Every brief restates: the dependency law (no import from `api/src/money/*`), seconds everywhere, no `Money` in this module, the continuity guard before every persist.

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P4-T01 | **LANDED `1a5e148` (Kimi K3 via `kimi-delegate` + one resumed reviewer correction; orchestrator review)** — corpus fixtures for group D | orchestrator | phase 3 gate **waived for sequencing by owner 13 Sep 2026; P3 debt remains open** | `api/test/fixtures/corpus/{07-jpmc-shadeeh,05-cementra-other,07-phosphate,05-gas,05-cementra-main}/grid.json`, `tools/corpus/{extract-grid.py,test-extract-grid.py}`, `api/test/fixtures/p4/*` | five deterministic workbook grids + five explicitly authored fixtures; P4 fixture spec 13/13, existing corpus 21/21, all source hashes and regeneration bytes exact. Review fixed write-before-validation so contradictions now write nothing. P4-Q1 (entry-day-is-PH symmetric split) was recorded in `STATUS.md` and is **resolved by PD-349** (physical-segment classification against the entry PH day's carried `R`, both candidates identical, zero delta) before T03/T05 |
| P4-T02 | **LANDED `54f8b1a` (OpenCode CLI · `opencode-go/deepseek-v4.1-flash`, high effort · one implementation pass + one reviewer correction pass; orchestrator review)** — schema + contracts | orchestrator | T01 | migrations `0400_day_classification.sql`, `0401_person_day_classification.sql`, `0402_midnight_ph_decision_and_runs.sql`; versioned `classification_source` seed/template; `packages/contracts/src/classification/*`; `api/src/operations/classification/{index,not-implemented}.ts`; phase-4 dependency/lifecycle/upgrade gates; phase-4 movers | clean reset/seed through 0402; contracts 67/67; focused P4 20/20; adjacent rule/seed/merge/INV-10 142/142; full API 183 files / 3,330 pass / 1 recorded A09 baseline failure / 1 todo. Review replaced the impossible merge/decision uniqueness designs with PD-347/348 append-only supersession, versioned the published template instead of mutating v1, narrowed PD-121 through PD-346, added URL coercion, and made differing statutory bounds a pre-write 409. Dependency scan and `lint:money` green; GitNexus LOW, no mapped process |
| P4-T03 | Failing tests | orchestrator | T02 | `api/test/invariants/inv-01.spec.ts`, `api/test/cases/d/d1-…d7-*.spec.ts`, `api/test/gates/p4/*.spec.ts` (names in `gate.md` §2), `api/test/perf/classification.perf.ts` (`@perf`), `app/test/pages/t07-classification-kinds.spec.tsx`, `app/test/api/traces-classification.spec.ts` | every test is red for the right reason (stub throws), none for a missing fixture |

## Wave 1 — fan out (Sonnet 5 lanes)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P4-T04 | `roster_comparison` source + continuity guard + BR-20 | implementer | T03 | `api/src/operations/classification/sources/{index,roster-comparison}.ts`, `continuity-guard.ts`, `day-input.ts` (builds `DayInput` from phase-2/3 rows: `transition_day_override` first) | `gates/p4/identity-br1.spec.ts`, `standard-day-br20.spec.ts`, `continuity-guard-all-sources.spec.ts`, `cases/d/d7-*.spec.ts`, `inv-01.spec.ts` (the code half) | pure function, no DB in `firstPass`; `A = 0` on a work day writes an all-zero row; attendance type never read |
| P4-T05 | Midnight/PH second pass + decision + queue item | implementer | T03 | `second-pass-midnight-ph.ts`, `midnight-decision.service.ts`, queue-item payload builder (both distributions + weighted-hours delta), `ClassificationPricer` interface with a `NoPricer` default | `gates/p4/ph-crossing-night-bucket-source.spec.ts`, `midnight-decision-audit.spec.ts` | the split is a redistribution of the stored first pass when a work day crosses INTO the PH; the entry-day-is-PH orientation classifies by physical segment against the carried `R` (PD-349); both orientations of the crossing; the case is queued even when the default applies |
| P4-T06 | Authorised / unauthorised split | implementer | T03 | `third-pass-authorisation.ts`, cover lookup over phase 3's `overtime_authorization` with per-run ceiling consumption in entry-date order | `gates/p4/authorised-split.spec.ts`, `authorisation-gate-from.spec.ts` | `not_required` is reported, never silent; gate-from date (PD-13); ceilings re-derived from scratch on every run |
| P4-T07 | Multiplier resolution + qualifying day + trace assembly | implementer | T03 | `multipliers.ts` (resolve `ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `qualifying_day` via the phase-0 resolver), `trace-builder.ts` (step kinds of `spec.md` §2.10) | `cases/d/d4-*.spec.ts`, `d5-*.spec.ts`, `gates/p4/trace-shape.spec.ts`, `multiplier-person-scope.spec.ts` | store `rule_id`, scope, `because`; never a JOD value; the trace's `from` strings follow PRD §4.5 |

## Wave 2 — the runner and the person (after T04–T07)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P4-T08 | Person-day layer + concurrency reconciliation | implementer | T04 | `person-day.ts`, alert reconciliation against phase 3's queue items, `concurrency_check_kind` | `gates/p4/atwil-496h.spec.ts`, `person-day-layer.spec.ts`, `cases/d/d2-*.spec.ts` | one row per (person, date); `over_16h` is `>` not `≥`; time overlap only when every row has times |
| P4-T09 | Runner: jobs, triggers, idempotency, locks, single-record path | implementer | T04, T05, T06, T07 | `runner.ts` (pg-boss job + synchronous `reclassify`), `triggers.ts` (subscriptions to attendance / roster / authorisation / holiday / decision events), `input-hash.ts`, `PeriodLock` interface + `NeverLocked`, `classification_run` service | `gates/p4/reclassify-triggers-idempotent.spec.ts`, `run-halts.spec.ts`, `cases/d/d1-*.spec.ts`, `d3-*.spec.ts` | equal hash ⇒ no write and no trace; a halt halts the subject, not the run; payroll's in-transaction entry point takes a `rule_snapshot_id` |
| P4-T10 | API + summary + SSE | implementer | T09 | controllers for `spec.md` §4, `summary.query.ts` (server-side totals, `total_row_count`), SSE progress, OpenAPI | `gates/p4/summary-row-count.spec.ts`, `api-decide.spec.ts`, `api-run.spec.ts` | `INV-9` on every total; decide is sensitive (reason 422) |

## Wave 3 — screens, fixtures, perf (after T10)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P4-T11 | T-7 payload renderers + decide action | implementer | T10 | `app/src/api/classification.ts`, `app/src/pages/attendance/queue-payloads/{MidnightPhChoice,UnauthorisedOvertime}.tsx`, `T07ReviewQueues.tsx` (kind → renderer map only) | `app/test/pages/t07-classification-kinds.spec.tsx` | design law unchanged; hours through `<Num kind="hours">`; DS-59 on locked periods |
| P4-T12 | T-1 totals row + T-4 split + trace adapter | implementer | T10 | `T01MonthlyGrid.tsx` (totals + tooltip), `T04EmployeeMonth.tsx`, `app/src/api/traces.ts` (classification step kinds → layers) | `app/test/pages/t01-totals.spec.tsx`, `t04-split.spec.tsx`, `app/test/api/traces-classification.spec.ts` | totals come from the summary endpoint, never from the rendered rows |
| P4-T13 | D6 configuration test + perf harness | implementer | T02 | `api/test/cases/d/d6-*.spec.ts` (against phase 0's completeness with the shifts template parameters), `api/test/perf/classification.perf.ts` bodies (single reclassify < 300 ms; 456 × 31 run < 20 s) | those files | D6 asserts `denominator_inversion` and the flat-OT acknowledgement warning; perf runs on the seeded shutdown department |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P4-T14 | Run `gate.md`, record, hand off | orchestrator | all | every automated item green, manual items checked in the running app on the seeded May/July data, perf lines recorded, `STATUS.md` updated with the handoff paragraph (incl. the note that the PH-crossing case is authored, not corpus-derived) |

## Notes on sequencing

- T04–T07 are independent pure modules once the contracts exist; keep three Sonnet 5 lanes on T04, T05, T06 and T07 if the lanes are full.
- T09 is the integration point; do not start it before T04–T07 have landed, and serialize T08 → T09 if the person-day reconciliation touches the runner's queue reconciliation code.
- No **task** in this phase adds a migration after T02. If one is needed, it is a wave-0 fix by the orchestrator (`P4-FIX-nn`).
- **P4-FIX-01 LANDED `5271569`** (OpenCode CLI `opencode-go/deepseek-v4.1-flash` / high effort, one implementation pass + one resumed reviewer correction; orchestrator review): `api/db/migrations/0403_classification_roster_semantics.sql` corrects the installed `day_classification.roster_seconds` comment to the roster-cover split — POSITIVE for work/PH (a PH day keeps the work day's carried seconds, PD-66/PRD-INV-22/PD-349), ZERO for a rest cover, NULL only for an unassigned date. Comment-only: **0400 stays immutable** (the runner re-verifies applied checksums) and no table, constraint or data is rewritten. Proven green by `api/test/gates/p4/roster-semantics.spec.ts` and the strengthened `packages/contracts/test/classification.spec.ts` roster-cover cases.
