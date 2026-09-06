# Phase 3 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Sonnet 5 (PD-98; the orchestrator takes the task back per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours; keep every brief ≤ 2 h. Six lanes fan out in wave 1 (importer · cleaning/queues · grid API · authorisation · devices · sync server); UI lanes fan out in wave 2.

## Wave 0 — orchestrator only

**P3-T00a/b/c are new**, added at the start of this phase. Phase 2's handoff named them as
«settle two things before the first brief, not during it» plus carried-forward item 21, and they
are prerequisites in the literal sense: `0301`'s `out_of_roster` trigger cannot be written before
`0299` exists, and a lane writing suggested fill without `rosterDay` writes the fourth copy of the
override-first precedence. They use the **phase-2 migration range** (`0298`, `0299`) because the
rostering module is phase 2's and CONVENTIONS §3 puts a fix in its owner's range — and because
they must run before `0300`.

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P3-T00a | Refresh queue gains a consumer dimension (PD-117) | orchestrator | phase 2 gate | migration `0298_rostering_refresh_consumers.sql`, `api/src/operations/rostering/projections/drain.ts`, `index.ts` signature, its callers | `drainRefreshQueue(tx, consumer)` reads the anti-join; 0205's marks carried forward under `rostering_projection`; `consumed_at` dropped; phase-2 suite still green |
| P3-T00b | Day-grain roster read (PD-118) | orchestrator | T00a | migration `0299_rostering_day_grain.sql`, `api/src/operations/rostering/projections/roster-day.ts`, `index.ts` | `rostering_day()` expands the walk's own breakdown; `rostering_out_of_roster()` and `rostering_suggested_seconds()` derive from it; a test asserts it agrees with `required-hours` cell for cell |
| P3-T00c | Re-key `absenceReductionSeconds` per (contract, period) (carried-forward 21) | orchestrator | T00b | `api/src/operations/rostering/index.ts` (`RefreshScope`), `projections/{refresh,walk,absence-source,drain}.ts`, migration for the walk's `p_absence_reductions` shape | the map is keyed `contract:period`; `RefreshScopeInvalid` becomes unreachable and is removed with its guard; `inv-02-absence-reduction-scope.spec.ts` rewritten to assert the new key; `drainRefreshQueue` pairs its queue rows instead of cross-producting them |
| P3-T01 | Corpus fixtures | orchestrator | phase 2 gate | `verification-scripts/08-filo/filo_20260815.py` (the new FILO unit, exit 0/1, report beside it), `api/test/fixtures/corpus/extract.py`, `transaction-july.json`, `filo-aug.json`, `phosphate-july-cells.json`, `tadamon-site-vs-salary.json` | the FILO unit reproduces 112 in-only / 100 out-only / 1 both-sided rows and joins the night shifts; the JSON carries the pathology counts of spec §6; run in the venv, JSON committed |
| P3-T02 | Schema + contracts | orchestrator | T01 | migrations `0300_attendance_ingestion.sql` (import_batch, punch_event partitioned, cleaning_action, punch_pair), `0301_attendance_record.sql` (+ trigger for `out_of_roster`, adjustment), `0302_review_queue.sql`, `0303_overtime_authorization.sql` (+ `legal_entity.ot_authorization_gate_from`), `0304_devices_travel.sql`, `0305_daily_sheet_sync.sql`, grants; `packages/contracts/src/attendance/*.ts` (punch, pair, record, grid payload, queue item, authorisation, sync command Zod schemas) | migrations apply; `INV-10`/append-only grants extended; contracts typecheck |
| P3-T03 | Failing tests | orchestrator | T02 | `api/test/cases/c/c1-…c10-*.spec.ts`, `api/test/cases/l/l1,l2,l5,l8,l9-*.spec.ts` (import validators), `api/test/invariants/inv-07.spec.ts`, `inv-18.spec.ts`, `inv-21.spec.ts`, `inv-09-grid-totals.spec.ts`, `api/test/gates/p3/*.spec.ts` (the files named in `gate.md` §2), `api/test/perf/{grid,cell-edit,paste,import}.perf.ts`, `app/test/pages/t01…t14, a15, a17, a20.spec.tsx` | every test red for the right reason; fixtures loaded by a shared helper |
| P3-T04 | Rule kinds + seeds | orchestrator | T02 | `packages/contracts/src/rules/templates/{rounding,grace_policy,ot_authorization,queue_sla}.ts` (final schemas), seed values in the four profiles + system set (per spec §3), `api/db/seed/p3/{keys,estate,imports,month,queue,authorisations,index}.ts` (`devices.ts` already landed in T02's wave), `packages/seed-data/src/core.ts` + `api/db/seed/p1/org.ts` (site coordinates), `api/test/gates/p3/{queue-sla-per-kind,seed-idempotent}.spec.ts` | `pnpm db:seed` idempotent; profiles still pass completeness |

**RUN BEFORE P3-T03**, and the swap from the order above is deliberate: the four widened templates carry parameters nothing seeded — `discretion_ceiling_hours`, `blocks_close`, `mode`, the four rounding granularities — and roughly a third of T03's specs assert behaviour that resolves through them. Writing those specs first means writing them against defaults that do not exist.

The file list is wider than the row above named, and each addition has a reason rather than a preference: **`p3/` instead of one `attendance.ts`** because the load is five independent concerns and phases 1 and 2 both already split theirs that way; **the site coordinates** because `site.geo_lat`/`geo_lng` had never been filled and «computed defaults from `site.geo`» had nothing to compute from (PD-123); **two gate specs** because P3-T04 is the task that makes both claims true and a test written in T03 would be a test written after the fact.

### P3-T03a — the shared surface, and what it re-assigns (4 Sep 2026)

**T03 is split.** `P3-T03a` is one orchestrator commit that lands the rulings, the fixtures, the
module surface and the permission catalogue **before** any spec-writing lane starts; `P3-T03b`
then writes the spec files, three lanes at a time. `ORCHESTRATION.md` §2.3 and `app.module.ts:60-79`
both say why, and `P1-FIX-03` and `P2-T03b` are what it exists for.

The T03 row above says «~45 failing specs». **The real number is 62**, and the row's own file list
is wrong in two places. Both were found by a thirteen-agent analysis and confirmed by eighteen more
that re-verified every finding against the tree (PD-128…PD-164):

| Moves | From | To | Ruling |
|---|---|---|---|
| `app/test/pages/t14.spec.tsx` | P3-T03 | **P3-T17**, which already owns `T14RosterVsActual.tsx`, the `screens.ts` row and the T-7 title | PD-144 — there is no T-14 component, every page spec imports its component directly, and importing a missing file breaks `pnpm typecheck`. There is no way to write a compiling red spec |
| `c10-checkout-time-kept.spec.ts`, check-out-clock half | P3-T03 | **phase 7**, beside `by_checkout_time` (`README.md:45`) | PD-142 — no AMCO corpus fixture and no CSV parser exist |
| `c10`, CSV-validator half | P3-T03 | **P3-T05** | PD-142 — the notation check needs no corpus and is what `buildCsvUploadFixture` exists for |
| `l1`, `l2`, `l5`, `l9` — «tests to make green» | nobody | **P3-T05**, together with `ingestion/csv-upload.parser.ts` | PD-142 — `tasks.md` named only `l8`, so four specs would have been written red with no lane obliged to green them |
| `GET /api/daily-sheets`, `/{id}/sign`, `/{id}/print` | nobody | **P3-T13**, with `SyncModule` | PD-145 — three §4 routes in no task's file list; `0305` is one migration |
| `app/test/pwa/outbox-survives-restart.spec.ts`, `degrade-not-refuse.spec.ts` | — | already **P3-T19** (`tasks.md:19`) | recorded so nobody adds them to T03 |

**Rulings that widen an existing lane's brief rather than moving a file:**

- **P3-T05** additionally owns `physical_rows` on `ImportBatchRow`/`CleaningSummary` (PD-130) and the
  device-wins rule when a `csv_upload` names a device and a site that disagree (PD-141).
- **P3-T07** must not be briefed before `spec.md` §2.6's rewritten pseudocode is read: the old block
  kept one `pending` slot and silently dropped nine specific corpus punches (PD-134).
- **P3-T09** owns the deferral ruling — the escalation job excludes `deferred` and a deferral does not
  move `due_at` (PD-155, closing carried-forward 34).
- **P3-T11** owns the second manual write path: a totals-only record creates **no** `punch_pair`
  (`0301:105-106`) while `spec.md:338` makes the synthesised pair mandatory for from-to, so the totals
  variant PD-140 adds to `manualEntrySchema` needs a service path of its own, plus a §2.11 amendment.
  It also owns `drainAttendanceOutOfRoster` (PD-150).
- **P3-T12** owns two seed fixes: the two-alert loop at `estate.ts:262-272` becomes one alert
  (PD-154), and `estate.ts:325`'s sentence names the wrong site pair — it claims its figure
  reproduces «Sahab↔Attarat 270 min» when Attarat↔Sahab is 99 and Shidiya↔Sahab is 270 (PD-150).
- **P3-T17** owns three string corrections plus a data change: `screens.ts:107`'s «ستة عشر»,
  `T07ReviewQueues.tsx:197`'s «17» and its rail comment, and — the part that is not a string —
  the **17-entry `QUEUE_KINDS` array in `packages/seed-data`, read by six pages**, which must gain
  three entries to reach twenty (PD-146). `tasks.md:50` scopes T17 as «`screens.ts` row + T-7 title»;
  that cell is widened here, or the fix has no owner.

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P3-T03a | Shared surface: rulings, fixtures, module surface, permissions | orchestrator | T02, T04 | `docs/phases/DECISIONS.md` (PD-128…PD-164), `phase-3-attendance/{gate.md,spec.md,tasks.md}`, `api/test/fixtures/{p0,p1,p2,p3,corpus}/*`, `api/test/fixtures/p3/{attendance-records,sync}.ts`, `api/src/operations/attendance/{index.ts,not-implemented.ts,*.factories.ts}`, `api/src/surfaces/sync/*`, `api/src/app.module.ts`, `packages/contracts/src/attendance/{punch,record,device,queue,authorisation}.ts`, `rules/templates/index.ts`, `contracts/src/index.ts`, `api/test/fixtures/corpus/extract.py` + regenerated JSON, `api/test/authz/{matrix.ts,screen-permissions.spec.ts}`, `api/test/invariants/inv-15.spec.ts` | `pnpm gate` green on an unchanged test count; no spec file written; every ruling in `DECISIONS.md` with its evidence |
| P3-T03b | The 62 failing specs, 12 waves, 3 lanes at a time | implementer | T03a | the 62 files listed in `docs/handoffs/2026-09-04-p3-t03a-shared-surface.md` §D | every file **red, COMPILING, and red for the right reason** — a 404 on a route nothing serves, or an explicit `not implemented yet — P3-Tnn` throw. **Never a fixture error** |


## Wave 1 — fan out (Sonnet 5 lanes)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P3-T05 | BioTime export importer + evidence + `PunchSource` | implementer | T03 | `api/src/operations/attendance/ingestion/biotime-export.parser.ts`, `import.service.ts`, `punch-source.ts` (+ `BioTimeApi` stub), object-store write | `gates/p3/import-biotime-idempotent.spec.ts`, `c1-cleaning-parameters.spec.ts` (parse counts — greens only WITH T07), `l8`, `l1`, `l2`, `l5`, `l9` (PD-142), **`c2-noise-pair.spec.ts` (added 6 Sep — greens only WITH T07; it was struck from T06 and no cell picked it up, and it is the only spec that proves R-C, the `filo_row` pair the importer forms)**, and the three routes R-I settles: `c9`'s `GET /punches/unresolved`, `c6`'s `POST /punches/pair`, `inv-18`'s `GET /imports/{id}/cleaning-report` | port **`api/test/fixtures/corpus/extract.py:69-72`**'s parsing — **NOT `analysis/scripts/biotime_analysis.py` and NOT `spec.md:222`'s regex, which are the PD-105 defect** (they require a literal `Position: [`, and row 140 writes `Position: Position[1]`, so employee [13]'s punches are appended to [12]'s stream). Corrected 6 Sep 2026 under PD-166's pass; the cell predates PD-105. Nothing in TypeScript tests this regex — every spec feeds already-parsed rows or `buildCsvUploadFixture`, which always writes the literal `Position: [` — so a lane that copies the defect is green everywhere; site from `device.serial`; unknown serial fails the batch; descending order sorted |
| P3-T06 | FILO importer + night re-pairing | implementer | T03 | `ingestion/filo-xls.parser.ts` (BIFF via a pure-JS xls reader — list the dependency), `filo-repair.ts` | `gates/p3/filo-verification-unit.spec.ts`, `c4-filo-night-split.spec.ts` — **`c2` and `c9` are struck from this cell (6 Sep 2026)**: `c2:5` imports `createCleaningEngine`/`createPunchSourceRunner` and `c9:4` imports `createQueueService`/`createResolutionService`; neither imports a P3-T06 symbol, so neither is T06's to green | out-only at D joins in-only at D−1 when in > out; TEJ465 is noise; department string is evidence |
| P3-T07 | Identity resolution + cleaning + pairing + cleaning report | implementer | T03 | `resolution.service.ts` (§2.4 on entry_date), `cleaning/*.ts` (rules, `cleaning_action`), `pairing.service.ts` (§2.6) | `gates/p3/resolution-entry-date.spec.ts`, `c1` (with T05), `c3-midnight-month-crossing.spec.ts`, `c5-24h-loops.spec.ts`, `c6-same-state-same-outcome.spec.ts`, `inv-18.spec.ts`, `gates/p3/no-silent-cleaning.spec.ts`, **`gates/p3/pairing-rate.spec.ts` and `c2-noise-pair.spec.ts` (both added 6 Sep — `pairing-rate` was in no cell at all although its only red is `createCleaningEngine()`, and it is the file that proves clean-then-pair composes; `c2` greens only WITH T05)** | exact seconds; 20 h window; roster-aware via phase 2's shift windows; every action a row |
| P3-T08 | Attribution + record upsert + payable layer + alerts | implementer | T03, T04 | `attribution.service.ts` (FR-EMP-15), `record.service.ts`, `payable.service.ts` (§2.8, trace), `alerts.service.ts` (§2.9 person-day, geographic) | `gates/p3/attribution-chain.spec.ts`, `c7-rounding-is-a-choice.spec.ts`, `gates/p3/grace-vs-discretion.spec.ts`, `gates/p3/person-day-alerts.spec.ts`, `gates/p3/geographic-implausibility.spec.ts`, `inv-07.spec.ts` | rounding symmetric only; grace adds no hours; discretion ceiling → 422 without override; blank ≠ 0 |
| P3-T09 | Review queue service + SLA/escalation job + API | implementer | T03, T04 | `queues/queue.service.ts`, `queues/escalation.job.ts`, controller | `gates/p3/queue-sla-escalation.spec.ts`, `gates/p3/queue-actions.spec.ts` | `due_at`/`blocks_close` from `queue_sla`; one open item per subject; resolution kinds per kind |
| P3-T10 | Overtime authorisation + coverage + gate-from | implementer | T03, T04 | `authorisation/*.ts` (multipart, object store first, coverage function, policy resolution), controller | `inv-21.spec.ts`, `gates/p3/authorisation-document-required.spec.ts`, `gates/p3/gate-from-date.spec.ts`, `gates/p3/per-department-policy.spec.ts` | document stored before the row in one tx; `requested_by ≠ authorised_by`; `not_required` reported |
| P3-T11 | Grid API + manual from-to + paste diff + suggest + person-month + T-13/T-14 queries | implementer | T03, T04 | `grid/grid.service.ts` (server-side totals with row counts), `manual-entry.service.ts`, `paste.service.ts`, `suggest.service.ts`, `person-month.service.ts`, `comparison.service.ts` | `inv-09-grid-totals.spec.ts`, `gates/p3/manual-from-to.spec.ts`, `gates/p3/paste-diff-applies-nothing.spec.ts`, `gates/p3/suggested-fill-12h.spec.ts`, `gates/p3/out-of-roster.spec.ts`, `c8-attendance-truth-hierarchy.spec.ts` | rows are contracts grouped by person; hours as strings or null; paste returns a diff and writes nothing |
| P3-T12 | Devices, pulls, health, travel matrix, metrics | implementer | T03, T04 | `devices/*.ts` (cron per device, `device_pull`, alerts), `travel-matrix.service.ts`, `metrics.controller.ts` | `gates/p3/device-pull-and-silence.spec.ts`, `gates/p3/travel-matrix-symmetric.spec.ts` | no credentials → `skipped_no_credentials` + alert; silent-since from last success |
| P3-T13 | Sync server side | implementer | T03 | `surfaces/sync/*.ts` (reference slice, outbox replay, receipts, conflict → queue, stale re-validation) | `gates/p3/sync-replay-idempotent.spec.ts`, `gates/p3/sync-conflict-never-lww.spec.ts`, `gates/p3/stale-reference-revalidation.spec.ts` | server authoritative; version check; receipts per key |

## Wave 2 — screens (after wave 1; T-1 first)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P3-T14 | Wire T-1 | implementer | T11 | `app/src/api/attendance.ts`, `T01MonthlyGrid.tsx` (virtualizer, editor from-to, paste diff, Ctrl+D, totals from payload, locked days) | `app/test/pages/t01.spec.tsx`, Playwright timing | keep the keyboard model and density; delete the local `overrides` map and client-side totals |
| P3-T15 | Wire T-2, T-3, T-8, T-9 (touch) + sign-off | implementer | T11 | `T02DailySheet.tsx`, `T03WeeklySheet.tsx`, `T08Adjustments.tsx`, `T09SignedSheet.tsx`, `app/src/api/sheets.ts` | `t02,t03,t08,t09.spec.tsx` | 44 px targets; suggested fill pre-loaded; out-of-roster distinct; DS-59 after signing |
| P3-T16 | Wire T-4, T-5, T-6 | implementer | T05, T07, T11 | `T04EmployeeMonth.tsx`, `T05ImportConsole.tsx`, `T06PunchInspector.tsx` | `t04,t05,t06.spec.tsx` | import progress via SSE; manual pairing with reason |
| P3-T17 | Wire T-7 «إجراءات تحت التحقق», T-12, T-13, T-14 (new) | implementer | T09, T11, T12 | `T07ReviewQueues.tsx`, `T12DeviceHealth.tsx`, `T13RosterMismatch.tsx`, new `T14RosterVsActual.tsx`, `screens.ts` row + T-7 title | `t07,t12,t13,t14.spec.tsx` | candidates render when present; day axis LTR on T-13/T-14 |
| P3-T18 | Wire A-15, A-17, A-20 | implementer | T10, T12 | `A15Devices.tsx`, `A17OtAuthorisations.tsx`, `A20TravelMatrix.tsx`, `app/src/api/{devices,authorisations}.ts` | `a15,a17,a20.spec.tsx` | A-17's document field required in the Zod schema; symmetric matrix edits |
| P3-T19 | PWA: T-10, T-11 | implementer | T13 | `app/src/pwa/*` (service worker, Dexie `cache` + `outbox`, replay loop, online detection), `T10OfflineCapture.tsx`, `T11SyncStatus.tsx`, `docs/ops/tablet-provisioning.md` | `app/test/pwa/outbox-survives-restart.spec.ts`, `app/test/pwa/degrade-not-refuse.spec.ts`, `gates/p3/offline-week.spec.ts` (end to end with T13) | outbox written first, synced first; cache disposable; age shown; refresh offered while online |

## Wave 3 — performance and ops

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P3-T20 | Seeded 456 × 31 dataset + budget tests green | implementer | T14, T05, T07 | `api/test/perf/seed-attendance.ts`, index/plan tuning under `api/db/migrations/0308_attendance_indexes.sql` (**was `0306`, then `0307`, now `0308`**: `0306` is `0306_partition_privileges.sql` from P3-FIX-01, and `0307` was taken on 6 Sep 2026 by `0307_import_batch_physical_rows.sql` — the slot `punch.ts:190-192` and `api/test/fixtures/p3/index.ts:534-535` had already named in landed code, so `physical_rows` kept it and T20, which has not started, moved) | `perf/grid`, `cell-edit`, `paste`, `import` | measure, then tune; record the numbers. **The 456 × 31 dataset is NOT T20's to invent**: T03a landed `seedAttendanceMonthFixture` (`p3/attendance-records.ts`, «for PERF SPECS ONLY») and `seedPerfCohort` (`p2/perf-shutdown-456.ts`), and wave 9's `grid.perf.ts` and `paste.perf.ts` already seed through them. T20 owns the INDEX tuning and the recorded numbers |
| P3-T23 | The FILO `.xls` BIFF reader | implementer | T06 | `ingestion/filo-xls.parser.ts` (replace the throwing `parse()`), the reader dependency | `gates/p3/filo-verification-unit.spec.ts` (shape only — **no test feeds it bytes**, R-38/PD-162 reserve the workbook for the Python half) | Deferred from wave 1A by the owner's decision, 6 Sep 2026: no test exercises `parse()`, and the candidates were `xlsx@0.18.5` (two known advisories), a non-registry `cdn.sheetjs.com` tarball, or a third-party republish. The file already carries the sheet's full contract as written documentation — sheet name, the ten headers, 1-based `source_row_no`, a both-sided row emitting TWO `PunchRow`s sharing one row number, `declared_window: null`. **Whoever takes this must also propose the test that makes the reader falsifiable**, or it ships present, green and dead |
| P3-T24 | Wire `resolve` → `clean` → `pair` into the real import path | implementer | T05, T07 | `ingestion/import.service.ts` (`upload()`, past where `ingest()` returns), `pairing.service.ts` (the FILO branch) | a new gate spec — **there is none today, and that is the point** | PD-176 fixes the call site: `upload()`, NOT `ingest()` (`c1` and `c2` call `ingest()` then `clean()`/`pair()` separately, so an `ingest()` that ran the pipeline would run it twice). Owns three things at once: (a) the sequence and its rerun-idempotency argument, which PD-172 also parks; (b) `createFiloRepairer()`, which after wave 1A has **no production caller at all** — the P3-T06 lane wrote the precise wiring into its own report, down to the columns and the CHECK-legal enum values, and it needs no schema change; (c) the `review_queue_item` rows `resolve()` owes for `unknown_badge`/`ambiguous_badge`/`foreign_candidate`/`department_string_mismatch`, which nothing raises today (INV-18's queue has no writer). Until this lands, four `CleaningSummary` fields are legitimately zero |
| P3-T25 | Roster-aware pairing (`roster_window`) | implementer | T07 | `cleaning/state-machine.ts`, `pairing.service.ts`, `cleaning/roster-window.ts` | `gates/p3/pairing-rate.spec.ts` (**red at 98.2 % against ≥ 99 %**) | PD-177. Every pair wave 1A ships is `pairing_method = 'state_machine'`; §2.6's roster disambiguation — the pending-in's expected shift window from phase 2's `pattern_day`/`shift_type` deciding whether a same-state punch is a duplicate or a new shift — is not implemented. `spec.md` §2.5's «99.6 % validated» is a claim about ROSTER-AWARE pairing, so the 1.4 % gap is this task's work and **the bar does not move**. The P3-T07 lane traced all 19 failing cells by hand; that diagnosis is in `STATUS.md` and is the starting point |
| P3-T21 | Runbook 2 draft + evidence ladder note | implementer | T12 | `docs/ops/runbooks/02-device-dark-across-month-boundary.md`, `docs/ops/attendance-evidence-ladder.md` | — | backfill path, overlap re-pull, manual fallback with the right `source_flag`; which sites have machine evidence |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P3-T22 | Run `gate.md`, record, hand off | orchestrator | all | every automated item green, the pairing rate recorded, the offline week executed, the budgets recorded, manual checks done, `STATUS.md` updated with the handoff paragraph and the evidence ladder |

## Notes on sequencing

- T05, T06, T07 share `punch_event`; they are separate lanes because T02 fixed the schema. T07 must land before T08 (records need pairs); T09 before T17; T13 before T19.
- T14 (T-1) is the longest UI task; start it the moment T11 lands and keep the other UI lanes behind it.
- The perf dataset (T20) is generated, never committed; the gate runs it on the orchestrator's machine and records the timings.
- Do not let an implementer touch a migration another lane depends on; migrations are wave 0 unless a task's file list names one (T20's index migration is the only exception).
