# Phase 3 — Attendance and ingestion

## 1. Objective

At the end of this phase the system captures attendance from every entry method the customer uses and turns it into one `attendance_record` per (person, contract, entry day) with exact device seconds, a payable layer, a source flag and an audit trail: BioTime exports, the Attarat FILO client-device file, suggested fill from the roster, the from-to manual grid (T-1, the most-used screen), the touch daily/weekly sheets, and a supervisor's tablet with no connection. Every punch that cannot be paired lands in a review queue («إجراءات تحت التحقق») with a due date and an escalation; every overtime hour is either covered by an authorisation carrying its document or queued. Nothing is priced yet (phase 4 classifies, phase 5 pays), but **this is the earliest useful value** the PRD names: a working attendance system replacing the most error-prone manual step, shippable as a supervised pilot before any payroll runs.

## 2. PRD mapping

PRD phase **P3** (`docs/PRD.md` §9). Modules (§2.3): `attendance` in full (ingestion · cleaning · pairing · attribution · suggested fill · manual entry · review queues) and `sync` (offline outbox · idempotency · reference-data cache). It reads `identity` (phase 1: `person_identifier`, contracts), `org` (sites, departments, `site.geo`), `rostering` (phase 2: `pattern_day`, `transition_day_override`, the projections) and `rules` (phase 0). It writes nothing that `classification` (phase 4) owns.

## 3. Prerequisites

- **Phase 2 gate green** (re-run it first). Suggested fill, `out_of_roster`, roster-aware pairing and T-13/T-14 all read phase 2's `pattern_assignment` → `pattern_day` walk (PRD §5.2.3, `transition_day_override` first).
- **Phase 1**: `person_identifier` with `kind ∈ {client_badge, biotime_id}` and dated validity; `device` was **not** created in phase 1 — it is created here (A-15).
- **Decisions consumed**: **PD-697 / OD-6** makes no rounding the default (`exact_minutes`, integer-second precision); a customer/site/profile must configure any rounding mode explicitly. **PD-12** manual entry stores `manual_in_at`/`manual_out_at` and synthesises a `punch_pair`; **PD-13** the authorisation gate has an effective date (`ot_authorization_gate_from`, per legal entity, default = go-live; parallel-run months evaluate with the gate off); **PD-15** the roster-vs-actual screen is **T-14**.
- **Customer deliverables** (PRD §11.3): **BioTime credentials** are pending — they gate only the scheduled *pull*; the importer, cleaning and pairing are built and gated against the export files already in `docs/files-sent-from-them`. The pull adapter ships behind the `PunchSource` interface with an export-file implementation and an API stub that fails loudly. **Cementra device decision** is pending — the model supports device and manual per employee (`FR-ATT-13`), so nothing here waits on it.
- **Local tooling**: the corpus fixtures are extracted with Python + `openpyxl` in a venv (no system python here has it — see the memory note and `verification-scripts/07/README.md`); `xlrd` is needed for the BIFF `.xls` FILO file.

## 4. Scope

**In**

- `import_batch`, `punch_event` (partitioned), `punch_pair`, `attendance_record`, `attendance_adjustment`, `overtime_authorization`, `review_queue_item`, `cleaning_action`, `device`, `device_pull`, `travel_time_matrix`, `daily_sheet`, `sync_outbox_receipt`, `sync_reference_slice`.
- BioTime export importer (`FR-ATT-1`): exact schema of `Transaction_July_2026.xlsx`, site attached from the device registry, checksum idempotency, evidence retention, the overlap window into the next month; the scheduled pull behind `PunchSource`.
- FILO importer (`FR-ATT-2`): BIFF `.xls`, night-shift re-pairing across day rows, the client-department string as **evidence** (`foreign_candidate`, never a verdict), **and its verification unit** — the one ingestion path with no independent check today (PRD R11).
- Identity resolution on `entry_date` (PRD §3.5), unknown/ambiguous badges quarantined (`INV-18`).
- Cleaning engine (`FR-ATT-3`, `FR-ATT-14`): declared rules, itemised cleaning report, never silent; roster-aware pairing with exact seconds; alternation monitoring.
- Attribution chain (`FR-EMP-15`) to (person, contract, entry day); `attendance_record` with `device_seconds` and the **payable layer** (`FR-ATT-12`): rounding at pay time (`rounding` rule), grace vs discretion (`grace_policy`), adjustments with reason codes.
- Alerts on the person's day total across contracts (>16 h alert, >24 h hard flag), >20 h spans, punch-state breaches, geographic implausibility against A-20's matrix.
- Suggested fill from the roster («المقترح»: a 12 h worker gets 12); `out_of_roster` generated and surfaced as a positive supervisor decision.
- Review queues renamed in the UI to «إجراءات تحت التحقق» (third meeting §3): all seventeen kinds of PRD §3.2.4 as schema, the eleven attendance-side detectors implemented here, `due_at` and escalation from `queue_sla` (third meeting §1.3), assignment, deferral, resolution; the kinds phase 4 (`midnight_ph_choice`, `unauthorised_overtime`, `cross_statement_duplicate` detector), phase 5 (`negative_rest_gap`, `advance_recovery`) fill later use the same table and the same UI.
- Overtime authorisation (`FR-ATT-6`, third meeting §1.2): the entity with `document_key NOT NULL`, five scope kinds, multipart upload to the object store, revoke, the coverage function phase 4 calls, **per-department enablement** through the `ot_authorization` rule kind, the outstanding-unauthorised list, and the gate-from date (PD-13, third meeting §5.1).
- Manual entry **from-to** (third meeting §2.1, PD-12) on T-1's editor and the touch sheets; paste-from-Excel as a diff to confirm; totals server-side with row counts (`INV-9`).
- The T-1 grid API and UI at 456 × 31 with virtualization; T-2/T-3 daily and weekly sheets with sign-off; T-4 person-month; T-5 import console; T-6 punch inspector; T-7 queues; T-8 adjustments; T-9 signed sheet (print view; PDF rendering is phase 8); T-12 device health with silent-since alerts; T-13 three-way mismatch; **T-14 roster vs actual** (third meeting §4.1); A-15, A-17, A-20.
- Offline PWA (§7.2): service worker, IndexedDB outbox written first and synced first, reference-data slice with its age, degrade-never-refuse, replay through `POST /sync/outbox` with idempotency keys, conflicts → queue (no last-writer-wins), stale-reference re-validation; T-10, T-11; the tablet provisioning guide.
- Observability (§7.7): business metrics endpoint, per-device pull reporting, silent-device alert.
- Performance budgets of §7.1 for the grid, cell edit, paste and import, measured on the seeded 456 × 31 dataset.

**Out** (owned elsewhere)

- `day_classification`, the BR-1 buckets, the midnight/PH split and its **priced** candidates, the authorised/unauthorised OT split → **phase 4**. This phase creates the queue kinds and the coverage function; phase 4 calls them.
- The accounting close and "unauthorised blocks close" → **phase 5** (`queue_sla.blocks_close` is resolved and stored here; the close reads it there).
- Approval chains, stations, the client rep's signature on T-9, bulk approve-except-flagged, the notification centre → **phase 6**. `attendance_record.status` and `current_station_id` exist here with the two values this phase uses.
- PDF rendering of the signed sheet and of anything else → **phase 8** (Playwright). T-9 ships as a print-ready HTML view.
- AMCO's check-out-time classification source → **phase 7** (it is a classification source, not an ingestion concern; the FILO importer keeps the check-out time so phase 7 can read it).
- The `queue_sla` UI (A-19) → phase 6; the defaults are seeded here.

## 5. Deliverables (checklist)

From PRD §9's P3 row, expanded, plus the third-meeting items the README matrix assigns here:

- [ ] Schema: the fourteen tables of `spec.md` §1, `punch_event` partitioned monthly, `attendance_record.out_of_roster` generated, `overtime_authorization.document_key NOT NULL`, grants (no DELETE; `punch_event` append-only)
- [ ] BioTime importer + evidence + idempotency + overlap window; `PunchSource` with the API stub
- [ ] **FILO importer + night re-pairing + its new verification unit**
- [ ] Cleaning engine with the itemised report; roster-aware pairing at exact seconds
- [ ] Attribution chain; `attendance_record` upsert; the payable layer (rounding · grace · discretion · adjustments)
- [ ] Review queues **with SLA/escalation** (`due_at`, `escalates_to_role_id`, escalation job), assignment, resolution, «إجراءات تحت التحقق» labels
- [ ] Suggested fill; `out_of_roster` acceptance
- [ ] Manual entry incl. **the monthly grid T-1 per §6.4.1** with from-to editing, paste-diff, Ctrl+D, server-side totals with row counts
- [ ] Source flags on every record; adjustments/overrides through T-8 and inline
- [ ] **Overtime authorisation (§5.3.8)** with document, scope kinds, per-department enablement, gate-from date, outstanding list
- [ ] Geographic-implausibility check fed by A-20
- [ ] Devices (A-15), pulls, health (T-12), silent-since alert
- [ ] **Offline PWA + T-10/T-11**, `POST /sync/outbox`, `GET /sync/reference-data`, conflict queue, tablet provisioning guide
- [ ] T-13 three-way mismatch; **T-14 roster vs actual** (department and employee levels)
- [ ] Rule kinds implemented: `rounding`, `grace_policy`, `ot_authorization`, `queue_sla` (defaults)
- [ ] Case group **C** as tests; Group **L** as import validators; `INV-7`, `INV-18`, `INV-21`, `INV-9` (grid totals)
- [ ] Seeded 456 × 31 dataset and the §7.1 budget tests
- [ ] Runbook draft: "a device goes dark for five days across a month boundary" (PRD §9 runbook 2)

## 6. Screens

Device classes per PRD §6.0(1). **The day axis is LTR inside the RTL page** (day 1 leftmost) on T-1, T-3, T-4, T-13, T-14.

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| T-1 Monthly attendance grid | **Dual** | `GET /attendance/grid` (rows = contracts grouped by person, cells with the four facts, totals with row counts, locked columns), `POST /attendance/manual` (from-to), `PUT /attendance/{id}` (adjustment), `POST /attendance/paste` → diff → apply, `POST /attendance/suggest` | `app/src/pages/attendance/T01MonthlyGrid.tsx` (871 lines; already has the editor, paste-diff and Ctrl+D as local state) |
| T-2 Daily department sheet | Touch | `GET /daily-sheets?department=&date=` (suggested fill pre-loaded, exceptions marked, out-of-roster distinct), `POST /attendance/manual`, `POST /daily-sheets/{id}/sign` | `T02DailySheet.tsx` |
| T-3 Weekly department sheet | Touch | same for a week | `T03WeeklySheet.tsx` |
| T-4 Per-employee month | Dual | `GET /attendance/person-month?person=&period=` (all contracts, per-contract split, person-day totals and alerts) | `T04EmployeeMonth.tsx` |
| T-5 Import console | Desktop | `GET /imports`, `POST /imports` (multipart), `GET /imports/{id}/cleaning-report`, `POST /imports/{id}/rerun` | `T05ImportConsole.tsx` |
| T-6 Punch inspector | Desktop | `GET /punches?person=&date=`, `POST /punches/pair` (manual pairing with reason), the repair history | `T06PunchInspector.tsx` |
| T-7 Review queues «إجراءات تحت التحقق» | Dual | `GET /review-queue?kind=&age=&overdue=&assigned=`, `POST /review-queue/{id}/assign|defer|escalate|resolve`, candidates when present | `T07ReviewQueues.tsx` |
| T-8 Adjustment/override entry | Touch | `PUT /attendance/{id}` with `kind`, reason code, note; ceiling check from `grace_policy` | `T08Adjustments.tsx` |
| T-9 Signed daily sheet | Touch | `GET /daily-sheets/{id}/print` (per client template, both signature blocks), `POST /daily-sheets/{id}/sign` (supervisor here; client rep in phase 6) | `T09SignedSheet.tsx` |
| T-10 Offline capture | Touch | the PWA: `GET /sync/reference-data`, local outbox, `POST /sync/outbox` | `T10OfflineCapture.tsx` |
| T-11 Sync & reference-data status | Touch | outbox depth (local), `GET /sync/status`, reference age, conflicts (`GET /review-queue?kind=sync_conflict`) | `T11SyncStatus.tsx` |
| T-12 Device health | Desktop | `GET /devices/health`, `POST /devices/{id}/pull`, alert rules | `T12DeviceHealth.tsx` |
| T-13 Roster/attendance mismatch | Desktop | `GET /attendance/mismatch?scope=&period=&tolerance=` (pattern vs client declaration vs punches) | `T13RosterMismatch.tsx` |
| **T-14 Roster vs actual** (new) | Desktop | `GET /attendance/roster-vs-actual?department=&period=` and `?person=` (two rows per contract: roster hours by day, actual by day, deviation) | new file `T14RosterVsActual.tsx`; registry row added to `screens.ts` |
| A-15 Devices & enrollment | Desktop | `GET/POST/PUT /devices`, unresolved badges per device (`GET /punches/unresolved?device=`) | `app/src/pages/admin/A15Devices.tsx` |
| A-17 Overtime authorisations | Desktop | `GET/POST /overtime-authorizations` (multipart), `POST …/{id}/revoke`, `GET /overtime/unauthorised` | `A17OtAuthorisations.tsx` |
| A-20 Travel-time matrix | Desktop | `GET/PUT /travel-matrix`, resulting detections | `A20TravelMatrix.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Case group **C** green; pairing ≥99% against `Transaction_July`; `INV-7`, `INV-18`, **`INV-21`** green; a week of offline capture **including a stale-reference day** syncs losslessly; **the T-1 performance budget met at 456 × 31**

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 4

Phase 4 inherits: `attendance_record` with `device_seconds`, `payable_seconds`, `out_of_roster`, `source_flag` and its `punch_pair` (in/out timestamps for the midnight split); the `review_queue_item` table and service (phase 4 adds the `midnight_ph_choice` candidates and the `unauthorised_overtime` items); `OvertimeCoverage.cover(record, date)` returning the remaining authorised hours under the gate-from date and the department's `ot_authorization` policy; the person-day total service used by the >16 h / >24 h alerts; the seeded 456 × 31 dataset and the corpus fixtures (`api/test/fixtures/corpus/transaction-july.json`, `filo-aug.json`, `phosphate-july-cells.json`). Phase 5 inherits `queue_sla.blocks_close` resolved on each item and the `ot_authorization_gate_from` date. Phase 6 inherits `daily_sheet` with its supervisor signature and `attendance_record.status`.

## 9. Risks

- **The grid is where adoption is won or lost** (PRD §6.4.1). The prototype already implements the editor, paste-diff and Ctrl+D as local state; wiring it must not regress the keyboard model or the density. The budget test at 14,136 cells is in the gate, and the diff/confirm on paste is asserted as *applies nothing*.
- **Three sites have no machine attendance** (PRD R4); the FILO path has no verification unit (R11). The gate proves ingestion on the two real exports and adds the FILO unit; the evidence ladder is stated in `STATUS.md`, not averaged away.
- **The authorisation gate would block the parallel run** (third meeting §5.1): 2,586 h at Cementra and 385.5 h at JPMC carry no authorisations. PD-13's effective date makes historical months evaluate with the gate off; the gate test proves both sides of the date.
- **Offline storage can be evicted on iPadOS** (§7.2). The outbox is a separate store, written first and synced first; the gate's offline week includes an app restart and a stale-reference day.
- **Silent correction creeps back** through "helpful" cleaning. Every cleaning action is a `cleaning_action` row on the batch; a test asserts no punch changes state without one.
