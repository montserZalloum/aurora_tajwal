# M4 — Attendance · scenario catalog

Baseline **`QA-BASELINE-1`** (`8010a27`). Rules are `M4-R-*` in `RULES.md` (181 rules, sections A–U). Open items are `QA-nn` in `qa/OPEN-QUESTIONS.md`; this module's own are `QA-132`…`QA-154` (§K of that file), minted here directly. The phase-3 gate is RED/PARTIAL at the baseline — its eight blockers are **known findings** (`QA-23`) and the scenarios that touch them say so; none is presented as a discovery.

**Expected results come from the sources named in each scenario's rule rows — never from the running application.** Where reading the code at the baseline predicts a different outcome, the scenario says so under *Predicted at baseline*; that prediction is a hypothesis for the tester, not an expected result. Numbers on the wire are **integer seconds** (`43200`=12h, `28800`=8h, `57600`=16h, `86400`=24h, `900`=the quarter step); screens render hours through the `hours` string (≤ 1 dp, no trailing zero) — both are stated wherever a screen participates.

## 0. Conventions

- **Levels**: `API` (HTTP through the harness or curl) · `DB` (owner-role SQL) · `UNIT` (`@tajwal/contracts` schemas or the pure functions `runPairingMachine` / `composeFromTo` / `deriveDayKind` / `repairFiloNights`) · `UI` (browser walk — `browser-walk-mechanics`; manual/Playwright where noted; the tablet PWA where marked) · `OPS` (seed / perf scripts, clock).
- **Envelope**: every non-2xx carries `{code, message_ar, message_en, details, trace_id}` (M1-R-O1) — stated once here.
- **Clock**: `FX-CLOCK` unless stated. Business «today» is Asia/Amman (`platform/time.ts`); the seeded month is **August 2026**.
- **Tenancy**: every by-id attendance route carries a tenancy variant — `asStaffOf(LE-2)` against an LE-1 id → **404**, never 403; list-shaped reads → `rows: []`, zero totals (M4-R-Q3). Stated once; repeated only where tenancy is the point.
- **Stations**: A ingest · B clean/pair · C attribute · D payable · E person-day/geographic (M4-R-A11). A scenario that names a corpus count names its RULE (`naive` / `oldest_plausible`) and its STATION (pre-/post-cleaning) (M4-R-D9).
- **Oracle tiers**: `T1 corpus:<fixture>` = a committed corpus fixture's own ledger (`transaction-july.json` `expected`, `filo-aug.json` `FILO_AUG`, `phosphate-july-cells.json`, `tadamon-site-vs-salary.json`); `T1 unit` = a verification-unit report/doc number; `T1 workbook` = a cell via `analysis/*.md`; `T1-negative` = the corpus proves the rule does not exist; `none — spec-derived` / `meeting-derived` / `measured` / `design` as in `RULES.md`.
- **Numbering**: sections mirror `RULES.md`'s letters. A 001–014 · B 015–024 · C 025–034 · D 035–050 · E 051–060 · F 061–078 · G 079–094 · H 095–106 · I 107–118 · J 119–125 · K 126–133 · L 134–139 · M 140–157 · N 158–165 · O 166–182 · P 183–190 · Q 191–200 · R 201–212 · S 213–222 · T 223 · U 224–232. Ranges may leave a number unused; §T's classes are folded into the scenarios `RULES.md` §T names plus one dedicated scenario (`M4-S-223`).

## 1. Shared fixtures (`FX-*`)

Built on the seed at `8010a27` unless marked «in-file fixture only» (a test-time factory) or «owner SQL».

| Id | Content | Built by |
|---|---|---|
| `FX-SYS` | The seeded ACTIVE system rule set, effective `2026-01-01`: `rounding {exact_minutes, per_day}` (OD-6 / PD-697; exact integer-second default); `grace_policy {lateness_grace_minutes 15, discretion_ceiling_hours 1.0, first_day_back_allowance_enabled false, duplicate_window_minutes 3, noise_pair_minutes 5, max_span_hours 20, pairing_window_hours 20}`; `ot_authorization {required}`; `queue_sla {48 h, department head; blocks_close: unauthorised_overtime, negative_rest_gap, negative_net, tax_brackets_missing, roster_exceeds_nominal}`; `legal_entity.ot_authorization_gate_from = 2026-01-01`, `sync_staleness_window_days = 7`. | `pnpm db:seed` |
| `FX-JULY` | `api/test/fixtures/corpus/transaction-july.json` — every punch row of `Transaction_July_2026.xlsx` as TEXT with the section-header ids, the two device serials (`BRMC225360022` Restaurant, `BRMC220860113` Karaj), the declared window `{2026-07-01, 2026-08-01}` and the `expected` ledger (1,560 / 798 / 762 / 48→45 / 13 / 148 = 12+56+80 / 706 / 263 naive / 265 oldest-plausible / 9 month crossings / 13 spans > 20 h). Imported through `POST /imports` as `csv_upload` or via `PunchSourceRunner` with the 37 `biotime_id` identifiers created at SITE scope (PD-133) and the two Phosphate devices. | in-file fixture only (`cases/c/*`, `pairing-rate`) |
| `FX-FILO` | `filo-aug.json` — the 213 FILO rows (14–15 Aug 2026, 120 badges) + `FILO_AUG.pairs` (15 `filo_night_repair` + 1 `filo_row`); the raw `.xls` for the byte-fed path (`filo-upload-end-to-end`); the Attarat client device with `client_badge` identifiers at DEVICE scope for the badges a scenario resolves. | in-file fixture only |
| `FX-PHOS-CELLS` | `phosphate-july-cells.json` — the daily attendance cells of `Phosphate_Salary_7_2026.xlsx` for the 34 mapped ids (1,054 cells; the four named differences) plus the July Phosphate roster (`fixtures/p2`). | in-file fixture only |
| `FX-TAD` | `tadamon-site-vs-salary.json` — 36 rows, SITE vs SALARY, the three punched ids 8/65/68. | in-file fixture only |
| `FX-AUG` | The seeded August 2026 month: ~251 contracts, 6,067 records, day shifts 07:00 / night shifts 18:00 with timed punches, exact integer-second payable values by default (the seed's `roundPayable()` honors explicit policy), real out-of-roster days, ten open items per queue kind, eight authorisations (OTA-26xx incl. one revoked), the Cementra witness FX-WIT-MAY (عتويل's two A2 contracts, May) and the JPMC July witness. **No 456-row department and no blank suggested cell exist in the dev seed** (gate walk item 4). | `pnpm db:seed` |
| `FX-EST` | The seeded estate: 17 devices (none credentialed; `ATR-DEV-01` a `client_device` never polled), `device_alert_rule` default silent 6 h → operations, the 28-row travel matrix computed haversine × 1.35 ÷ 65 (Shidiya↔Sahab 270, Attarat↔Sahab 99, JPMC↔ATR 184), a seeded `sync_device_client`. | `pnpm db:seed` |
| `FX-PERF` | `api/test/perf/seed-attendance.ts` — the 456-contract shutdown department + 844 employed contracts, 2,849,600 historical punches, an 80,601-punch / 83,203-line BioTime upload (one later duplicate check-in), 40,300 expected records (38,476 paid 8 h + 1,824 withheld on 28–31 Aug). Not committed; generated by `pnpm perf`. | perf script |
| `FX-DEPT` | A test department at Cementra (`CEM-D8-A`, 8 h Sat–Thu, Friday rest) with three contracts: P1 (one contract), P2 (two concurrent contracts «صباحي»/«مسائي» with non-overlapping shift windows — عطوه's shape), P3 (one contract at JPMC on a 12 h `B1` night pattern) — the roster covered through `seedRosterCoverFixture` (PD-137). | owner SQL / factory |
| `FX-ACC` | One staff session per role: `qa.super`, `qa.pm`, `qa.sitemgr`, `qa.sup` (site_supervisor), `qa.dept`, `qa.hr`, `qa.pay`, `qa.audit`, `qa.entry` (data_entry), external `qa.rep`. Attendance holders per `matrix.ts` L1355–1470 (`RULES.md` M4-R-Q2). | owner SQL / `seedUser()` |
| `FX-LE2` | M1's second legal entity with one site, one contract, one record, one device, one queue item — for the 404/empty variants. | owner SQL / factory |
| `FX-TAB` | A tablet: a `sync_device_client` row (seeded or INSERTed), the PWA in a Chromium context with `fake-indexeddb`/real IndexedDB, and — because the production slice writes `issued_to = NULL` (M4-R-M1) — a reference slice INSERTed with `issued_to = <device>` wherever a replay must succeed; the scenario says which. | owner SQL + browser |
| `FX-CLOCK` | Fake clock pinned to `2026-09-17T09:00:00+03:00`; queue items are seeded with fixed August `detected_at`s so «overdue» does not drift. | harness |

### Coverage checklist — every item of the brief visibly covered

| # | Item | Scenario(s) |
|---|---|---|
| 1 | Punch ingestion (BioTime export/API stub, FILO `.xls`, CSV, idempotency, window, evidence, rerun) | S-001…S-014 |
| 2 | Employee identity / badge resolution, ambiguous badge, foreign candidate, department-string mismatch, entry-date validity | S-015…S-024 |
| 3 | Duplicate punches, noise pairs, punch-state breaches, itemised cleaning | S-025…S-030 |
| 4 | Punch pairing, entry/exit ordering, orphans, missing entry/exit, multiple punches per day, over-long spans, overnight and cross-midnight/month, roster-aware pairing, FILO night repair, manual pair | S-035…S-050 |
| 5 | Attribution chain, multi-contract, manual + machine on one key, re-attribution | S-051…S-060 |
| 6 | Rounding, grace, discretion, corrections, the fold, negative, version, out-of-roster withholding, effective-dated rules | S-061…S-078 |
| 7 | Suggested fill, out-of-roster acceptance (withheld payable), manual from-to / totals-only, imports via paste, source flags | S-079…S-094 |
| 8 | >16 h / >24 h person-day alerts, concurrency degrade, geographic implausibility, travel matrix | S-095…S-106 |
| 9 | Review queues: kinds, SLA, uniqueness, actions, escalation, reads | S-107…S-118 |
| 10 | Overtime authorisation entity, SoD, policy modes, gate date, revoke, outstanding list | S-119…S-125 |
| 11 | Devices, pulls, health, alert rules, silence, metrics | S-126…S-133 |
| 12 | Daily sheets, signing, the cell lock, print | S-134…S-139 |
| 13 | Offline PWA: slice, staleness, outbox, replay, conflicts, status, the offline week, enrollment | S-140…S-157 |
| 14 | Roster-vs-actual / mismatch (T-13, T-14), the detector, out-of-roster attendance | S-158…S-165 |
| 15 | Screens T-1…T-14, A-15/A-17/A-20: cell facts, editing, totals/INV-9, night render, device classes | S-166…S-182 |
| 16 | Schema invariants (INV-7/10/18/21, CHECKs, grants, partitions) | S-183…S-190 |
| 17 | Permissions, tenancy, envelope, coercion, status codes, instants | S-191…S-200 |
| 18 | Corpus / verification / evidence-ladder oracles (C1–C10, L1–L9, pairing gate, the ladder) | S-201…S-212 |
| 19 | The four M5 seams (withheld payable, pair instants, phase-3 alerts, coverage subject) and every other handover | S-213…S-222 |
| 20 | Historical defect classes (PD-249/250/270/226/134/174/105/248/284/154/267/310/53/172; the present-green-dead set) | §T cross-references + S-223 |
| 21 | Performance budgets, runbook 02, tablet provisioning, the eight RED items, process facts | S-224…S-232 |
| 22 | Audit trail on every write; effective dates (rule windows, badge validity, contract range) | S-078, S-110, S-121, S-016, S-057, S-076 |

---

## A. Ingestion — batches, sources, idempotency, evidence

### M4-S-001 · The same BioTime file twice is one batch: the second upload answers `200 {result: 'duplicate'}` with the FIRST batch and inserts nothing
- **Rules**: M4-R-A2, M4-R-A7, M4-R-Q5
- **Preconditions**: `FX-SYS`, `FX-EST` (the two Phosphate devices), the 37 site-scoped `biotime_id` identifiers; session `qa.sitemgr` (`attendance.import.run`)
- **Fixture**: `FX-JULY` rendered as the text upload (`csv_upload`, `device_id` = Restaurant's device)
- **Actions**: `POST /imports` (multipart) twice with the identical bytes; `SELECT count(*) FROM import_batch WHERE checksum = sha256(bytes)`; `SELECT count(*) FROM punch_event WHERE import_batch_id IN (…)`
- **Expected UI**: T-5 shows one batch card; the second upload renders «مكرّر», no new row in the list
- **Expected calculation**: `punch_event` rows 1,557 (1,560 − 3 natural-key rejects), once
- **Expected API**: first `201` `{batch, job_id}`; second `200` `{batch: <same id>, result: 'duplicate'}`; the file stored under `imports/<batch>/<name>`
- **Expected DB**: one `import_batch` row for the checksum (per entity), `inserted_count 1557`, `physical_rows 1708`, `row_count 1560`; `stored_object` present
- **Oracle**: **T1 corpus:transaction-july** (`1560 = 1557 + 3`, PD-128)
- **Variants**: (a) the same bytes under `asStaffOf(LE-2)` → a SEPARATE batch (the UNIQUE is per entity) — record whether the owner wants a cross-entity duplicate detected; (b) the same file with one byte changed → a new checksum, a new batch, and `punch_events_already_present = 1557` (S-002)
- **Cross-module**: DX (idempotency interceptor is M1's); D0 audit

### M4-S-002 · An overlapping re-export inserts only new natural keys: the counter is `punch_events_already_present`, never a collapse, never an error
- **Rules**: M4-R-A3, M4-R-A6, M4-R-U3
- **Preconditions**: S-001's first batch committed
- **Fixture**: a second text export covering `2026-07-25 → 2026-08-03` (the last week + three August days, ≥ 40 punches already present + N new August rows)
- **Actions**: `POST /imports`; `GET /imports/{id}/cleaning-report`
- **Expected UI**: T-5's second card reads `already_present = <overlap count>` beside `inserted = <new>`; the identity `parsed_rows = inserted + already_present + rows_rejected` closes
- **Expected calculation**: `inserted + already_present = parsed_rows − rows_rejected` exactly; no `23505` reaches the client
- **Expected API**: `201`; a distinct `batch.id` (different checksum)
- **Expected DB**: `punch_event` count grows by the NEW rows only; the overlapping rows keep their ORIGINAL `import_batch_id`
- **Oracle**: **T1 corpus:transaction-july** (three byte-identical rows are the in-file witness of the same mechanism)
- **Variants**: runbook 02 §4's month-edge recovery — two files, one per period, overlapping by three days: the same identity per file (M4-R-U3)
- **Cross-module**: —

### M4-S-003 · A punch row whose device serial is unknown fails the WHOLE batch loudly; nothing is imported into no site
- **Rules**: M4-R-A4, M4-R-Q4
- **Preconditions**: `FX-EST`; session `qa.sitemgr`
- **Fixture**: a ten-row text export where row 6 carries `Serial Number = BRMC000000000` (unregistered)
- **Actions**: `POST /imports {device_id: Restaurant}`; `GET /imports/{id}`; count punches
- **Expected UI**: T-5 card `failed` with the error text naming the serial; no quarantine tab (no punches)
- **Expected calculation**: 0 punches inserted (not 9)
- **Expected API**: `201` with `batch.status = 'failed'` and `error` naming `punch_event_device_serial_fk` / the serial (the batch row is the record of the attempt — `import_batch_failed_has_reason`); OR `422` on the request if the parser refuses first — record which (the spec says «fails the batch loudly», not which status)
- **Expected DB**: `import_batch.status = 'failed'`, `error NOT NULL`; `punch_event` unchanged
- **Oracle**: none — spec-derived (X7 §7.1: the file's only identity is the serial)
- **Variants**: (a) a `filo_xls` upload with NO `device_id` → refused by `import_batch_filo_names_a_device` (422 before any write); (b) `csv_upload` naming both `device_id` and `site_id` that disagree → accepted, the DEVICE's site wins (PD-141, `l1`)
- **Cross-module**: D1/D2 (A-15 registry is the fix path — runbook 02 §7 «قف وصعّد»)

### M4-S-004 · The declared window is inclusive: 1 August punches in a July file are accepted; a 2 August punch is rejected with its row number and counted in `rows_rejected`
- **Rules**: M4-R-A5, M4-R-A6, M4-R-R13
- **Preconditions**: S-001's world
- **Fixture**: `FX-JULY` plus two appended rows for biotime_id 10 dated `2026-08-02 06:00 Check Out` and `2026-08-02 17:40 Check In`
- **Actions**: `POST /imports`; read the report and `warnings`
- **Expected UI**: T-5 warnings tab lists two `row_out_of_declared_window` entries naming row numbers and `2026-08-02`
- **Expected calculation**: `rows_rejected = 2`; the forty `2026-08-01` punches (incl. ناجح's 06:00 out) are INSERTED; `parsed_rows = 1562`
- **Expected API**: `201`; `batch.status = 'completed_with_warnings'`
- **Expected DB**: no `punch_event` dated 2026-08-02
- **Oracle**: **T1 corpus:transaction-july** (`window = {2026-07-01, 2026-08-01}`; 40 punches on the far bound — PD-161)
- **Variants**: a file with NO row-2 window (`declared_window` null) → nothing rejected on the window; the batch's `window_start/end` are null and the L5 check is inert — record, since the FILO sheet has no window at all
- **Cross-module**: —

### M4-S-005 · Three counts, three meanings: `row_count` 1,560, `physical_rows` 1,708, `inserted_count` 1,557 — and the FILO identity is an inequality
- **Rules**: M4-R-A6, M4-R-A9
- **Preconditions**: `FX-JULY`, `FX-FILO`
- **Fixture**: the July text upload; the raw FILO `.xls`
- **Actions**: upload both; `GET /imports/{id}` for each
- **Expected UI**: T-5 cards show the three numbers labelled distinctly (never one «rows»)
- **Expected calculation**: July: `1560 = 1557 + 3 + 0`; FILO: `physical_rows 214` (header + 213), `row_count 213`, `inserted_count 214` (the both-sided row emits two) — `214 + 0 ≥ 213 − 0`
- **Expected API**: `ImportBatchRow` carries all three as independent non-optional integers
- **Expected DB**: `physical_rows` a real column (0307)
- **Oracle**: **T1 corpus:transaction-july** (1,708 lines = 1,560 + 148 non-data) and **T1 corpus:filo-aug** (213 → 214)
- **Variants**: a FILO file whose every row is one-sided → `inserted_count = row_count`
- **Cross-module**: —

### M4-S-006 · The CSV validator binds columns by declared semantics: a header that lies fails the batch; NBSP and a reordered text date are recovered; an undeclared eleventh numeric column and a bare `24` are refused
- **Rules**: M4-R-A10, M4-R-R13
- **Preconditions**: `FX-EST`; session `qa.sitemgr`
- **Fixture**: `buildCsvUploadFixture` variants: (L1) `Time` and `Date` headers swapped over correctly-placed values; (L8) `19-4--2026`, an NBSP inside a Time cell, «قصي ابو رياش» in `Work Code`; (L9) an eleventh column carrying `6.3` on every row; (L5) covered by S-004
- **Actions**: `POST /imports` each
- **Expected UI**: T-5: L1 and L9 cards `failed` with the named error; L8 card `completed_with_warnings` with three warnings, all three punches present
- **Expected calculation**: L8's reordered date lands on the SAME real calendar day; the NBSP punch is a real linked `punch_event`
- **Expected API**: L1/L9 → the batch fails by name (whole-batch structural refusal); L8 → `201`, warnings on the batch
- **Expected DB**: L1/L9 insert no punch
- **Oracle**: **T1** (the corpus pathologies: `19-4--2026`, NBSP-polluted Swift codes, Maint's «24» — req §10 L8/L9)
- **Variants**: the tenth-of-hour `6.3` in an HOURS column → a named validator error (C10's CSV half), never 6 h 18 m and never 15:30
- **Cross-module**: D10/D11 (the L cases double as migration validators — `QA-78`)

### M4-S-007 · The FILO BIFF8 reader: one sheet, ten headers at A1:J1, displayed text only; a both-sided row emits two punches with one `source_row_no`; malformed cells become row-numbered warnings, never punches; the batch's device supplies every serial
- **Rules**: M4-R-A9, M4-R-B3
- **Preconditions**: `FX-EST` (the Attarat device), session `qa.sitemgr`
- **Fixture**: the raw `FILO_20260815-101013.xls` and a fabricated BIFF8 workbook with: a table shifted to B2, a `2026-02-30` date, an empty badge, a `27:51` clock, an OOXML file renamed `.xls`
- **Actions**: `POST /imports {source_kind: filo_xls, device_id: ATR}` for each
- **Expected UI**: T-5: the real file completes; each fabricated file either fails by name or carries a row-numbered warning
- **Expected calculation**: the real file → 214 `punch_event`s (112 in + 100 out + 2 for TEJ465's row 207), `foreign_evidence = {department_code, department, name}`, `data_source = 'filo'`, `device_serial = ATR's`
- **Expected API**: the shifted table / OOXML → `422`/`failed` naming the shape; the bad date / empty badge / bad clock → warnings, no punch for that row
- **Expected DB**: every FILO punch carries the batch device's serial; `punched_at` at minute resolution
- **Oracle**: **T1 unit** (`08-filo` sabotage test 6/6: `Sunday`, code↔name mismatch, `27:51`, `XYZ465`)
- **Variants**: two rows for one badge at the same minute (the natural key collapses them to one — M4-R-A3/CF-39): assert `already_present = 1` and record the loss as a known narrowing
- **Cross-module**: D9 (the department string is kept for billing)

### M4-S-008 · The BioTime header regex reads employee [13] (`Position: Position[1]`): 37 blocks, 48 adjacencies, 148 unpaired — never 36/49/172
- **Rules**: M4-R-A8, M4-R-C2, M4-R-R2, M4-R-T6
- **Preconditions**: `FX-JULY` as text
- **Fixture**: the file itself (row 140 is the witness)
- **Actions**: `UNIT` — parse with `createBioTimeExportParser()`; count distinct badges; then `POST /imports` and read the report
- **Expected UI**: T-5 report: `duplicates_collapsed 45`, `noise_punches_discarded 13`, `unpaired_punches_queued + orphan_outs_queued = 148 − <what cleaning removed>` with an action row per difference
- **Expected calculation**: 37 distinct badges (ids 8…68 with 24 gaps); 798/762; 48 in-file adjacencies of which 45 collapse; the residue after station A is ≤ 148
- **Expected API**: `201`; the report's counts as above
- **Expected DB**: 37 distinct `raw_badge` values in the batch
- **Oracle**: **T1 corpus:transaction-july** `expected` (PD-105; the audited unit's `EXP_BLOCKS = 37`, `EXPECTED_PAIRING`)
- **Variants**: the OLD regex (requiring `Position: [`) as a mutant → 36 badges and 49/172 (the negative control that proves the fixture is sensitive)
- **Cross-module**: D2 (24 missing ids are a customer question — `QA-11`'s family)

### M4-S-009 · The customer's actual `.xlsx` (OOXML) on the `biotime_export` path — gate §3 item 1 — is a KNOWN RED: the text-only parser refuses it loudly with zero rows
- **Rules**: M4-R-A8, M4-R-U5
- **Preconditions**: the real `docs/files-sent-from-them/Transaction_July_2026.xlsx` (tracked at the baseline — not to be committed to any fixture, PD-162); session `qa.sitemgr`
- **Fixture**: the workbook bytes
- **Actions**: `POST /imports {source_kind: biotime_export, device_id: Restaurant}`
- **Expected UI**: T-5: per the SOURCES a completed batch with the §3a numbers (45 collapsed, 13 noise, quarantine tab)
- **Expected calculation**: 1,557 punches
- **Expected API**: `201` and a completed batch
- **Expected DB**: as S-001
- **Oracle**: **T1 corpus:transaction-july** (the content-equivalent text import reproduces 1,560/1,557/45/13)
- **Predicted at baseline**: the batch FAILS «row 2: a punch before any employee header», 0 rows inserted (`biotime-export.parser.ts` L181 splits text lines; no OOXML reader on this path) — `STATUS.md` L269, blocker 2, `QA-23`. The tester records the failure text and moves on; the content-equivalent text import is the working path.
- **Variants**: the same bytes as `csv_upload` → the same refusal
- **Cross-module**: DX (an OOXML reader — `exceljs` is phase 8's per CONVENTIONS §2)

### M4-S-010 · The FILO upload on the PRODUCTION path: the 15 night shifts pair on their Friday entry day — and the spec's `filo_night_repair` method and action row
- **Rules**: M4-R-D7, M4-R-A11, M4-R-T14
- **Preconditions**: `FX-FILO` with the 15 night badges mapped to persons at the Attarat device; session `qa.sitemgr`
- **Fixture**: the raw `.xls`
- **Actions**: `POST /imports {filo_xls, device_id: ATR}`; `SELECT pairing_method, count(*) FROM punch_pair WHERE import_batch_id = $1 GROUP BY 1`; `GET /imports/{id}/cleaning-report`; `GET /punches?person=<TB140's>&date=2026-08-14`
- **Expected UI**: T-6 for TB140 shows one pair 14 Aug 19:34 → 15 Aug 07:51 on Friday; T-5's report shows `filo_night_repairs: 15`
- **Expected calculation**: 15 pairs, each `entry_date = 2026-08-14`, durations 9h03m…12h28m in exact seconds; TEJ465's `filo_row` pair discarded as noise
- **Expected API**: per spec §2.3: `pairing_method = 'filo_night_repair'` on the 15 and a `cleaning_action(rule = filo_night_repair, action = paired)` naming their 30 events
- **Expected DB**: as above; `filo_night_repairs = 15` on the batch's `cleaning_report`
- **Oracle**: **T1 corpus:filo-aug** (`FILO_AUG.pairs` — 15 night pairs; TB140)
- **Predicted at baseline**: the 15 pairs exist with the RIGHT instants and entry days but carry `pairing_method = 'state_machine'`, the summary says `filo_night_repairs: 0`, and no `filo_night_repair` action exists — `repairFiloNights` has no caller on the upload path (`QA-138`; `STATUS.md` L274 «not a defect»). Record which reading the owner wants: the spec's method/action, or the STATUS note's «identical pairs suffice».
- **Variants**: (a) an out-only row at D whose D−1 in-row has `in_clock < out_clock` (two cut day shifts, not a night) → NOT joined: two queue items; (b) `filo-verification-unit`'s UNIT half through `createFiloRepairer()` → the 15 pairs WITH the method (the control that shows the repairer works when called)
- **Cross-module**: D9 (the Friday entry day flips the weekly-rest pricing — «الليل يُغيّر يوم الأجر»)

### M4-S-011 · T-5 reports progress by polling the cleaning report every 2 s until a terminal status; no `EventSource` anywhere
- **Rules**: M4-R-A11, M4-R-O8
- **Preconditions**: S-001's upload in flight (use `FX-PERF`'s 80k file to have a window, or a stubbed slow batch)
- **Fixture**: —
- **Actions**: `UI` — open T-5, upload, observe network: `GET /imports/{id}/cleaning-report` repeating at ~2 s; wait for `status ∈ {completed, completed_with_warnings, failed, superseded}`; `grep -rn EventSource app/src` (expect none)
- **Expected UI**: the card's progress text updates; polling stops at the terminal status; no reliance on `/api/events`
- **Expected calculation**: n/a
- **Expected API**: each poll `200` with the current `status` and cumulative counts
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-292 overrides spec §4's SSE row; existing `QA-51`)
- **Variants**: a batch that FAILS mid-cleaning → the poll ends on `failed` with `error`
- **Cross-module**: DX (`QA-15`/`QA-51` SSE hole)

### M4-S-012 · Rerun with `reparse: true` re-reads the stored file, re-applies the declared window and the unknown-serial refusal, resets the batch's own kept punches, and runs stations B–E again under `run_no = 2`
- **Rules**: M4-R-A12, M4-R-A5, M4-R-C5
- **Preconditions**: a 3-row text batch with a 07:03 duplicate (T32's rerun world) whose badge was UNMAPPED at upload (quarantined, pair `person_id null`); session `qa.sitemgr`
- **Fixture**: then map the badge (`person_identifier` at site scope)
- **Actions**: `POST /imports/{id}/rerun {reason: 'badge mapped', reparse: false}`; read the pair, the record, `cleaning_action.run_no`; then a second rerun `{reparse: true}` after deleting one OUT row from the stored file by owner SQL (or a file variant) — assert the deleted OUT stays absent under `reparse:false` and reappears/vanishes correctly under `reparse:true`
- **Expected UI**: T-5 «إعادة التشغيل» with a mandatory reason; the card's `job_id` set
- **Expected calculation**: after rerun 1: the pair now names the person, one record with `device_seconds = 28980` (07:02→15:05), `cleaning_action` rows with `run_no = 2`; after rerun 2: `run_no = 3`
- **Expected API**: `200 {batch, job_id, reparsed}`; 409 `ImportBatchNotRerunnable` on an in-flight or `superseded` batch; 422 on a missing `reason`
- **Expected DB**: `quarantined_count` 2 → 0; `import_batch.job_id` set; the batch claimed by one conditional UPDATE (two concurrent reruns cannot share a `run_no`)
- **Oracle**: none — spec-derived (PD-318's steps 0–5)
- **Variants**: (a) a rerun as `asStaffOf(LE-2)` → 404, no job minted; (b) a `filo_xls` reparse → allowed since PD-341 (the T32 422 is gone)
- **Cross-module**: —

### M4-S-013 · A rerun after TIGHTENING `noise_pair_minutes` cannot retire the pairs the looser run formed (PD-172) — the surplus pair survives and must be NAMED, never silently kept
- **Rules**: M4-R-A12, M4-R-D3, M4-R-T13
- **Preconditions**: a batch with an in→out pair of gap 4 min 30 s (paired under a `noise_pair_minutes = 3` fork? — no: use a fork with `noise_pair_minutes = 3` at upload (pair FORMED, 4.5 min > 3), then activate a successor with `noise_pair_minutes = 5` and rerun)
- **Fixture**: the two rule sets (M1's activation path; activator ≠ author)
- **Actions**: upload under set 1; rerun under set 2; count `punch_pair` for the two events; read the report for run 2
- **Expected UI**: T-5's run-2 report lists the two events under `noise_pair/discarded`
- **Expected calculation**: cleaning (run 2) marks both punches `discarded_noise`; the ATTENDANCE record for that day loses the pair's seconds (`Σ pairs` — or does it? the pair row still exists with `duration_seconds`)
- **Expected API**: `200`
- **Expected DB**: per PD-172 the `punch_pair` row still EXISTS (no DELETE, no status); `record-upsert`'s Σ over `punch_pair` therefore still counts it — assert and record the resulting `device_seconds`
- **Oracle**: none — spec-derived (PD-172 records the gap as open)
- **Predicted at baseline**: the pair survives AND the record's `device_seconds` keeps including it (the Σ has no `cleaning_state` join); plus `QA-139`: `pair()`'s run-2 itemisation is skipped
- **Variants**: the opposite direction (loosening) forms a NEW pair — that direction works
- **Cross-module**: D0 (rule activation is M1's)

### M4-S-014 · `POST /devices/{id}/pull` records an honest attempt: a real `device_pull` row (201) with the derived overlap window even on `skipped_no_credentials`; two presses are two rows; the `no_credentials` alert is raised once
- **Rules**: M4-R-A14, M4-R-K4, M4-R-Q5
- **Preconditions**: `FX-EST` (every device uncredentialed); session `qa.sitemgr` (`device.manage`)
- **Fixture**: the GAS pull device; body `{period: '2026-07'}` then `{period: null}`
- **Actions**: `POST` twice; `SELECT * FROM device_pull WHERE device_id = $1`; `SELECT * FROM device_alert WHERE device_id = $1 AND cleared_at IS NULL`
- **Expected UI**: T-12's card shows the attempt with its window and «awaiting_credentials»
- **Expected calculation**: `window_start = 2026-06-30T00:00+03:00`, `window_end = 2026-08-03T00:00+03:00` (first − 1 day, first of next + 2 days); `period: null` → the current Asia/Amman period
- **Expected API**: `201` each, `status = 'skipped_no_credentials'`, `punch_count 0`, `error` naming the credentials gap; no idempotency (two rows)
- **Expected DB**: two `device_pull` rows; exactly ONE live `no_credentials` alert (`ON CONFLICT … WHERE cleared_at IS NULL DO NOTHING`)
- **Oracle**: none — spec-derived (runbook 02 §3)
- **Variants**: a device flipped `has_credentials = true` by owner SQL → `failed` naming that `BioTimeApi` is a stub, never a fake success
- **Cross-module**: — (existing `QA-50`)

## B. Identity — badge resolution on the entry day

### M4-S-015 · Exactly one identifier → `resolved`; none → `quarantined/unknown_badge`; two persons → `quarantined/ambiguous_badge`; an unknown serial → `quarantined/no_device` — and nobody is ever created
- **Rules**: M4-R-B1, M4-R-B4, M4-R-P3
- **Preconditions**: `FX-EST`; `FX-DEPT`; session `qa.sitemgr`
- **Fixture**: four punches on the Restaurant device: badge `101` mapped to P1 (site scope); badge `102` mapped to nobody; badge `103` mapped to P1 AND P3 (two `person_identifier` rows, same scope, overlapping validity); badge `104` on a serial with no `device` row (S-003 fails the batch — so run this one through `ResolutionService.resolve()` directly)
- **Actions**: upload the three-row file; `SELECT raw_badge, resolution_status, resolution_reason, person_id FROM punch_event`; `GET /review-queue?kind=unknown_badge`, `?kind=ambiguous_badge`; `SELECT count(*) FROM person` before/after
- **Expected UI**: T-7 rail: `unknown_badge 1`, `ambiguous_badge 1`; A-15's badge panel lists the two; E-4 «unresolved badges» shows them for mapping
- **Expected calculation**: `resolved/matched_identifier/P1`; `quarantined/unknown_badge/null`; `quarantined/ambiguous_badge/null`; `quarantined/no_device/null`
- **Expected API**: one item per quarantined punch, subject `{punch_event_id}`, `evidence.device_serial` (where the sighting happened, PD-133), `period 2026-08`
- **Expected DB**: `person` count unchanged; `import_batch.quarantined_count = 2`
- **Oracle**: **T1** — `Transaction_July`'s 24 missing ids (unknown) and `inv-18`'s two-person ambiguity shape
- **Variants**: the ambiguous badge's two identifiers with DISJOINT validity where the entry day falls in exactly one → `resolved` (validity is part of the predicate)
- **Cross-module**: D2 (E-4 mapping is M2's — `M4-R-S7`)

### M4-S-016 · Validity is read on the ENTRY day: a 06:00 out-punch whose badge expired at midnight pairs with its 17:44 in-punch; a badge reassigned on the 1st does not attribute a 31st→1st shift to the new holder
- **Rules**: M4-R-B1, M4-R-B2, M4-R-D2
- **Preconditions**: `FX-DEPT`; badge `201` valid for P1 `[2026-07-01, 2026-08-01)`, then for P3 `[2026-08-01, ∞)`
- **Fixture**: punches `2026-07-31 17:44 in`, `2026-08-01 06:00 out` on badge 201
- **Actions**: upload; `GET /punches?person=<P1>&date=2026-07-31`; `GET /punches?person=<P3>&date=2026-08-01`
- **Expected UI**: T-6 for P1 on 31 July shows ONE pair 17:44 → 06:00 (44,160 s); T-6 for P3 on 1 August is empty
- **Expected calculation**: both punches `resolved → P1`, `entry_date_provisional = 2026-07-31`; one `punch_pair` on `2026-07-31`, `crosses_midnight = true`
- **Expected API**: no `unknown_badge`/`orphan_out` item for the 06:00 punch
- **Expected DB**: `punch_pair.person_id = P1`; `attendance_record (P1, 2026-07-31)` with `device_seconds 44160`
- **Oracle**: **T1 corpus:transaction-july** (ناجح 31-07 17:44 → 01-08 06:00 is the shape; the reassignment itself is spec-derived)
- **Variants**: under `punched_at` validity (the v1.0 bug, as a mutant) the 06:00 punch quarantines and the shift is orphaned — the negative control
- **Cross-module**: D2 (identifier validity windows — M2)

### M4-S-017 · FILO: an unknown badge under a client department string is `foreign_candidate` (never `unknown_badge`), bulk-clearable per device+period, retained forever; a badge that resolves is ALWAYS `resolved`
- **Rules**: M4-R-B3, M4-R-I8, M4-R-P2, M4-R-R10
- **Preconditions**: `FX-FILO` with badges `TB140`, `TEJ465` mapped and every other badge unmapped; session `qa.sitemgr`
- **Fixture**: the raw `.xls`
- **Actions**: upload; `GET /punches/unresolved?device=ATR&period=2026-08`; `GET /review-queue?kind=foreign_candidate`; resolve one `accepted_foreign`, one `returned`; attempt `DELETE FROM punch_event WHERE …` as the app role
- **Expected UI**: T-7 «foreign_candidate» items with accept/return; T-5's quarantine tab lists them by department string
- **Expected calculation**: 118 unmapped badges → `foreign_candidate` (not `unknown_badge`), one item per punch; TB140/TEJ465 → `resolved`
- **Expected API**: resolve `200` with `resolution_kind ∈ {accepted_foreign, returned}`; the punches stay
- **Expected DB**: `DELETE` refused (no grant); `resolution_status = 'foreign_candidate'` retained after clearing
- **Oracle**: **T1 corpus:filo-aug** (120 badges, six client departments — C9)
- **Variants**: the same badge string on a BioTime punch with `Department` in the header → `unknown_badge`, NOT foreign (the rule is scoped to `data_source = 'filo'`)
- **Cross-module**: D9 (billing bucket from the string); D2

### M4-S-018 · `department_string_mismatch` on a RESOLVED FILO punch — and what «agreement» means: the client's `ITI Contractors - MH Maintenance` against the contract's `department.name_ar`
- **Rules**: M4-R-B3, M4-R-B4
- **Preconditions**: `FX-FILO`; TB140 mapped to a person whose live contract's department is named `صيانة ميكانيكية` (Arabic, as every seeded department is); a second person whose department is named EXACTLY `ITI Contractors - MH Maintenance` (owner SQL)
- **Fixture**: TB140's Friday row and the second person's row
- **Actions**: upload; read `resolution_reason` for both; `GET /review-queue?kind=department_string_mismatch`
- **Expected UI**: T-7 shows the mismatch item for TB140 keyed on the STRING once per device-period; nothing for the second person
- **Expected calculation**: per spec §2.3 a mismatch is a DISAGREEMENT between the client's department and the contract's department
- **Expected API**: item subject `{device_serial, period, department_string}`; TB140 still `resolved`
- **Expected DB**: TB140's punch `resolution_reason = department_string_mismatch`; the second person's `matched_identifier`
- **Oracle**: none — spec-derived (no source states how a client cost-centre label maps to a Tajwal department)
- **Predicted at baseline**: agreement is exact string equality of the English label with `name_ar` (`resolution.service.ts` L106–140) — on the seeded estate EVERY resolved FILO punch raises the mismatch (66 `TB` rows' worth), the second person is the only «agreeing» shape and only because the fixture named the department in English — `QA-133`
- **Variants**: a person with NO contract covering the date → `ourDept === null` → mismatch (spec-consistent: «nothing to agree with is not agreement»)
- **Cross-module**: D1 (department naming), D9

### M4-S-019 · The staged bootstrap (PD-284): a noise pair whose OUT crosses midnight is dated on the SHIFT's entry day, identity is never copied from an adjacent punch, and every rescued punch is resolved through its own badge verdict
- **Rules**: M4-R-B1, M4-R-D6, M4-R-A11, M4-R-T8
- **Preconditions**: `FX-DEPT` P3 on the 12 h night `B1` (18:00 → 06:00); badge mapped
- **Fixture**: CASE 6's shape: `18:02 in`, `18:04 out`, `18:07 in` (a noise pair inside the shift's start — discarded), then `06:00 out` next day; and a second night with the noise pair at `05:58 out`/`05:58:30 in`/`06:00 out`
- **Actions**: `POST /imports`; read `punch_event.entry_date_provisional` per punch; `punch_pair` rows; the record's `device_seconds`
- **Expected UI**: T-6 shows one pair per night with the audit of both verdicts
- **Expected calculation**: night 1: one pair `18:02 → 06:00` (43,080 s) — the noise pair stays discarded because a KEPT out (06:00) still closes the shift inside the window; every punch dated on the 18:02 entry day incl. the cross-midnight OUT; night 2: the rescued pair per PD-342 only if no kept OUT remains — record which
- **Expected API**: `201`, the record carries the full seconds (CASE 6's 86,280 s for two nights)
- **Expected DB**: no punch with `person_id NULL` on a pair; `entry_date_provisional` of the 06:00 OUT = the previous day
- **Oracle**: none — spec-derived (CASE 6 of `ingestion-pipeline-end-to-end`)
- **Variants**: the SAME badge reassigned at midnight (S-016) — the OUT's identity follows the entry day, never the adjacent punch
- **Cross-module**: —

### M4-S-020 · `GET /punches?person=&date=` reads by ENTRY day: a 31 July night shift closed on 1 August is answered on 31 July, kept punches only unless `include_cleaned`, pairs travelling with the rows
- **Rules**: M4-R-B5, M4-R-Q7, M4-R-O9
- **Preconditions**: S-016's world plus one collapsed duplicate on that day
- **Fixture**: —
- **Actions**: `GET /punches?person=P1&date=2026-07-31`; `…&include_cleaned=true`; `?date=2026-08-01`
- **Expected UI**: T-6's LTR 24 h timeline: in 17:44 → out 06:00 (+1), exact seconds
- **Expected calculation**: 2 rows (3 with `include_cleaned`), 1 pair on 31 July; 0 rows on 1 August
- **Expected API**: every instant an ISO string with offset (`instantString`), never `timestamptz::text`; `pairs` ordered `in_at, id`
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** (ناجح)
- **Variants**: `GET /punches/unresolved?device=&period=` still renders `::text` instants (T32 debt) — assert the regex and record the failure
- **Cross-module**: DX (instants — `instants-on-the-wire`)

### M4-S-021 · The three Tadamon «يوجد بصمه» men resolve through PHOSPHATE's devices; the other 33 produce no record; a punch-backed record beats the template on the day they disagree
- **Rules**: M4-R-B7, M4-R-R9, M4-R-P1
- **Preconditions**: `FX-TAD`, `FX-JULY` (ids 8, 65, 68), the Tadamon site with NO device
- **Fixture**: the three ids' July punches; a Tadamon template value of 10 h on a day the punches say 0 or 12
- **Actions**: import; `GET /attendance/grid?department=<Tadamon>&period=2026-07`
- **Expected UI**: T-1: three rows with `آلي` cells at punch-derived hours; 33 rows blank (no record), never `0`
- **Expected calculation**: `device_seconds` from the pairs; no record where no punch
- **Expected API**: `total_row_count 36`; blank cells `hours: null`
- **Expected DB**: `attendance_record` rows only for the three
- **Oracle**: **T1 corpus:tadamon-site-vs-salary** + **T1 unit** (`07/transaction-fingerprint` مشكلة 1: 33/36 no punches; 35/93 cells differ)
- **Variants**: the two men who claimed 26 days vs 14 punched (سعد العمامره, عبدالرحمن الطراونة) — 14 records each, 12 days blank (369.23 JOD unbacked)
- **Cross-module**: D6 (Tadamon's all-or-prorate threshold — `QA-106`)

### M4-S-022 · `biotime_id` is SITE-scoped, `client_badge` DEVICE-scoped: 17 of the 37 Phosphate ids punch on both devices and resolve on both; a `client_badge` on a second Attarat device quarantines
- **Rules**: M4-R-B1, M4-R-B6
- **Preconditions**: the 37 identifiers at site scope; `FX-EST`
- **Fixture**: `FX-JULY` (Karaj 156 punches, Restaurant 1,404); a FILO badge mapped to device A, punched on device B
- **Actions**: import both
- **Expected UI**: no `unknown_badge` items for the 17 dual-device men
- **Expected calculation**: 0 quarantines caused by device scope (PD-133: device scope would quarantine 156 punches)
- **Expected API**: the FILO badge on device B → `foreign_candidate` (string present) or `unknown_badge`
- **Expected DB**: `person_identifier.scope_device_serial` null for `biotime_id`
- **Oracle**: **T1 corpus:transaction-july** (17 ids on both devices; 2 on Karaj alone)
- **Variants**: —
- **Cross-module**: D2

### M4-S-023 · A provisional queue verdict is REPLACED when stage 3 changes a punch's outcome — never two tickets for one punch
- **Rules**: M4-R-B4, M4-R-I3
- **Preconditions**: `FX-DEPT`
- **Fixture**: a badge whose validity STARTS on the shift's entry day but whose OUT punch's own local day is the next day where a DIFFERENT person holds it (the S-016 shape reversed)
- **Actions**: import; count `review_queue_item` for the OUT punch's subject
- **Expected UI**: T-7: at most one item for the punch
- **Expected calculation**: the stage-1 provisional verdict (dated on its own day) is superseded by the stage-3 verdict (dated on the entry day); the item follows the FINAL verdict
- **Expected API**: —
- **Expected DB**: `UNIQUE (legal_entity_id, kind, subject_key) WHERE status <> 'resolved'` holds; no orphaned provisional item
- **Oracle**: none — spec-derived (PD-284/PD-285)
- **Variants**: —
- **Cross-module**: —

### M4-S-024 · Identity tenancy: an entity-2 identifier never resolves an entity-1 punch; the queue item lands in the batch's entity
- **Rules**: M4-R-B1, M4-R-Q3
- **Preconditions**: `FX-LE2` with a badge `301` mapped in LE-2 at the same serial's site? (serials are unique — use LE-2's own device); LE-1 has badge `301` unmapped
- **Fixture**: an LE-1 upload carrying badge 301
- **Actions**: import as LE-1
- **Expected UI**: LE-1's T-7 shows the `unknown_badge`; LE-2's shows nothing
- **Expected calculation**: `quarantined/unknown_badge` in LE-1
- **Expected API**: `asStaffOf(LE-2)` on the item → 404
- **Expected DB**: `review_queue_item.legal_entity_id = LE-1`
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: DX (`QA-44`)

## C. Cleaning — declared rules, never silent

### M4-S-025 · Same-state duplicates ≤ 3 min collapse the LATER punch against the RAW previous punch: a three-in-a-row chain collapses two; the survivors pair
- **Rules**: M4-R-C2, M4-R-C5
- **Preconditions**: `FX-SYS`; `FX-DEPT` P1; session `qa.sitemgr`
- **Fixture**: `05:57 in`, `05:57 in`, `05:59 in`, `18:00 out` (معاذ البشايرة's same-minute shape + one)
- **Actions**: upload; `SELECT cleaning_state FROM punch_event ORDER BY punched_at`; `GET /imports/{id}/cleaning-report`
- **Expected UI**: T-5 report `duplicates_collapsed 2`; T-6 shows the two greyed
- **Expected calculation**: `kept, collapsed_duplicate, collapsed_duplicate, kept`; one pair 05:57 → 18:00 (43,380 s)
- **Expected API**: one `cleaning_action {rule: same_state_duplicate, action: collapsed, parameter_value: '3 minutes', punch_event_ids: [2nd, 3rd]}`
- **Expected DB**: no punch left `kept`-less without an action (the no-silent-cleaning SQL)
- **Oracle**: **T1 corpus:transaction-july** (48 → 45 — the 45-not-44 ruling: chains collapse against the raw predecessor)
- **Variants**: (a) gap exactly 180 s → collapsed (`≤`); 181 s → a `punch_state_breach`, both kept; (b) `duplicate_window_minutes = 0` (the schema's min) → nothing collapses
- **Cross-module**: —

### M4-S-026 · An adjacent in→out ≤ 5 min is a noise pair: BOTH discarded, itemised; a punch claimed by both rules is charged to `discarded`
- **Rules**: M4-R-C3, M4-R-C5, M4-R-R3
- **Preconditions**: `FX-DEPT`
- **Fixture**: (a) TEJ465's `16:51 in`, `16:52 out` alone; (b) `07:00 in`, `07:01 in`, `07:02 out`, `15:00 out` (the double-claim shape)
- **Actions**: upload each; read states and actions
- **Expected UI**: T-5: (a) `noise_punches_discarded 2`, `pairs_created 0`; (b) `discarded 2` (07:01, 07:02), `collapsed 0`, one pair 07:00 → 15:00
- **Expected calculation**: (b): 07:01 is `discarded_noise` (not `collapsed_duplicate`), the `same_state_duplicate` action does NOT name it
- **Expected API**: the two action rows agree with the stored `cleaning_state`
- **Expected DB**: —
- **Oracle**: **T1 corpus:filo-aug** (TEJ465, 60 s, `Total Time 00:00`) and **T1 corpus:transaction-july** (13 noise pairs)
- **Variants**: an `out → in` adjacency ≤ 5 min (the wrong order) is NOT a noise pair — both kept
- **Cross-module**: —

### M4-S-027 · Punch-state breaches: two same-state punches farther apart than the window are monitored — the code counts 81 on July while the unit and the spec say 14
- **Rules**: M4-R-C4, M4-R-I1
- **Preconditions**: `FX-JULY`
- **Fixture**: the whole file
- **Actions**: upload; read `punch_state_breaches_monitored` on the report; `GET /review-queue?kind=punch_state_breach`
- **Expected UI**: T-7 `punch_state_breach` items (the PRD lists the kind; the unit counts 14 alternation breaks)
- **Expected calculation**: per the unit (`تحقق برمجي.md` rule 5): 1,318 correct alternations vs **14** breaches
- **Expected API**: items raised for the breaches
- **Expected DB**: —
- **Oracle**: **T1 unit** (14) — contested by the code's definition (81, PD-175 «unsourced rather than chased»)
- **Predicted at baseline**: the report says 81 (same-state gaps > 3 min, `cleaning.engine.ts` L152) and NO `punch_state_breach` item is raised by any detector this module found — `QA-146`
- **Variants**: —
- **Cross-module**: —

### M4-S-028 · Every action is a row and the whole clean() is one transaction: a mid-run failure leaves no punch moved with nothing naming the rule
- **Rules**: M4-R-C5, M4-R-P2
- **Preconditions**: a batch of 200 punches; owner SQL to inject a failure (e.g. a CHECK-violating `parameter_value`? — or a `pg` fault injection after the first UPDATE)
- **Fixture**: —
- **Actions**: run `clean()` with the injected fault; then `SELECT count(*) FROM punch_event WHERE cleaning_state <> 'kept' AND id NOT IN (SELECT unnest(punch_event_ids) FROM cleaning_action)`
- **Expected UI**: T-5 card `failed` with the error
- **Expected calculation**: the count is 0 — either everything rolled back or every moved punch is named
- **Expected API**: —
- **Expected DB**: `cleaning_state` and `cleaning_action` agree
- **Oracle**: none — spec-derived (`no-silent-cleaning.spec.ts`'s SQL)
- **Variants**: `clean()` twice on one batch → the second writes no duplicate rows (the `(batch, run, rule, action)` skip)
- **Cross-module**: —

### M4-S-029 · Cleaning parameters resolve per batch through the rules engine and a cohort with no `grace_policy` is refused at completeness; a mid-month activation changes the windows only for batches after it
- **Rules**: M4-R-C1, M4-R-F12
- **Preconditions**: M1's rule-set path; a fork with `noise_pair_minutes = 10` for site JPMC only
- **Fixture**: a JPMC batch with a 7-minute in→out pair, a Cementra batch with the same
- **Actions**: activate the fork; upload both
- **Expected UI**: A-12 completeness passes (every cohort resolves one); T-5: JPMC's pair discarded, Cementra's kept
- **Expected calculation**: the targeting subject carries site/department/attendance_type/person — a site-scoped rule resolves for JPMC only
- **Expected API**: —
- **Expected DB**: `cleaning_action.rule_id` = the fork's rule
- **Oracle**: none — spec-derived
- **Variants**: a `grace_policy` with `enabled: false` → treated as no rule (PD-234) — cleaning falls back to… record: `resolveCleaningParameters` on `NoRuleResolves` (the PRD table defaults or a refusal?)
- **Cross-module**: D0 (activation `effective_from = today()`, M1's `QA-83`)

### M4-S-030 · The July file through station A alone reproduces the PD-128 set: 45 collapsed, 13 discarded, residue 101 unpaired (≤ 148), 264 crossings survive collapse and die at noise (263)
- **Rules**: M4-R-C2, M4-R-C3, M4-R-D9, M4-R-R2
- **Preconditions**: `FX-JULY`
- **Fixture**: the file
- **Actions**: `ingest()` then `clean()`; run the machine over the kept stream under `naive` and `oldest_plausible`; compare with `expected`
- **Expected UI**: —
- **Expected calculation**: `duplicates_collapsed 45`, `noise 13`; post-A residue under naive ≤ 148 (101 after collapse); crossings 263 (naive) after both rules — each number NAMED by rule and station
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** (gate §2a L112)
- **Variants**: an author implementing collapse-only reproduces 263 and concludes the gate is wrong — the trap the gate names
- **Cross-module**: —

## D. Pairing — exact seconds, the entry day, roster assistance

### M4-S-035 · Oldest-plausible: a forgotten out does NOT shift the chain a day — the next check-out closes the oldest IN within 20 h, the older one becomes an `unpaired_punch`
- **Rules**: M4-R-D1, M4-R-C6, M4-R-D2
- **Preconditions**: `FX-DEPT` P1; `FX-SYS`
- **Fixture**: `Mon 06:00 in` (out forgotten), `Tue 06:02 in`, `Tue 18:10 out`
- **Actions**: upload; read pairs and items
- **Expected UI**: T-6 Tue: one pair 06:02 → 18:10; Mon: an `unpaired_punch` with `suggested_out` = Monday's roster window end
- **Expected calculation**: the Tue out's candidates: Mon 06:00 (gap 36 h — too old), Tue 06:02 (12 h 8 m — ok) → the OLDEST PLAUSIBLE is Tue 06:02; Mon's in is displaced → `unpaired_punch`; entry_date Tue
- **Expected API**: item `{kind: unpaired_punch, subject_ref: {punch_event_id: Mon}, evidence: {suggested_out: 'Mon 14:00+03:00', suggested_out_crosses_midnight: false}}`
- **Expected DB**: one pair, one item
- **Oracle**: **T1 unit** (`تحقق برمجي.md` «قاعدة اقتران البصمات»: the oldest-absolute rule gave 11 Phosphate differences, 7 from this very shift; the July file reproduces 265 crossings under oldest-plausible)
- **Variants**: the «newest-absolute» mutant → the shape `05:17 in, 18:26 in, 18:28 out` becomes a 2-minute shift instead of 13 h (the unit's other counter-example)
- **Cross-module**: D3 (the suggested out reads the roster window — M3-S-140)

### M4-S-036 · A check-out with nothing pending is an `orphan_out`; an in-punch never closed is an `unpaired_punch` — never dropped, never credited
- **Rules**: M4-R-C6, M4-R-C7
- **Preconditions**: `FX-DEPT`
- **Fixture**: `Mon 18:00 out` alone; `Tue 06:00 in` alone (the export ends)
- **Actions**: upload; `GET /review-queue?kind=orphan_out`, `?kind=unpaired_punch`
- **Expected UI**: T-7 two items; T-1 blank for both days (no record — no pair)
- **Expected calculation**: `pairs_created 0`, `orphan_outs_queued 1`, `unpaired_punches_queued 1`
- **Expected API**: resolutions admissible: `paired | discarded`
- **Expected DB**: no `attendance_record` for either day
- **Oracle**: **T1 corpus:transaction-july** (56 orphan-out + 12 orphan-in)
- **Variants**: the FILO export's 85 out-only rows on 14 Aug whose ins are on 13 Aug (outside the file) and 97 in-only rows cut at 10:10 — all items, «لا غياب ولا يوم عمل» (evidence ladder)
- **Cross-module**: —

### M4-S-037 · C6 — علي ابو شوشة: an in-with-no-out on day 1 and on day 30 produce field-for-field identical items; neither is 12 h nor 0
- **Rules**: M4-R-C7, M4-R-R7
- **Preconditions**: `FX-JULY` id 21 (or a synthetic twin), P3's 12 h day pattern
- **Fixture**: `2026-07-01 05:39 in` (no out), `2026-07-30 05:40 in` (no out)
- **Actions**: upload; read both items; `GET /attendance/grid` for the two days
- **Expected UI**: T-1: both cells BLANK (no record); T-7: two `unpaired_punch` items with the same evidence shape
- **Expected calculation**: `suggested_out` = the roster's expected out (e.g. 18:00) on both; no record → no hours
- **Expected API**: items differ only in ids/dates
- **Expected DB**: —
- **Oracle**: **T1 unit** (`تحقق برمجي.md` مشكلة 5: day 1 credited 12 h, day 30 credited 0 — the hand rule the system must not reproduce)
- **Variants**: the supervisor repairs day 30 with `POST /punches/pair`? — there is no OUT event to pair; the repair is a from-to `PUT`/manual entry — record which path T-6 offers for an in-with-no-out (spec says «a `manual` pair with a reason code»)
- **Cross-module**: —

### M4-S-038 · A night shift is ONE pair on its entry day with exact seconds: ناجح 31-07 17:44 → 01-08 06:00 = 44,160 s, credited to 31 July, `crosses_midnight = true`
- **Rules**: M4-R-D2, M4-R-O5, M4-R-R4
- **Preconditions**: `FX-JULY`, id 10 mapped
- **Fixture**: the two punches
- **Actions**: upload; `GET /attendance/grid?department=&period=2026-07`; `GET /punches?person=&date=2026-07-31`
- **Expected UI**: T-1: the 31 July cell shows `12.3` (44,160 s → 12.27 h → 1 dp HALF-UP `"12.3"`) with the crossing marker; 1 August blank
- **Expected calculation**: `duration_seconds 44160` exactly; `entry_date 2026-07-31`
- **Expected API**: the cell `crosses_midnight: true`, `hours: "12.3"` (display only — the stored value is 44,160)
- **Expected DB**: `punch_pair.entry_date = 2026-07-31`, `in_at/out_at` instants
- **Oracle**: **T1 corpus:transaction-july** (C3)
- **Variants**: the 9 July→August crossings all land in July (فادي الشعيبات 17:44→06:06, سعد العمامره 17:32→06:35)
- **Cross-module**: D5 (the instants the midnight split reads — seam 2, S-214)

### M4-S-039 · 263 vs 265: the crossing count is a function of the PAIRING RULE and every assertion names it
- **Rules**: M4-R-D1, M4-R-D9
- **Preconditions**: `FX-JULY`
- **Fixture**: the file
- **Actions**: `pair(batch, 'naive')` (computes, writes nothing) and `pair(batch, 'oldest_plausible')`; compare `crosses_midnight`
- **Expected UI**: —
- **Expected calculation**: 263 under naive, 265 under oldest-plausible; 706 shifts under both; 9 month crossings under both
- **Expected API**: `naive`'s summary has `pairs_created 706` and the database holds ZERO naive pairs
- **Expected DB**: `punch_pair` rows only from the oldest-plausible call
- **Oracle**: **T1 corpus:transaction-july** (PD-119)
- **Variants**: —
- **Cross-module**: —

### M4-S-040 · id 32's three consecutive check-ins (PD-134): the check-out closes the oldest plausible; every displaced in-window check-in is QUEUED, none silently overwritten
- **Rules**: M4-R-D1, M4-R-C6, M4-R-T5
- **Preconditions**: `FX-JULY` biotime_id 32 (ايمن دويرج)
- **Fixture**: his 63 July rows (three consecutive check-ins occur)
- **Actions**: upload; per day, list pairs and items for id 32
- **Expected UI**: T-6 shows the displaced check-ins as items, not gaps
- **Expected calculation**: for a `in A, in B, in C, out D` day with B and C within 20 h of D: the pair is (B? no — the OLDEST plausible) — if A is > 20 h and B, C ≤ 20 h → pair (B, D), C displaced → `unpaired_punch`; A displaced → `unpaired_punch`; NOTHING dropped
- **Expected API**: `unpaired_punches_queued` counts A and C
- **Expected DB**: an `orphan/queued` action row naming A and C
- **Oracle**: **T1 corpus:transaction-july** (the nine punches the one-slot machine deleted: id 11 row 68, id 12 row 129, id 19 row 327, id 24 rows 356/384/409, id 32 row 652, id 34 row 734, id 65 row 1556 — all must be items or pairs)
- **Variants**: the one-slot `naive` machine's 80 «overwritten» check-ins are reported in the summary and never persisted
- **Cross-module**: —

### M4-S-041 · Over-20h span: when every pending in is too old the OLDEST closes anyway at its real duration and is flagged — and the audited unit closes the NEWEST (`QA-132`)
- **Rules**: M4-R-D1, M4-R-D5
- **Preconditions**: `FX-DEPT` P1
- **Fixture**: `Mon 06:00 in`, `Mon 18:30 in` (a duplicate in beyond the 3-min window), `Wed 08:00 out` (38 h and 61.5 h later)
- **Actions**: `UNIT` `runPairingMachine(stream, 'oldest_plausible', 20, 20)`; then the same through upload
- **Expected UI**: T-7: one `over_20h_span` item (evidence `duration_seconds`), one `unpaired_punch`
- **Expected calculation**: per spec §2.6 and the code: pair (Mon 06:00, Wed 08:00) = 180,000 s flagged, Mon 18:30 displaced; per the audited unit's `build_shifts` (`pending[-1]`): pair (Mon 18:30, Wed 08:00) = 135,000 s, Mon 06:00 stray — DIFFERENT entry-day attribution is possible when the two ins straddle midnight
- **Expected API**: the record's `device_seconds` follows whichever rule — RECORD both readings
- **Expected DB**: —
- **Oracle**: **T1 unit** (contested — `QA-132`); the July counts (706/148/13 spans) agree under both because no July over-window case straddles a day boundary on its two candidates — assert that claim by re-running the unit's rule over the fixture
- **Predicted at baseline**: the CODE takes the oldest (`candidates[0]`, `state-machine.ts` L194) — pair (Mon 06:00, Wed 08:00), 180,000 s flagged; the audited unit would take the newest. Not a defect in either until the owner says which is the rule — `QA-132`
- **Variants**: a zero-second gap (`in` and `out` at the same instant with a third punch): the code counts it a candidate (`>= 0`), the unit excludes it (`0 <`) — id 32's own tied punches (`state-machine.ts` L70–72)
- **Cross-module**: —

### M4-S-042 · PD-174: the displaced list is every pending punch EXCEPT the closed one — the check-ins AFTER the chosen candidate are queued, not cleared
- **Rules**: M4-R-D1, M4-R-T5
- **Preconditions**: `FX-DEPT`
- **Fixture**: `Mon 06:00 in`, `Mon 18:00 in` (breach), `Tue 05:30 in`, `Tue 17:00 out` — candidates within 20 h of the out: Mon 18:00 (23 h — no), Tue 05:30 (11.5 h — yes); oldest plausible = Tue 05:30; displaced = Mon 06:00 AND Mon 18:00
- **Actions**: upload; count items
- **Expected UI**: T-7: TWO `unpaired_punch` items
- **Expected calculation**: pair (Tue 05:30, Tue 17:00); `unpaired_punches_queued 2`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-174's own text; the pre-6-Sep code would have queued only Mon 06:00)
- **Variants**: the «strictly before ok[0]» mutant queues one — the negative control
- **Cross-module**: —

### M4-S-043 · A same-instant in/out is counted, never inserted (`punch_pair_order`), and itemised `noise_pair/discarded '0 seconds'` — its two punches never vanish
- **Rules**: M4-R-D4, M4-R-P4
- **Preconditions**: `FX-JULY` id 32 (21 Jul 17:15) or a synthetic
- **Fixture**: `17:15:00 in`, `17:15:00 out` on an UNCLEANED path (`pair()` without `clean()`, as `c3`/`c5` do)
- **Actions**: `pair(batch, oldest_plausible)`; read actions
- **Expected UI**: T-5 report lists the action
- **Expected calculation**: `pairs_created` includes it; `punch_pair` rows exclude it
- **Expected API**: —
- **Expected DB**: an action `{rule: noise_pair, action: discarded, parameter_value: '0 seconds'}` naming both
- **Oracle**: **T1 corpus:transaction-july** (id 32, 2026-07-21 17:15)
- **Variants**: on the CLEANED path the 5-minute rule discards it first (S-026)
- **Cross-module**: —

### M4-S-044 · Roster-aware rescue (PD-342): a discarded noise pair at the shift's expected end closes the open shift when no kept OUT remains; `roster_window`/`roster_assisted`; itemised `roster_aware_pair/paired` beside the untouched `noise_pair` row
- **Rules**: M4-R-D6, M4-R-C5
- **Preconditions**: `FX-DEPT` P1 (08:00–16:00 window, `shift_type` handover known); `FX-SYS`
- **Fixture**: `08:00 in`, `16:04 in` (the device recorded IN), `16:07 out` — cleaning discards 16:04/16:07 as noise; no later kept out
- **Actions**: upload; read the pair, `pairing_method`, `confidence`, actions
- **Expected UI**: T-6 shows the pair 08:00 → 16:07 with «roster_assisted»
- **Expected calculation**: pair (08:00, 16:07) = 29,220 s; `pairing_method = roster_window`, `confidence = roster_assisted`; the held 16:04 IN falls INSIDE the window → a duplicate, NOT a new shift (pending stays empty)
- **Expected API**: two action rows for the same two events: `noise_pair/discarded` (cleaning's verdict) AND `roster_aware_pair/paired` (the override)
- **Expected DB**: no `unpaired_punch` for 16:04
- **Oracle**: none — spec-derived (the corpus's «again and again» shape per the code's own comment; the gate's 99.05 % is the aggregate witness)
- **Variants**: (a) a kept `18:00 out` exists later → NO rescue (PD-284: a real exit is still coming), pair (08:00, 18:00), the noise stays noise; (b) the held IN at `16:30` (PAST the window end) → the rescued pair closes AND 16:30 opens the next shift (`rescued: true`), which yields to any kept candidate; (c) two concurrent contracts with distinct windows → no assistance; (d) `naive` never takes the roster
- **Cross-module**: D3 (`rosterShiftWindowsFor` — the shift window)

### M4-S-045 · The pairing gate: 1,044 of 1,054 Phosphate cells (99.05 %) with the denominator NAMED; auto-pair 690/704; the ten residual cells are not filled by invention
- **Rules**: M4-R-R12, M4-R-D6
- **Preconditions**: `FX-JULY` + `FX-PHOS-CELLS` + the July Phosphate roster (`fixtures/p2`)
- **Fixture**: the 34 mapped ids
- **Actions**: import with roster-aware pairing; derive person-days from pairs; compare presence per cell (34 × 31)
- **Expected UI**: —
- **Expected calculation**: ≥ 99 % (1,044/1,054 measured); `presence_differences` computed by the accessor (`{19,15,D}` is NOT a difference; `{25,26,B}` IS — PD-129)
- **Expected API**: `GET /metrics/attendance` `pairing.paired_rate ≥ 0.9900` over resolved kept punches
- **Expected DB**: —
- **Oracle**: **T1 corpus:phosphate-july-cells** + **T1 unit** (the four named differences: فادي #25 day 15 12 h no punch; نزية #38 day 26 6 h no punch; ايمن #4 day 27 11 h no punch; علي #21 day 30 0 with a 05:40 in)
- **Variants**: the union-of-presence denominator (602 → 99.34 %) — a different, also-reproducible number; never quote a rate without its denominator
- **Cross-module**: —

### M4-S-046 · Persistence is idempotent: `pair()` twice re-forms the identical shifts and reconciles on `in_event_id`; pairs another method claims never enter the machine
- **Rules**: M4-R-D3, M4-R-D8
- **Preconditions**: S-035's batch; one `manual_pair` written by `POST /punches/pair` on two of its events
- **Fixture**: —
- **Actions**: `pair()` again; count pairs, actions, items
- **Expected UI**: —
- **Expected calculation**: pair count unchanged; no `23505`; the manual pair's events untouched; no duplicate action/item rows
- **Expected API**: —
- **Expected DB**: `punch_pair_one_per_in_event` holds
- **Oracle**: none — spec-derived (PD-168)
- **Variants**: after a roster change that would now rescue a pair → the NEW pair forms; the old one it should replace CANNOT be retired (PD-172) — record the doubled key
- **Cross-module**: —

### M4-S-047 · `POST /punches/pair` joins two real events with a reason: `manual_pair`, `confidence manual`, one `cleaning_action(manual_pair)`; `'manual'` with event ids is refused by CHECK; the queue item it clears resolves `paired`
- **Rules**: M4-R-D8, M4-R-I4, M4-R-O9
- **Preconditions**: S-036's orphan_out and an unpaired in from another day within reason; session `qa.sup` (`punch.manage`)
- **Fixture**: `{in_event_id, out_event_id, reason_code_id, note}`
- **Actions**: `POST /punches/pair`; then `POST /review-queue/{item}/resolve {resolution_kind: 'paired', resolution_ref: <pair id>}`
- **Expected UI**: T-6 «الإصلاحات» lists the pair and the actor; T-7 item resolved
- **Expected calculation**: one pair with exact seconds between the two instants; the record upserted through attribution (`Σ pairs`)
- **Expected API**: `200`; a second `POST` on the same in-event → `23505`/409 (`punch_pair_one_per_in_event`)
- **Expected DB**: `pairing_method = 'manual_pair'`, both event ids non-null
- **Oracle**: none — spec-derived (PD-135)
- **Variants**: (a) events of two DIFFERENT badges → refused; (b) `out < in` → `punch_pair_order` 409/422 — record the code (QA-80's list); (c) `qa.dept` (no `punch.manage`) → 403
- **Cross-module**: —

### M4-S-048 · Month-end and year-end: a 31 Dec 17:44 → 1 Jan 06:00 shift is one pair on 31 Dec; the export window `[first − 1, first of next + 2]` never loses it
- **Rules**: M4-R-D2, M4-R-A14, M4-R-A5
- **Preconditions**: `FX-DEPT` P3 (night)
- **Fixture**: a December file with the window declared `2026-12-01 → 2027-01-01`
- **Actions**: upload; read the pair and the grid for December and January
- **Expected UI**: T-1 December: 31 Dec cell with the crossing marker; January 1 blank
- **Expected calculation**: `entry_date 2026-12-31`, 44,160 s; `period 2026-12` on any item
- **Expected API**: —
- **Expected DB**: `punch_event` partitions for December and January both hold rows
- **Oracle**: **T1 corpus:transaction-july** (the July→August shape, transposed — spec-derived at the year end)
- **Variants**: a device dark across the month edge → runbook 02's two-file recovery (S-227)
- **Cross-module**: DX (partitions ±12 months — M1's `QA-92`)

### M4-S-049 · Pairing tenancy and the `person_id NULL` pair: a quarantined badge's punches still pair (the pair names nobody) and are NOT on any person's day until mapped and rerun
- **Rules**: M4-R-D3, M4-R-B5, M4-R-A12
- **Preconditions**: S-015's unknown badge 102 with a full in/out day
- **Fixture**: —
- **Actions**: upload; `SELECT person_id FROM punch_pair`; `GET /punches?person=<anyone>&date=`; map the badge; rerun; read again
- **Expected UI**: T-6 for the eventual person shows the pair only after the rerun
- **Expected calculation**: before: pair exists, `person_id NULL`, no record; after rerun: the pair names the man, one record
- **Expected API**: `GET /punches` never lists a `person_id NULL` punch on anyone's day (PD-319)
- **Expected DB**: `punch_pair.person_id` updated by the rerun's DO UPDATE
- **Oracle**: none — spec-derived (T32's rerun world)
- **Variants**: —
- **Cross-module**: D2

### M4-S-050 · Two pairs on one entry day sum into one record; a punch stream with an in at 05:17, a duplicate in at 18:26 and an out at 18:28 is a 13 h shift, never 2 minutes
- **Rules**: M4-R-E2, M4-R-D1
- **Preconditions**: `FX-DEPT` P1
- **Fixture**: day A: `06:00 in`, `10:00 out`, `11:00 in`, `15:00 out`; day B: `05:17 in`, `18:26 in`, `18:28 out`
- **Actions**: upload; read records
- **Expected UI**: T-1 day A `8`, day B `13.2` (47,460 s → 13.18 → `"13.2"`)
- **Expected calculation**: A: two pairs 14,400 + 14,400 = 28,800; B: the out's candidates 05:17 (13 h 11 m ok) and 18:26 (2 min ok) → OLDEST plausible = 05:17 → 47,460 s; 18:26 displaced (`unpaired_punch`)
- **Expected API**: —
- **Expected DB**: one record per day; `device_seconds` as computed
- **Oracle**: **T1 unit** (`تحقق برمجي.md`: the «newest absolute» counter-example)
- **Variants**: day B under the `naive` machine → the 18:26 in OVERWRITES 05:17 and the shift is 2 minutes — the negative control
- **Cross-module**: —

## E. Attribution — punch → contract (FR-EMP-15)

### M4-S-051 · Step 1 — a `work_code` on the in-punch maps to exactly one active contract carrying that `device_work_code`, before any roster is consulted
- **Rules**: M4-R-E1, M4-R-E2
- **Preconditions**: `FX-DEPT` P2 (two contracts, `device_work_code` `'1'` on «صباحي», `'2'` on «مسائي»), both contracts' windows overlapping deliberately so step 2 could NOT answer
- **Fixture**: a punch pair whose in-punch carries `Work Code = 2`, at an hour inside both windows
- **Actions**: upload; read `attendance_record.employment_contract_id`, the outcome's `step`
- **Expected UI**: T-1: the hours on the «مسائي» row, `آلي`
- **Expected calculation**: `step = 'work_code'`; no `attribution_ambiguous`
- **Expected API**: —
- **Expected DB**: `punch_pair.employment_contract_id = مسائي`
- **Oracle**: **T1-negative** — the July export's `Work Code` is `0`/blank on every row; the capability «exists in the hardware and is unused» (FR-EMP-15)
- **Variants**: (a) `Work Code = 2` matching TWO contracts → falls to step 2/3; (b) a work code on a contract with `status <> 'active'` → not a match
- **Cross-module**: D2 (`device_work_code` on the contract is M2's field)

### M4-S-052 · Step 2 — عطوه's case: two contracts «سلامة عامة صباحي» / «مسائي» with non-overlapping roster windows; the in-punch's window decides
- **Rules**: M4-R-E1, M4-R-S8
- **Preconditions**: `FX-DEPT` P2 with windows 06:00–14:00 and 14:00–22:00 (phase-2 shift types), no work codes
- **Fixture**: `13:50 in → 22:05 out` and `05:55 in → 14:10 out` on two days
- **Actions**: upload; read the two records
- **Expected UI**: T-1: the person's group with two rows; each day's hours on the right row
- **Expected calculation**: `13:50` falls in the evening window → مسائي; `05:55` in the morning → صباحي; `step = 'roster_window'`
- **Expected API**: no queue item
- **Expected DB**: two records, one per contract
- **Oracle**: **T1 workbook** (عطوه's two Cementra departments are literally named صباحي/مسائي — req L110) — the windows themselves are spec-derived (Cementra has no timed evidence)
- **Variants**: an in-punch at `14:00` exactly (the handover instant, in both windows?) → `instantWithinWindow`'s boundary — record whether `[start, end)` places it in one window; if in both → step 3 (two active) → ambiguous
- **Cross-module**: D3 (`shiftWindowFor` reads the pattern day)

### M4-S-053 · Step 3 — the overwhelming majority: one active contract on the entry day
- **Rules**: M4-R-E1
- **Preconditions**: `FX-DEPT` P1
- **Fixture**: any timed day
- **Actions**: upload
- **Expected UI**: T-1 hours on P1's one row
- **Expected calculation**: `step = 'sole_active_contract'`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** (34 of 37 Phosphate ids hold one contract)
- **Variants**: the contract's `effective_to` = the entry day (half-open) → NOT active → step 4 (S-055)
- **Cross-module**: —

### M4-S-054 · Step 4 — two active contracts, overlapping windows, no work code: `attribution_ambiguous` with both candidates OFFERED; the supervisor's `assigned_contract` writes the record
- **Rules**: M4-R-E1, M4-R-I4, M4-R-H3
- **Preconditions**: `FX-DEPT` P2 with IDENTICAL windows (or none); session `qa.sup`
- **Fixture**: one pair
- **Actions**: upload; `GET /review-queue?kind=attribution_ambiguous`; resolve `{resolution_kind: assigned_contract, resolution_ref: <مسائي>}`
- **Expected UI**: T-1 blank on both rows until resolved; T-7 item shows the two candidates; after resolve the hours appear on مسائي
- **Expected calculation**: `evidence.candidate_contract_ids = [صباحي, مسائي]`; NO record before resolution (the fallback «first N hours to the primary» is offered, never applied)
- **Expected API**: resolve `200`; then the record exists (does the resolve itself attribute, or must a rerun? — spec §2.7 «the supervisor classifies»; record the path)
- **Expected DB**: subject `{person_id, entry_date}`
- **Oracle**: none — spec-derived (Cementra's multi-contract men have no timed evidence — FR-EMP-15's «decisive finding»)
- **Variants**: the same person with a timed record on each contract at overlapping instants → `attribution_ambiguous` from the concurrency check as well (one item — the subject is the same)
- **Cross-module**: D5 (person-day layer reads both contracts — M5-S-065)

### M4-S-055 · A punch by a person with NO active contract on the entry day: the queue item has an EMPTY candidate list and its only exit is `assigned_contract`
- **Rules**: M4-R-E3
- **Preconditions**: `FX-DEPT` P1 whose contract ended `2026-08-15` (half-open)
- **Fixture**: a full day of punches on `2026-08-20`
- **Actions**: upload; read the item
- **Expected UI**: T-7 item «إسناد ملتبس» with no candidates to choose
- **Expected calculation**: `candidate_contract_ids = []`
- **Expected API**: resolve with any `resolution_ref` → what? (an ended contract's id is accepted? — record)
- **Expected DB**: no record
- **Oracle**: none — spec-derived (spec §2.7 is silent; `QA-145`)
- **Predicted at baseline**: one `attribution_ambiguous` item with `candidate_contract_ids: []` (`attribution.service.ts` L191–204 — step 4 runs on an empty `active` list); no record; the only admissible resolution is `assigned_contract` — `QA-145`
- **Variants**: the punch a day BEFORE the contract's `effective_from` — same
- **Cross-module**: D2 (a terminated employee still badging is an identity/offboarding question)

### M4-S-056 · Re-attribution: a pair whose contract answer CHANGES (a second contract added after import, then rerun) — spec §2.7 says the old record's seconds are recomputed
- **Rules**: M4-R-E2, M4-R-A12
- **Preconditions**: P1 imported and attributed (`sole_active_contract`); then a second contract with a `device_work_code` matching a punch's work code is added (owner SQL), and the batch is rerun
- **Fixture**: —
- **Actions**: rerun; read both records
- **Expected UI**: T-1: hours moved to the second row; the first row's day blank or 0? — per spec «the old record's seconds are recomputed, never left behind» → the first record's `device_seconds` should drop to 0 (or the row be… the spec does not say deleted; INV-10 forbids)
- **Expected calculation**: new record on contract 2 with the pair's seconds; old record `device_seconds 0`
- **Expected API**: —
- **Expected DB**: the pair's `employment_contract_id` re-pointed
- **Oracle**: none — spec-derived
- **Predicted at baseline**: the new record is upserted and the OLD record keeps its seconds (`upsertAttributedRecord` touches only the key it names; PD-204 defers re-attribution) — `QA-144`; the day is double-counted on the person's total
- **Variants**: —
- **Cross-module**: D5/D6 (a stale record prices)

### M4-S-057 · A manual from-to record already on the key, then a device import for the same day: `device_seconds` becomes the Σ of BOTH pairs while `source_flag` stays `يدوي`
- **Rules**: M4-R-E5, M4-R-G5
- **Preconditions**: `FX-DEPT` P1; session `qa.sup`
- **Fixture**: `POST /attendance/manual {contract, 2026-08-10, 08:00, 16:00}` (28,800 s); then a device export with `08:03 in`, `16:02 out` (28,740 s) for the same badge/day
- **Actions**: upload; read the record
- **Expected UI**: T-1 shows ONE number for the day; per the sources it should be the day's hours, not their sum
- **Expected calculation**: the sources give no precedence between a manual entry and a later machine pair; the Σ-over-key rule (spec §2.7) sums pairs of ONE key
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`QA-147`)
- **Predicted at baseline**: `device_seconds = 57540` (both pairs summed — the manual pair is a `punch_pair` on the same key), `source_flag` still `يدوي`, a 16 h day and possibly an `over_16h_person_day` — record
- **Variants**: the reverse order (machine first, then `POST /attendance/manual`) → 409 `AttendanceRecordExists` (S-089) — asymmetric
- **Cross-module**: —

### M4-S-058 · Attribution scopes contracts by the PAIR's legal entity; the record belongs to the CONTRACT's entity
- **Rules**: M4-R-E4, M4-R-Q3
- **Preconditions**: `FX-LE2`; one person holding a contract in LE-1 and another in LE-2 (owner SQL — `employment_contract.legal_entity_id` is independent)
- **Fixture**: an LE-1 upload for that person
- **Actions**: import; read the record
- **Expected UI**: LE-2's T-1 never shows it
- **Expected calculation**: `sole_active_contract` among LE-1's contracts only
- **Expected API**: `asStaffOf(LE-2)` grid → empty
- **Expected DB**: `attendance_record.legal_entity_id = LE-1`
- **Oracle**: none — spec-derived (PD-232)
- **Variants**: —
- **Cross-module**: DX (`QA-44`); the contract repository never binds the entity (T27 debt)

### M4-S-059 · The chain is not switchable per site: no rule kind, parameter or column disables step 1 or 2 for a site
- **Rules**: M4-R-E1
- **Preconditions**: `FX-SYS`; A-10
- **Fixture**: search the rule templates and the attribution service for any site switch
- **Actions**: `grep -rn "work_code\|roster_window" packages/contracts/src/rules/templates api/src/operations/attendance/records/attribution.service.ts`; attempt to author a rule that disables step 1 in A-10
- **Expected UI**: per FR-EMP-15 a per-site switch exists in configuration
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (req L110)
- **Predicted at baseline**: no such template or switch exists; the order is hard-wired (`attribution.service.ts` L170–208) — `QA-143`
- **Variants**: —
- **Cross-module**: D0

### M4-S-060 · Attribution writes no actor (`created_by NULL`) — the pipeline has no `WriteContext`; the payable recompute's audit event has `actorId null`
- **Rules**: M4-R-E2, M4-R-F10
- **Preconditions**: any import
- **Fixture**: —
- **Actions**: read `attendance_record.created_by` and the `audit_event` rows for the record
- **Expected UI**: T-6 «by whom» shows the machine, not a user
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `created_by NULL`; audit `actor_id NULL`, `action 'update'`, `before/after payable_seconds`
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: D0 (`QA-25`/`QA-54` attribution of engine writes)

## F. The payable layer — rounding, grace, discretion, the fold, the gate

### M4-S-061 · Explicit per-day rounding is symmetric: 40,920 s → 40,500 (quarter) / 41,400 (half) / 39,600 (hour); 20,400 s → 20,700 / 19,800 / 21,600; the trace names the rule
- **Rules**: M4-R-F2, M4-R-F1, M4-R-R8
- **Preconditions**: explicitly configure `nearest_quarter/per_day`; fork with `nearest_half`, `nearest_hour`, or `exact_minutes` to compare. The system default itself is exact seconds (PD-697).
- **Fixture**: two records: `device_seconds 40920` (11h22m — biotime_id 58, 1 Jul 19:08 → 2 Jul 06:30) and `20400` (5h40m — id 17, 5 Jul 12:26 → 18:06)
- **Actions**: `payable()` (via `PUT` with a no-op? — via the pipeline or a fixture that calls the service); read the trace's `rounding` step
- **Expected UI**: T-8 trace: `rounding {granularity, applied_at: per_day, applied: true, from 40920, to 40500, delta −420}`; T-1 cell `"11.3"` (40,500 s = 11.25 h → 1 dp HALF-UP `"11.3"`)
- **Expected calculation**: as the title; an explicit `exact_minutes` rule has `applied: true`, delta 0; with no rounding rule the fallback trace has `applied: false`, exact seconds.
- **Expected API**: —
- **Expected DB**: `payable_seconds` as computed; `device_seconds` untouched
- **Oracle**: **T1 corpus:phosphate-july-cells** (`note`: the sheet says 11.5 and 6 — NO granularity reproduces both; id 14's 40,920 s cell is 12) — **T1-negative** for the rule, T1 for the inputs
- **Variants**: `always_up`/`always_down` do not exist in the schema (422 at rule save)
- **Cross-module**: D5 (`actual_seconds = payable_seconds` — M5-S-001)

### M4-S-062 · No `rounding` rule resolves (or `enabled: false`): `payable()` never throws — a no-op trace with `rule_id null`, `exact_minutes/per_day`, `from = to = device`
- **Rules**: M4-R-F2, M4-R-F12
- **Preconditions**: a fork where the `rounding` rule is `enabled: false` for site GAS; a record at GAS
- **Fixture**: `device_seconds 40920`
- **Actions**: recompute; read the trace
- **Expected UI**: T-8 trace shows the no-op step with «no rule»
- **Expected calculation**: `payable = 40920`, `applied false`, `rule_id null`
- **Expected API**: `200` (never 409/500)
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-195 «a ruling taken in the absence of a vocabulary for no-rule»)
- **Variants**: the same for `grace_policy` disabled → no grace row (S-064); but a `discretion` under no `grace_policy` IS refused (S-070)
- **Cross-module**: D0 (`templateEnabled` honoured by the consumer — PD-234)

### M4-S-063 · Grace: 14 min late → one `grace` adjustment (`from = to = 0`, the rule id), no lateness flag, `payable = device`; 16 min late → no grace row; a record with no `in_at` or no shift window → no grace row
- **Rules**: M4-R-F4, M4-R-P5
- **Preconditions**: `FX-SYS` (15 min); `FX-DEPT` P1 (08:00 window)
- **Fixture**: from-to records `08:14 → 16:14`, `08:16 → 16:16`, a totals-only `seconds 28800`, and P1 on a day with no pattern
- **Actions**: read `attendance_adjustment` and the trace per record
- **Expected UI**: T-1: no corner mark for grace (kind = grace excluded); T-8 trace shows the grace row
- **Expected calculation**: record 1: one grace row, `payable 28800`; record 2: none (lateness beyond grace carries no deduction in phase 3 either — «adds no hours» and nothing subtracts); record 3/4: none
- **Expected API**: —
- **Expected DB**: `attendance_adjustment (kind grace, 0, 0, rule_id)`; `ON CONFLICT` keeps one per (record, rule)
- **Oracle**: none — spec-derived (the corpus has no grace cell; the customer's 15 min is the PRD's default)
- **Variants**: a night window `22:00 → 06:00` with `in_at 22:10` → late-within-grace on the WRAP branch (PD-235); `graceMinutes = 0` → never late-within-grace
- **Cross-module**: D3 (`shiftWindowFor`)

### M4-S-064 · A grace row from a rule later DISABLED cannot be removed (no UPDATE/DELETE on `attendance_adjustment`) and `ON CONFLICT DO NOTHING` never clears it
- **Rules**: M4-R-F4, M4-R-P2
- **Preconditions**: S-063's record 1; then a successor set with `grace_policy.enabled = false`
- **Fixture**: —
- **Actions**: recompute; read the adjustments
- **Expected UI**: the trace still shows the grace step
- **Expected calculation**: `payable` unchanged (grace adds nothing either way)
- **Expected API**: —
- **Expected DB**: the grace row persists
- **Oracle**: none — spec-derived (the code's own comment)
- **Variants**: —
- **Cross-module**: D0

### M4-S-065 · Discretion within the ceiling: `PUT /attendance/{id} {kind: discretion, to_seconds: device + 45 min, reason, note, expected_version}` → 200, one adjustment, `payable` moves; without a note → 422; the ceiling measures against DEVICE seconds
- **Rules**: M4-R-F5, M4-R-F9
- **Preconditions**: `FX-SYS` (ceiling 1.0 h); P1's record `device 28800`, exact under the default; session `qa.sitemgr` (`adjustment.create`)
- **Fixture**: `to_seconds 31500` (+45 min)
- **Actions**: `PUT`; read the trace
- **Expected UI**: T-8: the ceiling indicator; T-1: corner mark + dashed underline? (source stays `آلي`/`يدوي` — the corner mark alone)
- **Expected calculation**: `excess = 31500 − 28800 = 2700 ≤ 3600`; `payable 31500`; the row's `from_seconds` = the running base (28,800), `to 31500`
- **Expected API**: `200 {record, adjustment}`; missing `note` → 422 `ValidationFailed` (schema + CHECK `discretion_has_reason`)
- **Expected DB**: one `attendance_adjustment (discretion, 28800, 31500, reason, note, actor)`
- **Oracle**: none — meeting-derived (v3/third meeting: the PM's «0.5–1h»)
- **Variants**: `expected_version` stale → 409 `AttendanceRecordVersionConflict` (S-077)
- **Cross-module**: D0 (BR-16 ledger — RP-3 later)

### M4-S-066 · Explicit `nearest_quarter/per_day` half-step tie (PD-249): 29,250 s (8h07m30s) → 29,700, never 28,800
- **Rules**: M4-R-F2, M4-R-T2
- **Preconditions**: `FX-SYS`; explicitly configure `nearest_quarter/per_day` (the default is exact seconds, PD-697)
- **Fixture**: `device_seconds 29250` (= 28,800 + 450, exactly half a step) and `28350` (28,800 − 450)
- **Actions**: recompute; read `payable`
- **Expected UI**: T-1 `"8.3"` (29,700 → 8.25 → HALF-UP `"8.3"`) and `"8"` (28,350 → half-down? no: `Math.round(31.5) = 32` → 28,800 → `"8"`)
- **Expected calculation**: `Math.round(32.5) = 33 → 29700`; `Math.round(31.5) = 32 → 28800` — JS `Math.round` is HALF-UP toward +∞ for positives: both ties go UP (29,250 → 29,700; 28,350 → 28,800). «Symmetric (nearest)» per FR-ATT-14 is satisfied; the TIE direction is a choice no source states
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1-negative** (no corpus cell sits on a tie; PD-249 «stated rather than discovered»)
- **Variants**: a negative-direction tie cannot occur (seconds ≥ 0)
- **Cross-module**: D6 (`QA-1xx`? — no: recorded as a rule fact, the customer never chose)

### M4-S-067 · Explicit `applied_at = per_month_total`: each day stays exact and payroll rounds the dated class subtotal once
- **Rules**: M4-R-F3, M4-R-S6, M4-R-T14
- **Preconditions**: explicitly configure `rounding {nearest_quarter, per_month_total}` for site GAS; the default is no rounding (PD-697). Use C7's two-day witness: 40,920 s and 52,380 s.
- **Fixture**: the records; then a payroll run for the month (M6's route, `POST /payroll/runs`) to observe the month figure
- **Actions**: recompute each day; sum; run payroll; read the slip's hours
- **Expected UI**: T-8 trace `applied: false`, `applied_at: per_month_total`; P-4's hours = the rounded payroll class subtotals (PD-619)
- **Expected calculation**: the exact month sum is 40,920 + 52,380 = 93,300 s; monthly quarter rounding gives 93,600 s, while explicit per-day rounding gives 40,500 + 52,200 = 92,700 s. These are C7's two independently calculated witness totals.
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`c7`: «rounding the exact month sum once (phase 5) gives 93,600 s — 900 s more than per_day» on its witness)
- **Predicted at baseline (now resolved)**: `priceWindowRollups` did not consume `per_month_total` (QA-135). PD-619 / PD-697 now make explicit monthly rounding a payroll input; C7 independently pins 93,300 → 93,600.
- **Variants**: —
- **Cross-module**: D5/D6 (`priceWindowRollups` owns the explicit payroll month rounding)

### M4-S-068 · The fold in `(at, seq)` order with chained adjustments: explicitly rounded base → discretion +30 min → correction −1 h → discretion +20 min; every `running_seconds` on the trace; the final `payable`
- **Rules**: M4-R-F7, M4-R-F5, M4-R-F6
- **Preconditions**: explicitly configure `nearest_quarter/per_day`; P1's record `device 30000` (8h20m → 29,700); session `qa.sitemgr`
- **Fixture**: three `PUT`s in sequence: discretion `to 31500` (base 29,700 → +1,800), correction `to 27900` (−3,600), discretion `to 29100` (+1,200)
- **Actions**: read the trace after each
- **Expected UI**: T-8 lists three rows with running totals 31,500 → 27,900 → 29,100
- **Expected calculation**: each row's `from_seconds` = the previous running base (PD-250): 29,700 / 31,500 / 27,900; final `payable 29100`
- **Expected API**: each `200`
- **Expected DB**: `seq` increments within one `at`
- **Oracle**: none — spec-derived (§2.8 pseudocode)
- **Variants**: the ceiling on discretion 3 measures `29100 − 30000 < 0` → within the ceiling trivially (against DEVICE seconds, not the running base — assert)
- **Cross-module**: —

### M4-S-069 · A fold that goes NEGATIVE is refused 409 `PayableWentNegative` naming the crossing adjustment — never clamped to a recorded zero
- **Rules**: M4-R-F7, M4-R-P1
- **Preconditions**: P1's record `device 3600`
- **Fixture**: a correction `to 0` (fine — a recorded zero), then owner SQL inserting an adjustment `from 3600, to 0` again (or a second correction whose `from` the service takes from the base 0 → `to −…` is impossible via API; use owner SQL to craft `from 7200 to 0`)
- **Actions**: recompute
- **Expected UI**: T-8 shows the 409 with the crossing row's ordinal
- **Expected calculation**: running base −3,600 → refused; `details.crossing_adjustment_id`, `crossing_ordinal`
- **Expected API**: 409 `PayableWentNegative`; the record's `payable_seconds` unchanged
- **Expected DB**: `CHECK (payable_seconds >= 0)` never reached
- **Oracle**: none — spec-derived (PD-229)
- **Variants**: a fold landing on EXACTLY 0 → legal, unrefused, a recorded zero (INV-7)
- **Cross-module**: —

### M4-S-070 · Discretion above the ceiling: 1 h 30 → 422 `DiscretionCeilingExceeded` with the ceiling details; with an APPROVED override attached → 200; with a proposed (unapproved) override → 422; with no `grace_policy` resolving → 409 `NoRuleResolves`
- **Rules**: M4-R-F5, M4-R-Q4
- **Preconditions**: `FX-SYS`; an `override` row approved by a second actor (M1's override path); a site with no `grace_policy` (a fork that excludes it — completeness would block; use `enabled: false`)
- **Fixture**: `to_seconds device + 5400`
- **Actions**: four `PUT`s
- **Expected UI**: T-8 ceiling feedback from `details` (`ceiling_seconds 3600`, `excess_seconds 5400`, `discretion_ceiling_hours '1.0'`)
- **Expected calculation**: as the title
- **Expected API**: 422 / 200 / 422 / 409
- **Expected DB**: only the approved case writes a row with `override_id`
- **Oracle**: none — spec-derived
- **Variants**: the override belongs to another entity → not approved for this record (`isOverrideApproved` scoped)
- **Cross-module**: D0 (override entity — M1-S-074/S-075)

### M4-S-071 · `kind: correction` above device seconds on `PUT` — BR-16 says every human grant of hours is a reasoned override under a ceiling
- **Rules**: M4-R-F6, M4-R-T3
- **Preconditions**: P1's record `device 28800`; session `qa.sitemgr`
- **Fixture**: `PUT {kind: 'correction', to_seconds: 46800 (+5 h), reason_code_id, note: null, expected_version}`
- **Actions**: `PUT`; read the trace
- **Expected UI**: per FR-ATT-14/BR-16 the write is refused above the ceiling (or re-keyed as a discretion) — the PM's «0.5–1h» ceiling is the only source of a bound
- **Expected calculation**: `excess 18000 > 3600` → 422 unless an approved override
- **Expected API**: 422 `DiscretionCeilingExceeded` (or a 422 naming the kind)
- **Expected DB**: no adjustment
- **Oracle**: none — spec-derived (req L162: «discretion — a reasoned override under BR-16 with a configurable ceiling»; PD-270 derives the kind per pasted cell «anything above device seconds is a discretion»)
- **Predicted at baseline**: `200`, one `correction` row `+18000` with a reason code and no note, no ceiling, no override, `payable 46800` — the ceiling branch runs only for `kind === 'discretion'` and the caller picks the kind (`QA-134`)
- **Variants**: `kind: 'repair'` the same
- **Cross-module**: D6 (an unbounded hours grant prices)

### M4-S-072 · PD-250: a discretion's `from_seconds` is the POST-ROUNDING running base — on a device value that is NOT a multiple of 900
- **Rules**: M4-R-F5, M4-R-T1
- **Preconditions**: `FX-SYS` with explicit `nearest_quarter/per_day`; P1's record `device 28620` (7h57m → 28,800)
- **Fixture**: `PUT {discretion, to 30600 (+30 min over rounded), reason, note}`
- **Actions**: `PUT`; read the adjustment row and the trace
- **Expected UI**: T-8: from 8.0 → to 8.5
- **Expected calculation**: `from_seconds = 28800` (the rounded base), NOT 28,620; `payable = 28800 − 28800 + 30600 = 30600`; the pre-fix bug would fold `28800 − 28620 + 30600 = 30780` (+180 s over-pay)
- **Expected API**: —
- **Expected DB**: `attendance_adjustment.from_seconds = 28800`
- **Oracle**: none — spec-derived (PD-250; «invisible in every fixture because all fixtures rounded cleanly»)
- **Variants**: a SECOND discretion → `from` = the previous row's `running_seconds` (30,600)
- **Cross-module**: —

### M4-S-073 · A from-to correction UPDATEs the manual pair in place, writes NO adjustment row and NO corner mark; a repeated from-to correction on one person-day collides with `punch_pair_one_manual_per_person_start`
- **Rules**: M4-R-F6, M4-R-P4
- **Preconditions**: S-089's manual record `08:00 → 16:00`
- **Fixture**: `PUT {kind: correction, in_at: '08:10', out_at: '16:00', reason}` twice with different clocks
- **Actions**: read the pair, adjustments, the grid cell
- **Expected UI**: T-1 cell hours change; per spec §2.8 «the corner mark renders when any adjustment of kind ≠ grace exists» — a correction is such a kind, so the mark is EXPECTED
- **Expected calculation**: the default exact policy leaves the recomputed `device_seconds` and `payable_seconds` at 28,200; no quarter-hour policy is configured in this scenario.
- **Expected API**: first `200 {adjustment: null}`
- **Expected DB**: the SAME `punch_pair` row updated (manual, `in_event_id NULL`)
- **Oracle**: none — spec-derived
- **Predicted at baseline**: no adjustment row, no corner mark (PD-257 deferred); the second correction may collide with the partial unique on `(person, in_at)` and orphan the previous pair (CF-44) — record the code
- **Variants**: a from-to correction over a DEVICE-paired record → a NEW manual pair is inserted beside the device pair; `Σ pairs` then DOUBLES the day (PD-256's named residual) — assert and record
- **Cross-module**: —

### M4-S-074 · The out-of-roster gate withholds the WHOLE day: `payable 0`, `withheld_seconds = base` on the trace; acceptance releases it; a negative fold under the gate is still refused
- **Rules**: M4-R-F8, M4-R-G3, M4-R-S1
- **Preconditions**: `FX-DEPT` P1; a Friday (rest)
- **Fixture**: a manual from-to `08:00 → 14:00` on the Friday (6 h)
- **Actions**: read the trace; `POST /attendance/{id}/accept-out-of-roster` as `qa.sup`; read again
- **Expected UI**: T-2: the row violet with «يحتاج قبول المشرف»; T-1 cell violet; after acceptance the hours count
- **Expected calculation**: before: `out_of_roster true`, `payable 0`, `withheld_seconds 21600`; after: `payable 21600`, `withheld 0`
- **Expected API**: accept `200`; the acceptance's classification run (M5-S-010)
- **Expected DB**: `out_of_roster_accepted_by/at` set together (`acceptance_complete`)
- **Oracle**: none — meeting-derived (v3 ثالثاً 6: «الدوام خارج الروستر لا يُحتسب تلقائياً»)
- **Variants**: (a) a record on an UNASSIGNED day (no pattern at all) → also `out_of_roster` (rest, PH or unassigned — PRD §3.2.4); (b) a WORKED public holiday → `out_of_roster true` and withheld until accepted — is that the customer's intent for a rostered PH worker? (record; PD-314's tint debt sits beside it)
- **Cross-module**: D5 (seam 1 — the classified row carries 0 until acceptance, `QA-126`)

### M4-S-075 · `first_day_back_allowance_enabled` — FR-ATT-14's first-day-back allowance with its own reason code — has no consumer
- **Rules**: M4-R-F11, M4-R-T14
- **Preconditions**: a fork with `grace_policy.first_day_back_allowance_enabled = true`; a person returning from leave (no leave table in phase 3 — a person with a gap of days)
- **Fixture**: the first record after the gap
- **Actions**: recompute; read the trace and adjustments; `grep -rn first_day_back api/src`
- **Expected UI**: per FR-ATT-14 a first-day-back allowance is representable as its own reason code and applied by rule
- **Expected calculation**: n/a — no source states the allowance's SIZE
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (req L162)
- **Predicted at baseline**: zero readers outside the template/seed — the flag changes nothing (`QA-136`); the allowance exists only as an ordinary `discretion`
- **Variants**: —
- **Cross-module**: D6 (leave is M6's)

### M4-S-076 · The Asia/Amman boundary: a from-to `23:30 → 07:30` on 2026-08-10 is entry day 10 August (8 h), instants `2026-08-10T23:30:00+03:00 → 2026-08-11T07:30:00+03:00`; the same clocks on a DST-reinstated Jordan would differ between the hard-coded `+03:00` and IANA
- **Rules**: M4-R-G5, M4-R-Q7, M4-R-T12
- **Preconditions**: `FX-DEPT` P3; `BUSINESS_TIMEZONE = Asia/Amman`
- **Fixture**: `POST /attendance/manual {contract, 2026-08-10, in_at '23:30', out_at '07:30'}`
- **Actions**: read `manual_in_at/out_at`, the pair's `entry_date`, `crosses_midnight`; then (thought experiment / env probe) set `BUSINESS_TIMEZONE` to a DST zone and repeat
- **Expected UI**: T-1: 10 August `"8"` with the crossing marker; 11 August blank
- **Expected calculation**: 28,800 s; entry day 10 Aug (BR-5)
- **Expected API**: instants ISO with `+03:00`
- **Expected DB**: `entry_date 2026-08-10`
- **Oracle**: none — spec-derived (Jordan has had no DST since 2022 — `QA-94`)
- **Variants**: `ammanInstant` composes `+0${AMMAN_OFFSET_HOURS}:00` by hand (`offline-capture.ts` L175–177) while `toBusinessDate` reads IANA — they agree only while Jordan has no DST (CF-44; M5's `QA-94` update)
- **Cross-module**: DX

### M4-S-077 · Optimistic concurrency: `PUT` with a stale `expected_version` → 409 `AttendanceRecordVersionConflict {expected, current}`; a `to_seconds` adjustment does NOT bump `version`; a from-to correction DOES
- **Rules**: M4-R-F9
- **Preconditions**: P1's manual record (`version 1`)
- **Fixture**: `PUT {discretion, to_seconds …, expected_version 1}` twice
- **Actions**: read `version` after each; then a from-to correction with `expected_version 1`
- **Expected UI**: T-1 F2 on a stale cell: «أعد تحميل الشبكة»
- **Expected calculation**: after the first `to_seconds` PUT `version` stays 1 (PD-260) → the second `to_seconds` PUT with `expected_version 1` SUCCEEDS (no conflict — two discretions stack); the from-to correction moves `manual_in_at` → `version 2`
- **Expected API**: the third call with `expected_version 1` after a from-to change → 409
- **Expected DB**: `updated_at` moves with the version
- **Oracle**: none — spec-derived (PD-111, PD-156, PD-251)
- **Variants**: a `version: null` cell in the grid (a record the trigger never touched?) → the F2 editor refuses
- **Cross-module**: the offline conflict rule reads the same version (S-146)

### M4-S-078 · Effective-dated rules: a `rounding` change activated mid-month applies to records recomputed after activation, and a record dated before the successor's `effective_from` still resolves the predecessor's window (PD-351)
- **Rules**: M4-R-F2, M4-R-F12, M4-R-C1
- **Preconditions**: M1's activation path; explicitly configure the predecessor `nearest_quarter/per_day`, then activate a successor set (`nearest_hour/per_day`) on `FX-CLOCK`'s today (activation is `effective_from = today()` — `QA-83`)
- **Fixture**: two records: dated before today, dated today
- **Actions**: recompute both; read `rule_set_version_id` on the traces
- **Expected UI**: T-8 traces name two different rule-set versions
- **Expected calculation**: the earlier record uses the explicitly configured quarter rule in the predecessor's closed window; today's record uses the successor's hour rule.
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-351's window law; AD-2 «May 2026 recomputed in 2027 uses May's rules»)
- **Variants**: a record dated BEFORE the first system set's `effective_from` → `NoRuleResolves` → the no-op trace (S-062), never a 500 (contrast M5's pre-window classification 500, `QA-80`)
- **Cross-module**: D0 (M1-S-013 dated activation)

## G. Suggested fill, out-of-roster acceptance, manual entry, paste, source flags

### M4-S-079 · Suggested fill is the contract's OWN roster hours: a 12 h worker is suggested 12, an 8 h one 8, a rest/PH/uncovered day nothing; `POST /attendance/suggest` writes nothing and answers 200 with `total_row_count`
- **Rules**: M4-R-G1, M4-R-S8, M4-R-Q5
- **Preconditions**: `FX-DEPT` (P1 8 h, P3 12 h); a department with both; session `qa.sup`
- **Fixture**: a work day, a Friday, an uncovered day, a PH (seeded `HOLIDAYS_2026`, e.g. 2026-08-26 المولد)
- **Actions**: `POST /attendance/suggest?department=&date=` × 4; count writes (`attendance_record` unchanged)
- **Expected UI**: T-2 pre-loads `12` and `8`; the rest rows show «—» with `kind جمعة`; T-1 `Ctrl+D` fills the value down
- **Expected calculation**: `suggested_seconds 43200` / `28800` / `null` / `null`; `kind` `عمل`/`جمعة`/`خارج الروستر`/`عطلة رسمية`; `pattern_code` from the walk
- **Expected API**: `200 {rows, totals, total_row_count}`; `record_id` on rows that already hold a record
- **Expected DB**: no write (a POST that writes nothing — CF-39)
- **Oracle**: **T1** — Phosphate B1 12 h vs Cementra 8 h (`grid:*`); the walk itself is M3-S-140's
- **Variants**: a transition day (6 h + 6 h override) → suggests the OVERRIDE's hours first (M3's precedence)
- **Cross-module**: D3

### M4-S-080 · Accepting a suggestion writes `مقترح` ONLY when the server judges it fresh; a stale or offline acceptance is `يدوي`; `آلي` is never written by a human path; `مرحّل` has no writer
- **Rules**: M4-R-G2, M4-R-O2
- **Preconditions**: `FX-DEPT` P3; `FX-TAB` for the offline half
- **Fixture**: online `POST /attendance/manual {contract, date, seconds: 43200, accepted_suggestion: true, suggested_seconds: 43200}`; offline the same command against a slice older than 7 days
- **Actions**: read `source_flag` for both; `grep -rn "'مرحّل'" api/src` (expect no writer)
- **Expected UI**: T-1 dotted underline (مقترح) for the fresh one, dashed (يدوي) for the stale one
- **Expected calculation**: `!staleReference && accepted_suggestion ? 'مقترح' : 'يدوي'`
- **Expected API**: `201` each; `times_unknown true` (a `seconds` body)
- **Expected DB**: no record with `آلي` from any manual/offline path
- **Oracle**: none — spec-derived (FR-ATT-11 is the customer's own request; the freshness rule is runbook 02 §6's reading of spec §2.15)
- **Variants**: `accepted_suggestion: true` with `suggested_seconds` ≠ the server's walk → stored `مقترح` anyway? (the flag is the client's claim; re-validation applies only to STALE captures — PD-182) — record
- **Cross-module**: D8/D10 (`مرحّل` — the carry-forward writer belongs to no phase yet)

### M4-S-081 · Paste above device seconds is a `discretion` — ceiling-checked, note mandatory (PD-270); below or from-to is a `correction`; a numeric cell on a blank day creates a `times_unknown` record; `'0'` creates a recorded zero; blank is `same`
- **Rules**: M4-R-G9, M4-R-G10, M4-R-T3
- **Preconditions**: `FX-DEPT` in T-1 order; a signed sheet on one day (locked); session `qa.sitemgr` (both codes)
- **Fixture**: a 3 × 5 block anchored at P1 day 1: `['9.5', '', '0', '06:00-18:00', 'abc']` on row 1 (P1 has device 8 h on day 1), row 2 P2-صباحي on a locked day, row 3 P3 a blank day `'12'`
- **Actions**: `POST /attendance/paste` → read the diff; `POST …/apply {expected_change_count, reason_code_id, note: null}` → expect 422; then with a note → 200
- **Expected UI**: the diff dialog lists `تغيير`/`مطابق`/`تعارض — مقفل`/`قيمة غير صالحة` with person, job number and contract per row, `expires_at`, the distinct-contract count
- **Expected calculation**: row 1: day 1 `change` (9.5 h > device 8 h → discretion), day 2 `same` (blank), day 3 `change` → a recorded zero, day 4 `change` (from-to 12 h → correction), day 5 `invalid`; row 2 `locked_conflict`; row 3 day 1 `change` → CREATE a `times_unknown` record of 43,200
- **Expected API**: first call writes NOTHING (assert row counts before/after); apply without a note → 422 naming the discretion cells; with a note → 200 `{applied rows with before/after read back}`; a second apply of the same `diff_id` → 404 (spent)
- **Expected DB**: the discretion row has `override_id null` and the ceiling was checked (9.5 − 8 = 1.5 h > 1.0 h → actually 422 `DiscretionCeilingExceeded` unless an override — adjust the fixture to 8.75 h for the happy path and keep 9.5 as the ceiling variant)
- **Oracle**: none — spec-derived (the customer's supervisor sheets are numeric totals — CF-31)
- **Predicted at baseline**: the API half behaves as expected; from T-1 the above-device apply is unreachable — the dialog posts `note: null` (`T01MonthlyGrid.tsx` L1026) and the server answers 422 «need a note under BR-16» — KNOWN RED (blocker 4, `QA-23`)
- **Variants**: (a) `expected_change_count` off by one → 409 `PreviewStale`? (no — that is a re-read: S-083) — a wrong count is 409 by contract; (b) the T-1 dialog itself sends `note: null` (`T01MonthlyGrid.tsx` L1026) → the above-device apply is impossible from the UI — KNOWN RED (blocker 4, `QA-23`)
- **Cross-module**: D6 (every pasted hour prices)

### M4-S-082 · Paste matches by POSITION against the RENDERED order (honouring `exceptions_only`); a block taller than the department counts `out_of_range_cell_count` and is not a 409; the diff expires after 15 min
- **Rules**: M4-R-G9
- **Preconditions**: a 3-contract department; `exceptions_only=true` renders 1 row
- **Fixture**: a 5 × 2 block anchored at row 1
- **Actions**: paste with and without `exceptions_only`; wait 15 min (or advance the fake clock); apply
- **Expected UI**: the dialog states how many cells fell outside
- **Expected calculation**: without: 3 rows matched + 4 out-of-range cells; with `exceptions_only`: 1 row + 8; `total_row_count = matched + out_of_range`
- **Expected API**: `200` both; apply after expiry → 404
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-264/PD-265)
- **Variants**: an anchor day that pushes the block past day 31 → out-of-range cells, never a wrap
- **Cross-module**: —

### M4-S-083 · Apply re-reads every targeted cell inside the transaction: a cell edited between preview and apply → 409 `PreviewStale`; the apply requires BOTH permission codes for a mixed diff, checked before any write
- **Rules**: M4-R-G10, M4-R-T10, M4-R-Q1
- **Preconditions**: S-081's diff pending; a second session adjusts one targeted record meanwhile; session `qa.sup` (holds `manage`, lacks `adjustment.create`)
- **Fixture**: —
- **Actions**: apply as `qa.sup` on a diff containing an adjustment row → 403 before any write; apply as `qa.sitemgr` after the concurrent edit → 409
- **Expected UI**: the dialog disables apply after a 409/404
- **Expected calculation**: n/a
- **Expected API**: 403 / 409 `PreviewStale`; zero rows written in both
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-266/PD-267)
- **Variants**: a diff of CREATES only (blank days) needs `manage` alone → `qa.sup` succeeds
- **Cross-module**: —

### M4-S-084 · A pasted from-to cell composes through the ONE `composeFromTo`: `18:00-06:00` is a 12 h night on the entry day; `06:00-06:00` is exactly 24 h (accepted); a > 24 h shape cannot be expressed
- **Rules**: M4-R-G9, M4-R-G5
- **Preconditions**: `FX-DEPT` P3
- **Fixture**: cells `18:00-06:00`, `06:00-06:00`, `25:00-06:00`
- **Actions**: paste; read the diff's `parsed_in_at/out_at` and `after`
- **Expected UI**: —
- **Expected calculation**: 43,200 s / 86,400 s / `invalid`
- **Expected API**: —
- **Expected DB**: after apply: the 24 h record exists (`MANUAL_ENTRY_MAX_SECONDS` is `≤`)
- **Oracle**: none — spec-derived (`QA-148` for the equal-clock case)
- **Variants**: —
- **Cross-module**: —

### M4-S-085 · `Ctrl+D` fills the suggested value down through `POST /suggest` and PD-140's manual entries; the toast counts skipped rows — against the seed, no blank suggested cell exists (gate walk item 4)
- **Rules**: M4-R-G1, M4-R-O3
- **Preconditions**: `FX-DEPT` with three blank work days; T-1 open as `qa.sup`
- **Fixture**: —
- **Actions**: select a column, `Ctrl+D`; observe the POSTs
- **Expected UI**: three cells filled with `مقترح` dotted underlines; the toast «تخطّي N» over rows without a suggestion
- **Expected calculation**: one `POST /attendance/manual {seconds, accepted_suggestion: true}` per blank cell; rows already holding a record skipped
- **Expected API**: `201` × 3
- **Expected DB**: three `times_unknown` records
- **Oracle**: none — spec-derived
- **Predicted at baseline**: on the DEV SEED the action cannot be exercised — no blank suggested cell exists and INV-10 grants no DELETE to manufacture one (gate walk item 4, blocker 5, `QA-23`); on `FX-DEPT` it works as expected
- **Variants**: on the DEV SEED the action is unexercisable (no blank suggested cell; INV-10 grants no DELETE to make one) — KNOWN (blocker 5); the toast's «تخطّي» counts rows walked, not `SuggestResponse.totals` (CF-50)
- **Cross-module**: —

### M4-S-086 · Out-of-roster acceptance semantics: a non-out-of-roster record → 409 `NotOutOfRoster`; a re-accept by the SAME actor → 200 no-op (no audit); by a DIFFERENT actor → 409 naming the standing approver
- **Rules**: M4-R-G3
- **Preconditions**: S-074's accepted record; a work-day record; sessions `qa.sup`, `qa.sitemgr`
- **Fixture**: —
- **Actions**: three `POST …/accept-out-of-roster`
- **Expected UI**: T-2 hides the accept control on a work day
- **Expected calculation**: n/a
- **Expected API**: 409 / 200 (no write, `audit_event` count unchanged) / 409 with `details.accepted_by`
- **Expected DB**: `accepted_by` unchanged
- **Oracle**: none — spec-derived (PD-252)
- **Variants**: `qa.hr` (no `manage`) → 403
- **Cross-module**: —

### M4-S-087 · `out_of_roster` follows the roster without a manual refresh: `POST /holidays` for the record's day flips it true through the drain hook; removing the holiday flips it back
- **Rules**: M4-R-G4, M4-R-S8
- **Preconditions**: `FX-DEPT` P1 with a work-day record; session `qa.pm` for the holiday routes (M3)
- **Fixture**: `POST /holidays {2026-08-12}` then archive it
- **Actions**: read `out_of_roster` and `payable_seconds` after each
- **Expected UI**: T-1 cell turns violet and its hours withhold (payable 0) until accepted; after the archive, back to `عمل`
- **Expected calculation**: the trigger + the attendance consumer's drain, inside the holiday route's own transaction (PD-335) — no cron
- **Expected API**: —
- **Expected DB**: `rostering_refresh_consumption` rows for BOTH consumers at the holiday's generation
- **Oracle**: none — spec-derived (`refresh-queue-redirty-after-drain` case 3)
- **Variants**: a FIXTURE-written holiday (no route) drains nothing — the flag stays stale until a hand drain (the pinned pre-fix truth)
- **Cross-module**: D3 (M3-S-142: no event, a hook registry)

### M4-S-088 · Manual from-to (the customer's correction): `POST /attendance/manual {contract, entry_date, in_at '18:00', out_at '06:00'}` → 201, a manual pair crossing midnight on the in-day, exact seconds, `يدوي`; both clocks or neither (a half entry 422)
- **Rules**: M4-R-G5, M4-R-P4
- **Preconditions**: `FX-DEPT` P3; session `qa.sup`
- **Fixture**: the body; then `{in_at only}`; then `{seconds AND in_at/out_at}`
- **Actions**: three POSTs
- **Expected UI**: T-1 F2 from-to mode; the cell `"12"` with the crossing marker
- **Expected calculation**: 43,200 s; `manual_in_at 2026-08-10T18:00+03:00`, `manual_out_at 2026-08-11T06:00+03:00`; `entry_date 2026-08-10`
- **Expected API**: 201 / 422 («a from-to entry needs both in_at and out_at — PD-12 has no half-entry») / 422 (both shapes)
- **Expected DB**: `punch_pair (manual, NULL events, in_at, out_at, duration 43200)`; `attendance_record_manual_pair` CHECK satisfied
- **Oracle**: none — meeting-derived (third meeting §2.1: «لأ، هو من دخول إلى خروج، زي البايوتايم»)
- **Variants**: `reason_code_id`/`note` on the manual entry — stored on… (the manual path accepts and writes neither offline, CF-44; online? record)
- **Cross-module**: D5 (the instants feed the midnight split)

### M4-S-089 · An existing record on the key makes a second `POST /attendance/manual` 409 `AttendanceRecordExists` for ANY body shape; the race arm re-raises `23505` as the same code; the only path is `PUT`
- **Rules**: M4-R-G7
- **Preconditions**: S-088's record
- **Fixture**: the same key with a `seconds` body; two concurrent POSTs on a fresh key
- **Actions**: POST; the concurrent pair
- **Expected UI**: T-1 F2 on an existing cell opens the ADJUSTMENT form, never a second entry
- **Expected calculation**: n/a
- **Expected API**: 409 with `AttendanceRecordExistsDetails {attendance_record_id, version}`; the concurrent loser also 409 (never a bare 500)
- **Expected DB**: one record
- **Oracle**: none — spec-derived (PD-208, PD-263)
- **Variants**: —
- **Cross-module**: —

### M4-S-090 · Totals-only entry is a property of the RECORD: a `seconds` body → `times_unknown true`, no pair, `manual_in_at/out_at NULL`; the concurrency check for that person-day reports `degraded_to_day_sum`
- **Rules**: M4-R-G6, M4-R-H3
- **Preconditions**: `FX-DEPT` P2 (two contracts)
- **Fixture**: `POST /attendance/manual {صباحي, day, seconds 28800}` and `{مسائي, day, in_at 14:00, out_at 22:00}`
- **Actions**: read both records; `GET /attendance/person-month?person=P2&period=`
- **Expected UI**: T-4 says «فحص مجموع اليوم» (day-sum mode) for that day; T-9 prints «بلا أوقات»
- **Expected calculation**: `degraded_to_day_sum true` (ANY contributing record lacks instants — PD-198)
- **Expected API**: —
- **Expected DB**: `times_unknown_has_no_times` CHECK holds; there is NO site-level totals mode anywhere (`grep site_profile … totals`)
- **Oracle**: **T1** — Cementra's grids are totals-only (X5); the RECORD-level model is PD-126's
- **Variants**: a `seconds` body > 86,400 → 422
- **Cross-module**: D5 (a `times_unknown` record cannot be midnight-split — M5-S-… `times_unknown`)

### M4-S-091 · `POST /attendance/manual` with a foreign or unknown `contract_id` → 404 (`notFoundOn404`), not 422; nothing written
- **Rules**: M4-R-G8, M4-R-Q3
- **Preconditions**: `FX-LE2`
- **Fixture**: LE-2's contract id from an LE-1 session; a random ulid
- **Actions**: two POSTs
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: 404 envelope, same message for both
- **Expected DB**: no record
- **Oracle**: none — spec-derived (PD-261)
- **Variants**: —
- **Cross-module**: DX

### M4-S-092 · Offline capture fields: `captured_at` (device) and `synced_at` (server) both stored; online writes bind ONE instant to both; `captured_offline`, `reference_slice_id`, `stale_reference` set on the offline arm only
- **Rules**: M4-R-G11
- **Preconditions**: `FX-TAB` (with `issued_to` planted); S-088 online
- **Fixture**: one online manual entry, one replayed `manual_entry`
- **Actions**: read the two records' columns
- **Expected UI**: T-6 «الإصلاحات» shows the capture and sync instants
- **Expected calculation**: online `captured_at = synced_at`; offline `captured_at < synced_at`, `captured_offline true`
- **Expected API**: —
- **Expected DB**: `attendance_record_offline_has_capture` CHECK
- **Oracle**: none — spec-derived (PRD §7.2 «carry both the local capture time and the sync time»)
- **Variants**: —
- **Cross-module**: —

### M4-S-093 · The six/five entry methods each leave the right `source_flag`: device import `آلي`; T-1/T-2/T-3/T-10 manual `يدوي`; a fresh accepted suggestion `مقترح`; a paste-created cell `يدوي` (a numeric total is a manual entry); a repaired pair `آلي` (the record is machine-derived)
- **Rules**: M4-R-G2, M4-R-A1, M4-R-O2
- **Preconditions**: all of the above paths
- **Fixture**: one write per path
- **Actions**: read `source_flag` per record
- **Expected UI**: T-1 underlines: solid / dashed / dotted per cell
- **Expected calculation**: as the title; `مرحّل` never
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (v1.0 ATT-002 «هذا الفلاج بيهمني أنا»; the method count drifted 6→5→6 — `QA-41`)
- **Variants**: a paste that ADJUSTS an existing `آلي` record keeps `آلي` and adds the corner mark (source ≠ adjustment)
- **Cross-module**: —

### M4-S-094 · T-2's sign button is DISABLED until the day's sheet row is known — no queued intent; a confirm while the list is in flight does nothing; after the row lands the POST is sent once
- **Rules**: M4-R-O6, M4-R-L2
- **Preconditions**: T-2 open as `qa.sup` with a slow `GET /daily-sheets?department=&date=` (network throttle)
- **Fixture**: —
- **Actions**: tap sign during the load; observe; tap after
- **Expected UI**: «جارٍ تحميل كشف اليوم…» then «لا كشف لهذا اليوم بعد» or the live button; one POST total
- **Expected calculation**: n/a
- **Expected API**: exactly one `POST /daily-sheets/{id}/sign`
- **Expected DB**: one signature
- **Oracle**: none — spec-derived (PD-291; CF-51 closed)
- **Variants**: the row editor's write failure goes to a 2.6 s toast while other errors are callouts (T15 note) — record as a UI inconsistency
- **Cross-module**: —

## H. Alerts on the person's day and geographic implausibility

### M4-S-095 · Two contracts 8 h + 9 h on one day → `over_16h_person_day` (normal, `blocks_close false`); 12 h + 13 h → BOTH kinds, each once; no row-level alert on either 8 h row
- **Rules**: M4-R-H1, M4-R-I2
- **Preconditions**: `FX-DEPT` P2; `FX-SYS` with rounding set to `exact_minutes` for this world (so the margins survive — see S-097 for the shipped default)
- **Fixture**: from-to records `06:00–14:00` + `14:00–23:00` (61,200 s) on day 1; `06:00–18:00` + `18:00–07:00` (90,000 s) on day 2
- **Actions**: read the queue; `GET /attendance/person-month`
- **Expected UI**: T-4: day 1 alert line «> 16 س»; day 2 both lines; T-1 group header: PRD says the alerts surface there (S-166)
- **Expected calculation**: day 1 total 61,200 > 57,600 → one item; day 2 90,000 > 86,400 → two items (independent, PD-165), the 24 h one `critical`
- **Expected API**: subject `{person_id, entry_date}`; evidence `{total_payable_seconds, threshold_seconds, degraded_to_day_sum false, contributions[2]}`; `review_queue_item_id` non-null on a second call
- **Expected DB**: `blocks_close = false` on both kinds
- **Oracle**: none — spec-derived (the gate's synthetic cases); **T1** for the shape — عتويل's 16 h days «never trip a row-level alert because no single row exceeds 8» (req FR-ATT-9)
- **Variants**: 16 h exactly (57,600) → no alert (strict `>`); 24 h exactly → the 16 h alert only
- **Cross-module**: D5 (M5's person-day pass re-evaluates — seam 3, S-215)

### M4-S-096 · A `rejected` record COUNTS toward the person-day sum (owner-confirmed, PD-276); a withheld out-of-roster record contributes 0
- **Rules**: M4-R-H1, M4-R-H2, M4-R-F8
- **Preconditions**: a person with a 10 h `rejected` record and a 7 h `captured` record on day 1 (owner SQL for the status); day 2: 8 h work + an unaccepted 9 h out-of-roster record
- **Fixture**: —
- **Actions**: run the alert (via an import touching the person-day, or the service); read items
- **Expected UI**: T-4 day 1 alert; day 2 none
- **Expected calculation**: day 1 61,200 → alert; day 2 28,800 + 0 → none — a physical 17 h day invisible to the alert while unaccepted
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: spec-derived (PD-619); this policy is opt-in, not the default (PD-697)
- **Variants**: after acceptance day 2 → 61,200 → the alert opens (M5-S-074's variant)
- **Cross-module**: D5

### M4-S-097 · The corpus's three over-24h person-days (86,460 / 86,580 / 86,460 s) through the exact-seconds default — FR-ATT-9's hard flag
- **Rules**: M4-R-H2, M4-R-F2, M4-R-R6
- **Preconditions**: `FX-SYS` with the OD-6 no-rounding default; `FX-JULY` ids 49 and 50 mapped, a 12 h pattern
- **Fixture**: their July punches
- **Actions**: `POST /imports`; `GET /review-queue?kind=over_24h_person_day`; read the three days' `payable_seconds`
- **Expected UI**: T-7: three critical items (29 Jul ×2, 4 Jul); T-4 shows the flag
- **Expected calculation**: per FR-ATT-9 («nothing catches physically impossible entries») and the T1 seconds, three `over_24h_person_day` items at the exact margins 60/180/60 s
- **Expected API**: three items, `severity critical`
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** (PD-136's three days; `c5` now runs their seconds through `PayableService`)
- **Predicted at baseline (now resolved)**: the old universal `nearest_quarter/per_day` default rounded these rows to 86,400 s and suppressed the >24 h alert (QA-137). OD-6 / PD-697 make exact payable seconds the default.
- **Expected production result**: payable values remain 86,460 / 86,580 / 86,460 seconds and all three >24 h items are raised. An explicitly configured quarter-hour mode can move those values; that is a separate policy.
- **Variants**: explicit `nearest_quarter/per_day` rounds the corpus margins to 86,400, 86,400, 86,400, so none crosses 24 h; exact mode raises all three.
- **Cross-module**: D5/D6 (the compliance figure a labour inspector asks for — FR-EMP-16)

### M4-S-098 · Concurrency degrades honestly: same-instant overlap across two timed contracts → `attribution_ambiguous`; a totals-only contributor → `degraded_to_day_sum true` and the UI says so
- **Rules**: M4-R-H3, M4-R-E1
- **Preconditions**: `FX-DEPT` P2
- **Fixture**: day 1: two timed records `06:00–14:00` and `13:00–21:00` (1 h overlap); day 2: one timed + one `times_unknown`
- **Actions**: read items and T-4
- **Expected UI**: T-4 day 1 «تداخل زمني»; day 2 «فحص مجموع اليوم»
- **Expected calculation**: day 1 → the overlap is flagged (PRD §5.4.5's three-way check: same-instant overlap) — as `attribution_ambiguous` per spec §2.9; day 2 → degraded, the sum check only
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1-negative** — Cementra's multi-contract men are totals-only (req §7-2 «currently unenforceable on the only population it targets»)
- **Variants**: M5's `overlapping-timed-records.json` (06–14 + 13–21 on 07-14) is the classification-side twin — assert the D4 item and the D5 `time_overlap` agree
- **Cross-module**: D5 (M5-S-069 concurrency kinds)

### M4-S-099 · Geographic implausibility: JPMC then Attarat 41 min apart at a 184 min floor → one item with both records in evidence; Qatrana adjacency inside the minimum → none; a site without geo → `not_evaluated`; one record → `insufficient_records`
- **Rules**: M4-R-H4, M4-R-H5
- **Preconditions**: `FX-EST` matrix; `FX-DEPT` P1 with contracts at two sites (owner SQL) or two persons? — ONE person, two records at two sites on one day
- **Fixture**: day 1: JPMC `06:00 in`, Attarat `06:41 in`; day 2: two sites 10 km apart (Cementra↔Shutdown, floor ≤ 15) 30 min apart; day 3: a site with `geo_lat NULL`
- **Actions**: import; read items and `geographic()`'s outcome shape
- **Expected UI**: T-7 «استحالة جغرافية» with the two records side by side; A-20 shows the pair's minutes
- **Expected calculation**: day 1 `observed 2460 s < required 11040` → implausible; day 2 plausible; day 3 `not_evaluated/no_geo`
- **Expected API**: item subject = the LATER record's earliest in-punch; `blocks_close false`; never an automatic rejection
- **Expected DB**: —
- **Oracle**: none — spec-derived (no corpus person punches at two sites; the 148-minute figure is the spec's own fixture, not a road fact — gate §2a L106)
- **Variants**: two MANUAL (pair-less) records with an implausible verdict → a batch `ImportWarning geographic_implausibility_unsubjected`, status `completed_with_warnings`, no item (PD-334 amended)
- **Cross-module**: D1 (site coordinates — A-2)

### M4-S-100 · The separation is measured in-to-in: a 12 h shift at JPMC (06:00–18:00) followed by an 18:30 IN at Attarat (184 min by road) — physically impossible, 12.5 h apart in-to-in
- **Rules**: M4-R-H4
- **Preconditions**: S-099's world
- **Fixture**: JPMC `06:00 in / 18:00 out`; Attarat `18:30 in / 22:00 out`, same person, same day
- **Actions**: import; read items
- **Expected UI**: per PRD §5.3.5 («a pair whose separation is shorter than the minimum travel time») an item — the man cannot leave JPMC at 18:00 and be at Attarat at 18:30
- **Expected calculation**: out-to-in 30 min < 184 min → implausible
- **Expected API**: one `geographic_implausibility`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PRD's «separation» is undefined; spec §2.9 chose `in_at`)
- **Predicted at baseline**: NO item — `observedSeconds = later.in_at − earlier.in_at = 45,000 s > 11,040` (`alerts.service.ts` L343) — `QA-140`
- **Variants**: the reverse (a short first shift) is caught — the detector is asymmetric in shift length
- **Cross-module**: —

### M4-S-101 · One verdict per call: a day with two disjoint implausible hops raises ONE item (the first); `same_site` pairs are skipped in favour of the first evaluable pair
- **Rules**: M4-R-H4
- **Preconditions**: three records at A, B, C in `in_at` order with A→B and B→C both implausible; another day A, A, B
- **Fixture**: —
- **Actions**: import
- **Expected UI**: —
- **Expected calculation**: day 1: one item (A→B); day 2: the A→B hop evaluated (the A→A `same_site` skipped)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-236; T24d debt «a day with two disjoint implausible hops raises one item»)
- **Variants**: —
- **Cross-module**: —

### M4-S-102 · The travel matrix: computed from `site.geo` as haversine × 1.35 ÷ 65 (Shidiya↔Sahab 270; Attarat↔Sahab 99; JPMC↔ATR 184), ordered pair only, symmetric on read, `PUT` writes `edited`, `GET` lists rows whose BOTH sites are in scope, no DELETE
- **Rules**: M4-R-H5, M4-R-P7
- **Preconditions**: `FX-EST`; session `qa.pm` (`travel_matrix.manage`)
- **Fixture**: `PUT /travel-matrix [{site_a: ATR, site_b: JPMC, minimum_minutes: 200}]` with `preview: true` then `false`
- **Actions**: `GET /travel-matrix`; `?site=JPMC`; attempt to remove a pair
- **Expected UI**: A-20's mirrored cell updates; `source edited`
- **Expected calculation**: 28 seeded rows (C(8,2)); the pair readable as (JPMC, ATR) and (ATR, JPMC); `pairs_possible` over LIVE sites
- **Expected API**: `200`; a pair with a foreign site → 404 (never 422); `source` in the body → 422 (strictObject)
- **Expected DB**: `site_a_id < site_b_id`; the row never deleted (0 ≠ «not evaluated»)
- **Oracle**: none — computed (the `0304` COMMENT's ÷70 formula gives 186, not 270 — CF-43 documentation debt)
- **Variants**: the seeded estate's 17 devices vs `estate.ts:174`'s «ten» — a prose drift, not a fact
- **Cross-module**: D1

### M4-S-103 · Person-day alerts are raised through `raiseQueueItems` with the entity's SLA, once per subject, and re-raised idempotently; `AlertsService.personDay` never calls `PayableService`
- **Rules**: M4-R-H1, M4-R-I3
- **Preconditions**: S-095 day 1
- **Fixture**: —
- **Actions**: run the pipeline twice (rerun); count items
- **Expected UI**: one item
- **Expected calculation**: n/a
- **Expected API**: `review_queue_item_id` identical on both calls
- **Expected DB**: `due_at`, `escalates_to_role_id`, `queue_sla_rule_id` non-null
- **Oracle**: none — spec-derived (PD-197, PD-199)
- **Variants**: —
- **Cross-module**: —

### M4-S-104 · Station E runs on the production path after station D for every touched person-day — including a person whose OTHER contract's record came from a previous batch
- **Rules**: M4-R-A11, M4-R-H1
- **Preconditions**: P2's صباحي record from batch 1 (8 h); batch 2 brings مسائي's 9 h
- **Fixture**: —
- **Actions**: upload batch 2; read items
- **Expected UI**: T-4 alert after batch 2
- **Expected calculation**: the person-day is re-summed over ALL records (61,200) → the item opens on batch 2 and is bound to batch 2's `import_batch_id`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-334)
- **Variants**: two person-days in one file — both evaluated (review B's case)
- **Cross-module**: —

### M4-S-105 · The `geographic_implausibility` SLA is batch-invariant and resolved once, entity-only (two sites — no single right one)
- **Rules**: M4-R-H4, M4-R-I2
- **Preconditions**: S-099
- **Fixture**: —
- **Actions**: read the item's `queue_sla_rule_id`, `due_at`
- **Expected UI**: —
- **Expected calculation**: `due_at = detected_at + 48 h` from the entity's rule
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-334; PD-122's mirror)
- **Variants**: a site-scoped `queue_sla` for one of the two sites → NOT applied (entity-only)
- **Cross-module**: —

### M4-S-106 · «Present, green and dead»: the seed's `geographicImplausibility()` writes a DIFFERENT evidence shape from the detector's — the seeded T-7 items and a real detection disagree in shape
- **Rules**: M4-R-H4, M4-R-U6
- **Preconditions**: `FX-AUG` (ten seeded items per kind) + one real detection (S-099)
- **Fixture**: —
- **Actions**: `GET /review-queue?kind=geographic_implausibility`; compare `evidence` keys
- **Expected UI**: T-7 renders both without crashing
- **Expected calculation**: n/a
- **Expected API**: per PD-200/PD-334 the shape is `device.ts:693-731`'s
- **Expected DB**: —
- **Oracle**: none — spec-derived (T24d debt: «the seed still writes the OTHER evidence shape»)
- **Variants**: —
- **Cross-module**: —

## I. Review queues — «إجراءات تحت التحقق»

### M4-S-107 · The rail is twenty kinds in `QUEUE_KINDS` order from the list response, scoped by the caller and never by `?kind=`; five are `detector_shipped: false`; the customer's «ستة عشر» is superseded
- **Rules**: M4-R-I1, M4-R-I6, M4-R-O10
- **Preconditions**: `FX-AUG` (ten items per kind); session `qa.sup`
- **Fixture**: —
- **Actions**: `GET /review-queue`; `?kind=unpaired_punch`; open T-7
- **Expected UI**: T-7 KPI «عبر 20 نوع طابور مراجعة»; the rail counts unchanged under `?kind=`
- **Expected calculation**: 20 rail entries; counts over the caller's scope; every SLA number the resolved rule's (never a literal 48)
- **Expected API**: `kinds[]` with `open`, `overdue`, `detector_shipped`, `due_after_hours`, `blocks_close`, `queue_sla_rule_id`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-146; `QA-01` for the number told to the client)
- **Variants**: `asStaffOf(LE-2)` → an all-zero rail
- **Cross-module**: D8 (the client was told sixteen — an owner conversation)

### M4-S-108 · Every item is born with its SLA: `due_at = detected_at + 48 h`, `escalates_to_role_id` = department head, `blocks_close` per kind, `queue_sla_rule_id` stored — from ONE resolved `queue_sla` rule with the kind as a PARAMETER
- **Rules**: M4-R-I2, M4-R-P6
- **Preconditions**: `FX-SYS`; a detection of each phase-3 kind (S-036, S-095, S-099, S-015, …)
- **Fixture**: —
- **Actions**: read the columns per item; attempt to author a rule whose TARGETING names `review_queue_kind` in A-10
- **Expected UI**: T-7 shows the due date and the escalation role per item
- **Expected calculation**: `blocks_close true` for exactly `unauthorised_overtime`, `negative_rest_gap` (+ phase 5's three); false for the fifteen phase-3 kinds
- **Expected API**: the targeting attempt refused at save (PD-122)
- **Expected DB**: all three SLA columns non-null on every detected item
- **Oracle**: none — meeting-derived (third meeting §1.3 names the mechanism; 48 h and «department head» are the PRD's defaults)
- **Variants**: a kind absent from `by_kind` falls back to the rule's scalars, never to «no SLA»
- **Cross-module**: D7 (A-19 is phase 6's)

### M4-S-109 · One UNRESOLVED item per subject per entity: a second detection returns the open id; a deferred or escalated item occupies the slot; the same subject in LE-2 is a different slot
- **Rules**: M4-R-I3, M4-R-Q3
- **Preconditions**: S-036's `unpaired_punch`; `FX-LE2`
- **Fixture**: —
- **Actions**: re-run the pipeline; defer the item; re-run; escalate; re-run; seed the identical `subject_ref` in LE-2
- **Expected UI**: one item throughout
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: the partial UNIQUE `(legal_entity_id, kind, subject_key) WHERE status <> 'resolved'` holds; LE-2's row inserts
- **Oracle**: none — spec-derived (PD-113, PD-282)
- **Variants**: after `resolve` a new detection opens a NEW row (history kept)
- **Cross-module**: —

### M4-S-110 · Actions are audited and ruled: assign; defer (`until` + reason, `due_at` unmoved, `aged_since` unmoved); escalate (`escalated_at`); resolve validates the kind's admissible list (422 with the list) and is terminal
- **Rules**: M4-R-I4, M4-R-P6
- **Preconditions**: S-036's two items; session `qa.sup`
- **Fixture**: `resolve {resolution_kind: 'candidate_chosen'}` on an `unpaired_punch` (inadmissible); then `'discarded'`
- **Actions**: the four POSTs; read `audit_event` rows
- **Expected UI**: T-7 reflects each state; the defer note is collected but NOT sent (T17 debt — record)
- **Expected calculation**: n/a
- **Expected API**: assign 200; defer 200 with `due_at` unchanged; escalate 200; resolve 422 `{queue_kind, resolution_kind, admissible: ['paired','discarded']}` then 200; a second resolve → 409
- **Expected DB**: one `audit_event` per action with `audit_event_id` returned; `deferred_until` written and never read back (CF-44)
- **Oracle**: none — spec-derived (PD-112, PD-116, PD-155)
- **Variants**: `qa.hr` → 403 on every action (no `queue.manage`) — the role that DECIDES midnight choices cannot open T-7 (`QA-119`)
- **Cross-module**: D0 audit

### M4-S-111 · A deferred item with a past `due_at` reads «متأخر» on T-7 (list `overdue` + totals) while the escalation job deliberately skips it
- **Rules**: M4-R-I5, M4-R-I4
- **Preconditions**: an item deferred to next week whose `due_at` is yesterday
- **Fixture**: —
- **Actions**: `GET /review-queue?overdue=true`; read `totals.overdue`; run `escalateOverdueQueueItems(tx, now)`
- **Expected UI**: per third meeting §1.3/CF-34 an accepted deferral is NOT overdue
- **Expected calculation**: the item excluded from «متأخر»
- **Expected API**: —
- **Expected DB**: `status` stays `deferred` after the job
- **Oracle**: none — meeting-derived (CF-34 «turning an accepted deferral into an escalation»)
- **Predicted at baseline**: the list counts it (`q.status <> 'resolved' AND due_at < now()` — `queue.service.ts` L75/L131) and the job skips it — two answers to one question (`QA-141`)
- **Variants**: —
- **Cross-module**: —

### M4-S-112 · The hourly escalation has no scheduler: an item past its `due_at` stays `open` in production until someone calls the job
- **Rules**: M4-R-I5, M4-R-T14
- **Preconditions**: `FX-AUG` with seeded items whose `due_at` is in the past; `pnpm dev` running for > 1 h (or the fake clock advanced)
- **Fixture**: —
- **Actions**: observe `status` over time; `grep -rn "escalateOverdueQueueItems" api/src` (callers)
- **Expected UI**: T-7 shows the item `escalated` after its due hour (spec §2.13 «an hourly pg-boss job»)
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `escalated_at` set within the hour
- **Oracle**: none — spec-derived
- **Predicted at baseline**: nothing changes — no pg-boss instance, no cron, no route (`QA-92` update); the job runs only in `queue-sla-escalation.spec.ts`
- **Variants**: the same for `detectRosterMismatches` (S-163) and `reconcileDeviceSilence` (S-127)
- **Cross-module**: D7 (notifications are phase 6's)

### M4-S-113 · Reads: page 50 newest first, `total_row_count`/`totals` over the FULL filtered set, `?age=`/`?overdue=`/`?assigned=`/`?site=`/`?department=` as URL strings, garbage → 422; `GET /{id}` carries `evidence`, `candidates`, `admissible_resolutions`
- **Rules**: M4-R-I6, M4-R-Q4, M4-R-Q6
- **Preconditions**: `FX-AUG`
- **Fixture**: —
- **Actions**: the filters; `?overdue=banana`; `GET /review-queue/{id}`
- **Expected UI**: T-7 has NO pager (`page` never set) — page 1 with the server's total beside it (T17/T19 debt)
- **Expected calculation**: `total_row_count` = the filtered count, not 50
- **Expected API**: 422 on garbage; `?overdue=false` is the unfiltered list (T26 debt)
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-303)
- **Variants**: 20 sequential SLA resolutions per list call (perf debt) — measure
- **Cross-module**: —

### M4-S-114 · `foreign_candidate` bulk clear per device+period: `accepted_foreign` retains and clears; `returned` sends back; the punches never leave; the string-keyed `department_string_mismatch` is ONE item per device-period, never per punch
- **Rules**: M4-R-I8, M4-R-B3
- **Preconditions**: S-017
- **Fixture**: —
- **Actions**: resolve items in bulk; count `department_string_mismatch` items for one string
- **Expected UI**: T-7 accept/return controls
- **Expected calculation**: 1 mismatch item per `(device, period, string)`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:filo-aug**
- **Variants**: —
- **Cross-module**: —

### M4-S-115 · `punch_state_breach` — a kind with a counter and no raiser: the report says N monitored, T-7 shows none
- **Rules**: M4-R-I1, M4-R-C4
- **Preconditions**: S-027
- **Fixture**: —
- **Actions**: `GET /review-queue?kind=punch_state_breach` after the July import
- **Expected UI**: per PRD §6.4 T-7's list the kind is a queue with items
- **Expected calculation**: items for the monitored breaches
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: `rows: []` — only the seed's ten items exist; no detector raises the kind (`QA-146`)
- **Variants**: —
- **Cross-module**: —

### M4-S-116 · Every phase-3 item carries `period` and `legal_entity_id`; `sync_conflict` and `stale_reference_disagreement` carry the record's `entry_date` in evidence so T-2's `open_queue_item_count` counts them on the right day
- **Rules**: M4-R-I7, M4-R-L4
- **Preconditions**: S-146's conflict; T-2 for that department-day
- **Fixture**: —
- **Actions**: `GET /daily-sheets?department=&date=`; read `open_queue_item_count`
- **Expected UI**: T-2 header shows the count including the conflict
- **Expected calculation**: the conflict counted on its record's `entry_date`, never on `period` (which would count it on every day of the month)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-324, P3-T33)
- **Variants**: —
- **Cross-module**: —

### M4-S-117 · The queue's role grid: `site_supervisor`/`department_head` manage; `hr`/`payroll_accountant`/`internal_auditor` cannot READ the queue at all (no read-only code)
- **Rules**: M4-R-I6, M4-R-Q2
- **Preconditions**: `FX-ACC`
- **Fixture**: —
- **Actions**: `GET /review-queue` as each
- **Expected UI**: T-7 absent from `hr`'s sidebar
- **Expected calculation**: n/a
- **Expected API**: 200 for super/pm/sitemgr/sup/dept; 403 for hr/pay/audit/entry/rep
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-90`)
- **Variants**: —
- **Cross-module**: D0

### M4-S-118 · The unauthorised-overtime item blocks the close by default (`blocks_close true`) and admits `authorisation_attached` / `accepted_unauthorised` — the customer's «ممكن أرفضها أو ممكن أقبلها»
- **Rules**: M4-R-J8, M4-R-I2
- **Preconditions**: a phase-4 `unauthorised_overtime` item (M5-S-040's world)
- **Fixture**: —
- **Actions**: read `blocks_close`; resolve `accepted_unauthorised` with a reason
- **Expected UI**: P-11 lists it under the blockers until resolved
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §1.2)
- **Variants**: attach an authorisation retroactively (`person_day`) → `authorisation_attached` and M5's reclassification (M5-S-047)
- **Cross-module**: D5 (the item's raise), D6 (the close — M7)

## J. Overtime authorisation — the entity and the policy

### M4-S-119 · No authorisation without its document: multipart create stores the object FIRST then the row; no file → 422; a raw INSERT without `document_key` raises; a failed store leaves no row
- **Rules**: M4-R-J1, M4-R-P7
- **Preconditions**: `FX-EST`; session `qa.sitemgr` (`ot_authorisation.manage`)
- **Fixture**: `{document: <PDF>, scope_kind: department_period, scope_ref: <dept>, department_id, from_date 2026-08-20, to_date 2026-08-20, hours_ceiling '12.00', reason_code_id, requested_by: <another user>}`
- **Actions**: POST with and without the file; owner SQL INSERT without `document_key`; a store fault injection
- **Expected UI**: A-17's form refuses submit without a file (RHF+Zod); with a PDF the row appears
- **Expected calculation**: n/a
- **Expected API**: 201 / 422; `Idempotency-Key` accepted, not required
- **Expected DB**: NOT NULL violation on the raw INSERT; `stored_object` exists before the row within one transaction
- **Oracle**: none — meeting-derived (third meeting §1.2 «مستند مرفق شرط»; the corpus has zero authorisations)
- **Variants**: `department_id` / `scope_ref` / `reason_code_id` from LE-2 → 422 `ValidationFailed`, no row (PD-192)
- **Cross-module**: D0 (object store)

### M4-S-120 · Segregation: `requested_by = the session's own id` → 409 `SegregationOfDuties` BEFORE the store; any other string passes — the two-man rule is defeated by a typo
- **Rules**: M4-R-J2
- **Preconditions**: `FX-ACC`
- **Fixture**: `requested_by: <self>`; then `requested_by: 'anything'`
- **Actions**: two POSTs; count `stored_object` rows
- **Expected UI**: A-17 «المفوِّض ≠ المفوَّض عليه»
- **Expected calculation**: n/a
- **Expected API**: 409 (no object stored) / 201
- **Expected DB**: CHECK `requested_by <> authorised_by`; `requested_by` unresolved TEXT
- **Oracle**: none — spec-derived (PRD §7.3)
- **Predicted at baseline**: the second call succeeds with a non-existent requester — `QA-149` (CF-42/PD-190: the fix needs a FK/spec change)
- **Variants**: —
- **Cross-module**: D0 (SoD as a matrix property — M1)

### M4-S-121 · Scope kinds and their CHECKs: `person_day` is ONE day; `from ≤ to`; the ceiling holds `consumed_seconds`; `expired` is written by nothing; two byte-identical grants insert cleanly and double the ceiling
- **Rules**: M4-R-J3, M4-R-P7
- **Preconditions**: session `qa.sitemgr`
- **Fixture**: a `person_day` spanning two days (422/CHECK); a `contract_period` twice with identical bodies and no `Idempotency-Key`
- **Actions**: POST; count rows; `SELECT count(*) WHERE status = 'expired'` after the period passes
- **Expected UI**: A-17 lists two identical grants
- **Expected calculation**: n/a
- **Expected API**: 201 twice
- **Expected DB**: two rows; `expired` never appears (existing `QA-69`)
- **Oracle**: none — spec-derived
- **Variants**: phase 4's `cover()` then sees a doubled remaining ceiling (M5-S-042's clamp)
- **Cross-module**: D5

### M4-S-122 · Revoke: an `authorised` row → 200 `revoked` with `revoked_by/at`, `revoke_reason_code_id` (same entity, else 422), a full before/after audit image; a second revoke → 409; never a delete; the outstanding list changes on the next classification
- **Rules**: M4-R-J4
- **Preconditions**: OTA-2601 (seeded); session `qa.sitemgr`
- **Fixture**: `{reason_code_id, note}`
- **Actions**: POST twice; `asStaffOf(LE-2)` → 404
- **Expected UI**: A-17 «إلغاء التفويض»
- **Expected calculation**: n/a
- **Expected API**: 200 / 409; 404 across entities
- **Expected DB**: `overtime_authorization_revoked_is_complete`; the row present
- **Oracle**: none — spec-derived (PD-343/PD-344)
- **Variants**: revoking an `expired` row → 409 (it would trip `live_is_clean`)
- **Cross-module**: D5 (the coverage reader stops counting it — M5-S-053)

### M4-S-123 · Per-department policy: A `required`, B `required_above_threshold(2 h)` (STRICTLY above), C `not_required`; `not_required` appears on `GET /overtime-authorizations/policy-report` and the completeness report; a non-integer-seconds threshold fails loudly
- **Rules**: M4-R-J5
- **Preconditions**: three department-scoped `ot_authorization` rules on a fork
- **Fixture**: records with 2 h 00 m and 2 h 01 m of OT in B (the OT itself is M5's — here the POLICY resolution)
- **Actions**: `GET …/policy-report?period=2026-08`; author `threshold_hours_per_period: '0.0001'`
- **Expected UI**: A-17's policy report lists C as `not_required` (a REPORTED choice, never hidden); A-12 lists it too
- **Expected calculation**: B: 2 h 00 m → `below_threshold` (needs no cover); 2 h 01 m → needs cover
- **Expected API**: the fractional threshold → a `RangeError`/500 at resolution time (PD-188: «must fail loudly» — record the actual code; `QA-80`'s list)
- **Expected DB**: —
- **Oracle**: none — meeting-derived («أي واحد بطلع نص ساعة زيادة بصير بده إضافة»)
- **Variants**: `otPolicyReport` omits a department opened mid-period (CF-44) — open one on the 15th and assert
- **Cross-module**: D5 (M5-S-043/S-044 own the coverage effect)

### M4-S-124 · The gate-from date lives on `legal_entity` per DAY: `entry_date < gate` → `not_required` with `pre_gate_date`; NULL = no exemption; the seed's `2026-01-01`; the phase-5 per-period reading is dead
- **Rules**: M4-R-J6
- **Preconditions**: `withAttendanceSettings` (set, run, restore) to `2026-08-15`
- **Fixture**: records on 14 Aug and 15 Aug
- **Actions**: resolve the policy for both (via M5's trace or the reader)
- **Expected UI**: —
- **Expected calculation**: 14 Aug `not_required/pre_gate_date`; 15 Aug `required`
- **Expected API**: —
- **Expected DB**: `ot_authorization_gate_from` audited on change
- **Oracle**: none — meeting-derived (third meeting §5.1: the parallel-run months evaluate with the gate off)
- **Variants**: `NULL` → all days need cover (no exemption window) — the reader's «off everywhere» phrase must be read as «no exemption»
- **Cross-module**: D5/D6 (`QA-65`; M5-S-041)

### M4-S-125 · The authorisation routes' permission and status codes: `ot_authorisation.manage` on all five; `POST` 201; `revoke` 200; `GET /overtime/unauthorised?blocks_close=true&page=1` coerces its strings; `qa.sup` → 403
- **Rules**: M4-R-J7, M4-R-Q1, M4-R-Q4
- **Preconditions**: `FX-ACC`
- **Fixture**: —
- **Actions**: the routes as `qa.sup`, `qa.dept`, `qa.sitemgr`; `?blocks_close=maybe`
- **Expected UI**: A-17 hidden from the supervisor's sidebar
- **Expected calculation**: n/a
- **Expected API**: 403 for `site_supervisor` (the field role that «forgot the authorisation» must ask a manager); 200 for `department_head`/`site_manager`; 422 on `maybe`
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: D0

## K. Devices, pulls, health, alert rules, metrics

### M4-S-126 · One condition, one alert (PD-154): an uncredentialed polled device shows `awaiting_credentials` and ONE `no_credentials` alert — never `silent` beside it; `ATR-DEV-01` (client_device, never polled) is `not_polled`, never `silent`
- **Rules**: M4-R-K2, M4-R-K4, M4-R-T9
- **Preconditions**: `FX-EST`; session `qa.sitemgr`
- **Fixture**: the GAS pull device after S-014; `ATR-DEV-01`
- **Actions**: `GET /devices/health`; `SELECT kind FROM device_alert WHERE cleared_at IS NULL`
- **Expected UI**: T-12: GAS card «بانتظار الاعتماد» with one alert; ATR card «غير مسحوب»
- **Expected calculation**: `state awaiting_credentials`, `open_alerts [no_credentials]`; ATR `state not_polled`, `silent_since` from enrolment, `breaches_silent_hours` per PD-259 (TRUE with a rule — record)
- **Expected API**: —
- **Expected DB**: no `silent` row for either
- **Oracle**: none — spec-derived (gate §2a `device-pull-and-silence` row; the seed's two-alert loop was deleted under PD-224)
- **Variants**: the gate's §3 item 10 «the GAS device is silent» is CORRECTED to «awaiting_credentials» (§3a) — the walk must not expect `silent`
- **Cross-module**: —

### M4-S-127 · `reconcileDeviceSilence(tx, asOf)`: strict `>` the rule's hours; raises once; clears on a later success; skips `awaiting_credentials`/`not_polled`/retired — and has NO caller in production
- **Rules**: M4-R-K4, M4-R-T14
- **Preconditions**: a credentialed device by owner SQL with a `succeeded` pull 7 h ago and a 6 h rule; another at exactly 6 h
- **Fixture**: —
- **Actions**: call the job with a literal `asOf`; then insert a newer success and call again; then let `pnpm dev` run past the hour with no call
- **Expected UI**: T-12 shows the `silent` alert then its clearance
- **Expected calculation**: 7 h → raised; 6 h → not (strict); the success clears
- **Expected API**: —
- **Expected DB**: `device_alert (silent)` with `cleared_at` after the success
- **Oracle**: none — spec-derived (PD-332)
- **Predicted at baseline**: in production the alert never fires — no scheduler (PD-278 «not wanted in phase 3», `QA-92`); a `silent` on a device later retired/switched off/rule disabled is never cleared; `no_credentials` has no clearer (`QA-150`)
- **Variants**: a device that gains credentials keeps its `no_credentials` alert AND becomes eligible for `silent` — two live alerts
- **Cross-module**: D7 (notification routing is phase 6's)

### M4-S-128 · Registry writes: create 201 (foreign site 404; duplicate serial 409 `DeviceSerialExists`); update; retire with a reason (a second retire 409 `DeviceRetired`; `retired_at ≥ enrolled_at` in SQL; a retired serial still resolves historical punches)
- **Rules**: M4-R-K1, M4-R-P7
- **Preconditions**: session `qa.sitemgr`; `FX-LE2`
- **Fixture**: `{serial, name, model, site_id, badge_source, connection, poll_minutes}`
- **Actions**: the writes; a historical import naming the retired serial
- **Expected UI**: A-15 registry with credential/retired state; retire needs a reason
- **Expected calculation**: n/a
- **Expected API**: as the title; `import.run` alone refused on the writes
- **Expected DB**: every refusal leaves the row byte-identical; audit rows per write
- **Oracle**: none — spec-derived (PD-328/PD-329)
- **Variants**: `asStaffOf(LE-2)` PUT/retire → 404, the row unchanged
- **Cross-module**: D1 (site)

### M4-S-129 · Alert rules: an entity default + per-site rules; `PUT` with a rule omitted DISABLES it (never deletes); `NULL = ANY(array)` is not a hole (PD-330); the GET's counts follow the same scope as its rows; `device_count` excludes retired/file-drop devices
- **Rules**: M4-R-K3
- **Preconditions**: three site rules + the default; session `qa.sitemgr`
- **Fixture**: a `PUT` listing two of the three and omitting the default
- **Actions**: PUT; GET
- **Expected UI**: T-12's rules editor shows the omitted rule `enabled: false`
- **Expected calculation**: `devices_uncovered` when the default is disabled
- **Expected API**: 200; a foreign site / unknown role → 404/422
- **Expected DB**: `UNIQUE NULLS NOT DISTINCT` on the default; the omitted rule present with `enabled = false`
- **Oracle**: none — spec-derived
- **Variants**: `qa.sup` (`device_health.read` only) may GET, not PUT
- **Cross-module**: —

### M4-S-130 · Health totals and `consecutive_failures`: `[failed, failed, skipped, failed, succeeded]` newest-first is 3; the last success is the latest `finished_at`; `punches_last_24h` over a rolling window; `?breaching_only=true` coerced
- **Rules**: M4-R-K2
- **Preconditions**: a device with that pull history (owner SQL)
- **Fixture**: —
- **Actions**: `GET /devices/health`; `?breaching_only=1`
- **Expected UI**: T-12 card counts 3 failures
- **Expected calculation**: skips are transparent (PD-280)
- **Expected API**: `200`; the four reads run on one client via `Promise.all` (pg deprecation warning — pre-existing, record)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M4-S-131 · `GET /metrics/attendance?period=&site=`: open items by kind/age (period-scoped), quarantined badges, `paired_rate` over RESOLVED kept punches truncated to 4 dp against the `0.9900` target, import p50/p95 and pull outcomes over 24 h; entity-2 sees zeros, never 404
- **Rules**: M4-R-K5, M4-R-Q6
- **Preconditions**: `FX-AUG`; session `qa.sitemgr` (`metrics.read`); `FX-LE2`
- **Fixture**: —
- **Actions**: GET; `asStaffOf(LE-2)`
- **Expected UI**: —
- **Expected calculation**: the closed forms of T31's spec (buckets, 6/7 → `'0.8571'`, durations [0,30,90] → p50 30 / p95 90)
- **Expected API**: `422` on a bad `period`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-333)
- **Variants**: `?site=` narrows the QUEUE counters only (quarantine/pairing/imports/pulls unprobed — record which it narrows)
- **Cross-module**: DX (observability)

### M4-S-132 · `GET /devices?site=&connection=&include_retired=` behind `device.manage` OR `import.run`: ordered `site_name_ar, site_id, name, id`; totals never narrowed by `include_retired`; `GET /devices/{id}` is 404 by design
- **Rules**: M4-R-K6
- **Preconditions**: `FX-EST`; sessions `qa.sitemgr`, `qa.sup`
- **Fixture**: —
- **Actions**: the list as each; `GET /devices/<id>`
- **Expected UI**: T-5's device picker and A-15 share the list
- **Expected calculation**: 17 devices; `by_connection` totals
- **Expected API**: `qa.sup` → 403 (neither code); `/devices/<id>` → 404 (it would shadow `health`)
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-216, PD-320)
- **Variants**: the order depends on `datcollate` (`en_US.utf8`) — record the DB's collation with the run
- **Cross-module**: —

### M4-S-133 · The travel matrix read and tenancy: rows whose BOTH sites are in scope; `?site=` a pure filter (unknown → empty 200); `pairs_possible` over LIVE sites (C(n,2)); a multi-entity data scope counts cross-entity pairs (T31 debt)
- **Rules**: M4-R-H5, M4-R-Q3
- **Preconditions**: `FX-EST` + one archived site + one geo-less site; `FX-LE2` with one site
- **Fixture**: —
- **Actions**: `GET /travel-matrix`; `?site=<unknown>`; `asStaffOf(LE-2)`
- **Expected UI**: A-20 lists `sites_without_geo`
- **Expected calculation**: `pairs_possible 21` for 7 live sites; the archived site's row listed but not counted
- **Expected API**: 200 empty for the unknown site; LE-2 → its own row(s), `pairs_possible` per its live sites
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-331)
- **Variants**: —
- **Cross-module**: —

## L. Daily sheets, signature, the cell lock, print

### M4-S-134 · A `daily_sheet` row is materialised by exactly two acts: T-2's read `GET /daily-sheets?department=&date=` (a `manage` session) and a replayed `sheet_sign`; a `signed_sheet.read`-only reader gets the pure read and creates nothing; a range or site query creates nothing
- **Rules**: M4-R-L1, M4-R-L4
- **Preconditions**: `FX-DEPT`; sessions `qa.sup` (manage) and `qa.audit` (signed_sheet.read)
- **Fixture**: —
- **Actions**: `GET ?department=X&date=D` as each; `GET ?site=&date=`; `GET ?from_date=&to_date=`; count `daily_sheet`
- **Expected UI**: T-2 opens the day (the sheet row appears); T-9's list shows it
- **Expected calculation**: one row `(X, D)` after the supervisor's read; none after the auditor's or the range reads
- **Expected API**: 200 each; a foreign department → 404 with NOTHING written
- **Expected DB**: `UNIQUE (department_id, sheet_date)`; `ON CONFLICT DO NOTHING` on a second read
- **Oracle**: none — spec-derived (PD-323)
- **Variants**: `?department=&date=&status=open` (a third filter) → a pure read, no creation
- **Cross-module**: —

### M4-S-135 · Signing: `POST /daily-sheets/{id}/sign {note?}` → 200 with the updated row (`supervisor_signed`, signer, instant, `audit approve`); a second sign → 409 `DailySheetAlreadySigned`; a null note keeps an existing note; the offline `sheet_sign` is the SAME signer
- **Rules**: M4-R-L2
- **Preconditions**: S-134's row; session `qa.sup`; `FX-TAB`
- **Fixture**: `{note: 'كشف يوم الثلاثاء'}` then `{}`
- **Actions**: POST twice; replay a `sheet_sign` for another department-day
- **Expected UI**: T-2 locks (DS-59) after 200; T-9 prints the supervisor block filled, the client block «بانتظار»
- **Expected calculation**: n/a
- **Expected API**: 200 / 409; the offline replay `applied` with the receipt's `daily_sheet_id`
- **Expected DB**: `daily_sheet_supervisor_signature_complete`; `status_matches_signatures`; one `audit_event (approve)`
- **Oracle**: none — meeting-derived (v3 ثالثاً 7 — both parties sign; the client half is phase 6)
- **Variants**: a tablet signing a department at ANOTHER site of its entity → accepted (PD-326 names only the entity) — record; `supervisor_signed_title_ar` never written (T27 debt)
- **Cross-module**: D7/D8 (the client signature — C-1)

### M4-S-136 · The signed sheet LOCKS the cell on T-1 and T-4 (`locked = status <> 'open'`); the column lock (`locked_days`) stays `[]`; a locked cell is `locked_conflict` in a paste and a refused adjustment; the neighbouring day stays unlocked
- **Rules**: M4-R-L3, M4-R-O2, M4-R-G9
- **Preconditions**: S-135's signed sheet
- **Fixture**: —
- **Actions**: `GET /attendance/grid`; `GET /attendance/person-month`; paste onto the day; `PUT /attendance/{id}`
- **Expected UI**: T-1 cell DS-59 disabled with «مقفل» on… the column header? (PRD says the column header carries «مقفل» — but only the CELL is locked in phase 3; record what renders)
- **Expected calculation**: `cells[d].locked true` for that department-day only; `locked_days: []`
- **Expected API**: paste row `locked_conflict`; `PUT` → refused (code? — record for `QA-80`)
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-143/PD-244; the closed PERIOD is M7's)
- **Variants**: the `supervisor_signed` vs `client_signed` vs `locked` statuses all lock alike
- **Cross-module**: D6 (the period lock — M7)

### M4-S-137 · The list's read-time fields: `headcount` = MEN (a man on two posts is one head), `actual` Σ payable, `exception_count`, `open_queue_item_count` on the sheet's day, `signed_offline`; every correlated subquery carries the entity predicate
- **Rules**: M4-R-L4, M4-R-Q3
- **Preconditions**: T27's closed-form world (D: 3 / 64,800 / 2 / 1)
- **Fixture**: a contract, a record and a queue item filed under ANOTHER entity but the same department id (owner SQL)
- **Actions**: `GET /daily-sheets?department=D&date=`
- **Expected UI**: T-2 header numbers
- **Expected calculation**: `headcount 3`, `actual '18'` (64,800 s), `exception_count 2`, `open_queue_item_count 1` — the foreign rows NOT counted
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (review A's blocker: the four subqueries lacked the entity predicate before landing)
- **Variants**: an out-of-roster zero record counts as an exception; a grace-only adjustment does not
- **Cross-module**: —

### M4-S-138 · Print: one row per contract ordered `person.name_ar, contract`; `kind` via `deriveDayKind` (a covered Friday is `جمعة`, not absent); a recorded zero with `times_unknown` prints «بلا أوقات»; `matloub`/`actual` as hours strings; both signature blocks; an `open` sheet prints; foreign → 404
- **Rules**: M4-R-L4, M4-R-O2
- **Preconditions**: T27's print world (seven contracts, two covers, four records, two adjustments)
- **Fixture**: —
- **Actions**: `GET /daily-sheets/{id}/print`
- **Expected UI**: T-9 in a new tab: 6 rows, present 2, absent 1, exceptions 1; the supervisor block live, the client block pending
- **Expected calculation**: `actual '24'`, `matloub '32'`
- **Expected API**: 200; `asStaffOf(LE-2)` → 404 never 403
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-325)
- **Variants**: `DailySheetPrintRow` has no `times_unknown` — an ABSENCE and a totals-only day both print «بلا أوقات» (T15 note) — record as a print ambiguity
- **Cross-module**: D10 (PDF is phase 8's)

### M4-S-139 · The cadence rule «daily, at most weekly; monthly batching excluded» has no enforcement point: a T-3 week spanning two months and a T-1 month entry are both accepted
- **Rules**: M4-R-L1, M4-R-O6
- **Preconditions**: `FX-DEPT`
- **Fixture**: T-1 entries for 25 days in one sitting; a T-3 week 28 Aug – 3 Sep
- **Actions**: perform; count writes
- **Expected UI**: no refusal, no warning anywhere
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (v3 ثالثاً 8; req FR-ATT-8)
- **Variants**: —
- **Cross-module**: — (recorded as an evidence gap, `SELF-REVIEW.md` §3)

## M. Offline capture and sync

### M4-S-140 · The reference slice is cut FRESH per call: `roster_days` byte-for-byte the online suggest's rows plus `date`/`version`/`record_id`; a Friday rest `جمعة`; an uncovered day `source: 'none'`; outside employment no row; reason codes scoped/non-retired; `leave_days []`; `covers_days='7'` coerced; a department-less contract excluded
- **Rules**: M4-R-M1, M4-R-G1
- **Preconditions**: `FX-DEPT` + a department-less contract; session `qa.sup` (manage) or `qa.audit` (`sync_status.read`)
- **Fixture**: `GET /sync/reference-data?site=CEM&department=D&covers_days=7`
- **Actions**: GET twice; compare with `POST /attendance/suggest` for the same dates; read `sync_reference_slice` and the `sync-slices` object
- **Expected UI**: T-11 «تحديث البيانات المرجعية» shows the new age 0
- **Expected calculation**: `roster_days[i]` = suggest's row + `date`, `version`, `record_id`; `employee_count`; `roster_version_hash` moves when the roster moves, not when the cohort does
- **Expected API**: 200; two DISTINCT slice ids; `age 0`, `stale false`, `staleness_window_days 7`; a foreign site or a department outside the site → 404 with NO row written (PD-305)
- **Expected DB**: `sync_reference_slice.issued_to` — per the replay's contract, the device the slice was issued to
- **Oracle**: none — spec-derived (PD-306/PD-308)
- **Predicted at baseline**: `issued_to` is NULL on every slice the route cuts (`sync.service.ts` L1399) — the seam that kills S-143 (`QA-29`)
- **Variants**: `covers_days` omitted → the server's default of ONE day (the tablet always asks for 7 — tablet guide §4)
- **Cross-module**: D3 (the walk)

### M4-S-141 · Outbox first, cache disposable: a command is in the `outbox` store before any UI update; the app is killed and reopened and the outbox still holds every command; the cache is evictable without loss
- **Rules**: M4-R-M2, M4-R-O12
- **Preconditions**: `FX-TAB` (the PWA installed, storage persistence requested); T-10 open offline (DevTools offline)
- **Fixture**: capture 19 rows on T-10 (the gate walk's number) and sign
- **Actions**: kill the app/tab; reopen; read T-11's outbox depth; clear the CACHE database only; reopen
- **Expected UI**: T-11 «عمق الصادر 20» (19 entries + 1 sign) before and after the restart; after the cache wipe T-10 still renders from the outbox and re-asks for the slice
- **Expected calculation**: n/a
- **Expected API**: none (offline)
- **Expected DB**: IndexedDB `outbox` intact; `cache` empty
- **Oracle**: none — spec-derived (PRD §7.2 «the outbox is sacred»; tablet guide §7)
- **Variants**: the OS evicts BOTH databases (iPadOS storage pressure) — the day is lost; `navigator.storage.persist()` is the only mitigation (record the permission state)
- **Cross-module**: —

### M4-S-142 · A cold OFFLINE start of the PWA lands on the login screen (`AuthBoundary`'s `GET /auth/me` cannot confirm offline) — the supervisor at «ما فيها بث» cannot reach T-10
- **Rules**: M4-R-M7, M4-R-U5
- **Preconditions**: `FX-TAB` provisioned and synced once online; the tab closed
- **Fixture**: —
- **Actions**: go offline; open the PWA cold
- **Expected UI**: per PRD §7.2 T-10 is «fully functional with no connection» — the home-screen app opens on T-10 with the cached slice
- **Expected calculation**: n/a
- **Expected API**: none
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: the login screen (gate walk item 11, `STATUS.md` L272) — KNOWN RED, blocker 3, `QA-23`/`QA-29`
- **Variants**: a WARM start (the tab still open when the connection drops) keeps T-10 usable
- **Cross-module**: D0 (session/`AuthBoundary` — M1)

### M4-S-143 · Replay on a REAL tablet: `POST /sync/outbox` with a slice the route itself cut — the production `issued_to` mismatch
- **Rules**: M4-R-M1, M4-R-M3, M4-R-U5
- **Preconditions**: `FX-TAB` WITHOUT the planted `issued_to` (the route's own slice); a seeded `sync_device_client`
- **Fixture**: one `manual_entry` captured against that slice
- **Actions**: `POST /sync/outbox {device_client_id, commands: [{idempotency_key, kind: manual_entry, payload, captured_at, reference_slice_id}]}`
- **Expected UI**: T-11 «أُرسل 1 — مُطبَّق 1»
- **Expected calculation**: n/a
- **Expected API**: 201 `[{idempotency_key, result: 'applied', record_id}]`
- **Expected DB**: a record, a receipt
- **Oracle**: none — spec-derived
- **Predicted at baseline**: 404 — `selectSliceGeneratedAt` requires `issued_to = <device>` and the slice has NULL (`sync.service.ts` L296 vs L1399); T-11 stays at depth N with zero receipts (gate walk item 11) — `QA-29` (update)
- **Variants**: a fresh PWA id that was never enrolled → 404 `sync_device_client … does not exist` (no enrollment route exists over HTTP — the seed is the only writer)
- **Cross-module**: —

### M4-S-144 · Replay semantics (with the planted slice): idempotent per key (`duplicate` on resend), applied in order, `201` iff a NEW receipt row, `200` when every command was already receipted; `rejected` carries its reason; a RETIRED device is still accepted (CF-44)
- **Rules**: M4-R-M3, M4-R-Q5
- **Preconditions**: `FX-TAB` with `issued_to` planted; session `qa.sup`
- **Fixture**: three commands; then the same batch again; then one command with a bad body
- **Actions**: three POSTs; retire the device (owner SQL) and POST once more
- **Expected UI**: T-11 result line «مُطبَّق · مكرر · مرفوض» with counts
- **Expected calculation**: n/a
- **Expected API**: 201 `[applied ×3]`; 200 `[duplicate ×3]`; 201 `[rejected {reason}]`; the retired device → per spec «`POST /sync/outbox` requires a staff session … applies the actor's data scope» — record that the retirement is not checked
- **Expected DB**: `sync_outbox_receipt` per key; `rejected_has_reason` CHECK
- **Oracle**: none — spec-derived (PD-178)
- **Variants**: the in-memory cross-device `rejected` reply (a key another device already used) counts toward 201 while writing no receipt (T27 debt)
- **Cross-module**: —

### M4-S-145 · Per-command permission re-check in a PRE-SCAN before any write: a batch mixing a `manual_entry` (needs `manage`) and an `adjustment` (needs `adjustment.create`) from a session holding only `manage` is refused WHOLE (403), nothing applied
- **Rules**: M4-R-M3, M4-R-Q1
- **Preconditions**: `FX-TAB`; session `qa.sup` (manage, no adjustment.create)
- **Fixture**: `[manual_entry, adjustment]`
- **Actions**: POST
- **Expected UI**: T-11 shows the whole batch refused with the reason
- **Expected calculation**: n/a
- **Expected API**: 403 envelope; zero receipts
- **Expected DB**: no record, no receipt
- **Oracle**: none — spec-derived (PD-283)
- **Variants**: `qa.sitemgr` (both codes) → 201
- **Cross-module**: D0

### M4-S-146 · Conflict, never last-writer-wins: an `adjustment` whose `expected_version` ≠ the record's version NOW (a central `PUT` moved it) → `conflict_queued`, a `sync_conflict` item with BOTH versions and the record's `entry_date`, nothing applied; the version check runs BEFORE any payload refusal
- **Rules**: M4-R-M4, M4-R-F9, M4-R-I7
- **Preconditions**: `FX-TAB`; a record `version 1` in the slice; a central from-to correction meanwhile (`version 2`)
- **Fixture**: an offline `adjustment {expected_version 1, to_seconds …}`; a second one with a MALFORMED payload and a stale version
- **Actions**: replay both
- **Expected UI**: T-11 «تعارضات بانتظار المراجعة 1» (site-scoped); T-7 `sync_conflict` shows local vs server side by side
- **Expected calculation**: n/a
- **Expected API**: `[conflict_queued {conflict_item_id}, conflict_queued]` — the malformed one is `conflict_queued`, never `rejected` (the version is decided first)
- **Expected DB**: `payable_seconds` unchanged; `sync_outbox_receipt_conflict_applied_nothing`
- **Oracle**: none — spec-derived (PRD §7.2 «never last-writer-wins on money-bearing data»)
- **Variants**: a central change that moved only `payable_seconds` (a recompute, not a version-moving column) → NO conflict detected — the tablet overwrites a recompute it never saw (PD-156's list; CF-44's «payable goes stale») — record
- **Cross-module**: —

### M4-S-147 · A `manual_entry` whose key already holds a record (created centrally after the slice) → `conflict_queued` (the evidence carries the payload), never `AttendanceRecordExists` and never applied
- **Rules**: M4-R-M4, M4-R-G7
- **Preconditions**: `FX-TAB`; a central `POST /attendance/manual` on the key after the slice
- **Fixture**: the offline `manual_entry` for the same key
- **Actions**: replay
- **Expected UI**: T-7 item with both versions
- **Expected calculation**: n/a
- **Expected API**: `conflict_queued`
- **Expected DB**: one record (the central one)
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M4-S-148 · Resolving a `sync_conflict` is TICKET-ONLY: `offline_version_applied` records the decision and re-applies NOTHING; the device resends under a NEW key; `server_version_kept` likewise
- **Rules**: M4-R-M4, M4-R-I4
- **Preconditions**: S-146's item; session `qa.sup`
- **Fixture**: —
- **Actions**: resolve `offline_version_applied`; read the record; resend the command with a new key
- **Expected UI**: T-7 resolved; T-11 «اعتماد المحلي» then a resend
- **Expected calculation**: the record unchanged by the resolve; the resend applies (the version now matches after the human re-read? — the tablet must carry the CURRENT version; record how the client learns it)
- **Expected API**: resolve 200; resend `applied` or another `conflict_queued`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-184)
- **Variants**: —
- **Cross-module**: —

### M4-S-149 · Staleness — degrade, never refuse: a capture whose `captured_at − slice.generated_at` > 7 days still APPLIES, carries `stale_reference true` and `يدوي`; on sync it is re-validated against a fresh `suggestedSeconds` walk; a disagreement raises `stale_reference_disagreement` (gated on age, never on the hash)
- **Rules**: M4-R-M5, M4-R-G2
- **Preconditions**: `FX-TAB` with a slice `generated_at` 9 days before the capture; the roster changed meanwhile for one contract (12 h → 8 h)
- **Fixture**: two `manual_entry` commands: one on the unchanged contract (`suggested_seconds 43200`, `accepted_suggestion true`), one on the changed (`suggested_seconds 43200` vs the fresh walk's 28,800)
- **Actions**: replay; read records and items
- **Expected UI**: T-10 (offline) showed the suggestions greyed with «9 أيام» and did not pre-apply; T-11's amber strip
- **Expected calculation**: both APPLIED (`stale_reference true`, `source_flag يدوي` even with `accepted_suggestion`); one `stale_reference_disagreement` for the changed contract with `{suggested_on_device 43200, suggested_now 28800, slice_generated_at}`
- **Expected API**: `[applied, applied]`
- **Expected DB**: `attendance_record.stale_reference = true` on both
- **Oracle**: none — spec-derived (PRD §7.2 v1.1 «Degrade, never refuse»; PD-181/PD-182)
- **Variants**: a slice exactly 7 days old → NOT stale (`>`); the record-level ms formula vs the slice's whole-day `age_days` (two formulas — T26 debt) at the boundary hour
- **Cross-module**: D3

### M4-S-150 · The tablet's age clock is the server's `age` at the response plus the elapsed time SINCE the response was received — never the device clock's `now − generated_at`; T-11 warns as the age approaches the window WHILE connected
- **Rules**: M4-R-M5, M4-R-M8
- **Preconditions**: `FX-TAB` with the device clock set 3 days WRONG
- **Fixture**: a slice received 6 days ago (server age 6 d at the time)
- **Actions**: open T-11 online; advance real time 1 day
- **Expected UI**: age «7 أيام» + the amber strip «تقترب شريحة الروستر من سقف التقادم» shown while ONLINE; the day list's «today» rendered from the same clock
- **Expected calculation**: 6 d + 1 d elapsed = 7 d regardless of the device clock
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-295)
- **Variants**: no slice at all → the day list falls back to the device's own clock (T19 debt)
- **Cross-module**: —

### M4-S-151 · `GET /sync/status`: receipts newest first (tiebreak key), whole-history totals, `open_conflicts` (site-scoped, RESOLVED excluded), `last_synced_at`, `latest_reference_slice` + age, `staleness_window_days`, `server_time`; a device outside scope 404; `limit` coerced; behind `sync_status.read` alone
- **Rules**: M4-R-M6, M4-R-Q4
- **Preconditions**: T27's status world (6 receipts: 2/0/3/1; two open items; slices 2 d and 9 d old; window 10)
- **Fixture**: —
- **Actions**: `GET /sync/status?device_client_id=X&limit=5`; `?since=<tie instant>`; `asStaffOf(LE-2)`
- **Expected UI**: T-11 cards
- **Expected calculation**: the closed forms; `latest_reference_slice.age_days 2`, `stale false` under window 10
- **Expected API**: 200 / 404; `qa.sup` (manage only) → 403
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-327)
- **Predicted at baseline**: on a REAL tablet `latest_reference_slice` is null (the route's slices carry `issued_to NULL`) — the same defect as S-143
- **Variants**: `status()` is four unsynchronised snapshots (self-healing on the next poll) — a receipt landing mid-read can disagree with the totals once
- **Cross-module**: —

### M4-S-152 · The seven-day offline week (the gate's own script): day 4 restart, day 5 stale, day 6 central conflict — every capture accounted for in receipts: 7 captured / 6 applied / 1 conflict_queued / 0 rejected
- **Rules**: M4-R-M7
- **Preconditions**: `FX-TAB` (planted slice — the automated shape) and the manual walk (S-142/S-143's real shape)
- **Fixture**: `offline-week.spec.ts`'s script
- **Actions**: run the automated week; then walk it on a tablet
- **Expected UI**: T-11 outbox 0 after sync; the conflict in the queue
- **Expected calculation**: 7/6/1/0 (measured)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (the gate's summary) — a drift detector
- **Variants**: the MANUAL walk is RED at the baseline (item 11) — record the two failure points (login, 404) rather than the 7/6/1/0
- **Cross-module**: —

### M4-S-153 · T-10's sign-off writes ONE `manual_entry` per numeric row through the TOTALS path (`seconds`), `accepted_suggestion` only when the slice was fresh AT OPEN and the text still equals the suggestion; an unprovisioned tablet captures for `DEFAULT_SITE_ID = 'JPMC'`
- **Rules**: M4-R-O12, M4-R-M2, M4-R-G2
- **Preconditions**: `FX-TAB`; a fresh slice; one row edited from 12 to 11.5
- **Fixture**: —
- **Actions**: sign on T-10; inspect the outbox commands
- **Expected UI**: the unedited rows show the dotted «مقترح» after sync; the edited one dashed
- **Expected calculation**: N `manual_entry {seconds, accepted_suggestion: true|false, suggested_seconds}` + 1 `sheet_sign`; the edited row `accepted_suggestion false`, `seconds 41400`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-297)
- **Variants**: a tablet with no `site_id` set → JPMC (PD-296 — the owner's call whether an unprovisioned tablet should capture at all); `Hours.fromDecimalHours('11.5')` → 41,400 exactly
- **Cross-module**: —

### M4-S-154 · The replay client: sequential batches ≤ 1000 oldest-first; only receipts naming keys THIS batch sent clear anything; a reply that misses a sent key or names an unsent one is a protocol error (nothing cleared); totals derived from receipts, never copied from the server
- **Rules**: M4-R-M8
- **Preconditions**: `FX-TAB` with 1,200 queued commands; a stub server returning a tampered reply
- **Fixture**: —
- **Actions**: «مزامنة الآن»; observe two POSTs; the tampered reply case
- **Expected UI**: the result line counts from the receipts; on the tampered reply an error, the outbox untouched
- **Expected calculation**: 1000 + 200
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-299)
- **Variants**: no per-batch `Idempotency-Key` — a retried batch is safe only because every command carries its own key
- **Cross-module**: —

### M4-S-155 · Records created offline keep their `source_flag` and both instants; the audit event records both; a stale capture's `يدوي` never upgrades to `مقترح` after sync even if the roster agrees
- **Rules**: M4-R-G11, M4-R-M5
- **Preconditions**: S-149's records
- **Fixture**: —
- **Actions**: read `audit_event` for the records; re-run the pipeline / a recompute
- **Expected UI**: T-6 «الإصلاحات» shows the two instants
- **Expected calculation**: `source_flag` stable
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (evidence ladder §3: «وسماً صادقاً على سجل جديد»)
- **Variants**: —
- **Cross-module**: —

### M4-S-156 · The `sync_conflict`/`stale_reference_disagreement` items are scoped to the tablet's SITE on T-11 and to the caller's scope on T-7; an entity-2 tablet's conflict is invisible to entity 1
- **Rules**: M4-R-M4, M4-R-Q3
- **Preconditions**: `FX-LE2` tablet with a conflict
- **Fixture**: —
- **Actions**: `GET /review-queue?kind=sync_conflict&site=` from each entity
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: LE-1 sees none of LE-2's
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-298)
- **Variants**: —
- **Cross-module**: —

### M4-S-157 · The tablet guide's «مزامنة الآن» semantics: `duplicate` = already there, do nothing; `rejected` = read the reason, do NOT resend; `conflict` = nothing applied, decide centrally — and «الاتصال» is a manual override that clears on the next browser event
- **Rules**: M4-R-M8, M4-R-U4
- **Preconditions**: `FX-TAB`
- **Fixture**: a batch producing one of each
- **Actions**: sync; toggle «الاتصال» to «دون اتصال»; observe the disabled buttons; a browser online event
- **Expected UI**: the three result words; buttons disabled while «دون اتصال»; no queued intent; the override clears on the event
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (tablet guide §6; PD-298)
- **Variants**: —
- **Cross-module**: —

## N. The comparison reads — T-13 and T-14

### M4-S-158 · T-13 three-way per contract-month: `roster_hours` (PH-inclusive, payroll face), `declared_hours` (the department's declaration apportioned EVENLY over the contracts employed in the period), `actual_hours` (Σ payable, never device), both deviations, `beyond_tolerance` strictly beyond EITHER gap, `rest_days_worked`, the OPEN item id or null — a pure read
- **Rules**: M4-R-N1, M4-R-S8
- **Preconditions**: T30's world: P1 26 × 8 h = 208 h roster, declaration `2 × "8*1" × 31 ÷ 2 = 248` per head, P2's boundary day device 8 h / payable 4 h, a recorded zero, two Fridays worked; a seeded OPEN `roster_mismatch` item for P1 and a RESOLVED one for P3
- **Fixture**: —
- **Actions**: `GET /attendance/mismatch?period=2026-08&department=D`; `&tolerance_seconds=0`; `&mismatch_only=true`; `?scope=` / `?tolerance=` (422)
- **Expected UI**: T-13 rows with the slider in HOURS (the API in seconds); «النمط المُسنَد» column shows the pattern code
- **Expected calculation**: `'208'`, `'248'`, P2 `'54'`; `beyond_tolerance` false at `= gap`, true at `gap − 1`; `rest_days_worked` lists the two Fridays in order; `review_queue_item_id` = the open one, null where resolved
- **Expected API**: 200; strictObject 422 on the wrong query names; `tolerance_seconds=007` parses as 7 (record)
- **Expected DB**: the GET raises nothing (count before = after)
- **Oracle**: **T1 unit** (`07/jpmc-shadeeh/تحقق برمجي.md` §4: أحمد حسن موسى العلي's rest days `[3,10,17,24,31]` vs the Roster sheet's `[1,2,15,16,31]`; خالد الداوديه `[10,11,24,25]` vs `[9,10,23,24]` — a one-day POSITION shift that re-classifies two days) — the fixture world is spec-derived
- **Variants**: the declared share is NOT prorated to employed days while `roster_hours` is (PD-313, open for the owner) — a contract employed 10 of 31 days shows the full share
- **Cross-module**: D3 (M3-S-141), D9 (BR-24's gap priced by phase 7)

### M4-S-159 · A worked PUBLIC HOLIDAY is neither in `rest_days_worked` nor tinted `عطلة رسمية` on T-14 (PD-314) — PRD §6.4.1's amber tint vs the code's out-of-roster-first vocabulary
- **Rules**: M4-R-N1, M4-R-N3, M4-R-O2
- **Preconditions**: P1 with a record on 2026-08-26 (seeded المولد)
- **Fixture**: —
- **Actions**: `GET /attendance/mismatch`; `GET /attendance/roster-vs-actual?department=`; `GET /attendance/grid`
- **Expected UI**: per the PRD the cell is PH amber and the day counts as holiday work
- **Expected calculation**: `rest_days_worked` excludes the 26th (pattern REST days only); `kind` = `عطلة رسمية`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: `kind = خارج الروستر` on T-1/T-14/T-9 (`deriveDayKind` puts `out_of_roster` first) and the 26th is absent from `rest_days_worked` — `QA-151`
- **Variants**: —
- **Cross-module**: D5 (classification calls it `holiday` — the tint and the bucket disagree)

### M4-S-160 · T-14 department level: roster by day vs actual by day, `deviation`, `deviation_flagged` at the 4 h band per day (T-14 has no slider), a missing day `null` never −8 h, `headcount` MEN, `deviations_only` leaves the totals intact; employee level: two facing rows per contract; unknown department → empty 200, unknown/foreign person → 404
- **Rules**: M4-R-N3, M4-R-Q4
- **Preconditions**: T30's roster-vs-actual world (`'8'`/`'0'`/`'2'`/`'4'`; −21,600 / −14,400 / +28,800; day 8 flagged, day 9 not)
- **Fixture**: —
- **Actions**: the two GETs; `?deviations_only=true`; a bad person id; a Postgres fault injection (a renamed column) to prove 500, not 404
- **Expected UI**: T-14 day axis LTR; deviation cells tinted; the row total
- **Expected calculation**: as the world; `column_totals.headcount 2/1/0` from which contracts have a non-zero record
- **Expected API**: 404 ONLY through `ComparisonSubjectNotFound` (PD-315); the schema fault → 500
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §4.1 «بدّي أعمل عرضاً للموظف…»; the numbers are the spec's)
- **Variants**: `pattern_label_ar` ships null; no `site_name_ar` on the employee level across two sites (PD-314 debts); the row total «fabricates» −112 h the day cells refuse — record all three
- **Cross-module**: D3

### M4-S-161 · The comparison reads' population is the department's employment contracts as of the period (never `attendance_record.department_id`); an assignment-less contract still counts (the divisor is employed contracts)
- **Rules**: M4-R-N1, M4-R-O4
- **Preconditions**: T30's P6 (an assignment-less contract, a third of the declaration)
- **Fixture**: —
- **Actions**: `GET /attendance/mismatch?person=P1` alone
- **Expected UI**: —
- **Expected calculation**: `declared_hours` for P1 is still a THIRD (the divisor counts P6 even when filtered out)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-313 amended)
- **Variants**: —
- **Cross-module**: —

### M4-S-162 · Tenancy on the comparison reads: `asStaffOf(LE-2)` on `{}`, `?contract=`, `?person=`, `?department=`, `?site=` of entity 1 → 200 empty (mismatch) / empty vs 404 (roster-vs-actual per subject kind)
- **Rules**: M4-R-Q3
- **Preconditions**: `FX-LE2`
- **Fixture**: —
- **Actions**: the five shapes on each route
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: as the title, positive controls first
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: DX

### M4-S-163 · The `roster_mismatch` DETECTOR: `detectRosterMismatches(ctx, period)` raises items with subject `{employment_contract_id, period}` and the six-field evidence for rows beyond the default band — and nothing in production ever calls it
- **Rules**: M4-R-N2, M4-R-T14
- **Preconditions**: T33's world (four findings, two controls); `pnpm dev`
- **Fixture**: —
- **Actions**: call the job with the test harness → 4 items; then, on the running app, wait / look for any route or schedule that invokes it; `GET /attendance/mismatch` → `review_queue_item_id`
- **Expected UI**: per validation §7-11 T-13's rows carry the queued item; T-7 shows `roster_mismatch` items after the month's data lands
- **Expected calculation**: 4 items (6 rows, 2 within the band)
- **Expected API**: the GET's `review_queue_item_id` non-null for the four
- **Expected DB**: —
- **Oracle**: none — spec-derived (`QA-106`'s Tadamon 260 vs 310 and JPMC's rest positions are the reference cases the detector exists for)
- **Predicted at baseline**: on the running app `review_queue_item_id` is null for EVERY row and no `roster_mismatch` item ever appears except the seed's ten — no route, no scheduler (PD-337) — `QA-142`
- **Variants**: the detector uses the SAME `computeMismatchRows` as the GET (exactly two callers) — a divergence is impossible by construction; assert by mutation
- **Cross-module**: D7 (who owns the trigger)

### M4-S-164 · The mismatch tolerance is an unsourced constant: `DEFAULT_MISMATCH_TOLERANCE_SECONDS = 14400` (4 h) with no rule kind behind it; the T-13 slider's default equals it (PD-311 corrected the 6 h seed)
- **Rules**: M4-R-N1
- **Preconditions**: T-13 open
- **Fixture**: —
- **Actions**: read the slider's initial value; `GET /attendance/mismatch` without `tolerance_seconds`
- **Expected UI**: slider at 4 h
- **Expected calculation**: n/a
- **Expected API**: `tolerance_seconds 14400` echoed
- **Expected DB**: —
- **Oracle**: none — spec-derived (existing `QA-52` — `unconfirmed`)
- **Variants**: —
- **Cross-module**: D0 (should it be a `rule` kind?)

### M4-S-165 · Out-of-roster attendance in the comparisons: an unaccepted out-of-roster record's `actual_hours` contributes 0 (Σ payable) while its `device_seconds` are real — T-13/T-14 under-read a worked rest day until acceptance
- **Rules**: M4-R-N1, M4-R-F8
- **Preconditions**: S-074 before acceptance
- **Fixture**: —
- **Actions**: `GET /attendance/mismatch`; `GET /attendance/roster-vs-actual?person=`
- **Expected UI**: T-14's Friday cell shows `0`? or the device hours? — per spec «actual (Σ payable_seconds)» → 0 (a rest day with a recorded zero) although `rest_days_worked` needs POSITIVE hours → the Friday is NOT listed as worked until accepted
- **Expected calculation**: `actual` excludes the withheld day; `rest_days_worked` empty
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (a consequence of `QA-126`'s gate)
- **Variants**: after acceptance both move
- **Cross-module**: D5

## O. The screens — T-1…T-14, A-15, A-17, A-20

### M4-S-166 · T-1: a row is a CONTRACT; rows of one person group under a name header carrying the person's day totals AND the >16 h / >24 h alerts; `contract_count`; `site_id` null across sites
- **Rules**: M4-R-O1, M4-R-H1
- **Preconditions**: FX-WIT-MAY (عتويل, two A2 contracts, 05-24 = 20 h person-day) — or S-095's P2
- **Fixture**: `GET /attendance/grid?department=CEM-D05&period=2026-05`
- **Actions**: read the group; open T-1
- **Expected UI**: one name header «عتويل», two contract rows beneath, the header's day total on 05-24 `20` with the «> 16 س» alert badge (PRD §6.4.1: «which is also where the >16 h and >24 h person-level alerts surface»)
- **Expected calculation**: `contract_count 2`; `totals.actual` = the sum of both rows; `alerts` = the open `over_16h_person_day` for 05-24; `groups_with_alerts 1`
- **Expected API**: `GridPersonGroup {alerts: [...], totals: {actual, matloub, basic, ot_authorised, ot_unauthorised, rest, holiday}}`
- **Expected DB**: —
- **Oracle**: **T1 workbook** — عتويل's two 248 h contracts (X5 §4; req FR-EMP-16: «16h/day for 31 consecutive days»)
- **Predicted at baseline**: `alerts: []` and `basic/ot/rest/holiday: null` are HARD-CODED on every group (`grid.service.ts` L654–662) — the header never shows the alert; `groups_with_alerts` is always 0; the classification buckets are «—» in the grid payload (T-1's footer is M5's separate `/classification/summary`, which the site roles cannot read — `QA-119`) — `QA-138`
- **Variants**: T-4 for the same person DOES read the alerts (from the open items, PD-246) — the two screens disagree
- **Cross-module**: D5

### M4-S-167 · Four facts per cell with precedence: value (`hours` string ≤ 1 dp HALF-UP, no trailing zero; blank ≠ `0`), tint, corner mark (adjustment ≠ grace / override), underline (source); site colour on the group header only
- **Rules**: M4-R-O2, M4-R-P1
- **Preconditions**: `FX-DEPT` with: a device 8 h day; a day with a discretion; a grace-only day; a recorded zero; a blank; an out-of-roster day; a Friday rest; a PH; a `مقترح` day
- **Fixture**: —
- **Actions**: `GET /attendance/grid`; render T-1
- **Expected UI**: value `"8"` / `"8.5"` / `"8"` (no mark for grace) / `"0"` visibly different from blank; tints `عمل` (none) / `راحة` slate / `جمعة` / `عطلة رسمية` amber / `خارج الروستر` violet / `غياب` red for the recorded zero on a work day; underlines solid/dashed/dotted; the corner mark on the discretion day only; the site dot on the header
- **Expected calculation**: `hoursOf`: `28800 → "8"`, `30600 → "8.5"`, `29700 → "8.3"` (8.25 → HALF-UP)
- **Expected API**: `GridCell {day, hours, kind, source, adjusted, crosses_midnight, locked, out_of_roster, record_id, version}`
- **Expected DB**: —
- **Oracle**: **T1** — Phosphate row 53 (31 written zeros) vs row 42 (31 blanks): the −59.62 case is why blank ≠ 0
- **Predicted at baseline**: the recorded zero on a work day renders `عمل`, never `غياب` (no producer — PD-245); `إجازة معتمدة` never; a worked PH violet not amber (`QA-151`); the display rounding is HALF-UP to 1 dp (PD-226) and is display-only (S-171)
- **Variants**: `adjusted` true for a from-to CORRECTION? — no adjustment row is written (PD-257) → the corner mark does NOT render for a corrected clock — record
- **Cross-module**: D5 (`day_kind` becomes phase 4's)

### M4-S-168 · Editing: F2 opens the in-place editor (hours or from-to; reason + note inline for an existing record); Enter commits and moves down; Tab commits and moves along the day axis; Esc reverts; an unchanged hours text commits nothing; a new adjustment never inherits the previous note; `version: null` → «أعد تحميل الشبكة»
- **Rules**: M4-R-O3, M4-R-F9, M4-R-G5
- **Preconditions**: T-1 as `qa.sitemgr` (both codes) on `FX-DEPT`
- **Fixture**: a blank cell, an existing `آلي` cell
- **Actions**: the keyboard path; the network tab
- **Expected UI**: blank cell → from-to fields → `POST /attendance/manual` on Enter; existing cell → hours + reason + note → `PUT /attendance/{id}` with `expected_version`; Esc reverts without a call; Enter on an unchanged value → no call; the reason/note fields reachable by keyboard (PRD: «keyboard-driven grid entry»)
- **Expected calculation**: n/a
- **Expected API**: as above; `expected_version` never defaulted
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §2.1: search-as-you-type, full keyboard navigation, immediate re-sort)
- **Variants**: CF-50 (a): Tab COMMITS and moves, so the kind/reason/note fields are mouse-only — a keyboard-only supervisor cannot pick a reason; (b): a note typed against unchanged hours is DISCARDED on Enter — both recorded as owner calls
- **Cross-module**: —

### M4-S-169 · Totals are server-side over the FULL set with row counts: per row actual · المطلوب; per column department day total and headcount present; `exceptions_only` narrows `total_row_count` but not `totals`/`column_totals`; the population is the contract's department as of the period
- **Rules**: M4-R-O4, M4-R-Q6
- **Preconditions**: `FX-DEPT` + `inv-09`'s golden `'14'`
- **Fixture**: —
- **Actions**: `GET /attendance/grid?…&exceptions_only=true` vs without; render T-1's footer
- **Expected UI**: the `RowCount` footer states the count; the footer never re-derives client-side
- **Expected calculation**: `totals` identical under the filter; `total_row_count` differs; `matloub` null where no roster
- **Expected API**: `column_totals[d] {actual, headcount_present, locked false}`
- **Expected DB**: —
- **Oracle**: **T1-negative** — L2's 42,368 JOD hidden by a filter (req §7-6)
- **Variants**: a record whose `department_id` differs from the contract's (an F5 record) is counted under the CONTRACT's department (PD-227)
- **Cross-module**: D10 (INV-9)

### M4-S-170 · A night shift renders once on its entry day with a crossing marker; the BR-5a split (from the record's CURRENT `day_classification`) shows in the tooltip only when a split was applied
- **Rules**: M4-R-O5, M4-R-S2
- **Preconditions**: S-038 + M5's FX-WIT-MAY crossing (05-24 → 05-25 عيد الاستقلال)
- **Fixture**: —
- **Actions**: render T-1 for both months; hover
- **Expected UI**: one cell per night with the marker; the May crossing's tooltip shows the holiday split (6 h) after classification; an ordinary night shows no split
- **Expected calculation**: `crosses_midnight true`; `midnight_split` null unless `midnight_split_applied`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** (265 crossings, one cell each)
- **Variants**: M5's `QA-113` predicts a split on EVERY ordinary night — the T-1 tooltip is where a tester would SEE it (M5-S-119)
- **Cross-module**: D5

### M4-S-171 · PD-226: the wire `hours` string is HALF-UP to 1 dp for DISPLAY only — no write path parses it back; `"8.3"` round-trips to nothing
- **Rules**: M4-R-O2, M4-R-T4
- **Preconditions**: a record `29700 s` (8.25 h → `"8.3"`)
- **Fixture**: —
- **Actions**: read the cell; F2 on it and commit UNCHANGED (`"8.3"` shown); inspect the network; `grep -rn "hours" app/src/api/attendance.ts` for any parse of the display string into seconds
- **Expected UI**: no `PUT` on an unchanged commit
- **Expected calculation**: the stored 29,700 never becomes 29,880 (8.3 h)
- **Expected API**: —
- **Expected DB**: `payable_seconds 29700` unchanged
- **Oracle**: none — spec-derived (PD-226; `QA-MASTER.md` §7)
- **Variants**: the F2 HOURS mode on a changed value sends `to_seconds` from `Hours.fromDecimalHours(text)` — `"8.3"` typed BY the user is 29,880 s (a legitimate new value, not a round-trip)
- **Cross-module**: DX

### M4-S-172 · T-2 is a DAY slice of the department grid, T-3 a WEEK across at most two months (rows the union); suggested fill pre-loaded; out-of-roster rows violet with positive acceptance; touch targets ≥ 44 px; after signing DS-59 locked
- **Rules**: M4-R-O6, M4-R-O14
- **Preconditions**: `FX-DEPT`; a tablet viewport (768 px); week 28 Aug – 3 Sep
- **Fixture**: —
- **Actions**: open T-2/T-3; measure targets; sign
- **Expected UI**: T-2 `cells[day−1]`; T-3 two `useGrid` calls; rows unioned; ≥ 44 px; the sign locks
- **Expected calculation**: n/a
- **Expected API**: `GET /attendance/grid` × 1 (T-2) / × 2 (T-3); `GET /daily-sheets?department=&date=` once the department is known
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-290)
- **Variants**: the T-2 mockup's sign-off PIN modal (`docs/samples`) does not exist — the sign is a session POST; record the difference for the owner
- **Cross-module**: —

### M4-S-173 · T-4: per-contract strips, person-day totals, alerts READ from the open items, `degraded_to_day_sum` stated per day, conflict marks; `text-[7px]` fails AA
- **Rules**: M4-R-O7, M4-R-H3
- **Preconditions**: S-095's person
- **Fixture**: —
- **Actions**: `GET /attendance/person-month?person=&period=`; render
- **Expected UI**: two strips; the alert line on the 17 h day; «فحص مجموع اليوم» where degraded
- **Expected calculation**: `PersonMonthResponse.alerts` = the open `over_16h/24h` items (never a live `AlertsService` call — PD-246)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** (عتويل — the canonical two-contract person)
- **Variants**: `T04EmployeeMonth.tsx:233`'s `text-[7px]` (existing `QA-47`)
- **Cross-module**: D5 (the classification strip is M5-S-1xx's)

### M4-S-174 · T-5: batch list (source, window, counts, quarantined), upload with a device picker for the device formats, the cleaning report by tab, rerun with a mandatory reason
- **Rules**: M4-R-O8, M4-R-A13
- **Preconditions**: `FX-AUG` import history; session `qa.sitemgr`
- **Fixture**: —
- **Actions**: open T-5; upload; open the report; rerun
- **Expected UI**: the list paged at 50 newest first; the device picker required for `biotime_export`/`filo_xls`; tabs quarantine / repaired / duplicates; «إعادة التشغيل» asks for a reason
- **Expected calculation**: n/a
- **Expected API**: `GET /imports`, `POST /imports`, `GET /imports/{id}/cleaning-report` (polled), `POST /imports/{id}/rerun`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: the prototype import history credits a SUSPENDED account (`U-160`) with an upload — existing `QA-72`
- **Cross-module**: —

### M4-S-175 · T-6: raw punches for a person/ENTRY-day on an LTR 24 h timeline, pairing decisions, exact seconds, manual pairing with a reason, «سجل الإصلاحات» from the day's non-machine pairs
- **Rules**: M4-R-O9, M4-R-D8
- **Preconditions**: S-038 (ناجح 31 July); an orphan pair to repair
- **Fixture**: —
- **Actions**: open T-6 on 31 July; pair the orphans with a reason
- **Expected UI**: in 17:44 → out 06:00 next day, 44,160 s, one pair on 31 July; the repair listed with the actor (gate §3 item 3 — GREEN at the walk)
- **Expected calculation**: n/a
- **Expected API**: `GET /punches?person=&date=2026-07-31`; `POST /punches/pair`
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july**
- **Variants**: no audit endpoint for the repair history — the list is the day's `manual`/`manual_pair` pairs (T16 note)
- **Cross-module**: —

### M4-S-176 · T-7: the rail from the list response, items with age/due/role, the four actions, candidates when present, accept/return for foreign candidates; no pager; the defer note collected and not sent
- **Rules**: M4-R-O10, M4-R-I4
- **Preconditions**: `FX-AUG`; session `qa.sup`
- **Fixture**: —
- **Actions**: open T-7; each action; a defer with a note; scroll past 50
- **Expected UI**: title «إجراءات تحت التحقق»; twenty rail entries (five greyed); the defer note field present; no pager (page 1 + the server's total)
- **Expected calculation**: n/a
- **Expected API**: `POST /review-queue/{id}/defer {until, reason_code_id}` — the note absent from the body (T17 debt)
- **Expected DB**: —
- **Oracle**: none — meeting-derived (the customer's rename, third meeting §3)
- **Variants**: M5's `QA-124` (the decide payload's auto-reason) sits on the same screen
- **Cross-module**: D5

### M4-S-177 · T-8 (Touch): from → to, reason, note, ceiling feedback from the 422 `details`; the record id and `expected_version` from the department grid; a day with no record is not adjustable; the history shows only the session's own writes — `GET /attendance/{id}` does not exist
- **Rules**: M4-R-O11, M4-R-F5
- **Preconditions**: T-8 as `qa.sitemgr`
- **Fixture**: an existing record; a blank day
- **Actions**: pick an employee and a day; submit 1 h 30 → 422; submit 45 min → 200; reload the page; look for the history
- **Expected UI**: «لا سجل لهذا اليوم — أدخله من T-1/T-2» on the blank day; the ceiling message with `ceiling_seconds`; after reload the history is EMPTY (per PRD §6.4 T-8/T-6 the applied repairs and adjustments are shown «and by whom»)
- **Expected calculation**: n/a
- **Expected API**: per spec §4 (PD-145) `GET /api/attendance/{id}` → one record with its history
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: the route is absent from every controller (`QA-153`); T-8 renders only `useAdjust`'s own results (CF-49)
- **Variants**: `qa.sup` opening T-8 → the screen is registered on `adjustment.create`, which the supervisor lacks → not in the sidebar (S-193)
- **Cross-module**: —

### M4-S-178 · T-9 prints per client template (phase 8's PDF later): both signature blocks, the supervisor's live, the client's pending; the print is a GET in a new tab
- **Rules**: M4-R-L4, M4-R-O14
- **Preconditions**: S-135
- **Fixture**: —
- **Actions**: open T-9 → print
- **Expected UI**: print-ready HTML; `text-[9px] slate-300` footer fails AA (existing `QA-47`)
- **Expected calculation**: n/a
- **Expected API**: `GET /daily-sheets/{id}/print`
- **Expected DB**: —
- **Oracle**: none — meeting-derived (FR-ATT-7 «each in its own template» — the per-client TEMPLATE has no `daily_sheet_template` table in any phase, CF-39)
- **Variants**: —
- **Cross-module**: D8/D10

### M4-S-179 · T-10/T-11 (Touch, PWA): T-10 renders from the local stores with today's department, suggested fill, exceptions, sign-off; T-11's five cards with their exact semantics
- **Rules**: M4-R-O12, M4-R-M8
- **Preconditions**: `FX-TAB`
- **Fixture**: —
- **Actions**: walk both screens online and offline
- **Expected UI**: T-10 functional offline (warm start); T-11: outbox depth, last successful sync (server time) + last local attempt beneath, slice age + window, conflicts (site-scoped), «تحديث» + «مزامنة الآن», the «الاتصال» override
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (tablet guide §5)
- **Variants**: `Num` has no hours-string branch (T-10 renders the decimal in a `num` span — T19 debt); T-11's device class is inferred Touch (`QA-03`)
- **Cross-module**: —

### M4-S-180 · T-12 / A-15 / A-17 / A-20 are server-wired: T-12 cards + rules editor + manual pull («إعلام الآن» flashes without a route); A-15 registry CRUD + retire; A-17 create with a REQUIRED file, revoke, outstanding list; A-20 matrix preview → save with symmetric update
- **Rules**: M4-R-O13
- **Preconditions**: sessions per screen
- **Fixture**: —
- **Actions**: one write per screen; the network tab
- **Expected UI**: no seed data remains on the wired parts; A-17 refuses submit without a file; A-20 canonicalises each unordered pair once
- **Expected calculation**: n/a
- **Expected API**: A-15 `POST/PUT /devices`, `POST /devices/{id}/retire`; A-17 multipart `POST /overtime-authorizations`, `POST …/revoke`, `GET /overtime/unauthorised`; A-20 `PUT /travel-matrix {preview}`; T-12 `GET /devices/health`, `PUT /devices/alert-rules`, `POST /devices/{id}/pull`
- **Expected DB**: —
- **Oracle**: none — spec-derived (P3-T18)
- **Variants**: `ALERT_ROLES` is a hand copy of seed-data's `ROLES` and `DEFAULT_RULES`' «مشرف الموقع» matches no option (T17 debt)
- **Cross-module**: —

### M4-S-181 · Device classes and density: T-1/T-4/T-7 Dual collapse at the breakpoint; the six Touch screens ≥ 44 px with one primary action; DS-56 density on T-1's desktop; the day axis LTR inside RTL on T-1/T-3/T-4/T-13/T-14 — a visual walk (no browser automation)
- **Rules**: M4-R-O14
- **Preconditions**: a desktop and a 768 px viewport
- **Fixture**: —
- **Actions**: walk the fourteen screens; measure targets; check the day header direction
- **Expected UI**: as PRD §6.0 and screens.md L22–31
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — design (existing `QA-57` widened by M3 to R-6/R-7; here the five T screens)
- **Variants**: —
- **Cross-module**: DX

### M4-S-182 · The T-1 classification footer and the group buckets: the footer comes from M5's `GET /classification/summary` (denied to the site roles), the payload's buckets are null — a supervisor sees «—» everywhere
- **Rules**: M4-R-O4, M4-R-O1
- **Preconditions**: a classified month; session `qa.sup`
- **Fixture**: —
- **Actions**: open T-1 as `qa.sup`; observe the footer's request and the group totals
- **Expected UI**: per PRD §6.4.1 the row shows basic · OT (auth/unauth) · rest · holiday
- **Expected calculation**: n/a
- **Expected API**: `/classification/summary` → 403 for `qa.sup` (`QA-119`); the grid's `basic: null`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: «—» on every bucket for the three site roles; the payroll accountant sees the footer but cannot open T-1 (`manage` denied) — the screen's audience and its data's permission are disjoint
- **Variants**: —
- **Cross-module**: D5/D0

## P. Schema and storage invariants

### M4-S-183 · INV-7: no record = no row; a recorded zero is a row with `payable_seconds 0`; the grid renders blank vs `0`; a count predicate over `entry_date` existence ignores the numeric value — the four counts asserted separately
- **Rules**: M4-R-P1, M4-R-O2
- **Preconditions**: FX-GRID-like: row 53's 31 written zeros and row 42's 31 blanks (Phosphate)
- **Fixture**: `phosphate-july-cells.json` cells as records (`payable 0` for the zeros; none for the blanks)
- **Actions**: `GET /attendance/grid`; `SELECT count(DISTINCT entry_date) FROM attendance_record WHERE person_id = …`
- **Expected UI**: row 53 shows `0` × 31; row 42 blank × 31; visibly different
- **Expected calculation**: existence count 31 vs 0 — and the SS day count reads existence + day kind, never the value (M5-S-136 / M7)
- **Expected API**: `hours: "0"` vs `hours: null`
- **Expected DB**: —
- **Oracle**: **T1 workbook** (X7 §3.4 — the −59.62 JOD case)
- **Variants**: Tadamon's 33 punch-less rows → no row (`c8`)
- **Cross-module**: D6

### M4-S-184 · INV-10 on the attendance tables: `DELETE` refused for the app role on `punch_event`, `punch_pair`, `attendance_record`, `attendance_adjustment`, `review_queue_item`, `device_alert`, `sync_*`; `attendance_adjustment` has no UPDATE either; the paste diff is the one in-memory exception
- **Rules**: M4-R-P2
- **Preconditions**: the app role
- **Fixture**: —
- **Actions**: `DELETE`/`UPDATE` each as the app role
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `42501` on every DELETE; on `attendance_adjustment` UPDATE too; `punch_event` UPDATE only on the six columns
- **Oracle**: none — spec-derived (PD-107; the GRANT blocks)
- **Variants**: a wrongly-written grace row is permanent (S-064)
- **Cross-module**: D0

### M4-S-185 · INV-18: an unknown badge quarantines with a queue item and never auto-creates a person; an ambiguous badge (two DIFFERENT persons) likewise; quarantined events retained after clearing
- **Rules**: M4-R-P3, M4-R-B1
- **Preconditions**: S-015
- **Fixture**: —
- **Actions**: clear the items; count persons and punches
- **Expected UI**: —
- **Expected calculation**: `person` count constant; punches present
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (24 missing BioTime ids; 120 FILO badges)
- **Variants**: —
- **Cross-module**: D2

### M4-S-186 · The record CHECKs refuse the impossible shapes by name: manual times without a manual pair; `times_unknown` with times; acceptance `by` without `at`; acceptance on a non-out-of-roster row; `captured_offline` without a slice; a negative payable; a duplicate `(person, contract, entry_date)`
- **Rules**: M4-R-P4
- **Preconditions**: owner SQL
- **Fixture**: seven INSERT/UPDATE attempts
- **Actions**: run each
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `23514` naming `attendance_record_manual_pair` / `times_unknown_has_no_times` / `acceptance_complete` / `acceptance_only_out_of_roster` / `offline_has_capture` / the `>= 0` CHECK; `23505` on the UNIQUE
- **Oracle**: none — spec-derived (`0301` L99–118)
- **Variants**: `punch_pair_order` (`out_at = in_at`) `23514`; `punch_pair_manual_has_no_events`; `punch_pair_duration_is_exact` (a stored duration ≠ the instants)
- **Cross-module**: —

### M4-S-187 · The adjustment CHECKs and the payable guard: `grace` with `from ≠ to` refused; `discretion`/`correction` without a reason refused; one grace per (record, rule); an `UPDATE attendance_record SET payable_seconds` outside the GUC refused by `attendance_payable_only_by_layer()`; `version` moves only on the seven columns
- **Rules**: M4-R-P5, M4-R-F1, M4-R-F9
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: the attempts; then `SELECT set_config('tajwal.payable_recompute','on',true)` and the UPDATE inside one transaction
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: the CHECKs; the guard's exception text; the GUC path succeeds; `version` unchanged by a payable-only UPDATE
- **Oracle**: none — spec-derived (PD-110/PD-111/PD-201)
- **Variants**: —
- **Cross-module**: —

### M4-S-188 · The queue CHECKs: resolved is complete; unresolved is clean; deferred has both; escalated has a time; assignment complete; `assigned_to` has no FK (a deleted user's id stays); a NULL `due_at` is invisible to the job forever
- **Rules**: M4-R-P6, M4-R-I5
- **Preconditions**: owner SQL
- **Fixture**: an item with `due_at NULL`
- **Actions**: the CHECK attempts; run the escalation job
- **Expected UI**: —
- **Expected calculation**: the NULL-due item is never escalated (three-valued logic)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (P3-FIX-05's reason for writing the SLA at detection)
- **Variants**: —
- **Cross-module**: —

### M4-S-189 · The authorisation / device / sheet / sync CHECKs by name — and A-17's own prototype seed (71/60, 340/300) is unrepresentable under `ceiling_not_exceeded`
- **Rules**: M4-R-P7, M4-R-J3
- **Preconditions**: owner SQL
- **Fixture**: OTA-2603's shape `consumed 71 h / ceiling 60 h`
- **Actions**: INSERT; the sheet and sync CHECKs
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `23514` on `overtime_authorization_ceiling_not_exceeded` — phase 4 must CLAMP (M5-S-042) rather than let it raise; `device_pull_count_only_on_success`; `daily_sheet_client_signed_needs_supervisor`; `sync_outbox_receipt_target_matches_kind`
- **Oracle**: none — spec-derived (CF-35)
- **Variants**: —
- **Cross-module**: D5

### M4-S-190 · `punch_event` is partitioned monthly by `punched_at`; a punch in a month with no partition fails loudly; `attendance_record.department_id` nullable while the grid keys on it — a NULL disappears from T-1
- **Rules**: M4-R-P8
- **Preconditions**: owner SQL; a punch dated 14 months ahead; a record with `department_id NULL`
- **Fixture**: —
- **Actions**: INSERT the punch; `GET /attendance/grid` for the record's department
- **Expected UI**: the record absent from every department's T-1
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: `no partition of relation "punch_event" found` on the far punch — the partition job never runs (M1's `QA-92`)
- **Oracle**: none — spec-derived (CF-39)
- **Variants**: a department-less contract is excluded from the sync slice by decision (PD-309) — the same person vanishes from T-10 too
- **Cross-module**: DX

## Q. API, permissions, tenancy, envelope

### M4-S-191 · Every attendance route declares one of the fourteen codes (or an OR); the guard is fail-closed; no `attendance.queue.read` exists; the two-code routes accept EITHER
- **Rules**: M4-R-Q1
- **Preconditions**: `FX-ACC`
- **Fixture**: the controller listing (`RULES.md` §Q / `scratchpad/routes.tsv` method from M1)
- **Actions**: enumerate `@RequirePermission` per route; call `GET /sync/reference-data` as `qa.audit` (sync_status.read only) and `qa.sup` (manage only); `GET /devices` as `qa.sup`
- **Expected UI**: —
- **Expected calculation**: 40+ routes, every one decorated
- **Expected API**: both sessions 200 on the OR routes; `qa.sup` 403 on `GET /devices` (neither `device.manage` nor `import.run`)
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-90`)
- **Variants**: —
- **Cross-module**: D0 (M1-S-093's «matrix codes declared by no route»: all fourteen attendance codes ARE declared)

### M4-S-192 · The grid cells that bite, role by role: `data_entry` 403 everywhere; `hr`/`payroll_accountant` no T-1/T-2/T-3/T-10 (manage) but T-4/T-13/T-14/T-9 reads; `internal_auditor` reads health/sync/metrics/sheets; `external_client_rep` no T screen at all
- **Rules**: M4-R-Q2
- **Preconditions**: `FX-ACC`
- **Fixture**: —
- **Actions**: each role × `GET /attendance/grid`, `POST /attendance/manual`, `GET /review-queue`, `GET /devices/health`, `GET /sync/status`, `GET /metrics/attendance`, `GET /daily-sheets`
- **Expected UI**: the sidebar per role (`me.permissions`)
- **Expected calculation**: n/a
- **Expected API**: the matrix's A/D cells exactly (`matrix.ts` L1355–1470)
- **Expected DB**: —
- **Oracle**: none — build-authored; **the role names contradict the cells**: «مدخلة بيانات» enters nothing (`QA-154`)
- **Variants**: —
- **Cross-module**: D0

### M4-S-193 · The site supervisor's split: `manage` (T-1/T-2/T-3/T-10 entries) and `punch.manage` and `queue.manage` — but NOT `adjustment.create`: F2 on a BLANK cell → 201; F2 on an EXISTING cell → 403; T-8 not in the sidebar; `import.run`/`ot_authorisation.manage` denied
- **Rules**: M4-R-Q2, M4-R-O3, M4-R-O11
- **Preconditions**: T-1 as `qa.sup`
- **Fixture**: a blank cell and an existing cell
- **Actions**: F2 + Enter on each
- **Expected UI**: per PRD §6.4.1 the F2 editor is the supervisor's daily tool for BOTH shapes
- **Expected calculation**: n/a
- **Expected API**: `POST /attendance/manual` 201; `PUT /attendance/{id}` 403
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-90`); the customer's own words make the PM the discretion authority (v3) but say nothing about a correction
- **Predicted at baseline**: as the title — `QA-154`
- **Variants**: `department_head` holds `adjustment.create` but not `punch.manage` (cannot repair a pair)
- **Cross-module**: D0

### M4-S-194 · Envelope and named codes: every non-2xx is the five-key envelope; the phase-3 domain codes each surface with their `details`; a Nest-native 404 on an unknown route has no named code (existing `QA-95`)
- **Rules**: M4-R-Q4
- **Preconditions**: the refusals from S-065/S-069/S-070/S-077/S-086/S-089/S-119/S-120/S-122/S-128/S-135 collected
- **Fixture**: —
- **Actions**: assert `code ∈ DOMAIN_ERROR_CODES` and the `details` type per code
- **Expected UI**: T-8/T-1 render `message_ar`
- **Expected calculation**: n/a
- **Expected API**: `AttendanceRecordExists`, `AttendanceRecordVersionConflict`, `DiscretionCeilingExceeded`, `PayableWentNegative`, `NotOutOfRoster`, `NoRuleResolves`, `PreviewStale`, `SegregationOfDuties`, `DailySheetAlreadySigned`, `ImportBatchNotRerunnable`, `DeviceSerialExists`, `DeviceRetired`, `ComparisonSubjectNotFound`, `ValidationFailed`
- **Expected DB**: —
- **Oracle**: none — spec-derived (CONVENTIONS §4; PD-212/PD-251)
- **Variants**: the refusals with NO named code go to `QA-80`'s list: a `PUT` on a locked (signed) cell; `punch_pair_order` through `POST /punches/pair`; a fractional `threshold_hours_per_period` (`RangeError`); an offline `sheet_sign` on an unknown slice (a 500 on the receipt FK before review B — assert it is now a `rejected`)
- **Cross-module**: DX

### M4-S-195 · Query-string coercion on every attendance GET: `exceptions_only=true`, `breaching_only=1`, `include_cleaned=false`, `overdue=0`, `page=2`, `covers_days=7`, `limit=5`, `blocks_close=true`, `mismatch_only=true`, `tolerance_seconds=3600` parse; garbage → 422, never 500
- **Rules**: M4-R-Q4
- **Preconditions**: sessions per route
- **Fixture**: —
- **Actions**: each route with a good and a garbage value
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: 200 / 422
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-294/PD-300/PD-303/PD-345)
- **Variants**: `?tolerance_seconds=007` → 7 (record); M3's raw-query GET-list class (`QA-110`) — none of the attendance lists takes a raw record (assert by 422 on `?period=2026-13`)
- **Cross-module**: DX

### M4-S-196 · Status codes are about the resource: `POST /attendance/manual` 201; suggest/paste/apply/accept/revoke/sign/rerun/pair 200; `POST /devices/{id}/pull` 201; `POST /sync/outbox` 201 iff a new receipt; `POST /overtime-authorizations`/`POST /devices` 201 — and the idempotency interceptor replays whatever was answered
- **Rules**: M4-R-Q5
- **Preconditions**: the routes
- **Fixture**: an `Idempotency-Key` on `POST /attendance/manual` sent twice
- **Actions**: call each once; the keyed pair
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: as the title; the second keyed call replays 201 with the same body (M1's interceptor law)
- **Expected DB**: one record
- **Oracle**: none — spec-derived (PD-178/PD-209/PD-219)
- **Variants**: a 409 under an `Idempotency-Key` (PD-97's class) → the envelope, never a bare 500
- **Cross-module**: DX (M1-S-1xx idempotency)

### M4-S-197 · The `scoped()` sweep (PD-310's class): every attendance LIST under `asStaffOf(LE-2)` returns only its own rows and totals — grid, person-month, imports, punches, unresolved punches, review-queue + rail, devices, health, alert rules, matrix, metrics, daily sheets, sync status, mismatch, roster-vs-actual, authorisations, unauthorised
- **Rules**: M4-R-Q3, M4-R-T11
- **Preconditions**: `FX-LE2` with one of everything
- **Fixture**: —
- **Actions**: seventeen GETs as each entity, positive controls first
- **Expected UI**: —
- **Expected calculation**: LE-1's counts unchanged by LE-2's rows and vice versa
- **Expected API**: empty/zero (lists) or 404 (by-id), never a foreign row
- **Expected DB**: —
- **Oracle**: none — spec-derived (`tenancy-probe.spec.ts`'s 18 probes; P3-FIX-10's leak shape: a `FILTER (WHERE …)` matched by the `WHERE` regex)
- **Variants**: the queue's `kindsRail` resolves the SLA on `principal.legalEntityId` while the counts follow `ctx.scopes` (T26 debt) — a multi-entity data scope shows a rail whose SLA is the home entity's
- **Cross-module**: DX (`QA-44`)

### M4-S-198 · PD-248: `PUT /travel-matrix` and the queue helper scope on the account's HOME entity, not `data_scope` — a session whose data scope spans two entities cannot write the second entity's pair
- **Rules**: M4-R-Q3, M4-R-H5, M4-R-T7
- **Preconditions**: a user homed in LE-1 with a data scope covering LE-2's sites (owner SQL)
- **Fixture**: `PUT /travel-matrix [{LE-2 site A, LE-2 site B, 90}]`
- **Actions**: PUT; `GET /review-queue?site=<LE-2 site>`
- **Expected UI**: —
- **Expected calculation**: per CONVENTIONS §5 the data scope is the boundary
- **Expected API**: the PUT → 404 (the sites are «not in the caller's entity» by the HOME predicate) although the data scope includes them; the queue list likewise narrowed
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-248 «recorded as a tree-wide divergence, NOT changed»)
- **Variants**: —
- **Cross-module**: DX (`QA-44`)

### M4-S-199 · Instants on the wire are ISO with an offset everywhere in attendance; `GET /punches/unresolved` still renders `timestamptz::text` (the one recorded exception)
- **Rules**: M4-R-Q7
- **Preconditions**: the reads
- **Fixture**: —
- **Actions**: assert `instantString` on every instant field of every attendance response
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: all pass except `unresolved`'s fields (T32 debt) — record the exact fields
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-241/PD-321 §2)
- **Variants**: —
- **Cross-module**: DX (memory `instants-on-the-wire`)

### M4-S-200 · Person-identifying grid reads are audited once per REQUEST (not per cell); documents (authorisation PDFs) are served through signed short-lived URLs, never a public path
- **Rules**: M4-R-Q6
- **Preconditions**: a grid load of 456 × 31; an authorisation with a document
- **Fixture**: —
- **Actions**: load; count `audit_event` rows; fetch the document URL after its TTL
- **Expected UI**: —
- **Expected calculation**: one audit row per grid load
- **Expected API**: the expired signed URL → 403/404
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §7 «Security»; `QA-45`'s per-request vs per-row question)
- **Variants**: —
- **Cross-module**: D0 (`QA-45`)

## R. Corpus, case-bank and evidence-ladder oracles

### M4-S-201 · The evidence ladder is per site and never averaged: every corpus assertion in this module carries its tier; «99.6 %» is Phosphate's presence figure alone; Cementra/JPMC have NO attendance evidence
- **Rules**: M4-R-R1, M4-R-R14
- **Preconditions**: this catalog
- **Fixture**: the `Oracle` field of every scenario
- **Actions**: `grep -c "T1" SCENARIOS.md`; check no scenario blends Attarat or Tadamon into a Phosphate rate
- **Expected UI**: —
- **Expected calculation**: the tally in `SELF-REVIEW.md` §3
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (`docs/ops/attendance-evidence-ladder.md`)
- **Variants**: a migration/UAT baseline that treats a Cementra month with no evidence as absence is the error the ladder names («لا بصمة لا تعني لا عمل»)
- **Cross-module**: D11 (opening baselines)

### M4-S-202 · C1 through the real ingest path: 798/762, 45 collapsed, 13 discarded, `1560 = 1557 + 3`, the residue ≤ 148 with an action row per difference — and `requirements.md`'s own C1 row still says 49/172
- **Rules**: M4-R-R2, M4-R-C2, M4-R-C3
- **Preconditions**: `FX-JULY`
- **Fixture**: —
- **Actions**: `c1`'s one heavy `it()`; open `docs/requirements.md` L495 and `analysis/excel-07-analysis.md` L309–313
- **Expected UI**: —
- **Expected calculation**: the corrected set; the T2/X7 documents carry the superseded parser's numbers (`QA-152`)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:transaction-july** vs **T2 (stale)**
- **Variants**: —
- **Cross-module**: — (documentation debt for the owner)

### M4-S-203 · C2–C4: TEJ465's `filo_row` pair discarded as noise; ناجح's 44,160 s on 31 July; the 15 FILO night pairs — through the repairer AND through the upload (S-010)
- **Rules**: M4-R-R3, M4-R-R4, M4-R-R5
- **Preconditions**: `FX-FILO`, `FX-JULY`
- **Fixture**: —
- **Actions**: `c2`, `c3`, `c4`; S-010's upload
- **Expected UI**: —
- **Expected calculation**: as the C rows
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus** (both fixtures)
- **Variants**: —
- **Cross-module**: —

### M4-S-204 · C5: الزغول/البياري's 68 spans (max 12.42 h, zero > 20 h), three over-24h days at exact seconds; ايمن دويرج's 11 spans > 20 h (max 93,120 s); the 18 h/day hand credit applied by nothing; OD-6 exact default keeps all three production alerts
- **Rules**: M4-R-R6, M4-R-H2
- **Preconditions**: `FX-JULY` ids 49/50/32
- **Fixture**: —
- **Actions**: `c5`'s corpus-only checks; the pipeline (S-097)
- **Expected UI**: T-4 for id 49 on 29 July: the 24 h flag; the record at 86,460 s
- **Expected calculation**: as PD-136
- **Expected API**: —
- **Expected DB**: `device_seconds 86460` (exact — never 18 h)
- **Oracle**: **T1 corpus:transaction-july**; **T1 unit** مشكلة 4 (existing `QA-10`: where does 18 come from?)
- **Variants**: an explicitly configured `nearest_quarter/per_day` policy can move the corpus margins to 86,400 (S-097); this is a separate customer policy, not the default
- **Cross-module**: D6

### M4-S-205 · C6–C7: علي ابو شوشة's two identical items; rounding as a choice — 40,920 s and 20,400 s under each granularity; `phosphate-july-cells.json`'s `note` (id 14's 40,920 s cell is 12 — a number no granularity produces)
- **Rules**: M4-R-R7, M4-R-R8
- **Preconditions**: `FX-JULY`, `FX-PHOS-CELLS`
- **Fixture**: —
- **Actions**: `c6`, `c7`
- **Expected UI**: —
- **Expected calculation**: as the C rows
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** / **T1-negative**
- **Variants**: —
- **Cross-module**: —

### M4-S-206 · C8–C9: Tadamon's hierarchy (punch beats template; 33/36 no record; the three through Phosphate's devices); FILO's foreign contractors and the resolved-with-mismatch case
- **Rules**: M4-R-R9, M4-R-R10
- **Preconditions**: `FX-TAD`, `FX-FILO`
- **Fixture**: —
- **Actions**: `c8`, `c9`
- **Expected UI**: —
- **Expected calculation**: as the C rows
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1**
- **Variants**: the two men claiming 26 vs 14 days (369.23 JOD) — a D6 threshold question (`QA-106`)
- **Cross-module**: D6

### M4-S-207 · C10 does not exist: the C bank is nine of ten at the baseline; the CSV half (`6.3` = 6:30, never 15:30) is owed to P3-T05, the check-out-clock half to phase 7 — `Q-P3-1` is the owner's call
- **Rules**: M4-R-R11, M4-R-U5
- **Preconditions**: `ls api/test/cases/c/`
- **Fixture**: —
- **Actions**: list; read `STATUS.md` L1690–1702
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit** (`07/amco-housekeeping/تحقق برمجي.md` L59–69: day 2 p.3 4.3→4.5, 6.3→6.5; day 28 p.29 6.3→6.5 — 0.6 h across 31 sheets)
- **Variants**: the CSV validator's `6.3` refusal IS built (S-006) — half the row is green without a `c10` file
- **Cross-module**: D9 (AMCO is phase 7's corpus)

### M4-S-208 · The pairing gate: 1,044/1,054 = 99.05 % with the denominator named (34 × 31); auto-pair 690/704; the presence comparison 1,050/1,054 = 99.62 % is a different number; `presence_differences` computed
- **Rules**: M4-R-R12
- **Preconditions**: S-045
- **Fixture**: —
- **Actions**: `pairing-rate.spec.ts`; the metrics endpoint
- **Expected UI**: —
- **Expected calculation**: as the title
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 corpus:phosphate-july-cells** + **T1 unit**
- **Variants**: pre-T25 the rate was 98.197 % (19/1,054 mismatches) — the gate stayed RED until the roster rule landed (PD-177)
- **Cross-module**: —

### M4-S-209 · The L validators are text `csv_upload` fixtures; the workbook is never the input; `requirements.md`'s L examples are NOT reused (phase 8's migration validators)
- **Rules**: M4-R-R13
- **Preconditions**: `cases/l/*`
- **Fixture**: —
- **Actions**: `grep -rn "xlsx\|\.xls" api/test/cases/l` (expect none); read each spec's fixture builder
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (pathologies) — PD-162/PD-163
- **Variants**: —
- **Cross-module**: D11 (`QA-78`)

### M4-S-210 · The corpus's two 24 h-loop badges: `device_seconds` at the exact seconds, the flat 18 h applied by nothing, the question to the customer unanswered
- **Rules**: M4-R-R6
- **Preconditions**: `FX-JULY` ids 49/50
- **Fixture**: —
- **Actions**: import; read the month
- **Expected UI**: T-1: cells of `24` (86,400 rounded) on the loop days, never `18`
- **Expected calculation**: 13 and 12 days > 20 h continuous for the two electricians; max 24.02 / 24.05 h
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit** (مشكلة 4; existing `QA-10`)
- **Variants**: —
- **Cross-module**: D6 (what the customer pays them is a payroll question)

### M4-S-211 · The four named Phosphate differences are the pairing gate's residue, not defects: فادي day 15 (12 h, no punch), نزية day 26 (6 h, no punch), ايمن day 27 (11 h, no punch), علي day 30 (0, a 05:40 in) — the system fills none by invention
- **Rules**: M4-R-R12, M4-R-R1
- **Preconditions**: S-045
- **Fixture**: —
- **Actions**: read the four cells after import
- **Expected UI**: T-1: three BLANKS and one blank-with-an-item (the unpaired in)
- **Expected calculation**: no record for the three punch-less days; an `unpaired_punch` for day 30
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit** مشكلة 5
- **Variants**: the customer's own answer («عملٌ خارج الموقع أم إدخال يدوي؟») decides whether a manual `يدوي` entry follows
- **Cross-module**: D6

### M4-S-212 · What the corpus CANNOT witness — and every such scenario says so: grace, ceilings, authorisations, geographic pairs, sync conflicts, mismatch agreement, badge reassignment, two-site person-days
- **Rules**: M4-R-R14
- **Preconditions**: this catalog
- **Fixture**: —
- **Actions**: filter the scenarios with `Oracle: none — spec-derived`
- **Expected UI**: —
- **Expected calculation**: the count in `SELF-REVIEW.md` §3
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1-negative** (VA §19: س1/س2 never exercised)
- **Variants**: —
- **Cross-module**: —

## S. Downstream and upstream handovers (the consumer owns the falsifier)

### M4-S-213 · Seam 1 → M5: the withheld out-of-roster payable — M4 asserts `payable 0 / withheld = base` until acceptance and the release on accept; M5 asserts the classified row (M5-S-010)
- **Rules**: M4-R-S1, M4-R-F8
- **Preconditions**: S-074
- **Fixture**: none — this scenario states the CONTRACT
- **Actions**: after S-074's accept, run M5-S-010's reads
- **Expected UI**: T-1 footer moves 0 → 6 h after acceptance
- **Expected calculation**: M4's half: the gate; M5's half: `actual_seconds` follows `payable_seconds` in the same transaction
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`QA-126`: which reading of «captured and classified — it is evidence» the owner wants)
- **Variants**: —
- **Cross-module**: D5

### M4-S-214 · Seam 2 → M5: the pair instants — `MIN(in_at)/MAX(out_at)` over the record's day-pairs, else `manual_in_at/out_at`, none for `times_unknown`; `crosses_midnight` generated
- **Rules**: M4-R-S2, M4-R-D2
- **Preconditions**: S-038, S-088, S-090
- **Fixture**: the CONTRACT
- **Actions**: read the LATERAL join's result per record shape; hand M5-R-C5 the instants
- **Expected UI**: —
- **Expected calculation**: two pairs on one entry day → `MIN(in)`/`MAX(out)` spans BOTH (a split shift 06–10 + 11–15 reads as 06→15) — record whether M5's midnight partition should read the pairs, not the envelope
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (265 crossings)
- **Variants**: —
- **Cross-module**: D5 (`QA-129`'s wall-clock vs payable partition sits on top)

### M4-S-215 · Seam 3 → M5: phase-3 person-day items are raised from Σ payable over every status (PD-276); M5's pass re-evaluates on classified rows and may CLOSE a real one (`QA-128`); OD-6 keeps exact payable seconds by default while explicit rounding remains part of the handoff
- **Rules**: M4-R-S3, M4-R-H1, M4-R-H2, M4-R-H6
- **Preconditions**: S-095/S-097
- **Fixture**: the CONTRACT
- **Actions**: after M4's raise, run M5-S-071/S-073
- **Expected UI**: —
- **Expected calculation**: M4's item exists; M5 must not close it on a halted contract-day's disappearance. The default alert input retains exact payable seconds (`QA-137` closed by OD-6 / PD-697); explicitly configured rounding still flows through the seam.
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (c5)
- **Variants**: —
- **Cross-module**: D5

### M4-S-216 · Seam 4 → M5: the coverage reader's subject is `(legal_entity, department, date)` only — M4 owns the entity, the modes, the gate; M5 owns `cover()`'s consumption; a person-/site-/tag-targeted policy rule saves in A-10 and never resolves (`QA-127`)
- **Rules**: M4-R-S4, M4-R-J5
- **Preconditions**: S-123; a person-scoped `ot_authorization` rule
- **Fixture**: the CONTRACT
- **Actions**: author the person rule; run M5-S-051
- **Expected UI**: A-12 passes; the policy report shows the department's mode, not the person's
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §1.2 «على مستوى الموظف والقسم»)
- **Variants**: —
- **Cross-module**: D5/D0

### M4-S-217 · → M5: every attendance writer classifies in its own transaction (manual, adjustment, accept, paste apply, offline replay) and is never refused by classification; the grid's `exceptions_only` absence predicate is phase 4's
- **Rules**: M4-R-S5
- **Preconditions**: M5-S-077's world
- **Fixture**: the CONTRACT
- **Actions**: one write per path; M5 reads `computed_by_run_id`
- **Expected UI**: T-1's `exceptions_only` lists row 53's zero rows as absences once classified (M5-S-135)
- **Expected calculation**: —
- **Expected API**: each write 200/201 regardless of a classification halt
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: D5

### M4-S-218 · → M6/M7: `blocks_close` stored here, read at the close; explicitly configured `per_month_total` rounding is consumed by the month rollup (`QA-135` closed); `payable_seconds` is the only hours figure that reaches a payslip (through classification); the OT gate is per DAY (`QA-65`)
- **Rules**: M4-R-S6
- **Preconditions**: the re-freeze after the AMBER phase-5 gate
- **Fixture**: the CONTRACT
- **Actions**: M7 opens with S-067/S-118 in hand
- **Expected UI**: P-11's blockers list
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: D6

### M4-S-219 · → M2: badge ↔ person mapping, scopes, validity windows, merge redirects, `device_work_code` — M2 owns the identifier lifecycle; M4 asserts only what resolution does with the result (S-015/S-016/S-022)
- **Rules**: M4-R-S7
- **Preconditions**: M2 (not yet run)
- **Fixture**: the CONTRACT
- **Actions**: M2 asserts E-4's map/mark-foreign/dismiss and `person_identifier` CHECKs; the 24 missing BioTime ids and `TEJ` vs `TB` are M2's customer questions
- **Expected UI**: E-4
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (`QA-11`)
- **Variants**: —
- **Cross-module**: D2

### M4-S-220 · ← M3: suggested fill, roster windows, `out_of_roster`, the grace/attribution shift window, T-13/T-14's roster hours and the declaration all read `rostering_day()` at day grain; the refresh reaches attendance through the drain hook — M3's three handover rows are accounted for
- **Rules**: M4-R-S8, M4-R-G1, M4-R-G4, M4-R-N1
- **Preconditions**: M3-S-140/141/142
- **Fixture**: the CONTRACT
- **Actions**: S-079 (140's suggest + pairing window + withheld payable), S-158 (141's three-way), S-087 (142's no-event drain)
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (Phosphate's plan)
- **Variants**: M3-S-143's stale recognition clause is M5's finding (`QA-122`), not M4's
- **Cross-module**: D3

### M4-S-221 · → D7/D8 (phase 6): `status`/`current_station_id` carry two values; the client's T-9 block, notifications, A-19, approve-all-except-flagged, «rejected records — one worker-day» have no phase-3 station; the flip's re-open hook is `NoApprovals`
- **Rules**: M4-R-S9
- **Preconditions**: phase 6 unbuilt
- **Fixture**: the CONTRACT
- **Actions**: record the six absences; nothing to run
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: `attendance_record.status ∈ {captured, supervisor_signed}` only
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: D7/D8

### M4-S-222 · → D9 (phase 7): the FILO department string and the pair's check-out clock are kept for `by_checkout_time`/billing buckets; AMCO's paper is phase 7's corpus; C10's second half
- **Rules**: M4-R-S10
- **Preconditions**: phase 7 unbuilt
- **Fixture**: the CONTRACT
- **Actions**: assert `foreign_evidence.department` and `punch_pair.out_at` survive on every FILO record (S-007/S-010)
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (AMCO's 31 sheets; FILO's six departments)
- **Variants**: —
- **Cross-module**: D9

## T. Historical defect classes

### M4-S-223 · The present-green-dead sweep: for each of the six dead controls, a production-path observation that would show the effect, run WITHOUT calling the seam directly — FILO repairer, escalation job, mismatch detector, silence reconcile, `first_day_back`, `per_month_total`
- **Rules**: M4-R-T14, M4-R-T1…T13 (cross-referenced in their scenarios)
- **Preconditions**: `pnpm dev` on the seed; the six scenarios S-010, S-112, S-163, S-127, S-075, S-067
- **Fixture**: —
- **Actions**: run each production-path scenario; for each, ALSO run the direct-call spec that is green (`filo-verification-unit`, `queue-sla-escalation`, `roster-mismatch-detector`, `device-silence-reconcile`, — , `c7`) and record the pair «green in isolation / dead in production»
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`QA-MASTER.md` §6 risk 11; `AGENT-BRIEFING.md` §1)
- **Variants**: the thirteen other classes (PD-249/250/270/226/134/174/105/248/284/154/267/310/172) are folded into S-066, S-072, S-081/S-071, S-171, S-040/S-042, S-008, S-198, S-019, S-126, S-083, S-197, S-013 — each names its class in `RULES.md` §T
- **Cross-module**: DX

## U. Performance, ops and the known-RED items

### M4-S-224 · The four §7.1 budgets on the seeded 456 × 31 dataset, response first then time: grid 456×31 < 1.5 s (237–243 ms) / 40×31 < 600 ms (54–56); cell edit < 300 ms (30.6–31.3); paste 456×31 < 3 s (258–259); import 80,601 punches < 180 s (168,476 ms controlled; 200,476 ms RED under load)
- **Rules**: M4-R-U1, M4-R-U2
- **Preconditions**: `FX-PERF` generated; nothing else running on the DB (memory: perf under concurrent load is worthless); `pnpm perf`
- **Fixture**: the four perf files
- **Actions**: run; record the machine and the numbers
- **Expected UI**: the production browser grid 40×31 / 456×31 at 106.3 / 335.8 ms (a department change, not cold navigation)
- **Expected calculation**: status 200 and `total_row_count` matching the dataset FIRST (PD-149); the import's 40,300 records with 38,476 paid + 1,824 withheld
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (drift detectors)
- **Variants**: import under a concurrent vitest → over budget (blocker 8 — a margin policy is the owner's)
- **Cross-module**: DX

### M4-S-225 · Import scheduling: independent streams/persons run concurrently under a permit cap of `max(1, min(4, floor((pool−1)/2)))`; station E only after every C/D worker; the first failure stops new work and propagates
- **Rules**: M4-R-U2
- **Preconditions**: `FX-PERF`; `import-work.spec.ts`'s mutations
- **Fixture**: —
- **Actions**: run the spec; the two documented kills (`Promise.race` return; the cap removed → eight workers)
- **Expected UI**: —
- **Expected calculation**: cap 4 on the default pool of 10
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-339)
- **Variants**: —
- **Cross-module**: —

### M4-S-226 · Runbook 02 — a device dark for five days across a month boundary: honest pulls per period, the export via T-5 with an overlapping window (two files at the edge), idempotent overlap, the cut shifts in the queue (never absence), manual gap-fill `يدوي` never `آلي`, an existing record adjusted never overwritten
- **Rules**: M4-R-U3, M4-R-A14, M4-R-A2, M4-R-G7
- **Preconditions**: `FX-EST` GAS device; a July export ending on the 29th and an August export starting on the 3rd
- **Fixture**: the two files + a manual entry for the 31st
- **Actions**: follow §3–§7 of the runbook on T-12/T-5/T-1/T-6
- **Expected UI**: T-12 two attempts; T-5 two batches with `already_present` on the overlap; T-7 the cut-shift ends; T-1 the 31st `يدوي`
- **Expected calculation**: the cleaning identities close per source
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (the runbook)
- **Variants**: an unknown serial in the recovery file → stop and escalate (§7), never «upload on another device temporarily»
- **Cross-module**: — (`QA-50`)

### M4-S-227 · The tablet provisioning guide end to end: install, storage persistence, «موقع هذا الجهاز», «زامن قبل التوجه» (7 days always), the trip, «مزامنة الآن», the three result words — with the two RED points recorded where they bite
- **Rules**: M4-R-U4, M4-R-M2, M4-R-M8
- **Preconditions**: a tablet or a Chromium tablet context
- **Fixture**: the guide's §1–§7
- **Actions**: walk it
- **Expected UI**: as the guide
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: §3 («تسجيل الدخول وتعيين موقع الجهاز») has no enrollment route behind it and §6's sync 404s (`QA-29`); the walk stops there
- **Variants**: —
- **Cross-module**: —

### M4-S-228 · The eight RED/PARTIAL items at the baseline, each mapped to the scenario that RECORDS it: (1) A09 `ECONNRESET` (M1's harness); (2) OOXML → S-009; (3) offline enrollment/`issued_to`/login → S-142/S-143; (4) paste note → S-081; (5) seed gaps → S-085/S-224; (6) C10 → S-207; (7) DD-16 → S-061/S-067 (settled later by OD-6 / PD-697); (8) perf load → S-224
- **Rules**: M4-R-U5
- **Preconditions**: `STATUS.md` L252–291
- **Fixture**: —
- **Actions**: run the eight; record status per item as of the run, never as new findings
- **Expected UI**: —
- **Expected calculation**: n/a
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (the gate run's own ledger)
- **Variants**: —
- **Cross-module**: — (`QA-23` update)

### M4-S-229 · Automated baseline at the baseline commit: `gates/p3` 64 files / 492 + 1 todo; C 9/57; L 5/19; invariants 15/148; app 56/908; `pairing-rate` green since T25; the api suite `4,407 / 1 (a09)` at `722db90`
- **Rules**: M4-R-U6
- **Preconditions**: a lane DB cloned by TEMPLATE; nothing else running
- **Fixture**: —
- **Actions**: `pnpm gate:phase 3`; `pnpm -C api test` (serial); `pnpm -C app test`
- **Expected UI**: —
- **Expected calculation**: the counts (drift detectors)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: `b4-personal-patterns`/`b8`/`inv-05`/`a09` flakes — re-run alone before believing (existing `QA-75`)
- **Cross-module**: DX

### M4-S-230 · The seed is idempotent and derived: `pnpm db:seed` twice → identical counts and ids across every phase-3 table; the eight sites carry coordinates; 28 matrix rows; every EMPLOYEES primary contract the roster gives a work day gets a month (240); secondaries only on days the primary is off
- **Rules**: M4-R-U6, M4-R-H5
- **Preconditions**: a fresh DB
- **Fixture**: —
- **Actions**: `seed-idempotent.spec.ts` (with `walk:false` at HEAD — the drift file)
- **Expected UI**: —
- **Expected calculation**: 251 contracts / 6,067 records in August; 17 devices; ten items per kind
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: the dev seed has no 456-row department (the perf dataset is separate) and no blank suggested cell — blocker 5
- **Cross-module**: —

### M4-S-231 · Process facts for whoever runs these: one vitest at a time across SESSIONS; clone `tajwal_test_tNN` by TEMPLATE per lane; every seed-based scenario starts from `pnpm db:reset && pnpm db:seed`; `CURRENT_PERIOD` August 2026; the fake clock pinned; perf alone
- **Rules**: M4-R-U6
- **Preconditions**: —
- **Fixture**: —
- **Actions**: before any API scenario: reset + seed; `SELECT count(*) FROM import_batch`, `punch_event`, `review_queue_item`
- **Expected UI**: —
- **Expected calculation**: the seed's counts
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: —
- **Cross-module**: DX (`QA-MASTER.md` §6 risk 13)

### M4-S-232 · OD-6 no-rounding default; explicit day and month-total policies remain configurable
- **Rules**: M4-R-F2, M4-R-F3, M4-R-U5
- **Preconditions**: a no-rule or legacy frozen system seed (treated as no rounding), then explicit policies for comparison
- **Fixture**: 26 days of 12,150 s each (3 h 22 min 30 s), exactly halfway between quarter-hour steps
- **Actions**: verify the no-rule trace preserves seconds; compare explicit per-day and per-month-total rules through PayableService and payroll
- **Expected UI**: —
- **Expected calculation**: exact/month-total = 315,900 s (87.75 h); explicit per-day nearest-quarter half-up = 327,600 s (91 h); difference = 11,700 s = 3.25 h, the PRD's bound
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: OD-6 / PD-697; C7's mixed workbook values remain evidence that no single rounding mode is a universal rule
- **Variants**: —
- **Cross-module**: D6 / P5 payroll (`PD-619`)

---

## Candidates recorded in `OPEN-QUESTIONS.md` §K (minted here)

| Id | One line | Primary scenario | Secondary |
|---|---|---|---|
| `QA-132` | the unit's over-window fallback (newest, `0 <`) vs spec/code (oldest, `>= 0`) | S-041 | S-035, S-039 |
| `QA-133` | `department_string_mismatch` agreement = exact equality with `name_ar`; 100 % hit rate | S-018 | S-017, S-114 |
| `QA-134` | `PUT` `kind: correction` above device seconds bypasses the ceiling | S-071 | S-068, S-081 |
| `QA-135` | **CLOSED (PD-619 / PD-697):** payroll `priceWindowRollups` consumes explicitly configured `per_month_total` rounding; no rounding is the default | S-067 | S-232, S-218 |
| `QA-136` | `first_day_back_allowance_enabled` read by nothing | S-075 | — |
| `QA-137` | **CLOSED (OD-6 / PD-697):** exact payable seconds are the default, so the corpus's three >24 h days reach the alert; explicit rounding remains configurable | S-097 | S-095, S-204, S-215 |
| `QA-138` | the FILO repairer has no production caller; `state_machine`, `filo_night_repairs: 0` | S-010 | S-203, S-223 |
| `QA-139` | `pair()` itemises with `runNo: 1`; a rerun's pair-only rows are skipped and invisible | S-013 | S-012 |
| `QA-140` | geographic separation is in-to-in | S-100 | S-099 |
| `QA-141` | a deferred item is «متأخر» on T-7 while the job skips it | S-111 | S-113 |
| `QA-142` | the `roster_mismatch` detector has no trigger | S-163 | S-158 |
| `QA-143` | the FR-EMP-15 chain is not switchable per site | S-059 | S-051 |
| `QA-144` | re-attribution deferred — the old record keeps its seconds | S-056 | — |
| `QA-145` | a punch with no active contract → an empty-candidate `attribution_ambiguous` | S-055 | S-053 |
| `QA-146` | `punch_state_breach` 14 vs 81; no raiser | S-027 | S-115 |
| `QA-147` | manual + machine pairs on one key sum into `device_seconds` | S-057 | S-073 |
| `QA-148` | equal from-to clocks compose exactly 24 h | S-084 | S-088 |
| `QA-149` | `requested_by` is a free string — SoD defeated | S-120 | S-119 |
| `QA-150` | `no_credentials` never cleared; `silent` on a retired/disabled device never cleared; no caller | S-127 | S-126, S-014 |
| `QA-151` | a worked PH tints `خارج الروستر`; `غياب`/`إجازة معتمدة` never | S-159 | S-167 |
| `QA-152` | `requirements.md` C1 and X7 §7.2 carry 49/172/260 | S-202 | S-008 |
| `QA-153` | `GET /attendance/{id}` absent; T-8 history has no server half | S-177 | — |
| `QA-154` | `site_supervisor` cannot adjust from T-1; `data_entry` holds nothing | S-193 | S-192, S-117 |

**Predicted-failing at the baseline (run first, in this order):** M4-S-097 · S-010 · S-018 · S-071 · S-067 · S-166 · S-143 · S-142 · S-009 · S-163 · S-112 · S-127 · S-100 · S-056 · S-159 · S-057 · S-013 · S-111 · S-115 · S-027 · S-055 · S-059 · S-075 · S-120 · S-177 · S-193 · S-041 · S-140 · S-151 · S-073 · S-081 · S-085 · S-182 · S-227 · S-167 — thirty-five scenarios carry a *Predicted at baseline* line (S-041 and S-073 record two readings rather than one failure; S-009/S-081/S-085/S-142/S-143/S-182/S-227 restate the eight known RED items where they bite; the other twenty-six differ from their expectation and are this module's own). S-067's baseline prediction is now closed by PD-619 / PD-697; S-097's rounding-default prediction is now closed by OD-6 / PD-697.
