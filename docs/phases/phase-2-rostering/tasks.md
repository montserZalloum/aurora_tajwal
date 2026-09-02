# Phase 2 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Kimi K3 at max effort (Sonnet 5 fallback per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are ≤ 2 implementer hours; split rather than stretch.

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P2-T01 | Migrations shape | orchestrator | phase 1 gate | `api/db/migrations/0200_rostering.sql` (every table of `spec.md` §1.1–1.4: `EXCLUDE` on `pattern_assignment`, `UNIQUE (employment_contract_id, date)` + `CHECK` on `transition_day_override`, the window `EXCLUDE` on `special_period_adjustment`, grants: no DELETE anywhere, no application-role INSERT/UPDATE on `transition_day_override` outside `rostering.flip_confirm()` SECURITY DEFINER), `0201_rostering_projections.sql` (`rostering_projection`, `refresh_rostering_projection()` signature, the trigger that enqueues refreshes), `tools/lint-money.ts` allowlist entry for the projection namespace | migrations apply on a fresh DB and are idempotent; `pnpm lint:money` still passes with the namespace allowlisted and fails on a fixture adding `target_hours` elsewhere |
| P2-T02 | Contracts | orchestrator | T01 | `packages/contracts/src/rostering/*.ts`: Zod for shift type, cycle (sequence), pattern, pattern day, assignment (put/split/close), flip preview + confirm, special period, holiday + recognition, declaration import + mapping, variance; branded `RequiredHours` / `RosterHours` on `Hours`; `lint:money` rule for INV-22 | `pnpm typecheck` green; the INV-22 lint fixture fails |
| P2-T03 | Fixtures + failing tests | orchestrator | T02 | `api/test/fixtures/p2/extract_roster.py` + `phosphate-roster-2026.json` (+ sha256 in the test), `api/test/gates/p2/*.spec.ts` (every file named in `gate.md` §2), `api/test/cases/b/b1…b9-*.spec.ts`, `api/test/invariants/inv-02-*.spec.ts` (three files), `inv-03.spec.ts`, `inv-22.spec.ts`, `api/test/perf/matloob-recompute.perf.ts`, `api/test/fixtures/p2/perf-shutdown-456.ts` | every test exists and is red for the right reason; the fixture's A1 monthly table reads 168/168/198/192/198/168/168/186/192/204/174/168 |

## Wave 1 — fan out (≤ 3 Kimi lanes + Sonnet for the rest; T04/T05/T06/T07 are independent)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P2-T04 | Shift types, cycles, the generator, `transition_day` kind | implementer | T03 | `api/src/operations/rostering/{shift-type,cycle}.service.ts`, `generator/{boundary,cycle,yearly-plan,slices}.ts`, `rules/transition-day.template.ts`, endpoints `/shift-types`, `/cycles`, `/cycles/{id}/generate`, `/patterns/{id}/slices` | `gates/p2/generator-handover-split.spec.ts`, `cases/b/b3-phosphate-403-day-plan.spec.ts`, `b9-sixteen-hour-shifts.spec.ts`, `gates/p2/generate-idempotent.spec.ts` | `spec.md` §2.1 verbatim; the 6-hour day is generated from `handover_moment`, never from a "6h" flag; crew offsets for A/B; `generator_version`; PH days carry their seconds |
| P2-T05 | Pattern registry + `BR-14` identity + dedup finder | implementer | T03 | `pattern.service.ts`, `dedup.ts`, endpoints `/patterns*` | `cases/b/b1-pattern-scoped-by-site.spec.ts`, `b2-pattern-scoped-by-month.spec.ts`, `b8-rest-day-diversity.spec.ts`, `gates/p2/dedup-finder.spec.ts` | period mandatory on list; generated patterns' days read-only; personal patterns (`person_id`) |
| P2-T06 | Assignments: segments, overlap, split, close | implementer | T03 | `assignment.service.ts`, endpoints `PUT /assignments`, `/assignments/{id}/close` | `invariants/inv-03.spec.ts`, `cases/b/b4-personal-patterns.spec.ts`, `b5-month-boundary-reassignment.spec.ts`, `gates/p2/assignment-split-and-open-ended.spec.ts` | the `EXCLUDE` error → `409 AssignmentOverlap` naming the segment; department must equal the contract's; open-ended default |
| P2-T07 | Holidays + recognition + special periods | implementer | T03 | `holiday.service.ts`, `special-period.service.ts`, endpoints | `cases/b/b7-ph-marking-conventions.spec.ts`, `gates/p2/special-period-window.spec.ts`, `holiday-change-regenerates-day-kind.spec.ts` | window overlap → 409; ratio-or-value; billing face resolution order (`spec.md` §2.4 `apply_special_period`); a holiday change touches `day_kind` only |
| P2-T08 | Client roster declaration import + mapping + hours/heads variance | implementer | T03 | `declaration.service.ts`, `variance.ts`, endpoints | `cases/b/b6-client-roster-translation.spec.ts`, `gates/p2/roster-variance-hours.spec.ts` | import returns the diff and unmapped codes first; `"12*2"` parsing; variance is heads + seconds only |

## Wave 2 — the engine (after T04–T07)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P2-T09 | Projections: `required_hours` + `roster_hours` + refresh + `GET` endpoints | implementer | T04, T06, T07 | `projections/{walk,refresh,read}.ts`, `projections/absence-source.ts` (interface + `NoAbsences`), `refresh_rostering_projection` body (set-oriented SQL), endpoints `GET /required-hours`, `GET /roster-hours`, `GET /transition-days`; the dry-run `threshold_diverges` warning | `invariants/inv-02-no-write-path.spec.ts`, `inv-02-refresh-requires-tx.spec.ts`, `inv-02-ci-grep.spec.ts`, `inv-22.spec.ts`, `gates/p2/projection-ph-difference.spec.ts`, `required-hours-faces.spec.ts`, `projection-reads-override-first.spec.ts`, `perf/matloob-recompute.perf.ts` | `spec.md` §2.4 verbatim; override read **first**; `employed_days` restriction; faces; breakdown JSON; **no function accepts a required-hours value as an argument** |
| P2-T10 | Flip: preview + confirm + transition rules + event | implementer | T09 | `flip/{preview,confirm,transition}.ts`, `approval-reopen-source.ts` (interface + `NoApprovals`), `pay-impact.ts` (indicative via phase-0 `DryRunEvaluator`), endpoints `POST /flips?preview=true`, `POST /flips`, `GET /flips*` | `gates/p2/g4-single-employee-midmonth-flip.spec.ts`, `transition-rules.spec.ts`, `flip-forward-only-and-role.spec.ts`, `flip-preview-stale.spec.ts` | `spec.md` §2.3 verbatim; the preview is complete before confirm is possible; `preview_report` stored; the override is written inside `rostering.flip_confirm()`; projections refreshed in the same transaction |
| P2-T11 | Seeds | implementer | T04–T08, T10 | `api/db/seed/rostering.ts` (+ the corrected `SHIFT_TYPES` in `packages/seed-data/roster.ts`), seed assignments created through the flip service | `gates/p2/seed-idempotent.spec.ts`, `seed-phosphate-plan-matches-fixture.spec.ts` | `spec.md` §6; `unconfirmed` tags on holidays and س7 windows; the seeded yearly plan equals the fixture cell for cell |

## Wave 3 — screens (after T09–T11)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P2-T12 | Wire A-8, R-1, R-2, R-3, R-8 | implementer | T11 | `app/src/api/rostering.ts` (shared, created here), `A08Holidays.tsx`, `R01ShiftTypes.tsx`, `R02Cycles.tsx`, `R03Patterns.tsx`, `R08SpecialMonths.tsx` | `app/test/pages/{a08,r01,r02,r03,r08}.spec.tsx` | R-1 shows the live split; R-2 generate shows the summary before closing; R-3 period mandatory; R-8 windows |
| P2-T13 | Wire R-4, R-7, R-11 | implementer | T11 | `R04YearlyPlan.tsx`, `R07Matloub.tsx`, `R11TransitionDays.tsx` | `app/test/pages/{r04,r07,r11}.spec.tsx`, `app/test/r07-has-no-mutations.spec.ts` | day axis LTR (PRD §6.0(3)); R-4 half-cells for splits; R-7 side by side + breakdown via `<WhyThisNumber>`, **no mutation hook imported**; R-11 read-only |
| P2-T14 | Wire R-5, R-6, R-9, R-10 | implementer | T11 | `R05AssignmentTimeline.tsx`, `R06Flip.tsx`, `R09ClientDeclaration.tsx`, `R10Variance.tsx` | `app/test/pages/{r05,r06,r09,r10}.spec.tsx` | R-5 split by drag → `PUT /assignments`, 409 shown inline; R-6 Touch (44 px targets, `text-sm`), preview before confirm with the cut-over moment; R-9 diff-then-confirm; R-10 priced column disabled |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P2-T15 | Run `gate.md`, record, hand off | orchestrator | all | every automated item green incl. `@perf`; manual checks done in the running app; `STATUS.md` updated with the evidence and the handoff paragraph (the `AbsenceSource`, `ApprovalReopenSource`, `PayImpactEvaluator` interfaces named for phases 3/5/6) |

## Notes on sequencing

- T04 and T09 are the two tasks that carry the money risk of this phase (the generator and the walk). The orchestrator reviews them line by line (ORCHESTRATION.md §1, fourth row) even though neither touches `Money` — the hours they produce become money in phase 5.
- T09 must not start before T04's generator is landed: its tests use generated `pattern_day` rows, and the fixture comparison in `seed-phosphate-plan-matches-fixture` depends on both.
- The fixture extraction (T03) needs the venv with `openpyxl`; if it is missing, create it under the scratchpad (`python3 -m venv … && pip install openpyxl`) — never install into a system Python.
- Nothing in this phase writes to `attendance_*`, `payslip*` or `billing_*` tables; a brief that needs one of them is out of scope and goes to `STATUS.md` → open blockers.
