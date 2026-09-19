# M2 — Org & identity · scenario catalog

Baseline **`QA-BASELINE-1`** (`8010a27`). Rules are `M2-R-*` in `RULES.md` (121 rules, sections A–S). Open items are `QA-nn` in `qa/OPEN-QUESTIONS.md`; this module's own are `QA-155`…`QA-170` (§L of that file), minted here directly. The phase-1 gate is GREEN at the baseline; every prediction below is a discovery against a green gate, and the scenarios say so.

**Expected results come from the sources named in each scenario's rule rows — never from the running application.** Where reading the code at the baseline predicts a different outcome, the scenario says so under *Predicted at baseline*; that prediction is a hypothesis for the tester, not an expected result. Dates are `yyyy-MM-dd` strings, every range is half-open `[from, to)`, money is a decimal string.

## 0. Conventions

- **Levels**: `API` (HTTP through the harness or curl) · `DB` (owner-role SQL) · `UNIT` (`@tajwal/contracts` schemas, `PgIdentityResolver`, the preview functions) · `UI` (browser walk — `browser-walk-mechanics`; the tablet viewport where marked) · `OPS` (seed / perf scripts, clock).
- **Envelope**: every non-2xx carries `{code, message_ar, message_en, details, trace_id}` (M1-R-O1) — stated once here; a Postgres error this module lets through is an enveloped `500 InternalServerError` (M2-R-O6).
- **Clock**: `FX-CLOCK` unless stated. Business «today» is Asia/Amman.
- **Tenancy**: every by-id route carries a tenancy variant — `asStaffOf(LE-2)` against an LE-1 id → **404**, never 403; list-shaped reads → `rows: []` (M2-R-O5). Stated once; repeated only where tenancy is the point (§O).
- **Oracle tiers**: `T1 unit:<unit>` = a verification-unit report/doc number; `T1 workbook` = a cell via `analysis/*.md`; `T1 fixture` = a witness builder's own literal (`api/test/fixtures/p1/index.ts`); `T1-negative` = the corpus proves the rule does not exist; `none — spec-derived` / `meeting-derived` / `measured` / `build-authored` / `design` as in `RULES.md`.
- **Numbering**: sections mirror `RULES.md`'s letters. A 001–020 · B 021–040 · C 041–050 · D 051–062 · E 063–090 · F 091–108 · G 109–120 · H 121–126 · I 127–134 · J 135–142 · K 143–148 · L 149–151 · M 152–168 · N 169–177 · O 178–192 · P 193–204 · Q 205–212 · R 213 · S 214–220. Ranges may leave a number unused; §R's classes are folded into the scenarios `RULES.md` §R names plus one dedicated scenario (`M2-S-213`).

## 1. Shared fixtures (`FX-*`)

| Id | Content | Built by |
|---|---|---|
| `FX-SEED` | The seeded world at `8010a27`: 240 synthetic persons (72 % with a national id), the ten group-A witnesses at 82308/82401–82460, seven staff persons at 88xxx with no contract (PD-48), five open sightings (`7741` on `JPMC-DEV-02` among them), eleven merge candidates, CL-01…CL-04 with one commercial contract each, the sites incl. SHD under CL-01, two Cementra departments seeded CLOSED, the job titles incl. «تدريب التعبئة», banks with SWIFT, the four contract types. New job numbers from 90000. | `pnpm db:seed` |
| `FX-WIT` | The witness BUILDERS of `api/test/fixtures/p1/index.ts` — the same ten people built independently of the seed for a spec (A1 four chains; A2 عتويل with `withSuccessor` July rows; A3 زيد; A4 the four «M»; A5 two سامي; A6 the 456-row batch; A7 the two trainees; A8 the scaffolder + the undated memo + the reverting title; A9 نورالدين with the override row; A10 رجب). | in-file fixture only |
| `FX-SHUT` | The 456-row mobilization batch: 452 distinct national ids + 4 rows whose id equals a live colleague's with the name spelled differently; every row a title from the catalogue and a `daily_rate`. | `FX-WIT` (A6) |
| `FX-DEV` | Device serials as the corpus names them: `ATR-DEV-01` (Attarat client device, `client_badge` scope), `JPMC-DEV-02` (the seeded sighting's device), `BRMC225360022`/`BRMC220860113` (the two Phosphate readers, ONE site — `biotime_id` at SITE scope). Phase 3's `device` rows exist at the baseline (`0304`'s FK). | seed + factory |
| `FX-ACC` | One staff session per role: `qa.super`, `qa.pm`, `qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.hr`, `qa.pay`, `qa.audit`, `qa.entry` (data_entry — NOT in the seed, minted by `seedUser()`), external `qa.rep` (CL-02). Holders per `matrix.ts` (`RULES.md` M2-R-O3, `scratchpad/m2-grid.tsv`). | owner SQL / `seedUser()` |
| `FX-LE2` | A second legal entity with one client, one site, one department, one person, one contract, one price list, one sighting — for the 404/empty variants. | owner SQL / factory |
| `FX-CLOCK` | Fake clock pinned to `2026-09-17T09:00:00+03:00`; `today() = 2026-09-17`; the mobilization backdate floor is therefore `2026-07-19`. | harness |
| `FX-PER` | A closed `accounting_period` for `(CEM-D-A, 2026-05)` with a completed payroll run and its snapshots — for the closed-month amendment probes. | phase-5 factory |

### Coverage checklist — every item of the brief visibly covered

| # | Item | Scenario(s) |
|---|---|---|
| 1 | Clients, commercial contracts (successor rows, in-place edit rule), sites, dated departments (open/close/reopen), work packages, price lists (draft/active/clone/preview diff), titles/grades/default rates, lookups (archive, usage, banks) | S-001…S-020 |
| 2 | Persons: job number, `hire_date`, lifecycle/status, duplicate national id, archive, search/F3/redirect, audited reads, masking, the SS fields, staff persons | S-021…S-040 |
| 3 | Identifier chains: kinds, scopes, one live owner, validity edits, creation path | S-041…S-050 |
| 4 | Resolution: entry-date validity, scope filter, redirect, ambiguity, the HTTP route | S-051…S-062 |
| 5 | Contracts: tuple, concurrency, overlap refusal/warnings, range vs status liveness, amend (DD-9, reason, dates, closed month), close (shortens, PD-39), primary, work code, draft guard | S-063…S-090 |
| 6 | Merge: scan/score, preview/hash, execute/movers/redirect, conflicts, dismiss, permissions | S-091…S-108 |
| 7 | Onboarding (draft → documents → OCR → submit → approve/reject) and mobilization (four outcomes, five invalid reasons, hash, commit) | S-109…S-120 |
| 8 | Disbursement profile (channels, dated successor, bank lookup) and documents | S-121…S-126 |
| 9 | The sighting queue (E-4/A-15): map/foreign/dismiss — and its dead feed | S-127…S-134 |
| 10 | The cohort source and the completeness check over the real population | S-135…S-142 |
| 11 | EOS identity inputs (E-10): hire date, enrolment date, last wage, terminate order | S-143…S-148 |
| 12 | The financial account (E-6) | S-149…S-151 |
| 13 | Screens A-1…A-6, E-1…E-8, E-10: wiring, masks, F3, memo+1, «مدموج», touch | S-152…S-168 |
| 14 | Schema invariants: INV-8 scan, INV-10, the constraint set, DATE strings, vocabularies | S-169…S-177 |
| 15 | API surface, refusal codes, the permission grid, the external realm, tenancy, envelope | S-178…S-192 |
| 16 | Corpus/case-bank oracles A1–A10, the shutdown register, the Cementra pathologies, the customer questions | S-193…S-204 |
| 17 | Handovers to M3/M4/M5/M6/M1/phases 6–8 | S-205…S-212 |
| 18 | Historical defect classes | §R cross-references + S-213 |
| 19 | Performance (recorded), seed idempotency, the dead-control set, concurrency, the CF-9…16 register | S-214…S-220 |
| 20 | Audit trail on every write; effective dates (contracts, identifiers, departments, price lists, profiles) | S-005, S-027, S-047, S-073, S-121, S-099 |

---

## A. Org & commercial setup

### M2-S-001 · A commercial contract that has already started refuses an in-place edit with 409 `DatedRowStarted`; a future-dated one accepts it
- **Rules**: M2-R-A2, M2-R-O2
- **Preconditions**: `FX-SEED`; session `qa.pm` (`org.commercial_contract.update`); `FX-CLOCK`
- **Fixture**: CL-01's live contract (`valid_from` in the past); a second contract created with `valid_from = 2026-11-01`
- **Actions**: `PUT /commercial-contracts/{live}` `{…, billable_default: false}`; `PUT /commercial-contracts/{future}` the same body
- **Expected UI**: A-1 shows the live version locked with «أنشئ خلفاً»; the future version editable
- **Expected calculation**: —
- **Expected API**: live → `409 DatedRowStarted` with `details.valid_from`; future → `200` with the change
- **Expected DB**: the live row unchanged; the future row updated; one `audit_event(update)` for the future row only
- **Oracle**: none — spec-derived (spec §4 «in-place PUT only while valid_from is in the future»)
- **Variants**: (a) `client_id` changed on the future row → `422 ValidationFailed` `fields[path = client_id, code = immutable]`; (b) `PUT` under `asStaffOf(LE-2)` → record the status: the org module is unscoped (M2-R-O5) — **Predicted at baseline**: `200`, not 404 (`QA-159`)
- **Cross-module**: M1 (the external re-verify cascade reads `valid_to`)

### M2-S-002 · A successor closes the predecessor exactly where it opens and refuses a version of nothing
- **Rules**: M2-R-A2, M2-R-A11
- **Preconditions**: S-001's world; session `qa.pm`
- **Fixture**: CL-03's live contract `[2026-01-01, ∞)`
- **Actions**: `POST /commercial-contracts/{id}/successor {effective_from: '2026-10-01'}` (no changed field); then `{effective_from: '2026-10-01', external_reverify_days: 120}`; then `{effective_from: '2025-12-01', …}`; `GET …/{id}/versions`
- **Expected UI**: A-1's timeline shows two versions; the amend form refuses an empty change
- **Expected calculation**: predecessor `valid_to = 2026-10-01`, successor `valid_from = 2026-10-01` — zero shared days
- **Expected API**: first → `422` («a version of nothing»); second → `201` with both rows; third → `422 ValidationFailed` `fields[effective_from, too_small]`
- **Expected DB**: `commercial_contract_no_overlap` holds; `supersedes_commercial_contract_id` set on the successor; `external_reverify_days` 90 → 120
- **Oracle**: none — measured (gate §6 item 8 reproduced these three answers)
- **Variants**: a successor whose `effective_from` is in the PAST of an already-STARTED predecessor — record whether it is accepted (nothing in the service refuses it beyond `> valid_from`)
- **Cross-module**: M1-R-M2 (a renewal suspends nobody; ending the last live contract cascades)

### M2-S-003 · A department closes with a reason, stays listed as «مغلق», and returns as a NEW dated row under the same code
- **Rules**: M2-R-A3, M2-R-A11, M2-R-N3
- **Preconditions**: `FX-SEED`; session `qa.sitemgr` (`org.department.close` A for SM)
- **Fixture**: `CEM-D05` open since the contract's `valid_from`
- **Actions**: `POST /departments/{CEM-D05}/close {closed_on: '2026-09-30'}` (no reason); then with `reason`; `POST /departments/{CEM-D05}/close` again; `POST /departments {site_id, code: 'CEM-D05', opened_on: '2026-10-01', …}`; `GET /sites/{cem}/departments?as_of=2026-09-15` and `?as_of=2026-10-15`
- **Expected UI**: A-2 close drawer demands a reason; the row keeps its «مغلق» badge; the reopened row appears with the same code
- **Expected calculation**: `as_of` picks exactly one row per date
- **Expected API**: no reason → `422 ReasonRequired`; with reason → `201`; second close → `409 DatedRowStarted` naming `closed_on`; the reopen → `201`; a reopen with `opened_on: '2026-09-15'` (overlapping) → the EXCLUDE (record the code — `support.ts` maps 23P01 to `409 DatedRowStarted`)
- **Expected DB**: two `department` rows for the code; `audit_event(is_sensitive, reason)` on the close; nothing deleted
- **Oracle**: **T1 workbook** — the Cementra departments that «lived 1.5 years, closed, may return» (req §3.1 L67; X7 §4.4's department list)
- **Variants**: `closed_on <= opened_on` → the CHECK `department_open_range` (record the code)
- **Cross-module**: M3 (a closed department's segments — S-205); D4 (a record's `department_id` from the contract)

### M2-S-004 · Closing a department with live contracts, assignments and this month's attendance is accepted without a check — record what the sources do not say
- **Rules**: M2-R-A3
- **Preconditions**: `FX-SEED`; `FX-CLOCK`; session `qa.sitemgr`
- **Fixture**: a Cementra department with three live contracts, two pattern assignments running to `∞`, and August records
- **Actions**: `POST /departments/{id}/close {closed_on: '2026-09-01', reason}`; then `GET /persons/{p}/contracts?as_of=2026-09-17`, `GET /assignments?…`, T-1 for September
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: the close → `201` (no source names a refusal); the contracts still `active` and still naming the department; the segments untouched
- **Expected DB**: `department.closed_on = 2026-09-01`; zero writes to `employment_contract`, `pattern_assignment`, `attendance_record`
- **Oracle**: none — spec-derived (the absence is the finding)
- **Variants**: `closed_on` in the PAST before existing attendance records (`2026-08-01`) — accepted too
- **Predicted at baseline**: `201` and nothing else moves — `department.service.ts` L141–146 is a bare `UPDATE`; `QA-163` asks the owner what a close with live contracts should do (refuse? cascade? warn?)
- **Cross-module**: M3-S-042 (segment ↔ contract department), M4 (records keyed by department), M6 (an accounting period is `(department, month)` — PD-400)

### M2-S-005 · Every org write is audited; only the department close is sensitive
- **Rules**: M2-R-A11, M2-R-O3
- **Preconditions**: `FX-SEED`; sessions `qa.pm`, `qa.sitemgr`
- **Fixture**: a client, a site, a work package, a price-list clone, a successor, a close
- **Actions**: perform each write; `GET /audit?entity_type=…` (M1's read)
- **Expected UI**: —
- **Expected calculation**: one `audit_event` per write
- **Expected API**: every write `201`/`200`; the close alone `422 ReasonRequired` without a reason
- **Expected DB**: `audit_event.is_sensitive = true` on the close only; `reason` NULL on the others
- **Oracle**: none — build-authored (`SENSITIVE_PERMISSIONS`)
- **Variants**: the audit `action` for a clone and for a successor — record the verb (`QA-80`: no source names it)
- **Cross-module**: M1 (audit spine)

### M2-S-006 · Sites: create and update; no archive route exists
- **Rules**: M2-R-A4, M2-R-O1
- **Preconditions**: `FX-SEED`; session `qa.pm`
- **Fixture**: a new site under CL-02 with `geo {lat, lng, label}`, `profile_id` = the Phosphate profile
- **Actions**: `POST /sites`; `PUT /sites/{id}` (`tone`, `geo`); `POST /sites/{id}/archive`
- **Expected UI**: A-2 lists the site with headcount 0
- **Expected calculation**: —
- **Expected API**: `201`, `200`; the archive → `404` (no such route — record)
- **Expected DB**: `site.timezone = 'Asia/Amman'` by default; `archived_at NULL`
- **Oracle**: none — spec-derived
- **Variants**: a duplicate `code` → the UNIQUE (record the code: `support.ts` or a raw 23505)
- **Cross-module**: M1 (profile apply reads `site`); M4 (the travel matrix keys on site pairs, never on `geo`)

### M2-S-007 · Work packages carry the PO number and two dates; a contract and a mobilization batch may name one
- **Rules**: M2-R-A5
- **Preconditions**: `FX-SEED`; session `qa.pm`
- **Fixture**: `{client_id: CL-01, commercial_contract_id, po_number: 'om106252', name: 'Shutdown 4/2026', valid_from: '2026-04-13', valid_to: '2026-05-18', budget: '250000.0000'}`
- **Actions**: `POST /work-packages`; `POST /persons/{p}/contracts {…, work_package_id}`; `POST /mobilization/batches {work_package_id, …}`
- **Expected UI**: A-3 lists it with budget and consumed = 0
- **Expected calculation**: —
- **Expected API**: `201` ×3
- **Expected DB**: `work_package_valid_range` holds; `employment_contract.work_package_id` set
- **Oracle**: **T1 workbook** — the shutdown's 9 packages with client PO numbers; one settlement over OMCO 866 / AMCO 66 (X5 §10)
- **Variants**: `valid_to <= valid_from` → the CHECK; a package under a contract of ANOTHER client → record (no source rules it)
- **Cross-module**: phase 7 (billing keys on the package)

### M2-S-008 · A price list is a draft until its body says `active`; an active list refuses every edit and is changed only by clone
- **Rules**: M2-R-A6, M2-R-O2
- **Preconditions**: `FX-SEED`; session `qa.pm`
- **Fixture**: a new list `{commercial_contract_id, code: 'PL-2026-B', valid_from: '2026-10-01'}` (status default `draft`) with three items
- **Actions**: `PUT /price-lists/{id}/items` (draft); `PUT /price-lists/{id} {status: 'active'}`; `PUT /price-lists/{id}/items` again; `PUT /price-lists/{id} {code: 'X'}`; `POST /price-lists/{id}/clone {valid_from: '2027-01-01'}`
- **Expected UI**: A-4 renders the active list locked (DS-59) with a *clone* action
- **Expected calculation**: the clone carries every live item
- **Expected API**: draft edits `200`; activation `200`; the two edits after → `409 DatedRowStarted` («clone it to change a rate»); the clone `201` as a new `draft`
- **Expected DB**: `cloned_from_id` set; no item of the active list changed
- **Oracle**: none — spec-derived
- **Variants**: activating a clone — record whether the source becomes `superseded` automatically (`packages/contracts/src/org.ts` L464 says so; no `it` names it); two ACTIVE lists overlapping on one contract — accepted (no EXCLUDE) — record
- **Cross-module**: phase 7 (rates from the list)

### M2-S-009 · `PUT /price-lists/{id}/items?preview=true` returns added/changed/removed and writes nothing; the real PUT archives removed cells, never deletes
- **Rules**: M2-R-A6, M2-R-N2
- **Preconditions**: S-008's draft list; session `qa.pm`
- **Fixture**: nine cells; a body that changes three, adds one, omits one
- **Actions**: `PUT …/items?preview=true`; `SELECT count(*) FROM price_list_item WHERE price_list_id`; then the real `PUT`
- **Expected UI**: the diff modal lists exactly three changes, one addition, one removal
- **Expected calculation**: `added = 1, changed = 3, removed = 1`
- **Expected API**: preview `200` with the diff; the PUT `200`
- **Expected DB**: after preview: unchanged; after PUT: the removed cell carries `archived_at`, `price_list_item_live` still unique
- **Oracle**: none — measured (gate §6 item 9: «three edited cells → the diff modal lists exactly three»)
- **Variants**: a body naming an `hour_class` outside the six → `422`
- **Cross-module**: —

### M2-S-010 · Job-title default rates are effective-dated per (title, grade) and are read by the contract form's prefill only
- **Rules**: M2-R-A7, M2-R-A8
- **Preconditions**: `FX-SEED`; session `qa.hr` (`lookups.job_title_rate.create`)
- **Fixture**: title WELDER, grades LP and HP; rates LP `40.0000/day` from `2026-01-01`, HP `80.0000/day`
- **Actions**: `POST /job-titles/{id}/rates {grade_id: LP, valid_from: '2026-07-01', default_pay_rate: '45.0000', …}`; `GET /job-titles/{id}/rates?as_of=2026-06-15` and `?as_of=2026-07-15`; an overlapping rate row for the same grade
- **Expected UI**: A-5's matrix shows the rows per date; E-3's new-contract form prefills 45 after 07-01
- **Expected calculation**: `as_of` picks one rate per grade
- **Expected API**: `201`; the overlap → the EXCLUDE (record the code)
- **Expected DB**: `job_title_grade_rate_no_overlap` holds
- **Oracle**: **T1 unit:05/shutdown** §[6] — LP 40×13, HP 80×14
- **Variants**: —
- **Cross-module**: —

### M2-S-011 · No module under `api/src/money/**` or `api/src/operations/**` references `job_title_grade_rate`; `contract.repository.ts` never names it, even in prose
- **Rules**: M2-R-A8, M2-R-N1
- **Preconditions**: the tree at `8010a27`
- **Fixture**: —
- **Actions**: run `title-rate-not-in-money-path.spec.ts`; `grep -rn job_title_grade_rate api/src/money api/src/operations api/src/kernel/identity`
- **Expected UI**: —
- **Expected calculation**: zero hits outside `kernel/lookups` and the prefill
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — «ممكن ميكانيكي يكون فيه أربعة ريتات»; the shutdown's «الريت شخصيٌّ لا مهنيّ» (17 rows)
- **Variants**: —
- **Cross-module**: M6 (`pay_rate` off the contract — PD-359)

### M2-S-012 · Headcount per title/grade counts `status = 'active'` contracts — a superseded row and a future-dated close both drop out today
- **Rules**: M2-R-A7, M2-R-E9
- **Preconditions**: `FX-WIT` A8 (`withSuccessor`) and one contract closed with `effective_to = 2026-12-31`
- **Fixture**: —
- **Actions**: `GET /job-titles/{SCAFFOLDER}` and `{HELPER}` headcounts on `2026-09-17`
- **Expected UI**: A-5 headcount
- **Expected calculation**: BY DATE the man is one scaffolder today; the future-closed man is still employed today
- **Expected API**: record the counts
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §4 «headcount per title computed from live contracts»)
- **Predicted at baseline**: the future-closed contract is NOT counted (`job-title.service.ts` L49–56 filters `status = 'active'`, and `closeContractRow` wrote `ended` on the day of the call) — the small face of `QA-155`
- **Variants**: —
- **Cross-module**: —

### M2-S-013 · Lookups: archive keeps the row, hides it from the default list, exposes it under `includeArchived`, blocks new references, and counts usage
- **Rules**: M2-R-A9, M2-R-N2
- **Preconditions**: `FX-SEED`; session `qa.hr` (`lookups.lookup.archive`)
- **Fixture**: a bank referenced by two disbursement profiles
- **Actions**: `POST /lookups/banks/{id}/archive`; `GET /lookups/banks`; `GET /lookups/banks?includeArchived=true`; `PUT /persons/{p}/disbursement {channel: 'bank', bank_id: <archived>, iban, swift, valid_from}`
- **Expected UI**: A-6 lists the row as archived; the profile form's bank picker omits it
- **Expected calculation**: `usage_count = 2` before and after
- **Expected API**: archive `200`; default list without it; with the flag → present; the new reference → `409 ArchivedReference`
- **Expected DB**: the row exists with `archived_at`; both existing profiles still reference it
- **Oracle**: none — spec-derived (PD-43)
- **Variants**: each of the six kinds (`nationalities, contract-types, banks, allowance-types, settlement-categories, non-labor-kinds`) — and `allowance_type.kind = 'deduction'` accepted (PD-47)
- **Cross-module**: M6 (settlement categories, allowance types)

### M2-S-014 · A bank is a lookup, never free text: a disbursement profile naming a bank by string is refused
- **Rules**: M2-R-A9, M2-R-H1
- **Preconditions**: `FX-SEED`; session `qa.hr`
- **Fixture**: a `PUT /persons/{p}/disbursement` body with `bank_name: 'البنك الاسلامي الاردني'` and no `bank_id`
- **Actions**: send it; then with `bank_id` of a bank that does not exist
- **Expected UI**: E-2's bank field is a picker
- **Expected calculation**: —
- **Expected API**: `422 ValidationFailed` `fields[path = bank_id]` both times
- **Expected DB**: no profile row
- **Oracle**: **T1 unit:05/cementra-main** L89 — «البنك الاسلامي الاردني» typed five ways, unknown to the file's own channel summary
- **Variants**: —
- **Cross-module**: M6 (the payment file reads `bank.swift`)

### M2-S-015 · The trainee is a job title on an ordinary contract; the schema has no `trainee%` table or column
- **Rules**: M2-R-P5, M2-R-A7
- **Preconditions**: `FX-WIT` A7
- **Fixture**: سامر and علاء فواز on «تدريب التعبئة», `attendance_type = شهري`, `ss_enrolled = false`, a cash profile, contracts `[2026-05-01, 2026-07-01)`
- **Actions**: `GET /persons/{id}/contracts?as_of=2026-05-15` and `?as_of=2026-07-01`; `SELECT … FROM information_schema.columns WHERE table_name ILIKE 'trainee%' OR column_name ILIKE 'trainee%'`
- **Expected UI**: E-3 shows an ordinary contract with the title
- **Expected calculation**: live on 05-15, not on 07-01
- **Expected API**: `200` ×2
- **Expected DB**: zero `trainee%` objects
- **Oracle**: **T1 workbook** — X5 §3.4 (8 h / 1 day; 16 h / 2 days; gone by July)
- **Variants**: —
- **Cross-module**: M6 (no SS ⇐ BR-9a; no allowances ⇐ BR-11; no Eid ⇐ FR-FRI-7)

### M2-S-016 · The holiday calendar and per-client recognition are read-only on A-1 with a phase hint; M3 owns the write
- **Rules**: M2-R-A10
- **Preconditions**: `FX-SEED`; session `qa.pm`
- **Fixture**: CL-01's contract
- **Actions**: open A-1's contract card; attempt to edit the recognition face
- **Expected UI**: the two faces render `ReadOnly` with «phase 2/7»
- **Expected calculation**: —
- **Expected API**: no write from A-1 touches `holiday_recognition_policy_id`
- **Expected DB**: —
- **Oracle**: see M3-R-H*
- **Variants**: —
- **Cross-module**: M3 (`client_holiday_recognition`)

### M2-S-017 · Lookups carry no legal entity at all — global by construction
- **Rules**: M2-R-A9, M2-R-O5
- **Preconditions**: `FX-LE2`; sessions of both entities
- **Fixture**: a bank created by LE-1
- **Actions**: `GET /lookups/banks` as LE-2
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `200` with LE-1's bank — record (no source scopes a lookup; `0102` has no `legal_entity_id`)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: `job_title` HAS `legal_entity_id` (spec §1.2) — record whether `GET /job-titles` is scoped (it is not: `grep scoped( kernel/lookups` → 0)
- **Cross-module**: M1 (`QA-100`'s class — global tables under a per-entity law)

### M2-S-018 · Commercial-contract expiry reaches the external accounts through the SAME transaction (M1's control) — M2 asserts only the org half
- **Rules**: M2-R-A2
- **Preconditions**: `FX-SEED`; session `qa.pm`
- **Fixture**: CL-03 with one live contract and one rep
- **Actions**: `POST /commercial-contracts/{id}/successor {effective_from: tomorrow, valid_to: yesterday}` — or the in-place path while future; record which shape ends a client's last contract
- **Expected UI**: A-1
- **Expected calculation**: —
- **Expected API**: the org write `201`/`200`
- **Expected DB**: `commercial_contract.valid_to` set; M1-S-* asserts the rep's suspension
- **Oracle**: none — measured (gate §6 item 11)
- **Variants**: a RENEWAL (successor still live) suspends nobody
- **Cross-module**: M1-R-M2

### M2-S-019 · A client is archived, never deleted; its sites and contracts stay readable
- **Rules**: M2-R-A1, M2-R-N2
- **Preconditions**: `FX-SEED`; session `qa.pm` (`org.client.archive`)
- **Fixture**: CL-04
- **Actions**: `POST /clients/{CL-04}/archive`; `GET /clients?status=`; `GET /sites?client=CL-04`
- **Expected UI**: A-1 shows the client as archived
- **Expected calculation**: —
- **Expected API**: `200`; the sites still listed
- **Expected DB**: `client.archived_at` set; the row present; `DELETE` impossible for the app role
- **Oracle**: none — spec-derived
- **Variants**: creating a new contract under an archived client — record (no source rules it)
- **Cross-module**: —

### M2-S-020 · Two live commercial-contract versions in one period make the cohort's `LIMIT 1` pick — CF-11 reproduced on CL-01
- **Rules**: M2-R-J4, M2-R-A2
- **Preconditions**: S-002's CL-03 with a successor from `2026-10-01`; a rule set whose `correction_policy` completeness row depends on the contract
- **Fixture**: the completeness check for `2026-10`
- **Actions**: `POST /rule-sets/{draft}/completeness` (M1's route); read the cohorts' `commercial_contract_id`
- **Expected UI**: A-12
- **Expected calculation**: the period intersects BOTH versions; the check should see both
- **Expected API**: record which version each cohort carries
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: one version only (`cohort-source.ts` L107–127 `LIMIT 1`) — CF-11, `QA-170`
- **Variants**: —
- **Cross-module**: M1 (completeness), phase 7 (`missing_correction_policy`)

## B. Persons

### M2-S-021 · HR creates a person: the master job number is `MAX + 1` from 90000, the `internal_reference` chain is written in the same transaction, the status is `probation`
- **Rules**: M2-R-B1, M2-R-B3, M2-R-C5, M2-R-B7
- **Preconditions**: `FX-SEED`; session `qa.hr` (`identity.person.create`)
- **Fixture**: `{name_ar: 'محمد أحمد', hire_date: '2026-09-01', national_id: '9990001234', ss_enrolled: true, ss_registered_wage: '290.0000'}`
- **Actions**: `POST /persons`; `GET /persons/{id}/identifiers`; `SELECT max(master_job_number::bigint)`
- **Expected UI**: E-1 lists him with the new number and «تحت التجربة»
- **Expected calculation**: `master_job_number = max(numeric) + 1` (≥ 90000; the walk's E-7 approve produced 88180 — a number INSIDE PD-48's staff band, record whether the allocator now clears 88xxx)
- **Expected API**: `201` with `status: 'probation'`, `master_job_number` set
- **Expected DB**: one `person_identifier(kind = internal_reference, value = <number>, valid_from = 2026-09-01)`; `audit_event(create, entity_type = person)`
- **Oracle**: none — spec-derived (spec §2.2)
- **Variants**: `qa.super` → `403` (SA is denied `identity.person.create` — M2-R-O3); `qa.entry` → `201`
- **Cross-module**: M1 (audit)

### M2-S-022 · Two concurrent creates draw the same job number: the second is a raw unique violation
- **Rules**: M2-R-B1, M2-R-S4, M2-R-O6
- **Preconditions**: `FX-SEED`; two `qa.hr` sessions; `DB` access to hold a transaction open
- **Fixture**: two `POST /persons` bodies
- **Actions**: open transaction A (`BEGIN; SELECT … MAX+1` as the service does), send request B, commit A — or fire 20 `POST /persons` concurrently with `Promise.all`
- **Expected UI**: —
- **Expected calculation**: the spec requires distinct numbers («never reused»)
- **Expected API**: every request `201` with a distinct number
- **Expected DB**: no gap, no collision
- **Oracle**: none — spec-derived
- **Predicted at baseline**: at least one `500 InternalServerError` (`person_master_job_number_key` 23505) — `person.repository.ts` L287–296 reads `MAX + 1` with no lock or sequence (`QA-168`); a mobilization commit racing an HR create half-applies
- **Variants**: the same race between `POST /onboarding/{id}/approve` and `POST /mobilization/batches/{id}/commit`
- **Cross-module**: —

### M2-S-023 · `hire_date` is NOT NULL at the schema; a name carrying a date token is refused with the error on `hire_date`
- **Rules**: M2-R-B2
- **Preconditions**: `FX-SEED`; session `qa.hr`
- **Fixture**: `{name_ar: 'رجب عبد الحميد سليمان\\ 10-6-2026', hire_date: '2026-06-10'}`; a second body without `hire_date`; a `DB` insert without it
- **Actions**: `POST /persons` ×2; `INSERT INTO person (…) VALUES (…)` without `hire_date`
- **Expected UI**: E-2's form points at the hire-date field
- **Expected calculation**: —
- **Expected API**: first → `422 ValidationFailed` with `issues[path = hire_date]` and the «a hire date belongs in the hire-date field» message; second → `422` (`hire_date` required)
- **Expected DB**: the insert fails `NOT NULL`
- **Oracle**: **T1 workbook** — five Tadamon SITE names with dates inside (X7 §5.2)
- **Variants**: `PUT /persons/{id} {name_ar: '… 4-5-2026'}` → the same 422 (the check runs on update too)
- **Cross-module**: M6 (EOS from `hire_date` — S-143)

### M2-S-024 · A duplicate national id is a 409 that names the candidate; the merge is never automatic
- **Rules**: M2-R-B4, M2-R-O2
- **Preconditions**: `FX-WIT` A5; session `qa.hr`
- **Fixture**: a `POST /persons` with the national id of a live person; the same via `PUT /persons/{other}`
- **Actions**: send both; `SELECT count(*) FROM merge_candidate WHERE …`
- **Expected UI**: E-2 shows the 409 with the candidate's job number
- **Expected calculation**: —
- **Expected API**: `409 DuplicateNationalId` with `details.candidate_person_id`
- **Expected DB**: no new person; no `merge_candidate` row written by the refusal; `person_national_id_live` intact
- **Oracle**: **T1 unit:05/shutdown** §[5] — the four ghosts share their colleagues' ids
- **Variants**: the same id on an ARCHIVED person → `201` (the partial index excludes archived); a `PUT` restating the person's OWN id → `200`
- **Cross-module**: —

### M2-S-025 · No route moves a person from `probation` to `active` or to `suspended`
- **Rules**: M2-R-B3
- **Preconditions**: S-021's person; session `qa.hr`
- **Fixture**: —
- **Actions**: `PUT /persons/{id} {status: 'active'}`; grep the route surface for any status transition
- **Expected UI**: E-2 offers a lifecycle control (req §6: approved file → active → suspension/settlement)
- **Expected calculation**: —
- **Expected API**: a transition route answers `200` and the person reads `active`
- **Expected DB**: `person.status = 'active'`
- **Oracle**: none — spec-derived (req §6 L346; spec §1.2's status set)
- **Predicted at baseline**: the `PUT` ignores `status` (`UPDATABLE_FIELDS`, `person.service.ts` L72–86) or 422s on the unknown key; no route exists; `active`/`suspended` persons exist only from the seed — `QA-158`
- **Variants**: —
- **Cross-module**: M6 (does any payroll gate read `person.status`? — `grep` says only `draft`)

### M2-S-026 · Archiving a person needs no reason, is not sensitive, and closes nothing — his badge still resolves and his contracts still price
- **Rules**: M2-R-B5, M2-R-D5, M2-R-E3
- **Preconditions**: `FX-WIT` A1 (حسام with a live contract and TB121 on `ATR-DEV-01`); session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/{id}/archive {}` (empty body); `POST /identity/resolve {device_serial: 'ATR-DEV-01', site_id, raw_badge: 'TB121', punched_at: '2026-09-17T07:00'}`; `GET /persons/{id}/contracts?as_of=2026-09-17`
- **Expected UI**: E-2 «مؤرشف»
- **Expected calculation**: the sources say archive is the END of the lifecycle («archive (no hard delete)»)
- **Expected API**: archive `200`; the resolve → record; the contracts → record
- **Expected DB**: `person.status = 'archived'`; `audit_event(archive, reason = '')`
- **Oracle**: none — spec-derived
- **Predicted at baseline**: `200` with `reason: ''`; the resolve answers `resolved {person_id: حسام}` (the resolver never reads `person.status`, `resolve.ts` L93–115); the contract stays `active` and payroll would price it — `QA-158`
- **Variants**: archive a person who is `merged_into` someone → already archived (record)
- **Cross-module**: M4 (a punch attributed to an archived man), M6

### M2-S-027 · `PUT /persons/{id}` edits the SS pot, enrolment flag, hire date and fingerprint exemption with no reason and no bounds check
- **Rules**: M2-R-B6, M2-R-B2, M2-R-B7
- **Preconditions**: S-021's person; session `qa.hr`
- **Fixture**: `{ss_registered_wage: '5000.0000', ss_enrolled: false, hire_date: '2019-01-01', fingerprint_exempt: true}`
- **Actions**: send it; read the audit event
- **Expected UI**: E-2
- **Expected calculation**: BR-9d — 5,000 exceeds the 2026 insured-wage ceiling (3,733) ⇒ «a warning requiring a reason»; BR-16 — a deviation is a reasoned override
- **Expected API**: a refusal or a reason demand (422 `ReasonRequired`) per BR-9d/BR-16
- **Expected DB**: `audit_event(update)` with `before/after` and a reason
- **Oracle**: **T1 workbook** — both directions exist in the corpus (عمر السكري 300 of 1,280; معتز 1,000 of 900 — BR-9d)
- **Predicted at baseline**: `200`, all four fields written, `audit_event.reason = NULL`, no bounds check (`person.service.ts` L217–258; `identity.ts` L216–222) — `QA-165`; PD-396's propose/approve path is a separate P-x write nobody is forced through
- **Variants**: `qa.entry` (V on nothing money-related) writes `ss_registered_wage` and reads back `•••`
- **Cross-module**: M6 (`ss_assessment` reads the pot; `QA-101`'s missing statutory marker)

### M2-S-028 · Every person read is audited except the subject's own and `super_admin`'s; the list writes one event per request
- **Rules**: M2-R-B7
- **Preconditions**: `FX-SEED`; sessions `qa.sup`, `qa.super`, and the person's own account (a PD-48 staff person)
- **Fixture**: —
- **Actions**: `GET /persons/{id}` as each; `GET /persons?q=…` as `qa.sup`; count `audit_event WHERE action = 'read' AND entity_type = 'person'`
- **Expected UI**: —
- **Expected calculation**: supervisor: +1 per GET, +1 per list (ids in `after`); super_admin: 0; self: 0
- **Expected API**: `200`
- **Expected DB**: as computed
- **Oracle**: none — measured (9 read events in the walk)
- **Variants**: `GET /persons/{id}/contracts`, `/disbursement`, `/documents` — each audited; `GET /sites/{s}/departments/{d}/contracts` — NOT audited (CF-10, record)
- **Cross-module**: M1 (`QA-45` per-request vs per-row)

### M2-S-029 · Search: job number by prefix, national id exactly, name by contains; drafts excluded by default; archived and merged shells included
- **Rules**: M2-R-B8
- **Preconditions**: `FX-WIT` A5 + one draft + one merged pair; session `qa.hr`
- **Fixture**: —
- **Actions**: `GET /persons?q=8240` (prefix), `?q=9990000040` (exact id), `?q=العموش`, `?q=سامي العموش`, `?include_drafts=true`, `?status=archived`
- **Expected UI**: E-1 rows with `total_row_count`
- **Expected calculation**: `q=سامي العموش` → 2 rows, `total_row_count = 2`; the draft absent unless flagged; the merged shell present with `merged_into_person_id`
- **Expected API**: `200` each
- **Expected DB**: —
- **Oracle**: **T1 workbook** — A5 (two men, one string)
- **Variants**: a partial national id (`q=99900`) matches NOTHING by id (exact only) — but may match a name; record
- **Cross-module**: —

### M2-S-030 · F3 → `GET /persons/by-job-number/{n}` follows the merge redirect and answers the survivor with `merged: true`
- **Rules**: M2-R-B8, M2-R-F5
- **Preconditions**: S-097's merged pair; session `qa.hr`
- **Fixture**: the merged man's old number
- **Actions**: E-1: F3, type the old number, Enter; `GET /persons/by-job-number/{old}`; `GET /persons/by-job-number/{survivor}`
- **Expected UI**: E-2 opens on the survivor with the «مدموج» badge; the survivor's own number opens without it
- **Expected calculation**: —
- **Expected API**: `200 {…, merged: true}`; `200 {…, merged: false}`; an unknown number → `404`
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 1)
- **Variants**: a chain of two merges (A → B → C) → C
- **Cross-module**: —

### M2-S-031 · The seven PD-48 staff persons are listed in E-1 with no contract, no site and no type
- **Rules**: M2-R-B9
- **Preconditions**: `FX-SEED`; session `qa.hr`
- **Fixture**: —
- **Actions**: `GET /persons?q=88`
- **Expected UI**: seven rows, `sites: []`, `attendance_types: []`
- **Expected calculation**: —
- **Expected API**: `200`, `total_row_count = 7`
- **Expected DB**: `user_account.person_id` set for each seeded staff account
- **Oracle**: none — build-authored (PD-48)
- **Variants**: —
- **Cross-module**: M1 (self-read exemption)

### M2-S-032 · Masking on the wire: `•••` with a `_masked` map, a hidden key absent, rendered verbatim by E-2
- **Rules**: M2-R-B10, M2-R-M3
- **Preconditions**: `FX-WIT` A2; sessions `qa.hr`, `qa.sup`, `qa.rep` (CL-02 → use a CL-02 person), `qa.entry`
- **Fixture**: —
- **Actions**: `GET /persons/{id}` as each; open E-2 as `qa.sup`
- **Expected UI**: E-2 shows `•••` for the national id and the SS wage as the supervisor; HR sees the values
- **Expected calculation**: —
- **Expected API**: HR → raw; SS → `national_id: '•••', _masked: {national_id: true, passport_no: true, birth_date: true, ss_registered_wage: true}`; EXT → the keys ABSENT; DE → `national_id` raw, `ss_registered_wage: '•••'`
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-90`, `QA-91`)
- **Variants**: A-13 sets `person.national_id` to *hidden* for `site_supervisor` → the key disappears on the LIVE session (gate §6 item 10)
- **Cross-module**: M1-R-L*

### M2-S-033 · `data_entry` can create a person with an SS pot it cannot read back — write what you cannot read
- **Rules**: M2-R-B10, M2-R-O3
- **Preconditions**: `FX-ACC` `qa.entry`
- **Fixture**: a `POST /persons` with `ss_registered_wage: '290.0000'`
- **Actions**: send; read the response and `GET /persons/{id}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `201` whose body already carries `ss_registered_wage: '•••'`
- **Expected DB**: the value stored
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: M1 (`QA-91`'s class — `QA-166`)

### M2-S-034 · `fingerprint_exempt` is a targeting attribute: setting it changes the cohort vector and nothing else in this module
- **Rules**: M2-R-B6, M2-R-J3
- **Preconditions**: S-021's person with a contract; session `qa.hr`
- **Fixture**: —
- **Actions**: `PUT /persons/{id} {fingerprint_exempt: true}`; enumerate the cohorts for the month
- **Expected UI**: E-2 flag
- **Expected calculation**: the man's cohort vector flips `fingerprint_exempt`
- **Expected API**: `200`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M6 (`fingerprint_exempt_policy` — the pay behaviour), M4 (attendance still captured)

### M2-S-035 · The SS pot lives on the PERSON: two contracts, one pot, one subscription
- **Rules**: M2-R-B6
- **Preconditions**: `FX-WIT` A2
- **Fixture**: عتويل with two live posts
- **Actions**: `GET /persons/{id}`; `GET /persons/{id}/contracts`
- **Expected UI**: E-2 shows one SS wage; E-3 two contracts with no SS column
- **Expected calculation**: —
- **Expected API**: `ss_registered_wage` on the person only; no contract carries one
- **Expected DB**: `employment_contract` has no SS column
- **Oracle**: **T1 workbook** — X7 §4.2: 21.75 on the primary row only, never on the «1» twin
- **Variants**: —
- **Cross-module**: M6 (INV-20; `ss_allocation`)

### M2-S-036 · Archive under a scoped session refuses what the read refuses (P1-FIX-05)
- **Rules**: M2-R-B7, M2-R-R10
- **Preconditions**: `FX-LE2`; `qa.hr` of LE-1
- **Fixture**: LE-2's person
- **Actions**: `PUT /persons/{le2}`; `POST /persons/{le2}/archive`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404` both (never 403)
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived (CONVENTIONS §5)
- **Variants**: —
- **Cross-module**: M1

### M2-S-037 · A person with a blank national id is legal; two blank-id persons never collide; the merge scanner has nothing to say about them
- **Rules**: M2-R-B4, M2-R-F1
- **Preconditions**: `FX-SEED` (28 % blank)
- **Fixture**: two persons `national_id NULL`, same name
- **Actions**: `POST /persons` ×2; `POST /persons/merge-candidates/scan`
- **Expected UI**: —
- **Expected calculation**: no candidate (no evidence signal)
- **Expected API**: `201` ×2; the scan reports 0 for the pair
- **Expected DB**: `person_national_id_live` is `WHERE national_id IS NOT NULL`
- **Oracle**: **T1 workbook** — the corpus leaves 28 % blank («the ones the corpus leaves blank stay blank», `persons.ts` L37)
- **Variants**: —
- **Cross-module**: —

### M2-S-038 · `GET /persons/{id}/financial-account` is audited like every read and answers the phase-1 shape
- **Rules**: M2-R-L1, M2-R-B7
- **Preconditions**: `FX-SEED`; session `qa.pay`
- **Fixture**: any person
- **Actions**: `GET /persons/{id}/financial-account`
- **Expected UI**: E-6
- **Expected calculation**: see S-149
- **Expected API**: `200` with `person_id, master_job_number, as_of, advances/ledger/leave {rows, total_row_count, totals}, suspense {balance, held}, trace_id`
- **Expected DB**: one read event
- **Oracle**: none — spec-derived
- **Variants**: a DRAFT person → `master_job_number: null`
- **Cross-module**: M6

### M2-S-039 · A person's `primary_contract_id` mirrors the single `is_primary` live contract and is cleared by a close
- **Rules**: M2-R-E7, M2-R-B6
- **Preconditions**: `FX-WIT` A3 (زيد, two contracts)
- **Fixture**: —
- **Actions**: `POST /contracts/{التعبئة}/set-primary {}`; `GET /persons/{id}`; `POST /contracts/{التعبئة}/close {effective_to: '2026-12-31', reason_code_id}`; `GET /persons/{id}`
- **Expected UI**: E-3 primary toggle
- **Expected calculation**: —
- **Expected API**: after set-primary `primary_contract_id = التعبئة`; after the close → `null` (the close clears it the day it is written, although the contract is live until 12-31 — record)
- **Expected DB**: `employment_contract_one_primary` holds throughout
- **Oracle**: none — spec-derived
- **Variants**: a second `set-primary` on the other contract moves both columns together
- **Cross-module**: M6 (PD-391 falls back to the earliest live contract)

### M2-S-040 · The person file's `notes`, `phone`, `gender`, `nationality_id` round-trip; `gender ∈ {male, female}` at the CHECK
- **Rules**: M2-R-B6
- **Preconditions**: S-021's person; session `qa.hr`
- **Fixture**: —
- **Actions**: `PUT /persons/{id} {gender: 'x'}`; `{nationality_id: <archived nationality>}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `422` on the gender; the archived nationality — record (`ArchivedReference` is coded for banks only; the FK accepts it)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

## C. The identifier chains

### M2-S-041 · One man, four chains, each in its own scope — A1 as HTTP
- **Rules**: M2-R-C1, M2-R-C4
- **Preconditions**: `FX-WIT` A1; session `qa.hr`
- **Fixture**: حسام 82308: `internal_reference 82308`; `client_badge TB121` scoped `ATR-DEV-01`; `biotime_id 12` scoped to the Maint site; a `statement_serial`
- **Actions**: `GET /persons/{id}/identifiers`
- **Expected UI**: E-4 renders each value WITH its scope (site name joined from `GET /sites`)
- **Expected calculation**: four rows
- **Expected API**: `200`, kinds and scopes as seeded
- **Expected DB**: —
- **Oracle**: **T1 workbook** — A1 (`Maint`, FILO, Transaction)
- **Variants**: —
- **Cross-module**: M4 (resolution scopes)

### M2-S-042 · The same badge digits on TWO devices are two rows, two men; on ONE device they are one live owner
- **Rules**: M2-R-C2
- **Preconditions**: `FX-WIT` A1; session `qa.hr`
- **Fixture**: a second person holding `client_badge TB121` on `JPMC-DEV-02`; a third attempting TB121 on `ATR-DEV-01` from `2026-09-01`
- **Actions**: `POST /persons/{p2}/identifiers {kind: client_badge, value: 'TB121', scope_device_serial: 'JPMC-DEV-02', valid_from: '2026-01-01'}`; `POST /persons/{p3}/identifiers {… 'ATR-DEV-01' … valid_from: '2026-09-01'}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: p2 → `201`; p3 → `409` (spec §4 «409 on a live duplicate in the same scope»)
- **Expected DB**: `person_identifier_one_live_owner` refuses the third
- **Oracle**: **T1 workbook** — A1; `TEJ`/`TB` on one device (`08-filo`)
- **Predicted at baseline**: p3 → **`500 InternalServerError`** — the 23P01 is let through un-translated (`identifier.service.ts` L21–28) and the filter maps no SQLSTATE (`QA-160`); `a01` asserts the SQLSTATE at the DB only
- **Variants**: the same digits under a DIFFERENT kind on the same device → `201` (uniqueness is per kind) — then S-058
- **Cross-module**: M4

### M2-S-043 · An identifier with no scope at all is accepted and can never resolve a punch
- **Rules**: M2-R-C1, M2-R-D1
- **Preconditions**: S-021's person; session `qa.hr`
- **Fixture**: `{kind: 'client_badge', value: '5150', scope_device_serial: null, scope_site_id: null, valid_from: '2026-09-01'}`
- **Actions**: `POST /persons/{id}/identifiers`; `POST /identity/resolve {device_serial: 'ATR-DEV-01', site_id, raw_badge: '5150', punched_at: '2026-09-17T07:00'}`
- **Expected UI**: E-4 shows a row with an empty scope
- **Expected calculation**: PRD §3.5's predicate is «scope matches (device or site)» — a scope-less row matches neither
- **Expected API**: `201`; the resolve → `unknown_badge`
- **Expected DB**: the row exists, dead
- **Oracle**: none — spec-derived
- **Predicted at baseline**: exactly that — no CHECK ties a kind to a scope (`identity.ts` L231–252; `0103` L99–116) — `QA-160`
- **Variants**: a `biotime_id` scoped to a DEVICE (against PD-133) → `201` and it resolves on that reader only — the second Phosphate reader's punches quarantine
- **Cross-module**: M4-R-B1

### M2-S-044 · `PUT /identifiers/{id}` changes validity only; kind, value and scope are immutable
- **Rules**: M2-R-C3
- **Preconditions**: S-041; session `qa.hr` (`identity.identifier.update`)
- **Fixture**: TB121's row
- **Actions**: `PUT /identifiers/{id} {valid_from: '2026-01-01', valid_to: '2026-08-01'}`; `PUT /identifiers/{id} {value: 'TB122', …}`; `{valid_from: '2026-09-01', valid_to: '2026-09-01'}`
- **Expected UI**: E-4 «تعديل فترة الصلاحية»
- **Expected calculation**: —
- **Expected API**: first `200`; second `422` (the schema has no `value`); third `422` («half-open: valid_to must be after valid_from»)
- **Expected DB**: `audit_event(update, entity_type = identifier)` with before/after
- **Oracle**: none — spec-derived
- **Variants**: `asStaffOf(LE-2)` on LE-1's identifier id → **Predicted at baseline**: `200` (`readIdentifierRowOrThrow(tx, id)` takes no ctx — `QA-160`)
- **Cross-module**: M4 (S-052: a validity moved BEFORE already-resolved punches)

### M2-S-045 · Reassigning a badge is close + open, never an edit: the 07-31 → 08-01 night stays with the previous holder
- **Rules**: M2-R-C3, M2-R-D2
- **Preconditions**: S-041; session `qa.hr`
- **Fixture**: TB121 on `ATR-DEV-01`: holder A `[2026-01-01, 2026-08-01)`, holder B `[2026-08-01, ∞)`
- **Actions**: `PUT /identifiers/{A}` `valid_to: '2026-08-01'`; `POST /persons/{B}/identifiers {… valid_from: '2026-08-01'}`; resolve `2026-07-31T17:44` (in), `2026-08-01T06:00` (out, `pending_in_entry_date: '2026-07-31'`), `2026-08-01T07:00` (in)
- **Expected UI**: —
- **Expected calculation**: in → A; out → A (entry date 07-31); 07:00 → B
- **Expected API**: `resolved` A, A, B — never `ambiguous_badge` (the two rows share zero days)
- **Expected DB**: the EXCLUDE admits the pair
- **Oracle**: none — spec-derived (PRD §3.5 v1.1)
- **Variants**: —
- **Cross-module**: M4-R-B2

### M2-S-046 · Creating an identifier for a person that does not exist, or in another entity, is a raw failure — not a 404
- **Rules**: M2-R-C4, M2-R-O5
- **Preconditions**: `FX-LE2`; `qa.hr` of LE-1
- **Fixture**: `POST /persons/{unknown}/identifiers`; `POST /persons/{le2-person}/identifiers`
- **Actions**: send both
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404` both (CONVENTIONS §5)
- **Expected DB**: no row
- **Oracle**: none — spec-derived
- **Predicted at baseline**: unknown → `500` (the FK fails inside `insertIdentifier`, no person check); LE-2 → `201` (no scope check) — `QA-160`
- **Variants**: —
- **Cross-module**: M1 (`QA-44`)

### M2-S-047 · Every identifier write is audited on `entity_type = 'identifier'` — the one table whose audit name is not its own
- **Rules**: M2-R-C4, M2-R-N5
- **Preconditions**: S-042
- **Fixture**: —
- **Actions**: `SELECT entity_type, action FROM audit_event WHERE entity_id = <identifier>`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: `create`/`update` rows with `entity_type = 'identifier'` (M4's `queue-actions` header notes it as the tree's one exception)
- **Oracle**: none — T6
- **Variants**: —
- **Cross-module**: M1 (audit explorer filters by entity type)

### M2-S-048 · No screen creates an identifier directly: the only UI producer is «map a sighting»
- **Rules**: M2-R-C4, M2-R-I2
- **Preconditions**: the app at `8010a27`
- **Fixture**: —
- **Actions**: `grep -rn "identifiers" app/src/api/identity.ts app/src/pages` for a POST; walk E-2/E-4/A-15 for an «add identifier» control
- **Expected UI**: PRD §6.2 E-4 «badge × device/site → job number, with validity periods» — a way to ADD a mapping
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: no caller; the map dialog (`useMapBadgeSighting`) is the only producer — `QA-156` part 3
- **Variants**: —
- **Cross-module**: M4-S-219

### M2-S-049 · `internal_reference` and `statement_serial` never resolve a punch
- **Rules**: M2-R-C1, M2-R-D1
- **Preconditions**: `FX-WIT` A1
- **Fixture**: —
- **Actions**: `POST /identity/resolve {device_serial: 'ATR-DEV-01', site_id, raw_badge: '82308', punched_at: …}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `unknown_badge` (the candidate kinds are `client_badge, biotime_id` only)
- **Expected DB**: —
- **Oracle**: **T1 workbook** — BioTime IDs 8–68 ≠ job numbers (A1)
- **Variants**: —
- **Cross-module**: M4

### M2-S-050 · The merged man's chains follow him; a same-scope collision is CLOSED on the merged side at `asOf`, never dropped
- **Rules**: M2-R-C5, M2-R-F3
- **Preconditions**: two persons both holding `client_badge 4410` on `JPMC-DEV-02` in DIFFERENT periods, and one on the same period
- **Fixture**: —
- **Actions**: merge; `GET /persons/{survivor}/identifiers`
- **Expected UI**: E-5 preview lists the collision
- **Expected calculation**: —
- **Expected API**: the survivor carries the merged rows; the same-period duplicate has `valid_to = asOf`
- **Expected DB**: no identifier deleted
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M4 (punches resolved through the closed row keep their `person_id`)

## D. Identity resolution

### M2-S-051 · The night shift's 06:00 out-punch resolves although the badge expired at that midnight (validity on the entry date)
- **Rules**: M2-R-D1, M2-R-D2
- **Preconditions**: `FX-WIT`; `UNIT` `PgIdentityResolver` with a `pendingInPunch` stub
- **Fixture**: badge `71` on `BRMC225360022` (Phosphate, site scope) valid `[2026-07-01, 2026-08-01)`; in `2026-07-31T17:44`, out `2026-08-01T06:00`
- **Actions**: `resolve(serial, site, '71', '2026-07-31T17:44')` (stub → undefined); `resolve(serial, site, '71', '2026-08-01T06:00')` (stub → `'2026-07-31'`)
- **Expected UI**: —
- **Expected calculation**: both `resolved` to the same person
- **Expected API**: `POST /identity/resolve` with `pending_in_entry_date` gives the same
- **Expected DB**: —
- **Oracle**: **T1 unit:07/transaction-fingerprint** — ناجح's 31-07 → 01-08 shift (M4-R-D2)
- **Variants**: the out-punch with NO pending in (stub → undefined) → `unknown_badge` on 08-01
- **Cross-module**: M4-R-B1/B2

### M2-S-052 · A wall-clock stamp is its own calendar day; an offset-carrying stamp is an instant converted through `platform/time.ts`
- **Rules**: M2-R-D2
- **Preconditions**: `UNIT`
- **Fixture**: badge valid `[2026-07-01, 2026-08-01)`; stamps `2026-07-31T23:30`, `2026-07-31T23:30:00Z`, `2026-08-01T00:30+03:00`
- **Actions**: resolve each with no pending in
- **Expected UI**: —
- **Expected calculation**: `23:30` bare → 07-31 → resolved; `23:30Z` → 08-01 02:30 Amman → unknown; `00:30+03:00` → 08-01 → unknown
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (CONVENTIONS §3)
- **Variants**: `QA-94`'s DST assumption
- **Cross-module**: M4

### M2-S-053 · An unknown badge creates nobody and nothing
- **Rules**: M2-R-D1, M2-R-D3
- **Preconditions**: `FX-SEED`
- **Fixture**: badge `9999` nowhere
- **Actions**: resolve; `SELECT count(*) FROM person`, `person_identifier`, `unresolved_badge_sighting` before/after
- **Expected UI**: —
- **Expected calculation**: counts unchanged
- **Expected API**: `{status: 'unknown_badge'}`
- **Expected DB**: zero writes (the resolver is a pure read)
- **Oracle**: none — spec-derived (§7-13)
- **Variants**: —
- **Cross-module**: M4 (the importer raises the queue item)

### M2-S-054 · The scope is a filter: TB121 on a device it was never issued for is `unknown_badge`, never a near miss
- **Rules**: M2-R-D3
- **Preconditions**: `FX-WIT` A1
- **Fixture**: —
- **Actions**: resolve `TB121` on `JPMC-DEV-02`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `unknown_badge`
- **Expected DB**: —
- **Oracle**: **T1 workbook** — A1
- **Variants**: BioTime `12` on a Maint DEVICE serial whose site is Maint → resolved (site scope matches through the device's site)
- **Cross-module**: —

### M2-S-055 · Two live owners of one badge in one scope in one period cannot exist (EXCLUDE); ambiguity arises only across kinds or across scopes
- **Rules**: M2-R-C2, M2-R-D1
- **Preconditions**: `FX-WIT`
- **Fixture**: person A `client_badge 12` on `BRMC225360022`; person B `biotime_id 12` at the Phosphate site
- **Actions**: resolve `12` on `BRMC225360022`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `ambiguous_badge {identifier_ids: [A's, B's]}` — BOTH named
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M4 (`ambiguous_badge` queue item)

### M2-S-056 · The merge redirect is followed however deep: a badge of a man merged twice resolves to the final survivor
- **Rules**: M2-R-D4
- **Preconditions**: A merged into B, B merged into C
- **Fixture**: A's badge
- **Actions**: resolve
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `resolved {person_id: C, identifier_id: A's row}`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: a redirect cycle (owner SQL) → the recursion cap at 32 — record the outcome
- **Cross-module**: —

### M2-S-057 · The resolver reads no name, no department string, no `person.status`
- **Rules**: M2-R-D5, M2-R-N1
- **Preconditions**: the tree
- **Fixture**: —
- **Actions**: run `inv-08.spec.ts`; read `resolve.ts`'s SQL for `name_ar`, `department`, `status`
- **Expected UI**: —
- **Expected calculation**: zero references
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — C9 (the six client departments are evidence)
- **Variants**: —
- **Cross-module**: M4-R-B3

### M2-S-058 · One man's two live rows with the same digits quarantine his own punch as `ambiguous_badge`
- **Rules**: M2-R-D1
- **Preconditions**: S-042's variant (the same digits under two kinds, ONE person) — or one badge held both device- and site-scoped by one person
- **Fixture**: —
- **Actions**: resolve
- **Expected UI**: —
- **Expected calculation**: PRD §3.5 — «if many → ambiguous (a badge reused across periods)»: the sources' «many» is many CANDIDATES; one person is one candidate
- **Expected API**: `resolved` (one person)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: `ambiguous_badge` with two identifier ids for one `person_id` (`resolve.ts` L112 `DISTINCT ON (identifier_id)`, L155–161) — `QA-169`; the punch goes to T-7 for a human to «choose» between two rows of the same man
- **Variants**: —
- **Cross-module**: M4 (the `ambiguous_badge` item's `candidate_person_ids` will hold ONE id)

### M2-S-059 · `POST /identity/resolve` answers the §2.1 result over HTTP — the route has never been asserted
- **Rules**: M2-R-D6
- **Preconditions**: `FX-WIT` A1; sessions `qa.hr`, `qa.pm`
- **Fixture**: `{device_serial: 'ATR-DEV-01', site_id, raw_badge: 'TB121', punched_at: '2026-09-17T07:00'}`
- **Actions**: send as `qa.hr`; as `qa.pm`; with a malformed `punched_at`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: HR → `200 {status: 'resolved', …}`; PM → `403` (`identity.resolve.run` = SA, HR); malformed → `422`
- **Expected DB**: no write
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: CF-12 closes on this scenario

### M2-S-060 · The 156 punches of the second Phosphate reader resolve only because `biotime_id` is SITE-scoped (PD-133)
- **Rules**: M2-R-C1, M2-R-D1
- **Preconditions**: the 37 `biotime_id` identifiers created at SITE scope for Phosphate; both serials registered under one site
- **Fixture**: `transaction-july.json` (M4's `FX-JULY`)
- **Actions**: resolve one punch of id 49 on `BRMC220860113` (Karaj); count the quarantine after a full import (M4-S-015's world)
- **Expected UI**: —
- **Expected calculation**: 0 `unknown_badge` for the 37 ids; 17 ids punch on both readers
- **Expected API**: `resolved`
- **Expected DB**: —
- **Oracle**: **T1 unit:07/transaction-fingerprint** — 1,404 + 156 punches, 17 ids on both (PD-133)
- **Variants**: the same identifiers at DEVICE scope of the Restaurant reader → 156 quarantined
- **Cross-module**: M4-R-B1, M4-S-015

### M2-S-061 · A badge whose validity ENDS on the entry date does not resolve that day (half-open)
- **Rules**: M2-R-D2, M2-R-C3
- **Preconditions**: `UNIT`
- **Fixture**: badge valid `[2026-07-01, 2026-08-01)`; in-punch `2026-08-01T07:00`
- **Actions**: resolve (no pending)
- **Expected UI**: —
- **Expected calculation**: `2026-08-01 ∈ [07-01, 08-01)` is false
- **Expected API**: `unknown_badge`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: `valid_from = 2026-08-01` → resolves on 08-01 (inclusive start)
- **Cross-module**: —

### M2-S-062 · The fixture trap: `seedIdentifierFixture` defaulted an omitted scope to a JPMC device — an explicit `scope` discriminator is the only safe call
- **Rules**: M2-R-R13
- **Preconditions**: the test tree
- **Fixture**: `seedCorpusIdentitiesFixture({scope: 'site'})`
- **Actions**: build 37 identifiers with the scope omitted vs explicit; count the quarantine (M4-S-015)
- **Expected UI**: —
- **Expected calculation**: explicit site scope → 0 quarantined; the omission → 156
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** — PD-133's 156
- **Variants**: —
- **Cross-module**: M4

## E. Employment contracts

### M2-S-063 · The contract tuple is created with a mandatory `attendance_type` from the four values; rates are decimal strings; tags are memberships, never an array
- **Rules**: M2-R-E1, M2-R-J2
- **Preconditions**: S-021's person (probation); session `qa.hr` (`identity.contract.create`)
- **Fixture**: `{site_id, department_id, job_title_id, attendance_type: 'شهري', effective_from: '2026-09-01', pay_rate_kind: 'monthly', pay_rate: '600.0000', overtime_eligible: true, is_primary: true}`
- **Actions**: `POST /persons/{id}/contracts`; the same with `attendance_type: 'monthly'`; with `pay_rate: 600`; with `tags: ['x']`
- **Expected UI**: E-3 shows the row with the Arabic type
- **Expected calculation**: —
- **Expected API**: first `201 {contract, warnings: []}`; the three others `422` (enum, string, unknown key)
- **Expected DB**: `employment_contract.attendance_type = 'شهري'`; no `tags` column exists
- **Oracle**: **T1 workbook** — v3 أولاً 8: one cell meaning 600 / 17 / 1.25
- **Variants**: `qa.pm` → `201` (PM holds contract create); `qa.super` → `403`
- **Cross-module**: M1 (tags via A-16)

### M2-S-064 · عتويل: two live posts at one site with different titles insert with an `overlap_same_site` warning; the same post twice is 409
- **Rules**: M2-R-E2, M2-R-O2
- **Preconditions**: `FX-WIT` A2; session `qa.hr`
- **Fixture**: بناشر at `2.2500/h` and غسيل تشحيم at `1.2500/h`, both `[2026-05-01, ∞)` at Cementra Other; a third row repeating (site, dept, title) of the first
- **Actions**: `POST /persons/{id}/contracts` ×3
- **Expected UI**: E-3 renders both with the amber `Callout`; the third's 409 inline on the dates
- **Expected calculation**: —
- **Expected API**: `201` with `warnings: []`; `201` with `warnings: [{code: 'overlap_same_site', …}]`; `409 DatedRowStarted` naming the overlapping contract id
- **Expected DB**: `employment_contract_no_same_post_overlap` holds; two rows
- **Oracle**: **T1 workbook** — X7 §4.2, X5 §4 (A2)
- **Variants**: زيد (A3): شهري التعبئة + يوميات الشافطة → `overlap_same_site` too; the four «M» (A4): a live contract at another client's site → `overlap_other_site`
- **Cross-module**: M4/M5 (§7-2 concurrency is theirs)

### M2-S-065 · `GET /persons/{id}/contracts?as_of=` walks the RANGE: عتويل's May pair is `status = 'ended'` and still live on 05-15
- **Rules**: M2-R-E3
- **Preconditions**: `FX-WIT` A2 with `withSuccessor` (May rows superseded 07-01 with the rates swapped)
- **Fixture**: —
- **Actions**: `GET /persons/{id}/contracts?as_of=2026-05-15`; `?as_of=2026-07-15`
- **Expected UI**: E-3's as-of filter
- **Expected calculation**: May → `['1.2500', '2.2500']` on the two titles; July → swapped
- **Expected API**: `200` both, two rows each, the May rows carrying `status: 'ended'`
- **Expected DB**: —
- **Oracle**: **T1 fixture** — `a02`'s literals
- **Variants**: `?as_of=2026-07-01` (the boundary) → the successors only
- **Cross-module**: —

### M2-S-066 · A payroll run for MAY prices عتويل's two May contracts although they were superseded in July
- **Rules**: M2-R-E3, M2-R-E9, M2-R-Q5
- **Preconditions**: S-065's world; a Cementra Other May roster and records for both posts; `payroll.run.execute` session
- **Fixture**: the May `(department, 2026-05)` period
- **Actions**: `POST /payroll/runs {department_id, year_month: '2026-05'}` (M6's route); read the run's contracts and payslips
- **Expected UI**: P-2 shows two slips for عتويل
- **Expected calculation**: phase-5 spec L389 «for each employment_contract live in the period» — both May rows (`[05-01, 07-01)` intersects May); AD-2: the same numbers whenever the run repeats
- **Expected API**: two `payslip` rows for the person in the May run
- **Expected DB**: —
- **Oracle**: **T1 workbook** — Cementra Other May: two rows 1.25 + 2.25 (X5 §4)
- **Predicted at baseline**: ZERO contracts for عتويل in the May run — `readContracts` adds `AND ec.status = 'active'` (`inputs.ts` L373) and both May rows are `ended` since the amendment; the identity repository's own comment (L18–23) names this exact predicate as the trap. `QA-155`. Counter-indication: no payroll/corpus spec seeds a `withSuccessor` contract, so nothing green contradicts the prediction
- **Variants**: the run for JULY prices the successors (they are `active`) — the asymmetry is the proof
- **Cross-module**: M6/M7 (the first thing to re-read at the re-freeze)

### M2-S-067 · A late July import for the scaffolder attributes his 04-25 punch to NOTHING once the amendment has run
- **Rules**: M2-R-E3, M2-R-E4, M2-R-Q2
- **Preconditions**: `FX-WIT` A8 `withSuccessor` (Helper `[04-20, 04-30)` ended; SCAFFOLDER `[04-30, ∞)` active); a device and a `biotime_id` for the man
- **Fixture**: a punch pair on `2026-04-25` imported on `2026-09-17`
- **Actions**: import (M4's path); read the `attendance_record` and the queue
- **Expected UI**: T-1 April shows the day under the Helper post
- **Expected calculation**: phase-3 spec §2.7 step 3 — «exactly one contract active on entry_date» — the Helper row IS the one live on 04-25
- **Expected API**: a record keyed on the Helper contract
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[7] — احمد حسن احمد ابو عمره: Helper 20/4 … 29/4, SCAFFOLDER from 30/4
- **Predicted at baseline**: `activeContractsOn` filters `status = 'active'` (`attribution.service.ts` L88) → an EMPTY candidate list → `attribution_ambiguous` with no candidates (M4's `QA-145` shape) — `QA-155`'s second consumer
- **Variants**: the same punch imported BEFORE the amendment attributes correctly — order-dependent history
- **Cross-module**: M4-S-055

### M2-S-068 · Amend without `effective_from` is 422 on the field; without a reason 422 `ReasonRequired`; with an empty `changes` 422
- **Rules**: M2-R-E4, M2-R-O2
- **Preconditions**: `FX-WIT` A8; session `qa.hr` (`identity.contract.amend`, sensitive)
- **Fixture**: the Helper contract
- **Actions**: `POST /contracts/{id}/amend {changes: {job_title_id: SCAFFOLDER, pay_rate: '40.0000'}, reason: 'memo'}`; `{effective_from: '2026-04-30', changes: {…}}` (no reason); `{effective_from, changes: {}, reason}`
- **Expected UI**: E-3's amend form binds each error to its field
- **Expected calculation**: —
- **Expected API**: `422 ValidationFailed` `issues[path = effective_from]`; `422 ReasonRequired`; `422` (non-empty changes)
- **Expected DB**: nothing written
- **Oracle**: **T1 unit:05/shutdown** §[7] — the two undated memos
- **Variants**: `qa.pm` may amend; `qa.super` `403`
- **Cross-module**: —

### M2-S-069 · Amend closes the predecessor at `effective_from` and opens the successor there — zero shared days, the memo day at the OLD rate (DD-9)
- **Rules**: M2-R-E4, M2-R-E5
- **Preconditions**: `FX-WIT` A8; session `qa.hr`
- **Fixture**: Helper `20.0000/day` from `2026-04-20`; memo «فني سقايل من 29-4»
- **Actions**: E-3: enter memo date `2026-04-29` → the form proposes `2026-04-30`; `POST /contracts/{id}/amend {effective_from: '2026-04-30', changes: {job_title_id: SCAFFOLDER, pay_rate: '40.0000'}, reason}`; `GET /persons/{id}/contracts?as_of=2026-04-29` and `?as_of=2026-04-30`
- **Expected UI**: the form shows «memo + 1» and says why
- **Expected calculation**: 04-29 → Helper 20; 04-30 → SCAFFOLDER 40; predecessor `effective_to = 2026-04-30`
- **Expected API**: `201 {predecessor, successor, warnings}`; the successor carries `supersedes_contract_id`
- **Expected DB**: `employment_contract_no_same_post_overlap` satisfied because the close ran first
- **Oracle**: **T1 unit:05/shutdown** §[7] — 12 days SCAFFOLDER from 30/4, 10 days Helper to 29/4, 0 overlapping
- **Variants**: the CUSTOMER's reading — `QA-07` (update): the unit calls the same split «خطأ منهجي» (+20.00 per memo); if the owner rules «effective day at the NEW rate» the form's default flips and A8's assertion inverts
- **Cross-module**: M6 (the day's rate)

### M2-S-070 · Amend refuses an `effective_from` on or before the row's own start, or on or after its end
- **Rules**: M2-R-E4
- **Preconditions**: S-069's successor `[2026-04-30, ∞)` and the closed predecessor `[04-20, 04-30)`
- **Fixture**: —
- **Actions**: amend the successor with `effective_from: '2026-04-30'`; amend the PREDECESSOR with `effective_from: '2026-05-05'`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `422 ValidationFailed` `fields[effective_from, before_contract_start]`; `422` `fields[effective_from, after_contract_end]`
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived
- **Variants**: amending the predecessor INSIDE its range (`04-25`) → allowed — a second split of history; record
- **Cross-module**: —

### M2-S-071 · A third amend reverting the title creates a third row; the as-of query walks all three
- **Rules**: M2-R-E4
- **Preconditions**: S-069; session `qa.hr`
- **Fixture**: memo «one title reverts»
- **Actions**: amend the successor at `2026-05-10` back to Helper 20; `GET …/contracts?as_of=` on 04-25, 05-01, 05-15
- **Expected UI**: E-3 three dated rows
- **Expected calculation**: Helper / SCAFFOLDER / Helper
- **Expected API**: three rows, the chain of `supersedes_contract_id`
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[7] (احمد محمد سلامه الزغايبه: «التغيير بالنقص»)
- **Variants**: —
- **Cross-module**: —

### M2-S-072 · Amend and close never check the last CLOSED accounting period — a back-dated amendment rewrites history under a closed run
- **Rules**: M2-R-E4, M2-R-E6
- **Preconditions**: `FX-PER` (May 2026 closed for the department); a contract live through May; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{id}/amend {effective_from: '2026-05-10', changes: {pay_rate: '700.0000'}, reason}`; `POST /contracts/{id}/close {effective_to: '2026-05-20', reason_code_id}`
- **Expected UI**: E-3 refuses with a message naming the closed period
- **Expected calculation**: spec §2.2 — «refuses an effective date earlier than the last closed accounting period (phase 5 supplies the period)»
- **Expected API**: `409`/`422` naming the period (no code is named — `QA-80`)
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived
- **Predicted at baseline**: both `201`/`200` — `grep accounting_period contract.service.ts` → none (`QA-162`); the closed run's snapshot is untouched (AD-2) but the contract history now disagrees with it silently
- **Variants**: a `PUT /identifiers/{id}` moving `valid_from` INTO a closed month — the same silence
- **Cross-module**: M6/M7 (reopen law, PD-400)

### M2-S-073 · Every contract write is audited; amend is sensitive; close carries the reason code
- **Rules**: M2-R-E4, M2-R-E6, M2-R-B7
- **Preconditions**: S-069, S-078
- **Fixture**: —
- **Actions**: `SELECT action, is_sensitive, reason, reason_code_id FROM audit_event WHERE entity_type = 'employment_contract'`
- **Expected UI**: —
- **Expected calculation**: create → `create`; amend → sensitive with the free reason; close → `update` with `reason_code_id`
- **Expected API**: —
- **Expected DB**: as computed
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1

### M2-S-074 · Close needs a reason CODE (`closeContractSchema`) but is not sensitive; an unknown code is a 404/422 — record
- **Rules**: M2-R-E6, M2-R-O2
- **Preconditions**: `FX-WIT` A7; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{id}/close {effective_to: '2026-07-01'}` (no code); with an unknown `reason_code_id`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `422` (schema); the unknown code → record (FK → raw? or 404 by substring)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1 (reason codes)

### M2-S-075 · Set-primary moves `is_primary` and `person.primary_contract_id` together; creating with `is_primary` clears the others
- **Rules**: M2-R-E7
- **Preconditions**: `FX-WIT` A3; session `qa.hr` (`identity.contract.set_primary`: HR only)
- **Fixture**: —
- **Actions**: `POST /contracts/{الشافطة}/set-primary {note: 'x'}`; `POST /persons/{id}/contracts {…, is_primary: true}`; `SELECT count(*) FROM employment_contract WHERE person_id AND is_primary AND status = 'active'`
- **Expected UI**: E-3 toggle
- **Expected calculation**: exactly one at every step
- **Expected API**: `200`; `201`
- **Expected DB**: `employment_contract_one_primary` never violated; `person.primary_contract_id` = the latest
- **Oracle**: none — spec-derived
- **Variants**: `qa.pm` → `403` (PM may create/amend/close but not set primary)
- **Cross-module**: M6 (PD-391), M4 (FR-EMP-15 step 4's fallback target)

### M2-S-076 · `device_work_code` is stored on the contract and read by attribution step 1; no corpus punch carries a work code
- **Rules**: M2-R-E8
- **Preconditions**: S-064 (عتويل); session `qa.hr`
- **Fixture**: amend the بناشر post with `device_work_code: '2'`
- **Actions**: amend; `GET …/contracts`; M4-S-051 with a punch carrying `Work Code 2`
- **Expected UI**: E-3 shows the code
- **Expected calculation**: —
- **Expected API**: `201`; the punch attributes by step 1
- **Expected DB**: `device_work_code = '2'`
- **Oracle**: **T1-negative** — `Work Code` is `0`/blank on all 1,560 July rows (X7 §7.1)
- **Variants**: two live contracts of one man with the SAME work code → step 1 has two answers — record (no source rules it)
- **Cross-module**: M4-R-E1

### M2-S-077 · `overtime_eligible = false` is a contract flag; classification still records the hours (BR-21) — M2 asserts only the column
- **Rules**: M2-R-E8
- **Preconditions**: S-063; session `qa.hr`
- **Fixture**: amend `{overtime_eligible: false}`
- **Actions**: amend; read back
- **Expected UI**: E-3 «أهلية الإضافي»
- **Expected calculation**: —
- **Expected API**: `201`
- **Expected DB**: `overtime_eligible = false` on the successor
- **Oracle**: **T1 workbook** — JPMC's seven deleted OT cells (req §15 #5, BR-21)
- **Variants**: —
- **Cross-module**: M5-S-046 (`QA-127`: the ineligible contract's OT reads «authorised»)

### M2-S-078 · «Gone by July» is `effective_to = 2026-07-01` — a close at 06-30 drops a paid day (PD-39)
- **Rules**: M2-R-E6, M2-R-R1
- **Preconditions**: `FX-WIT` A7; session `qa.hr`
- **Fixture**: سامر's contract
- **Actions**: `POST /contracts/{id}/close {effective_to: '2026-07-01', reason_code_id}`; `GET …/contracts?as_of=2026-06-30` and `?as_of=2026-07-01`
- **Expected UI**: E-3 shows the end date as the first day NOT live
- **Expected calculation**: live on 06-30, not on 07-01
- **Expected API**: `200`
- **Expected DB**: `effective_to = 2026-07-01`, `status = 'ended'`
- **Oracle**: **T1 workbook** — A7 «gone by July» (X5 §3.4)
- **Variants**: a close at `2026-06-30` is ACCEPTED (nothing checks the semantics) — the operator's trap the PD names
- **Cross-module**: M6 (`employed_days`)

### M2-S-079 · A close dated in the FUTURE writes `status = 'ended'` today — headcount, payroll and attribution lose the man for his remaining live days
- **Rules**: M2-R-E6, M2-R-E9, M2-R-E3
- **Preconditions**: S-063's contract; `FX-CLOCK` (09-17); session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{id}/close {effective_to: '2026-10-01', reason_code_id}`; `GET /persons/{id}/contracts?as_of=2026-09-20`; a September payroll run; a September punch import
- **Expected UI**: E-3 still lists him as live until 10-01
- **Expected calculation**: the contract is LIVE on every day of September
- **Expected API**: the as-of read → present; the run → a slip; the import → attributed
- **Expected DB**: —
- **Oracle**: none — spec-derived (spec §2.2 «[from, to)»)
- **Predicted at baseline**: the identity read is right (range); the run and the attribution skip him (`status = 'ended'` since 09-17) — `QA-155`
- **Variants**: —
- **Cross-module**: M4, M6

### M2-S-080 · A contract for a DRAFT person is refused by the service with a readable envelope and by the trigger at the database
- **Rules**: M2-R-E11, M2-R-B3
- **Preconditions**: an onboarding draft (S-109); session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/{draft}/contracts {…}`; `INSERT INTO employment_contract …` for the draft (owner SQL)
- **Expected UI**: E-3 refuses
- **Expected calculation**: —
- **Expected API**: a 4xx envelope naming FR-EMP-8 (record the code)
- **Expected DB**: the INSERT raises `restrict_violation` («approve the onboarding draft first»)
- **Oracle**: none — spec-derived
- **Variants**: a mobilization commit for a draft person — the same trigger
- **Cross-module**: M6 (payment instructions refuse drafts)

### M2-S-081 · A close only shortens: pushing `effective_to` OUT is refused (P1-FIX-06)
- **Rules**: M2-R-E6, M2-R-R11
- **Preconditions**: S-069 (predecessor `[04-20, 04-30)`, successor from 04-30); session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{predecessor}/close {effective_to: '2026-06-01', reason_code_id}`
- **Expected UI**: —
- **Expected calculation**: extending the Helper row to 06-01 would put the man on two rates for 32 days (the EXCLUDE keys on the TITLE, so nothing else objects)
- **Expected API**: `422 ValidationFailed` `fields[effective_to, extends_closed_contract]`
- **Expected DB**: unchanged
- **Oracle**: none — build-authored (P1-FIX-06's own case)
- **Variants**: bringing it FORWARD to `04-25` → `200` (the successor still starts 04-30 — a five-day gap the sources do not rule)
- **Cross-module**: —

### M2-S-082 · Contracts of a two-entity man: the candidate pool and the read are entity-scoped
- **Rules**: M2-R-E10, M2-R-O5
- **Preconditions**: `FX-LE2`; a person with a contract in EACH entity (owner SQL — `employment_contract.legal_entity_id` is an independent column)
- **Fixture**: —
- **Actions**: `GET /persons/{id}/contracts` as LE-1's HR; as LE-2's
- **Expected UI**: E-3 shows one row each
- **Expected calculation**: —
- **Expected API**: one contract per entity
- **Expected DB**: —
- **Oracle**: none — spec-derived (CONVENTIONS §5)
- **Variants**: CF-9's «خارج نطاقك» placeholder count — absent (record)
- **Cross-module**: M4-R-E4 (attribution pool by entity)

### M2-S-083 · Every contract created over HTTP lands in the DEFAULT legal entity whoever calls
- **Rules**: M2-R-A1, M2-R-O5
- **Preconditions**: `FX-LE2`; `qa.hr` OF LE-2 with an LE-2 person
- **Fixture**: —
- **Actions**: `POST /persons/{le2-person}/contracts {site_id: <LE-2 site>, …}`; `SELECT legal_entity_id FROM employment_contract WHERE id`
- **Expected UI**: —
- **Expected calculation**: the contract belongs to LE-2
- **Expected API**: `201`
- **Expected DB**: `legal_entity_id = LE-2`
- **Oracle**: none — spec-derived (third meeting §2.4: the dimension exists from day one)
- **Predicted at baseline**: `legal_entity_id = LE-1` (the default) — `insertContract` never binds it (`contract.repository.ts` L378–392; T27's «every contract the app writes takes the default entity») — `QA-159`; the same for `POST /persons`, `POST /clients`, `/sites`, `/departments`, `/commercial-contracts`, `/work-packages`, `/price-lists`, a mobilization commit
- **Variants**: —
- **Cross-module**: M1 (`QA-44`), M4-R-E4

### M2-S-084 · A contract whose `department_id` is NULL is accepted; the department is optional at the schema
- **Rules**: M2-R-E1
- **Preconditions**: S-021; session `qa.hr`
- **Fixture**: `{site_id, department_id: null, …}`
- **Actions**: `POST /persons/{id}/contracts`
- **Expected UI**: E-3
- **Expected calculation**: —
- **Expected API**: `201`
- **Expected DB**: `department_id NULL`; the EXCLUDE uses `COALESCE(department_id, '')`
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M3-S-042 (a segment for a department-less contract), M4 (CF-39's nullable grid key), M6 (PD-400: an accounting period is `(department, month)` — a department-less contract belongs to no period; record)

### M2-S-085 · A contract may name a work package, a contract type and a grade; each is a FK and archived rows are not refused
- **Rules**: M2-R-E1, M2-R-A5
- **Preconditions**: S-007's package; an archived `contract_type`; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/{id}/contracts {…, work_package_id, contract_type_id: <archived>, grade_id}`
- **Expected UI**: E-3
- **Expected calculation**: —
- **Expected API**: `201` — record whether the archived type is refused (`ArchivedReference` is coded for banks only)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-086 · `site_id` is not amendable: a move to another site is a NEW contract
- **Rules**: M2-R-E4, M2-R-E1
- **Preconditions**: S-063; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{id}/amend {effective_from, changes: {site_id: <other>}, reason}`
- **Expected UI**: E-3 offers «عقد جديد» for a site move
- **Expected calculation**: —
- **Expected API**: `422` (`strictObject` rejects the key)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-087 · Effective-dated changes are audited with `before/after` snapshots the caller was entitled to see (masked for the masked)
- **Rules**: M2-R-E4, M2-R-B10
- **Preconditions**: S-069 performed by `qa.pm` (PM: `pay_rate` V, `billing_rate` V)
- **Fixture**: —
- **Actions**: read the audit event's `before/after`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: the snapshots carry the rate the actor may see — record whether a masked actor's snapshot carries `•••` or the raw value (no source rules the audit projection)
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1

### M2-S-088 · A contract's `pay_rate` is a positive money string; `0` and a negative are refused
- **Rules**: M2-R-E1
- **Preconditions**: S-021; session `qa.hr`
- **Fixture**: `pay_rate: '0.0000'`, `'-1.0000'`, `'1.25'`
- **Actions**: `POST /persons/{id}/contracts` ×3
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: the first two `422`; `'1.25'` → record whether the 4-dp canonical form is required
- **Expected DB**: —
- **Oracle**: **T1 workbook** — «على راتبه» was implemented by blanking the rate (BR-18) — a zero rate is the corpus's routing hack, refused here
- **Variants**: —
- **Cross-module**: M6

### M2-S-089 · The two witnesses of A4: four «M» men with a Cementra Other contract AND a contract at another client's site, listed under both sites
- **Rules**: M2-R-P3, M2-R-E2
- **Preconditions**: `FX-WIT` A4
- **Fixture**: —
- **Actions**: `GET /persons?site=CEM-OTHER`; `GET /persons?site=<other>`; `GET /sites/{cem}/departments/{d}/contracts`
- **Expected UI**: E-1 lists each man under each site once
- **Expected calculation**: four rows in both lists
- **Expected API**: `200`
- **Expected DB**: nothing forces one site per person
- **Oracle**: **T1 workbook** — X7 §4.4 (the four names; allowance 22.115 / 0.962 computed locally)
- **Variants**: —
- **Cross-module**: phase 7 (`billable`/`cost_charged_to`)

### M2-S-090 · Attendance type is never a tag: a tag «شفتات» may exist, changes no contract, and the completeness check's cohort still keys on the column
- **Rules**: M2-R-E1, M2-R-J2
- **Preconditions**: `FX-SEED`; a tag «شفتات» created in A-16 (M1)
- **Fixture**: —
- **Actions**: add the tag to a شهري contract; enumerate cohorts
- **Expected UI**: —
- **Expected calculation**: the cohort's `attendance_type` stays `شهري`; `tag_set` gains the tag
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §5.4: Hamza's objection)
- **Variants**: —
- **Cross-module**: M1 (tags), M6

## F. Duplicate merge

### M2-S-091 · The scan scores on evidence only: two men with one name string and two ids produce NO candidate
- **Rules**: M2-R-F1, M2-R-N1
- **Preconditions**: `FX-WIT` A5; session `qa.hr` (`identity.merge.preview`)
- **Fixture**: —
- **Actions**: `POST /persons/merge-candidates/scan`; `GET /identity/merge-candidates?status=pending`
- **Expected UI**: E-5 shows nothing for the pair
- **Expected calculation**: no signal ⇒ no row
- **Expected API**: the report counts 0 for them
- **Expected DB**: no `merge_candidate` for the pair
- **Oracle**: **T1 unit:05/cementra-main** — row 88 vs row 47 (the same string, two men)
- **Variants**: —
- **Cross-module**: —

### M2-S-092 · A live-vs-archived pair sharing a national id IS proposed (score 0.6 → `weak`); with a passport too → 1.1 → `pending`
- **Rules**: M2-R-F1
- **Preconditions**: `FX-SEED` + one archived person sharing the id of a live one; session `qa.hr`
- **Fixture**: —
- **Actions**: scan; read the candidate's `score`, `matched_on`, `status`
- **Expected UI**: E-5 lists it
- **Expected calculation**: `national_id` 0.6 < 0.70 ⇒ `weak`; + `passport_no` 0.5 ⇒ `pending`
- **Expected API**: as computed
- **Expected DB**: `matched_on = {national_id[, passport_no]}`
- **Oracle**: none — spec-derived (spec §2.3's weights)
- **Variants**: `identifier_value` on the same scope 0.4; `birth_date_phone` 0.3
- **Cross-module**: —

### M2-S-093 · The schema refuses `name` in `matched_on`; the seed drops any name-based prototype label
- **Rules**: M2-R-F1, M2-R-N1
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: `INSERT INTO merge_candidate (…, matched_on) VALUES (…, ARRAY['name'])`; `ARRAY[]::text[]`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: both fail `merge_candidate_matched_on_is_evidence`
- **Oracle**: **T1 workbook** — the 11 hand-merged spelling pairs (`05/shutdown` §[8])
- **Variants**: —
- **Cross-module**: —

### M2-S-094 · Preview lists what each mover would move and writes nothing
- **Rules**: M2-R-F2, M2-R-F4
- **Preconditions**: a pending candidate (S-092); session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/merge/preview {a, b, survivor: a}`; count every person-keyed table before/after
- **Expected UI**: E-5 preview
- **Expected calculation**: per entity `{count, sample}` for the 28 registered movers
- **Expected API**: `200` with `preview_hash`, the mover rows, `identifier_collisions[]`
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived
- **Variants**: `survivor` not one of `a`/`b` → `422`
- **Cross-module**: —

### M2-S-095 · Execute without the hash, with a stale hash, or without a reason is refused; with all three it moves everything in one transaction
- **Rules**: M2-R-F2, M2-R-F3
- **Preconditions**: S-094; session `qa.hr` (`identity.merge.execute`, sensitive)
- **Fixture**: —
- **Actions**: `POST /persons/merge {a, b, survivor, reason_code_id, note}` (no hash); with `preview_hash: 'deadbeef'`; add a contract to `b` then send the real hash; re-preview and send
- **Expected UI**: E-5 «اعرض المعاينة أولاً»
- **Expected calculation**: —
- **Expected API**: `422`; `409 PreviewStale`; `409 PreviewStale` («the population moved»); `200 {moved: {…}}`
- **Expected DB**: after the last: `b.status = 'archived'`, `b.merged_into_person_id = a`; `person_merge.moved` per entity; the candidate `merged`; one `audit_event(action = merge, is_sensitive, reason)`
- **Oracle**: none — spec-derived
- **Variants**: `qa.super` → `403`; `qa.audit` → `403`
- **Cross-module**: M1 (audit vocabulary PD-38)

### M2-S-096 · After the merge no table with a person-shaped column still names the merged man
- **Rules**: M2-R-F4
- **Preconditions**: S-095
- **Fixture**: —
- **Actions**: for every registered mover's `(table, column)`: `SELECT count(*) WHERE column = b`
- **Expected UI**: —
- **Expected calculation**: 0 everywhere except `person.id` and `person_merge.merged_person_id`
- **Expected API**: —
- **Expected DB**: as computed; `mobilization_row.candidate_person_id` moved too (PD-52)
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M3 (`pattern_assignment`), M4, M5, M6 movers

### M2-S-097 · The redirect: by-job-number lands on the survivor with `merged: true`; the merged man's badge resolves to the survivor
- **Rules**: M2-R-F5, M2-R-D4
- **Preconditions**: S-095
- **Fixture**: —
- **Actions**: `GET /persons/by-job-number/{b's number}`; resolve b's badge
- **Expected UI**: E-1 «مدموج»
- **Expected calculation**: —
- **Expected API**: `200 {id: a, merged: true}`; `resolved {person_id: a}`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M4

### M2-S-098 · A pair the constraints cannot make one is `409 MergeConflict` naming the constraint, and nothing moves
- **Rules**: M2-R-F3, M2-R-R9
- **Preconditions**: two men each with a live contract on the SAME (site, department, title); session `qa.hr`
- **Fixture**: —
- **Actions**: preview; execute
- **Expected UI**: E-5 shows the conflict
- **Expected calculation**: —
- **Expected API**: `409 MergeConflict` with `details.constraint = employment_contract_no_same_post_overlap`
- **Expected DB**: unchanged; the candidate still `pending`
- **Oracle**: none — spec-derived (PD-55)
- **Variants**: two open disbursement profiles; one tag over overlapping periods — the same code; «and the same pair merges once the collision is settled»
- **Cross-module**: —

### M2-S-099 · The survivor's own dated rows stay as they were; the merged man's same-scope identifier collision closes at `asOf`
- **Rules**: M2-R-F3, M2-R-C5
- **Preconditions**: S-050
- **Fixture**: —
- **Actions**: execute; `GET /persons/{a}/identifiers`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: the survivor's original row untouched; the merged duplicate `valid_to = asOf`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-100 · Two `is_primary` live contracts meet on the survivor: the partial UNIQUE fires as 23505 — not an exclusion, not `MergeConflict`
- **Rules**: M2-R-F3, M2-R-E7, M2-R-R9
- **Preconditions**: two men, each with ONE live contract flagged `is_primary` at DIFFERENT posts (no EXCLUDE collision); session `qa.hr`
- **Fixture**: —
- **Actions**: preview; execute
- **Expected UI**: E-5 either reconciles the primary or refuses with a named conflict
- **Expected calculation**: —
- **Expected API**: `409 MergeConflict` (PD-55's promise: never a raw constraint failure on the merge)
- **Expected DB**: unchanged on refusal
- **Oracle**: none — spec-derived
- **Predicted at baseline**: `500 InternalServerError` — `employment_contract_one_primary` is a UNIQUE index (23505) and `isExclusionViolation` tests 23P01 only (`merge.service.ts` L86–87, L345) — `QA-161`; the transaction rolls back, nothing moves, the operator sees a 500 on the merge screen
- **Variants**: the survivor has NO primary and the merged man has one → the flag moves; `person.primary_contract_id` on the survivor stays NULL (never reconciled) — record
- **Cross-module**: M6 (PD-391)

### M2-S-101 · A colliding person-month (two SS assessments for one month) refuses the merge (PD-378)
- **Rules**: M2-R-F3, M2-R-R14
- **Preconditions**: two men each with an `ss_assessment` for `2026-08`; session `qa.hr`
- **Fixture**: —
- **Actions**: execute
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `409 MergeConflict` naming `ss_assessment`/`person_month_deduction`
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived (PD-378: «reconciling two is a فروقات correction, never a repoint»)
- **Variants**: —
- **Cross-module**: M6

### M2-S-102 · Dismiss needs a reason; a dismissed pair is re-proposed by the next scan — record
- **Rules**: M2-R-F6
- **Preconditions**: S-092; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/merge-candidates/{id}/dismiss {}`; `{reason: 'different men'}`; scan again
- **Expected UI**: E-5
- **Expected calculation**: —
- **Expected API**: `422 ReasonRequired`; `200 {status: 'dismissed'}`; the scan → record whether the row returns to `pending`
- **Expected DB**: —
- **Oracle**: none — spec-derived (permanence unstated)
- **Variants**: —
- **Cross-module**: —

### M2-S-103 · The list is served at `/identity/merge-candidates`, the writes under `/persons/…` (PD-51)
- **Rules**: M2-R-F6, M2-R-R5
- **Preconditions**: session `qa.hr`
- **Fixture**: —
- **Actions**: `GET /identity/merge-candidates?status=pending`; `GET /persons/merge-candidates`
- **Expected UI**: E-5 reads the first
- **Expected calculation**: —
- **Expected API**: `200`; the spec path → `404` («person merge-candidates does not exist» — `@Get(':id')` shadows it)
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: —

### M2-S-104 · Every table with a person-shaped column has a registered mover — 28 at the baseline; `mobilization_row` declares two columns
- **Rules**: M2-R-F4, M2-R-R6, M2-R-R14
- **Preconditions**: the tree
- **Fixture**: —
- **Actions**: run `movers-registered.spec.ts`; diff `information_schema` `%person_id%` columns against `registry().all()`
- **Expected UI**: —
- **Expected calculation**: zero unregistered
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: a table added by a later phase without a mover fails the gate — the forward-compat contract
- **Cross-module**: every module with a person column

### M2-S-105 · The `person_day_classification` mover sums totals and sets `day_sum_only`; a differing statutory bound refuses (M5's arithmetic, M2's transaction)
- **Rules**: M2-R-Q4, M2-R-F3
- **Preconditions**: two men with `person_day_classification` rows for the same day
- **Fixture**: —
- **Actions**: execute
- **Expected UI**: —
- **Expected calculation**: M5-R-F7
- **Expected API**: `200` or `409 MergeConflict` per the bound
- **Expected DB**: —
- **Oracle**: see M5
- **Variants**: —
- **Cross-module**: M5-S-069

### M2-S-106 · `super_admin` cannot merge; `hr` can; the auditor reads candidates only
- **Rules**: M2-R-F7, M2-R-O3
- **Preconditions**: `FX-ACC`
- **Fixture**: a pending pair
- **Actions**: preview/execute/dismiss as `qa.super`, `qa.hr`, `qa.audit`, `qa.pm`
- **Expected UI**: E-5's buttons per role
- **Expected calculation**: —
- **Expected API**: SA/PM/AUD → `403` on preview/execute/dismiss; AUD → `200` on the list; HR → all
- **Expected DB**: —
- **Oracle**: none — build-authored (PD-36)
- **Variants**: —
- **Cross-module**: M1 (`QA-90`)

### M2-S-107 · Merging a man already merged, or into himself, is refused at the schema
- **Rules**: M2-R-F3, M2-R-N3
- **Preconditions**: S-095
- **Fixture**: —
- **Actions**: `INSERT INTO person_merge (…, merged_person_id = b)` again; `UPDATE person SET merged_into_person_id = id WHERE id = a`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: `person_merge_merged` UNIQUE; `person_not_merged_into_self` CHECK
- **Oracle**: none — spec-derived
- **Variants**: over HTTP, `execute` on an already-merged `b` → record the code (the scoped read of an archived shell may answer 404 first)
- **Cross-module**: —

### M2-S-108 · Third-party candidates naming the merged man stay open against an archived shell — record
- **Rules**: M2-R-F3
- **Preconditions**: candidates (b, c) and (a, b); merge b into a
- **Fixture**: —
- **Actions**: execute (a, b); `GET /identity/merge-candidates?status=pending`
- **Expected UI**: E-5
- **Expected calculation**: —
- **Expected API**: record whether (b, c) survives naming an archived person
- **Expected DB**: —
- **Oracle**: none — spec-derived (`closeCandidatesForPair` closes the pair only)
- **Variants**: —
- **Cross-module**: —

## G. Field onboarding and bulk mobilization

### M2-S-109 · E-7: a draft person is created, documents land in the ObjectStore, OCR suggests and writes nothing, submit → approve assigns the job number and `probation`
- **Rules**: M2-R-G1, M2-R-B1, M2-R-H2
- **Preconditions**: `FX-SEED`; sessions `qa.sitemgr` (create/submit), `qa.hr` (approve)
- **Fixture**: an id-card image ≤ 10 MB
- **Actions**: `POST /onboarding {site_id, name_ar, …}`; `POST …/{id}/documents` (multipart `id_passport`); `POST …/{id}/ocr`; `PUT …/{id}` (accept the suggestions); `POST …/{id}/approve` BEFORE submit; `POST …/{id}/submit`; approve as `qa.sup`; approve as `qa.hr`
- **Expected UI**: E-7's four steps on a tablet viewport; ≥ 44 px targets
- **Expected calculation**: —
- **Expected API**: create `201` (`person.status = 'draft'`, `master_job_number: null`); ocr `200` with 4 suggestions `accepted: false`; approve-before-submit `422`; supervisor approve `403`; HR approve `200` → job number assigned, `probation`
- **Expected DB**: `person_document` with an `object_key`; no person column written by the OCR; the job number and `internal_reference` written in the approve's transaction
- **Oracle**: none — meeting-derived (v3 أولاً 10)
- **Variants**: reject `{}` → `422`; reject with a reason → `rejected`, and the draft may be edited and resubmitted; a 12 MB PDF → `422`
- **Cross-module**: M1 (ObjectStore)

### M2-S-110 · A submitted draft is still editable by its submitter (CF-16) — record
- **Rules**: M2-R-G1
- **Preconditions**: S-109 after submit, before approve; session `qa.sitemgr`
- **Fixture**: —
- **Actions**: `PUT /onboarding/{id} {name_ar: 'changed'}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: record: the service allows `in_progress`/`rejected` for `PUT` (L281–287) — so `submitted` → `409`? Verify; CF-16 says «still editable through PUT»
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: — (CF-16 → `QA-170`)

### M2-S-111 · E-8 preview classifies every row into the four outcomes and counts them; nothing is written
- **Rules**: M2-R-G2
- **Preconditions**: `FX-SEED`; session `qa.sitemgr` (`identity.mobilization.create`)
- **Fixture**: 20 rows: 17 clean, 1 whose national id equals a live person with the SAME name, 1 whose id equals a live person with a DIFFERENT spelling, 1 without an id and passport
- **Actions**: `POST /mobilization/batches {site_id, work_package_id, department_id, attendance_type: 'شفتات', rows[]}`; count persons before/after
- **Expected UI**: E-8's preview modal with four counts
- **Expected calculation**: `new_person 17, matched_existing 1, duplicate_candidate 1, invalid 1`
- **Expected API**: `201 {batch_id, preview_hash, counts, rows[outcome, invalid_reasons, candidate_person_id]}`
- **Expected DB**: `mobilization_batch(previewed)` + rows; ZERO persons
- **Oracle**: none — measured (gate §6 item 6: 19 + 1)
- **Variants**: `qa.pay` → `403` (PA denied create AND read)
- **Cross-module**: —

### M2-S-112 · Commit applies exactly the previewed outcomes; a stale hash and a re-commit are `409 PreviewStale`
- **Rules**: M2-R-G2, M2-R-O2
- **Preconditions**: S-111; session `qa.hr` (`identity.mobilization.commit`: HR only)
- **Fixture**: —
- **Actions**: `POST /mobilization/batches/{id}/commit {preview_hash: 'x'}`; with the real hash; again with the real hash
- **Expected UI**: per-row outcome badges after commit
- **Expected calculation**: 17 persons `probation` + 17 contracts (`pay_rate_kind = daily`, the package, the department, `شفتات`) + 17 `internal_reference` chains; the matched man gets ONE contract; the candidate row writes nothing
- **Expected API**: stale → **`409 PreviewStale`** (`details.batch_id`); real → `200` with per-row results; again → `409 PreviewStale` («already committed»)
- **Expected DB**: `mobilization_batch.status = 'committed'`
- **Oracle**: none — spec-derived (spec §4 row 22: 409)
- **Variants**: —
- **Predicted at baseline**: 409 (the code, `mobilization.service.ts` L94) — the walk record says 422 (`gate.md` §6 item 6); whichever the tester sees, one of the build's own documents is wrong (`QA-164`)
- **Cross-module**: —

### M2-S-113 · A6 as the acceptance case: the 456-row batch previews 452 `new_person` + 4 `duplicate_candidate`; commit creates 452 and leaves 4 uncommitted with the candidate id
- **Rules**: M2-R-G3, M2-R-R2
- **Preconditions**: `FX-SHUT`; session `qa.hr`
- **Fixture**: —
- **Actions**: preview; commit; `SELECT outcome, candidate_person_id FROM mobilization_row WHERE outcome = 'duplicate_candidate'`
- **Expected UI**: 4 rows badged for review
- **Expected calculation**: 452 + 4 = 456
- **Expected API**: as computed
- **Expected DB**: 452 new persons; the 4 rows carry `candidate_person_id`; NO `merge_candidate` exists for them (PD-42 — a live id is unique)
- **Oracle**: **T1 unit:05/shutdown** §[5](ب) — «452 لا 456»
- **Variants**: the scan afterwards proposes nothing for the four (and still proposes a genuine live-vs-archived pair — the scanner is alive)
- **Cross-module**: —

### M2-S-114 · PD-41's third limb: an id that matches a LIVE person with the name spelled differently is `duplicate_candidate`, not `matched_existing`; with the name agreeing it grows a contract without review
- **Rules**: M2-R-G2, M2-R-R2
- **Preconditions**: a live person «علاء الدين فؤاد محمود حسين»; session `qa.hr`
- **Fixture**: row A `{name_ar: 'علاءالدين فؤاد محمود حسين', national_id: <his>}` (spacing differs); row B with his exact name
- **Actions**: preview; commit
- **Expected UI**: —
- **Expected calculation**: A → `duplicate_candidate`; B → `matched_existing`
- **Expected API**: as computed; commit adds ONE contract to him (row B) and nothing for row A
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[5](ب) — r235 vs r227 (the same man, two spellings)
- **Variants**: أ/ا/إ, ة/ه, ي/ى are DELIBERATELY not normalised (`mobilization.preview.ts` L56–60) — a row differing only there is a `duplicate_candidate`
- **Predicted at baseline**: as stated — and `QA-167` asks whether a name AGREEMENT should be enough for the machine to grow a contract (INV-8's «no free-text string produces a terminal verdict»)
- **Cross-module**: —

### M2-S-115 · The five invalid reasons: no id document, unknown title, start date older than 60 days, a duplicate row in the batch, no pay rate
- **Rules**: M2-R-G2, M2-R-G4
- **Preconditions**: `FX-CLOCK` (floor `2026-07-19`); session `qa.sitemgr`
- **Fixture**: five rows, one per reason, plus one row with `start_date: '2027-01-01'`
- **Actions**: preview
- **Expected UI**: each row's reasons listed
- **Expected calculation**: five `invalid` with the named reason; the future row → `new_person` (no upper bound — record)
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[7] — the undated memos; §[6] the 118 rate-less workers
- **Variants**: a row with BOTH a national id and a passport of two DIFFERENT persons — record
- **Cross-module**: —

### M2-S-116 · `no_pay_rate` is decided in the preview, never at commit (PD-54)
- **Rules**: M2-R-G2, M2-R-R8, M2-R-A8
- **Preconditions**: session `qa.sitemgr`
- **Fixture**: a row with a title that HAS a default rate and no `daily_rate`
- **Actions**: preview
- **Expected UI**: the row is `invalid` with `no_pay_rate`
- **Expected calculation**: the default rate is NOT filled in («a rate nobody saw in the preview is a rate nobody approved»)
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[6] — A9's 20 vs 40
- **Variants**: —
- **Cross-module**: —

### M2-S-117 · Readiness flags become contract tags when the tag exists; otherwise they stay on the row
- **Rules**: M2-R-G2, M2-R-J2
- **Preconditions**: tags `medical`, `safety` exist (A-16), `equipment` does not; session `qa.hr`
- **Fixture**: a row `readiness {medical: true, safety: false, equipment: true}`
- **Actions**: preview; commit; `GET /tags/{medical}/members`
- **Expected UI**: —
- **Expected calculation**: the contract carries `medical`; `equipment` stays in `mobilization_row.readiness`
- **Expected API**: —
- **Expected DB**: `tag_membership(subject_kind = contract)`
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1 (tags)

### M2-S-118 · Commit writes NO client badge: «بيلاقوا بصمتهم جاهزة» is the client device's enrolment, not a row here
- **Rules**: M2-R-G2, M2-R-I2
- **Preconditions**: S-112
- **Fixture**: —
- **Actions**: `GET /persons/{new}/identifiers`
- **Expected UI**: E-4 shows only the internal chain
- **Expected calculation**: one `internal_reference`, no `client_badge`
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: **T1 workbook** — v3 ثامناً 5
- **Variants**: —
- **Cross-module**: M4 (the first punch of a mobilised man is `unknown_badge` until someone maps it — through a path that does not exist in the UI, `QA-156`)

### M2-S-119 · The mobilised persons and contracts land in the DEFAULT entity (the second face of `QA-159`)
- **Rules**: M2-R-A1, M2-R-G2
- **Preconditions**: `FX-LE2`; `qa.hr` of LE-2; a batch on an LE-2 site
- **Fixture**: —
- **Actions**: preview; commit; `SELECT legal_entity_id FROM person WHERE id IN (…)`
- **Expected UI**: —
- **Expected calculation**: LE-2
- **Expected API**: `200`
- **Expected DB**: `legal_entity_id = LE-2`
- **Oracle**: none — spec-derived
- **Predicted at baseline**: LE-1 (`mobilization.repository.ts` L213 reads `default_legal_entity_id()`)
- **Variants**: —
- **Cross-module**: M1

### M2-S-120 · A draft from E-7 and a `duplicate_candidate` from E-8 are two queues a human clears; neither is E-5's
- **Rules**: M2-R-G1, M2-R-G3
- **Preconditions**: S-109 (submitted), S-113 (four rows)
- **Fixture**: —
- **Actions**: `GET /onboarding?status=submitted`; `GET /mobilization/batches/{id}` rows; `GET /identity/merge-candidates`
- **Expected UI**: E-7's inbox, E-8's batch, E-5 unchanged
- **Expected calculation**: —
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-42)
- **Variants**: —
- **Cross-module**: —

## H. Disbursement profile and documents

### M2-S-121 · The disbursement profile is dated: a PUT creates a successor from `valid_from`; the history lists both; the channel's required fields are validated by name
- **Rules**: M2-R-H1
- **Preconditions**: S-021's person; session `qa.hr` (`identity.disbursement.update`)
- **Fixture**: `{channel: 'bank', bank_id, iban: 'JO94…', swift: 'JIBAJOAM', account_name_en: 'M AHMAD', valid_from: '2026-09-01'}`; then `{channel: 'wallet', wallet_provider: 'Orange Money', wallet_phone: '079…', valid_from: '2026-10-01'}`; then `{channel: 'bank', valid_from: '2026-11-01'}` (no iban/swift/bank)
- **Actions**: `PUT /persons/{id}/disbursement` ×3; `GET …/disbursement`; `GET …/disbursement/history`
- **Expected UI**: E-2's disbursement section
- **Expected calculation**: —
- **Expected API**: `200`, `200`, `422 ValidationFailed` with `fields[bank_id, iban, swift]` each named; history = two rows `[09-01, 10-01)`, `[10-01, ∞)`
- **Expected DB**: `person_disbursement_profile_no_overlap` holds
- **Oracle**: **T1 workbook** — JPMC's wallet channel (X7 §2.5); the NBSP-polluted Swift codes (L8)
- **Variants**: `exchange_house` without the house → `422`; `cash`/`cheque` need nothing
- **Cross-module**: M6 (PD-375: the instruction copies the profile as of the period end and never re-reads it)

### M2-S-122 · HR writes an IBAN it reads back masked
- **Rules**: M2-R-H1, M2-R-B10, M2-R-O3
- **Preconditions**: S-121; sessions `qa.hr`, `qa.pay`
- **Fixture**: —
- **Actions**: `GET /persons/{id}/disbursement` as each
- **Expected UI**: E-2 as HR shows `•••` for the IBAN
- **Expected calculation**: —
- **Expected API**: HR → `iban: '•••', wallet_phone: '•••'` (FIELD_GRID: HR = M); PA → raw
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: M1 (`QA-91`'s class — `QA-166`)

### M2-S-123 · A profile naming an archived bank is `409 ArchivedReference`; an unknown bank `422`
- **Rules**: M2-R-H1, M2-R-A9
- **Preconditions**: S-013
- **Fixture**: —
- **Actions**: `PUT …/disbursement` with each
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `409 ArchivedReference`; `422 ValidationFailed` `fields[bank_id]`
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-43)
- **Variants**: —
- **Cross-module**: —

### M2-S-124 · Documents: upload (multipart, kind from the six), verify by HR, bytes never in the database
- **Rules**: M2-R-H2
- **Preconditions**: S-021; sessions `qa.sitemgr` (upload), `qa.hr` (verify)
- **Fixture**: a PDF certificate 2 MB
- **Actions**: `POST /persons/{id}/documents {kind: 'certificate'}`; `POST /documents/{doc}/verify` as `qa.sitemgr`; as `qa.hr`; `SELECT pg_column_size(…)` on `person_document`
- **Expected UI**: E-2's documents tab
- **Expected calculation**: —
- **Expected API**: `201`; `403`; `200` with `verified_by/at`
- **Expected DB**: `object_key` set; no bytea
- **Oracle**: none — spec-derived
- **Variants**: `kind: 'x'` → `422`
- **Cross-module**: M1 (ObjectStore)

### M2-S-125 · `expires_on` on a document has no reader — record
- **Rules**: M2-R-H2, M2-R-S3
- **Preconditions**: S-124 with `expires_on: '2026-01-01'`
- **Fixture**: —
- **Actions**: `grep -rn expires_on api/src app/src`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — T6
- **Variants**: —
- **Cross-module**: —

### M2-S-126 · Disbursement and documents are reached through a SCOPED person read: another entity's person is 404
- **Rules**: M2-R-H1, M2-R-O5
- **Preconditions**: `FX-LE2`
- **Fixture**: —
- **Actions**: `GET /persons/{le2}/disbursement`, `/documents` as LE-1's HR
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404` both
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1

## I. The unresolved-badge sighting queue

### M2-S-127 · E-4: mapping a seeded sighting creates a `client_badge` scoped to the sighting's device with the chosen validity and marks the row `mapped`
- **Rules**: M2-R-I1, M2-R-M5
- **Preconditions**: `FX-SEED` (`7741` on `JPMC-DEV-02`); session `qa.hr` (`identity.unresolved_badge.map`)
- **Fixture**: —
- **Actions**: `POST /identity/unresolved-badges/{id}/map {person_id, valid_from: '2026-09-17'}`; `GET /identity/unresolved-badges?status=open`; `GET /persons/{p}/identifiers`
- **Expected UI**: the sighting leaves *open*; the identifier appears on the person's E-4 panel
- **Expected calculation**: —
- **Expected API**: `200`; open count 5 → 4; the new identifier `kind: client_badge, scope_device_serial: 'JPMC-DEV-02', valid_from: 2026-09-17`
- **Expected DB**: `resolved_person_id/by/at` set; `audit_event(update, entity_type = unresolved_badge_sighting)`
- **Oracle**: none — measured (gate §6 item 4)
- **Variants**: `qa.entry` may map; `qa.sup` `403`; `qa.pay` cannot even READ the queue
- **Cross-module**: M4

### M2-S-128 · A BioTime id sighted on a Phosphate reader is mapped at DEVICE scope by E-4 — the second reader's punches quarantine
- **Rules**: M2-R-I1, M2-R-C1
- **Preconditions**: a sighting `{raw_badge: '49', device_serial: 'BRMC225360022'}` (owner INSERT — nothing else writes one); session `qa.hr`
- **Fixture**: —
- **Actions**: map it; resolve `49` on `BRMC220860113`
- **Expected UI**: —
- **Expected calculation**: PD-133 — a BioTime id belongs to the SITE
- **Expected API**: the map writes `client_badge` at device scope (`MAPPED_IDENTIFIER_KIND` L60); the Karaj punch → `unknown_badge`
- **Expected DB**: —
- **Oracle**: **T1 unit:07/transaction-fingerprint** — 17 ids on both readers
- **Variants**: —
- **Cross-module**: M4-R-B1

### M2-S-129 · Mark-foreign and dismiss keep the row (never terminal, never deleted) and audit the update
- **Rules**: M2-R-I1, M2-R-N2
- **Preconditions**: `FX-SEED`; session `qa.hr`
- **Fixture**: two sightings
- **Actions**: `POST …/{a}/mark-foreign`; `POST …/{b}/dismiss`; `GET …?status=foreign_candidate`; `?status=dismissed`
- **Expected UI**: E-4's status filter
- **Expected calculation**: —
- **Expected API**: `200`; each listed under its status
- **Expected DB**: rows present; `inv-08` proves there is no terminal `foreign` value
- **Oracle**: **T1 workbook** — C9's six client departments
- **Variants**: —
- **Cross-module**: M4-R-B3

### M2-S-130 · A real unknown badge imported through T-5 NEVER reaches E-4's queue
- **Rules**: M2-R-I2
- **Preconditions**: `FX-SEED` + `FX-DEV`; an import of a file carrying badge `TEJ999` on `ATR-DEV-01` (M4's path); session `qa.hr`
- **Fixture**: —
- **Actions**: import; `GET /identity/unresolved-badges?site=ATR&status=open`; `SELECT count(*) FROM unresolved_badge_sighting`; `GET /review-queue?kind=unknown_badge`
- **Expected UI**: E-4 lists `TEJ999` with `punch_count`; A-15's badge panel for `ATR-DEV-01` shows it
- **Expected calculation**: spec §1.3 — «phase 3's importer WRITES these from quarantined punches»
- **Expected API**: the sighting present
- **Expected DB**: +1 row
- **Oracle**: none — spec-derived
- **Predicted at baseline**: the count stays 5 (the seed's); T-7 holds an `unknown_badge` item instead; E-4 and A-15 never show it — `QA-156` (`grep unresolved_badge_sighting api/src` → a LEFT JOIN at `import.service.ts` L1619 and nothing else)
- **Variants**: —
- **Cross-module**: M4-R-B4

### M2-S-131 · Resolving T-7's `unknown_badge` item as `mapped_identifier` writes no identifier and re-resolves nothing
- **Rules**: M2-R-I2, M2-R-Q2
- **Preconditions**: S-130's item; session with `attendance.queue.manage`
- **Fixture**: —
- **Actions**: `POST /review-queue/{id}/resolve {resolution_kind: 'mapped_identifier', reason_code_id, note}`; `GET /persons/{p}/identifiers`; re-resolve the punch
- **Expected UI**: T-7 «ربط بطاقة» — the operator expects the badge now mapped
- **Expected calculation**: —
- **Expected API**: the item `resolved`; the identifier list unchanged; the punch still `unknown_badge`
- **Expected DB**: `review_queue_item.resolution_kind = 'mapped_identifier'`; zero `person_identifier` rows written
- **Oracle**: none — spec-derived
- **Predicted at baseline**: exactly that (`queue.service.ts` L216–316 writes the item only; `queue-payloads/` has no badge component) — `QA-156`; the label promises what nothing performs
- **Variants**: —
- **Cross-module**: M4-R-I4

### M2-S-132 · The only working path from a real unknown badge to a person is `curl` + a rerun
- **Rules**: M2-R-I2, M2-R-C4
- **Preconditions**: S-130
- **Fixture**: —
- **Actions**: `POST /persons/{p}/identifiers {kind: client_badge, value: 'TEJ999', scope_device_serial: 'ATR-DEV-01', valid_from}` over HTTP (no screen); `POST /imports/{id}/rerun {reason}`; read the punch's `resolution_status`
- **Expected UI**: none exists
- **Expected calculation**: —
- **Expected API**: `201`; the rerun re-resolves the punch to `resolved`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M4-R-A12

### M2-S-133 · `UNIQUE (raw_badge, device_serial)`: a second sighting of the same badge on the same reader is one row with a higher `punch_count` — untestable in production, the writer being absent
- **Rules**: M2-R-I1
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: `INSERT` twice
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: the second insert fails the UNIQUE (there is no upsert path)
- **Oracle**: none — T6
- **Variants**: —
- **Cross-module**: —

### M2-S-134 · A-15's badge panel reads the same dead feed
- **Rules**: M2-R-I3
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: open A-15 for `JPMC-DEV-02`; for `ATR-DEV-01` after S-130's import
- **Expected UI**: the KPI «بطاقات بلا صاحب» = the seeded count for JPMC; ATR shows the real unknown badge
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: ATR shows 0 — `QA-156`
- **Variants**: —
- **Cross-module**: M4-S-176 (A-15)

## J. The cohort source and the rules-engine touch points

### M2-S-135 · The cohort vector carries `person_id` and `fingerprint_exempt`; a person-scope rule is visible to the completeness check for that person's cohort only
- **Rules**: M2-R-J1, M2-R-J3
- **Preconditions**: `FX-SEED`; a draft rule set with one person-scoped rule (M1-S-*)
- **Fixture**: —
- **Actions**: run the completeness check; read the cohorts
- **Expected UI**: A-12
- **Expected calculation**: the rule matches exactly the cohorts whose `person_id` is the target
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — meeting-derived (third meeting §5.3: «الفحص يصادق على فائزٍ ليس هو الفائز الفعلي»)
- **Variants**: —
- **Cross-module**: M1-R-E*

### M2-S-136 · Drafts and archived persons are outside the cohort; `probation`, `active` and `suspended` are inside
- **Rules**: M2-R-J1, M2-R-B3
- **Preconditions**: one person of each status with a live contract (owner SQL for `active`/`suspended`)
- **Fixture**: —
- **Actions**: enumerate for the month
- **Expected UI**: —
- **Expected calculation**: three of five present
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`p.status NOT IN ('draft', 'archived')`)
- **Variants**: a `suspended` person's contract is still priced (payroll reads contracts) while his cohort exists — consistent; record
- **Cross-module**: M1, M6

### M2-S-137 · Cohort liveness is the RANGE: عتويل's `ended` May pair yields cohorts for May
- **Rules**: M2-R-J1, M2-R-E3
- **Preconditions**: `FX-WIT` A2 `withSuccessor`
- **Fixture**: —
- **Actions**: enumerate May and July
- **Expected UI**: —
- **Expected calculation**: May: two vectors with his `person_id` (the ended rows); July: two (the successors)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 fixture** — `a02`
- **Variants**: the payroll run for the same May finds ZERO (S-066) — the two modules disagree on one man
- **Cross-module**: M6

### M2-S-138 · Equivalence-class reduction: 240 persons + witnesses collapse to 302 cohorts (a drift detector)
- **Rules**: M2-R-J1, M2-R-S1
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: run the check over the seeded population; time it
- **Expected UI**: A-12 «0 errors, 0 warnings»
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (302 / 21–27 ms at the walk after +20 persons)
- **Variants**: —
- **Cross-module**: M1

### M2-S-139 · `tag_set` comes from `tag_membership`, dated: a tag valid next month is not in this month's vector
- **Rules**: M2-R-J2
- **Preconditions**: a contract with a tag `[2026-10-01, ∞)`
- **Fixture**: —
- **Actions**: enumerate September and October
- **Expected UI**: —
- **Expected calculation**: absent / present
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (PD-33)
- **Variants**: —
- **Cross-module**: M5 (`QA-120`: the engines never see it)

### M2-S-140 · The four profiles and the active system set pass the completeness check over the real population after every seed change
- **Rules**: M2-R-J3
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: `profiles-complete-on-real-population.spec.ts`
- **Expected UI**: —
- **Expected calculation**: 0 errors
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: —
- **Cross-module**: M1

### M2-S-141 · The completeness check and the dry run resolve cohorts from `employment_contract` in EVERY path including HTTP (PD-50)
- **Rules**: M2-R-J1, M2-R-R4
- **Preconditions**: `FX-SEED`; session with `rules.rule_set.read`
- **Fixture**: a person added by S-021 with a contract in a NEW department
- **Actions**: `POST /rule-sets/{id}/completeness` (HTTP); read whether the new department's cohort appears
- **Expected UI**: A-12 shows the new cohort
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — build-authored (PD-50: the routes «still enumerated `packages/seed-data`'s flat array»)
- **Variants**: —
- **Cross-module**: M1

### M2-S-142 · A person with two contracts is two vectors (A3), one per post, and the check sees both
- **Rules**: M2-R-J1
- **Preconditions**: `FX-WIT` A3
- **Fixture**: —
- **Actions**: enumerate
- **Expected UI**: —
- **Expected calculation**: two vectors, same `person_id`, different `attendance_type`
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 fixture** — `a03`
- **Variants**: —
- **Cross-module**: —

## K. End of service — identity inputs

### M2-S-143 · EOS accrues from `hire_date`: hired 2023-06-01, as of 2026-08-01 on 600 → 1,157 days / 3.167693 y / 1,900.6160
- **Rules**: M2-R-K1
- **Preconditions**: a monthly-600 person hired `2023-06-01`, `ss_enrolled = false`; session `qa.hr` (`payroll.eos.read`)
- **Fixture**: —
- **Actions**: `GET /eos/{id}?as_of=2026-08-01`
- **Expected UI**: E-10's trace with the `unconfirmed` badge
- **Expected calculation**: as the gate figure
- **Expected API**: `200 {service_days: 1157, service_years: '3.167693', accrued: '1900.6160', unconfirmed: true}`
- **Expected DB**: an `eos_accrual` row upserted
- **Oracle**: none — build-authored (the gate's own hand figure; DD-6 unconfirmed)
- **Variants**: `hire_date` corrected by `PUT /persons/{id}` (no reason — S-027) → the accrual moves
- **Cross-module**: M6/M7 (the formula)

### M2-S-144 · An SS-enrolled person created through the application accrues ZERO: `ss_enrolled_from` is unwritable and NULL means «the whole span enrolled» at share 0
- **Rules**: M2-R-K1, M2-R-B6
- **Preconditions**: S-021's person (`ss_enrolled: true`, hired `2020-01-01`, monthly 600); session `qa.hr`
- **Fixture**: —
- **Actions**: `GET /eos/{id}?as_of=2026-09-17`; `PUT /persons/{id} {ss_enrolled_from: '2024-01-01'}`; E-2 for a field
- **Expected UI**: E-10 shows an accrual for the pre-enrolment years; E-2 offers the enrolment date
- **Expected calculation**: DD-6 — the pre-enrolment slice accrues; without a date the operator must be able to enter one
- **Expected API**: an accrual > 0 once the date is known
- **Expected DB**: `person.ss_enrolled_from` settable
- **Oracle**: none — spec-derived (PD-372)
- **Predicted at baseline**: `accrued = '0.0000'`, the trace says «person.ss_enrolled_from (NULL)»; the `PUT` ignores or 422s the key (`personFields` has no member); E-2 has no field — `QA-157`
- **Variants**: the P5 walk seed's persons DO carry a date (`seed/p5/walk.ts`) — the dev demo shows non-zero, the real world will not
- **Cross-module**: M6/M7

### M2-S-145 · A person whose contracts were closed before the termination has no `status = 'active'` row: E-10 cannot preview his settlement
- **Rules**: M2-R-K1, M2-R-E3, M2-R-K2
- **Preconditions**: S-143's person; session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /contracts/{id}/close {effective_to: '2026-09-01', reason_code_id}`; `GET /eos/{id}?as_of=2026-09-01`; `POST /eos/{id}/terminate {…}`
- **Expected UI**: E-10 shows the settlement of a man who has left
- **Expected calculation**: «last wage» is the last contract's — `600`
- **Expected API**: `200` both
- **Expected DB**: —
- **Oracle**: none — spec-derived (phase-5 spec §2.11: termination preview from the last wage)
- **Predicted at baseline**: `404` («person … has no active contract» → `notFound` by substring) — `eos/service.ts` L155–165 needs `status = 'active'`; only the order «terminate, THEN close» works, and no source states the order — `QA-155`'s third consumer
- **Variants**: a person whose last contract is `daily` → `422 eos_wage_base_unsupported`
- **Cross-module**: M6/M7

### M2-S-146 · Terminate is sensitive (reason) and a PREVIEW: it closes no contract and archives nobody
- **Rules**: M2-R-K2, M2-R-O3
- **Preconditions**: S-143; sessions `qa.hr`, `qa.pay`
- **Fixture**: —
- **Actions**: `POST /eos/{id}/terminate {}` (no reason); with a reason as `qa.hr`; as `qa.pay`
- **Expected UI**: E-10's termination panel
- **Expected calculation**: —
- **Expected API**: `422 ReasonRequired`; `200 {settlement_preview}`; `403` (PA denied `eos.terminate`)
- **Expected DB**: contracts and person unchanged
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M6/M7

### M2-S-147 · EOS is tenancy-scoped: another entity's person is 404
- **Rules**: M2-R-K1, M2-R-O5
- **Preconditions**: `FX-LE2`
- **Fixture**: —
- **Actions**: `GET /eos/{le2}` as LE-1's HR
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404`
- **Expected DB**: —
- **Oracle**: none — spec-derived (the controller's own TENANCY note)
- **Variants**: —
- **Cross-module**: —

### M2-S-148 · The `unconfirmed` badge rides every EOS answer until DD-6 is confirmed
- **Rules**: M2-R-K1, M2-R-M8
- **Preconditions**: S-143
- **Fixture**: —
- **Actions**: read `unconfirmed` and the template parameters in the response
- **Expected UI**: E-10 badge
- **Expected calculation**: —
- **Expected API**: `unconfirmed: true`; `enrolled_service_share: '0'`, `months_per_year: '1'`
- **Expected DB**: —
- **Oracle**: none — build-authored (DD-6 open)
- **Variants**: —
- **Cross-module**: M6/M7 (DD-6 — PRD §11.2, still `unconfirmed`)

## L. The financial account (E-6)

### M2-S-149 · A person with an open advance plan, a held net and a leave balance opens E-6 and sees them
- **Rules**: M2-R-L1, M2-R-M9
- **Preconditions**: M6's fixtures: an `advance` with `=1000/3` and one installment posted, a `suspense_balance` of 568.33 held, a `leave_balance` of 12 days; session `qa.pay`
- **Fixture**: —
- **Actions**: `GET /persons/{id}/financial-account`; open E-6
- **Expected UI**: three sections with rows and `RowCount` ≥ 1; «محتجز» on the suspense
- **Expected calculation**: `advances.totals.outstanding_balance = '666.6700'` (the remaining excludes future installments — BR-12); `suspense.balance = '568.3300', held: true`; `leave.totals.available_days = '12.0'`
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: **T1 workbook** — Tadamon's 2,650 «remaining» mirage (BR-12); 568.33 «موقف» (PRD §5.11)
- **Predicted at baseline**: every section EMPTY and `held: false` — the controller returns literals (`person.controller.ts` L238–256); E-6 renders «لم يُبنَ بعد» for a man who owes 666.67 — `QA-17` (update)
- **Variants**: —
- **Cross-module**: M6/M7 (the ledgers), phase 8 (E-9)

### M2-S-150 · E-6 distinguishes loading, empty and error; an empty account says «phase 5», a failed request shows the server's Arabic and no phase note
- **Rules**: M2-R-M9
- **Preconditions**: `FX-SEED`
- **Fixture**: msw / a 500 from the harness
- **Actions**: open E-6 for a person; for an unknown id; with the API down
- **Expected UI**: three different renders
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived (`e06.spec.tsx`)
- **Variants**: —
- **Cross-module**: —

### M2-S-151 · The financial account is audited as a person read and scoped
- **Rules**: M2-R-L1, M2-R-B7
- **Preconditions**: `FX-LE2`; session `qa.pay`
- **Fixture**: —
- **Actions**: `GET /persons/{le2}/financial-account`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

## M. The screens

### M2-S-152 · A-1: the version timeline, the successor form, the read-only faces
- **Rules**: M2-R-M1
- **Preconditions**: S-002; session `qa.pm`
- **Fixture**: —
- **Actions**: open A-1 for CL-03; click «أنشئ خلفاً»; try the recognition face
- **Expected UI**: both versions on the timeline with dates; the successor form demands `effective_from`; the faces read-only with a phase hint
- **Expected calculation**: —
- **Expected API**: `GET …/versions`
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-153 · A-2: departments dated, «مغلق» badge, close drawer, headcount
- **Rules**: M2-R-M1
- **Preconditions**: S-003
- **Fixture**: —
- **Actions**: open A-2 Cementra; close a department; read headcounts
- **Expected UI**: the reason field is mandatory; the closed row stays with the badge; headcount = live contracts (S-012's caveat)
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 8)
- **Variants**: —
- **Cross-module**: —

### M2-S-154 · A-4: the diff modal lists exactly the edited cells; an active list is locked with *clone*
- **Rules**: M2-R-M1, M2-R-A6
- **Preconditions**: S-008
- **Fixture**: —
- **Actions**: edit three cells; save; open the active list
- **Expected UI**: the modal with three rows; DS-59 lock; *clone*
- **Expected calculation**: —
- **Expected API**: `?preview=true` before the real PUT
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 9)
- **Variants**: —
- **Cross-module**: —

### M2-S-155 · A-5 and A-6: rates matrix from real rows, headcount from the API; one tab per lookup, archive not delete, usage counts
- **Rules**: M2-R-M1, M2-R-A7, M2-R-A9
- **Preconditions**: S-010, S-013
- **Fixture**: —
- **Actions**: open A-5 WELDER; A-6 banks
- **Expected UI**: the matrix per date; the archived bank hidden by default; usage 2
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-156 · E-1: F3 focuses the box, Enter opens the file, the merged number shows «مدموج», the «held only» filter is gone with a callout, the footer counts
- **Rules**: M2-R-M2
- **Preconditions**: `FX-SEED`, S-097; session `qa.hr`
- **Fixture**: —
- **Actions**: press F3; type `82308`; Enter; type the merged number; look for «موقوف فقط»
- **Expected UI**: as stated; `total_row_count` 261 + the module's own creations
- **Expected calculation**: —
- **Expected API**: `by-job-number`
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 1)
- **Variants**: a keyboard-only walk (`QA-57`'s class)
- **Cross-module**: —

### M2-S-157 · E-2 as HR vs as a supervisor: the SS wage and the national id visible / `•••`; the read audited; tags per contract; the two statutory rates shown
- **Rules**: M2-R-M3, M2-R-B10
- **Preconditions**: `FX-WIT` A2; sessions `qa.hr`, `qa.sup`
- **Fixture**: —
- **Actions**: open E-2 for عتويل as each; count read events
- **Expected UI**: HR raw; SS `•••` (never un-masked by the client); tags under each contract; 7.5 % / 14.25 %
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: one read event per open by the supervisor
- **Oracle**: none — measured (gate §6 item 2)
- **Variants**: —
- **Cross-module**: —

### M2-S-158 · E-3 for زيد: a third contract on the same post shows the 409 inline; a different department saves with the amber warning; an amend with an effective date makes two dated rows
- **Rules**: M2-R-M4, M2-R-E2, M2-R-E4
- **Preconditions**: `FX-WIT` A3; session `qa.hr`
- **Fixture**: —
- **Actions**: as gate §3 item 3
- **Expected UI**: inline 409 on the dates; the amber `Callout` with two `overlap_same_site` warnings; `[2026-06-01, 2026-09-01) @ 27.0000` / `[2026-09-01, ∞) @ 31.5000`
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 3)
- **Variants**: —
- **Cross-module**: —

### M2-S-159 · E-3's amend form derives `effective_from = memo + 1` and explains DD-9 on screen
- **Rules**: M2-R-M4, M2-R-E5
- **Preconditions**: session `qa.hr`
- **Fixture**: —
- **Actions**: open the amend form; enter memo `2026-04-29`
- **Expected UI**: `effective_from` proposes `2026-04-30` with the DD-9 note; the operator may override it
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-160 · E-4: values rendered with their scope; the person picker by job number; map/foreign/dismiss/validity dialogs
- **Rules**: M2-R-M5
- **Preconditions**: `FX-SEED`; session `qa.hr`
- **Fixture**: —
- **Actions**: search `82308`; open the chains; open the queue; map `7741`
- **Expected UI**: each row `value @ scope` (site name from `GET /sites`); the picker refuses to pick between two «سامي العموش»
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 4)
- **Variants**: —
- **Cross-module**: —

### M2-S-161 · E-5: the comparison, the preview, execute with reason + note, the `moved` counts, the redirect afterwards
- **Rules**: M2-R-M6
- **Preconditions**: `FX-SEED`'s eleven candidates; session `qa.hr`
- **Fixture**: —
- **Actions**: open a pending pair; preview; execute
- **Expected UI**: as stated
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 5: 11 candidates)
- **Variants**: —
- **Cross-module**: —

### M2-S-162 · E-7 on a tablet viewport: four steps, ≥ 44 px targets, the offline banner disables submit
- **Rules**: M2-R-M7
- **Preconditions**: a 1024-px viewport; `navigator.onLine = false` toggled
- **Fixture**: —
- **Actions**: walk the four steps; go offline
- **Expected UI**: as stated; queueing is phase 3's (the banner says so)
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — design (DS-54)
- **Variants**: —
- **Cross-module**: M4 (the PWA)

### M2-S-163 · E-8 on a tablet: paste/enter 20 rows, the preview modal's four counts, commit with the hash, per-row badges
- **Rules**: M2-R-M7, M2-R-G2
- **Preconditions**: session `qa.hr` on a tablet viewport
- **Fixture**: S-111's rows
- **Actions**: as gate §3 item 6
- **Expected UI**: «19 جديد + 1 مرشّح تكرار» (with S-111's rows: 17/1/1/1); the badges after commit
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 6)
- **Variants**: —
- **Cross-module**: —

### M2-S-164 · E-10: the person picker, the trace, the `unconfirmed` badge, the terminate panel
- **Rules**: M2-R-M8
- **Preconditions**: S-143; session `qa.hr`
- **Fixture**: —
- **Actions**: open E-10; pick the person; read; terminate
- **Expected UI**: as stated; `hire_date` is not an editable member here
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M6

### M2-S-165 · Every A/E screen is gated by its permission code in the sidebar and the route
- **Rules**: M2-R-M10
- **Preconditions**: `FX-ACC`
- **Fixture**: —
- **Actions**: log in as each role; enumerate the sidebar; hit each route directly
- **Expected UI**: A-1/A-4 absent for SS/DH/DE; E-4 absent for PA; E-5 absent for PM/SM/SS/DH/PA/DE; E-7/E-8 absent for PA; E-10 present for HR/PM/PA/AUD
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: M1 (`ScreenGate`)

### M2-S-166 · E-3's `warnings[]` is rendered, never a blocker; the 409 is inline on the dates
- **Rules**: M2-R-M4
- **Preconditions**: S-064
- **Fixture**: —
- **Actions**: create the two عتويل posts through the form
- **Expected UI**: the amber callout stays; save succeeds
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-167 · A-13 setting a person field to *hidden* takes effect on a live session and empties E-2's key (M1's control on M2's screen)
- **Rules**: M2-R-M3, M2-R-B10
- **Preconditions**: sessions `qa.super` (A-13), `qa.sup` (E-2 open)
- **Fixture**: —
- **Actions**: set `person.national_id` hidden for `site_supervisor`; refresh E-2 as the supervisor
- **Expected UI**: the key absent, no `•••`
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured (gate §6 item 10)
- **Variants**: —
- **Cross-module**: M1-R-L*

### M2-S-168 · The prototype residue: E-9 renders seed data under a P8 permission nobody holds
- **Rules**: M2-R-M10
- **Preconditions**: `FX-ACC`
- **Fixture**: —
- **Actions**: hit `/employee/opening-balances` as `qa.super`
- **Expected UI**: gated (`payroll.opening_balance.manage` is in no matrix row — `QA-14`)
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: phase 8

## N. Schema and storage invariants

### M2-S-169 · INV-8 as a static scan: no `JOIN … ON name_ar|name_en` anywhere in `api/src`; the resolver and the scorer have no name input
- **Rules**: M2-R-N1
- **Preconditions**: the tree
- **Fixture**: —
- **Actions**: `inv-08.spec.ts`; `grep -rn "ON .*name_ar\|ON .*name_en" api/src`
- **Expected UI**: —
- **Expected calculation**: zero
- **Expected API**: —
- **Expected DB**: `merge_candidate_matched_on_is_evidence`
- **Oracle**: **T1 unit:05/cementra-main** — row 88's `MATCH(الاسم, …)`
- **Variants**: —
- **Cross-module**: every module

### M2-S-170 · INV-10: `DELETE` is revoked on every business table of this module; archival is a status everywhere
- **Rules**: M2-R-N2
- **Preconditions**: app-role SQL
- **Fixture**: —
- **Actions**: `DELETE FROM person`, `employment_contract`, `person_identifier`, `client`, `price_list_item`, `merge_candidate`, `unresolved_badge_sighting` …
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: `permission denied` on each
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1 (`inv-10.spec.ts`)

### M2-S-171 · The constraint set: every CHECK/EXCLUDE/UNIQUE/trigger of 0101–0108 exists by name and refuses its case
- **Rules**: M2-R-N3
- **Preconditions**: owner SQL
- **Fixture**: one violating row per constraint (`RULES.md` M2-R-N3's list)
- **Actions**: `SELECT conname FROM pg_constraint WHERE conname IN (…)`; the violating inserts
- **Expected UI**: —
- **Expected calculation**: every name present; every insert refused with the expected SQLSTATE (23514 CHECK, 23P01 EXCLUDE, 23505 UNIQUE, `restrict_violation` trigger)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: the ABSENT ones, recorded: no EXCLUDE on `price_list` periods; no kind↔scope CHECK on identifiers; no `person_identifier.scope_device_serial` FK before 0304
- **Cross-module**: —

### M2-S-172 · `person_merged_is_archived`: a redirect on a non-archived person is impossible; `person_not_merged_into_self`
- **Rules**: M2-R-N3, M2-R-F3
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: `UPDATE person SET merged_into_person_id = <x> WHERE status = 'active'`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: refused
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-173 · `person_national_id_live` is partial: an archived duplicate does not block the survivor
- **Rules**: M2-R-N3, M2-R-B4
- **Preconditions**: S-095
- **Fixture**: —
- **Actions**: `PUT /persons/{survivor} {national_id: <the merged man's>}`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `200`
- **Expected DB**: two rows with the id, one archived
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-174 · The six closed enums at the CHECK: person status, identifier kind, attendance type, pay rate kind, contract status, merge status
- **Rules**: M2-R-N3
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: one insert per enum with a value outside
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: 23514 each; the contracts package's `PERSON_STATUSES`, `IDENTIFIER_KINDS`, `ATTENDANCE_TYPES`, `CONTRACT_STATUSES`, `MERGE_CANDIDATE_STATUSES` list the same values
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: —

### M2-S-175 · The audit vocabulary admits `merge`, `suspend`, `deactivate` and refuses anything else (PD-38)
- **Rules**: M2-R-N5
- **Preconditions**: owner SQL
- **Fixture**: —
- **Actions**: `INSERT INTO audit_event (…, action) VALUES (…, 'merged')`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: refused; `'merge'` accepted
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1

### M2-S-176 · DATE columns come back as `yyyy-MM-dd` strings: `2031-01-01` stays `2031-01-01` in Asia/Amman (PD-53)
- **Rules**: M2-R-N4, M2-R-R7
- **Preconditions**: a contract `effective_from = 2031-01-01`
- **Fixture**: —
- **Actions**: `GET /persons/{id}/contracts?as_of=2031-01-01`
- **Expected UI**: E-3 shows `2031-01-01`
- **Expected calculation**: —
- **Expected API**: `effective_from: '2031-01-01'` (never `2030-12-31T21:00:00Z`)
- **Expected DB**: —
- **Oracle**: none — spec-derived (CONVENTIONS §3)
- **Variants**: —
- **Cross-module**: every date field

### M2-S-177 · `AmbiguousBadge` is a declared error code thrown by nothing in this module
- **Rules**: M2-R-N5
- **Preconditions**: the tree
- **Fixture**: —
- **Actions**: `grep -rn AmbiguousBadge api/src`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — T6
- **Variants**: —
- **Cross-module**: M4 (the queue kind, not the error)

## O. API, permissions, tenancy, envelope

### M2-S-178 · The route surface matches `RULES.md` M2-R-O1; the spec-only routes 404
- **Rules**: M2-R-O1
- **Preconditions**: session `qa.hr`
- **Fixture**: —
- **Actions**: `wired-routes-exist.spec.ts`; hit `PUT /contracts/{id}`, `POST /sites/{id}/archive`, `POST /work-packages/{id}/archive`, `GET /persons/merge-candidates`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: each `404` in the envelope (a Nest `NotFoundException`, code = the class name — `QA-95`)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1

### M2-S-179 · The refusal codes this module names answer as `RULES.md` M2-R-O2 lists; the unnamed ones are recorded under `QA-80`
- **Rules**: M2-R-O2
- **Preconditions**: the scenarios above
- **Fixture**: —
- **Actions**: collect every non-2xx of §A–§L
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `DuplicateNationalId`, `DatedRowStarted`, `ReasonRequired`, `PreviewStale`, `MergeConflict`, `ArchivedReference`, `ValidationFailed` where named; and RECORD: the identifier duplicate (S-042), the job-number race (S-022), the primary collision on merge (S-100), the missing-person identifier (S-046), the archive with live contracts (S-026 — no refusal)
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1 (`errors.ts`)

### M2-S-180 · The grid, row by row: every `(role, code)` of `org.*`, `lookups.*`, `identity.*`, `portals.person.read`, `payroll.eos.*` answers as `scratchpad/m2-grid.tsv`
- **Rules**: M2-R-O3
- **Preconditions**: `FX-ACC`
- **Fixture**: the 66 rows × 10 roles
- **Actions**: one request per cell (a 403 vs a 2xx/4xx that is not 403)
- **Expected UI**: —
- **Expected calculation**: `authz/matrix.spec.ts`'s cells
- **Expected API**: as the table
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-90`): a mismatch is a finding against the MATRIX; a match proves no business correctness
- **Variants**: —
- **Cross-module**: M1

### M2-S-181 · `super_admin` cannot create a person, an identifier or a contract, cannot merge, approve a draft or commit a batch; `hr` alone can everything
- **Rules**: M2-R-O3
- **Preconditions**: `FX-ACC` (`qa.super`, `qa.hr`)
- **Fixture**: —
- **Actions**: the fourteen identity writes as each
- **Expected UI**: E-2/E-3/E-5/E-7/E-8's buttons absent for SA
- **Expected calculation**: —
- **Expected API**: SA `403` on all fourteen; HR `2xx`
- **Expected DB**: —
- **Oracle**: none — build-authored (PD-36's rationale)
- **Predicted at baseline**: as the grid says — and in the seeded world `hr` is the ONLY account able to write identity (no `data_entry` account exists, `QA-99`); the system administrator cannot create a person — `QA-166`
- **Variants**: —
- **Cross-module**: M1 (`QA-99`)

### M2-S-182 · `payroll_accountant` cannot open E-4, E-7 or E-8 and cannot read the sighting queue; it can update a disbursement profile and read EOS
- **Rules**: M2-R-O3, M2-R-M10
- **Preconditions**: `FX-ACC` `qa.pay`
- **Fixture**: —
- **Actions**: `GET /identity/unresolved-badges`, `/onboarding`, `/mobilization/batches/{id}`; `PUT /persons/{id}/disbursement`; `GET /eos/{id}`
- **Expected UI**: the three screens absent from the sidebar
- **Expected calculation**: —
- **Expected API**: `403` ×3; `200`; `200`
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: —

### M2-S-183 · A literal path under a by-id controller: `/persons/merge-candidates/scan` and `/persons/merge` register beside `@Get(':id')` and answer (PD-51's residue)
- **Rules**: M2-R-R5, M2-R-O1
- **Preconditions**: session `qa.hr`
- **Fixture**: —
- **Actions**: `POST /persons/merge-candidates/scan`; `POST /persons/merge/preview`; `GET /persons/merge-candidates`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: the POSTs answer (no POST `:id` collides); the GET `404`
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: —

### M2-S-184 · The external rep reads only its client's persons through `portals.person.read`, `national_id` hidden, one read event; every `identity.*` code is 403 even with a staff role row inserted directly
- **Rules**: M2-R-O4
- **Preconditions**: `FX-ACC` `qa.rep` (CL-02)
- **Fixture**: an LE-1 staff `user_role` row inserted for the rep by owner SQL
- **Actions**: `GET /persons`; `GET /persons/{cl01-person}`; `GET /persons/{id}/identifiers`; `POST /persons`
- **Expected UI**: the client portal
- **Expected calculation**: —
- **Expected API**: `200` (CL-02 persons, `total_row_count` within scope, `national_id` absent); `404`; `403`; `403`
- **Expected DB**: one read event per request
- **Oracle**: none — spec-derived (PD-34)
- **Variants**: —
- **Cross-module**: M1-R-K*/M*

### M2-S-185 · `GET /persons?include_drafts=true` with no other filter stays inside the caller's entity (P3-FIX-10's `WHERE TRUE`)
- **Rules**: M2-R-R12, M2-R-O5
- **Preconditions**: `FX-LE2`; one person in each entity
- **Fixture**: —
- **Actions**: the unfiltered URL as each entity
- **Expected UI**: —
- **Expected calculation**: each caller sees exactly its own row, `total_row_count = 1`
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: none — build-authored (the P3-FIX-10 kill)
- **Variants**: —
- **Cross-module**: M1 (the `scoped()` regex law)

### M2-S-186 · By-job-number: the WALK is unscoped, the ANSWER is scoped (P1-FIX-05) — a merge across entities does not leak the survivor
- **Rules**: M2-R-R10, M2-R-B8
- **Preconditions**: `FX-LE2`; a merged shell in LE-1 whose survivor is in LE-2 (owner SQL)
- **Fixture**: —
- **Actions**: `GET /persons/by-job-number/{shell's number}` as LE-1's HR
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `404` (the survivor is outside the caller's scope)
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: —

### M2-S-187 · Every org route is unscoped: an entity-2 staff session reads and edits entity-1's clients, sites, departments, price lists and contracts
- **Rules**: M2-R-O5, M2-R-A1
- **Preconditions**: `FX-LE2`; `qa.pm` OF LE-2
- **Fixture**: —
- **Actions**: `GET /clients/{le1}`, `PUT /clients/{le1}`, `GET /sites?client=`, `POST /departments/{le1}/close`, `PUT /price-lists/{le1}/items`, `POST /commercial-contracts/{le1}/successor`
- **Expected UI**: A-1…A-4 show only the caller's entity
- **Expected calculation**: —
- **Expected API**: `404` on every by-id; `rows: []` on the lists
- **Expected DB**: unchanged
- **Oracle**: none — spec-derived (CONVENTIONS §5)
- **Predicted at baseline**: `200` on every one and the writes LAND — `grep scoped( api/src/kernel/org` → 0; no `legal_entity_id` predicate in any org read (`QA-159`)
- **Variants**: `PUT /identifiers/{le1}` (S-044), `POST /identity/unresolved-badges/{le1}/map`, `POST /onboarding/{le1}/approve`, `POST /mobilization/batches/{le1}/commit`, `POST /documents/{le1}/verify` — the same
- **Cross-module**: M1 (`QA-44`), `QA-34`

### M2-S-188 · The envelope on a Postgres error this module lets through: `500 InternalServerError` with a `trace_id`
- **Rules**: M2-R-O6
- **Preconditions**: S-042
- **Fixture**: —
- **Actions**: read the body
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: `{code: 'InternalServerError', message_ar: 'حدث خطأ غير متوقع', trace_id}` — enveloped, uninformative
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Variants**: —
- **Cross-module**: M1 (`QA-95`)

### M2-S-189 · `total_row_count` on every list of this module spans the filtered set, never the page
- **Rules**: M2-R-O7
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: `GET /persons?page=2`, `GET /clients`, `GET /lookups/banks`, `GET /identity/merge-candidates`, `GET /identity/unresolved-badges`, `GET /price-lists`
- **Expected UI**: every footer
- **Expected calculation**: the count of the whole set
- **Expected API**: `total_row_count` present on each — record any list without it
- **Expected DB**: —
- **Oracle**: none — spec-derived (INV-9)
- **Variants**: —
- **Cross-module**: —

### M2-S-190 · Data scopes UNION within a kind and INTERSECT across kinds; a two-contract man is visible from either site (PD-45)
- **Rules**: M2-R-R3, M2-R-Q6
- **Preconditions**: `FX-WIT` A3 (زيد at two Cementra departments — or A4's two sites); a `site_supervisor` scoped to ONE site; another scoped to two clients
- **Fixture**: —
- **Actions**: `GET /persons` and `GET /persons/{زيد}` as each
- **Expected UI**: —
- **Expected calculation**: visible from either site; the two-client grant widens; `{client, site}` narrows
- **Expected API**: as computed
- **Expected DB**: —
- **Oracle**: none — meeting-derived (the customer's own scope strings: «الجولدن + AMCO», «العملاء 1–4»)
- **Variants**: —
- **Cross-module**: M1-R-K*

### M2-S-191 · A department-level scope is granted at the SITE (PD-49): a reopened department still resolves for the scoped account
- **Rules**: M2-R-Q6, M2-R-A3
- **Preconditions**: S-003 (the reopened `CEM-D05`); a supervisor scoped to Cementra
- **Fixture**: —
- **Actions**: `GET /persons?site=CEM` after the reopen
- **Expected UI**: —
- **Expected calculation**: the reopened department's people visible
- **Expected API**: `200`
- **Expected DB**: —
- **Oracle**: none — build-authored (PD-49)
- **Variants**: a scope pinned to the OLD department row (owner SQL) stops resolving on reopen — the case PD-49 avoided
- **Cross-module**: M1

### M2-S-192 · Sensitive actions demand a reason at the audit writer (`ReasonRequired` 422): department close, contract amend, merge, EOS terminate — and NOT person archive, contract close, set-primary, onboarding reject
- **Rules**: M2-R-O3, M2-R-A11, M2-R-B5
- **Preconditions**: `FX-ACC` `qa.hr`
- **Fixture**: —
- **Actions**: each action without a reason
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: the four → `422 ReasonRequired`; archive → `200` with `reason: ''`; close → `422` on `reason_code_id` (schema, not the writer); set-primary → `200`; reject → `422` (the service's own CHECK)
- **Expected DB**: `is_sensitive` on the four only
- **Oracle**: none — build-authored
- **Variants**: —
- **Cross-module**: M1 (`SENSITIVE_PERMISSIONS`)

## P. Corpus, case-bank and evidence oracles

### M2-S-193 · A1 — four chains, one man; TB121 on a device it was never issued for is nobody; a second man may hold TB121 elsewhere
- **Rules**: M2-R-P1, M2-R-C1, M2-R-C2
- **Preconditions**: `FX-WIT` A1
- **Fixture**: —
- **Actions**: `a01-four-id-chains.spec.ts`'s eight cases over HTTP
- **Expected UI**: —
- **Expected calculation**: as the gate row
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — `Maint_Salary_5_2026`, FILO, Transaction (A1)
- **Variants**: —
- **Cross-module**: M4

### M2-S-194 · A2 — عتويل: two live posts, May 1.25/2.25, July swapped; the source sheet's 2.25/2.25 is recorded as the contested source, never as data
- **Rules**: M2-R-P4, M2-R-E3
- **Preconditions**: `FX-WIT` A2
- **Fixture**: —
- **Actions**: S-065; read the seed's comment on the swap
- **Expected UI**: E-3
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook (contested)** — X5 §4 vs X7 §4.4 (req §15 #2: dropped, س53 — manual migration decides)
- **Variants**: —
- **Cross-module**: M6 (which rate prices May)

### M2-S-195 · A3 — زيد: شهري in التعبئة + يوميات in الشافطة, both live, two cohort vectors
- **Rules**: M2-R-P1, M2-R-E2, M2-R-J1
- **Preconditions**: `FX-WIT` A3
- **Fixture**: —
- **Actions**: S-064's variant, S-142
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — Cementra 5 (A3)
- **Variants**: —
- **Cross-module**: M6 (mixed types per person)

### M2-S-196 · A4 — the four «M» men under two sites
- **Rules**: M2-R-P3
- **Preconditions**: `FX-WIT` A4
- **Fixture**: —
- **Actions**: S-089
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — X7 §4.4
- **Variants**: —
- **Cross-module**: phase 7

### M2-S-197 · A5 — two سامي العموش: both listed, `total_row_count = 2`, no candidate, the static scan green
- **Rules**: M2-R-P2, M2-R-N1, M2-R-B8
- **Preconditions**: `FX-WIT` A5
- **Fixture**: —
- **Actions**: S-029, S-091, S-169
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit:05/cementra-main** L11–15 (row 88 outside `28:87`, 50 JOD paid and absent from every total; الدوام!62 = الدوام!21)
- **Variants**: —
- **Cross-module**: M6 (INV-9 — the row outside the total)

### M2-S-198 · A6 — the 456-row batch: 452 + 4, the four uncommitted with a candidate id, no merge candidate
- **Rules**: M2-R-G3, M2-R-P2
- **Preconditions**: `FX-SHUT`
- **Fixture**: —
- **Actions**: S-113
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[5](ب): r14/r235/r242/r244/r306/r457 — 4 ghosts
- **Variants**: the 11 hand-merged spelling pairs in the advances aggregation (§[8]) — a SECOND identity failure the batch preview would have caught the same way
- **Cross-module**: —

### M2-S-199 · A7 — the trainees
- **Rules**: M2-R-P5
- **Preconditions**: `FX-WIT` A7
- **Fixture**: —
- **Actions**: S-015
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — X5 §3.4
- **Variants**: —
- **Cross-module**: —

### M2-S-200 · A8 — the six twins split by hand with zero overlapping days; the dated memos' effective day at the OLD rate (+40.00 JOD); two undated memos; one revert
- **Rules**: M2-R-E4, M2-R-E5, M2-R-G4, M2-R-P2
- **Preconditions**: `FX-WIT` A8
- **Fixture**: —
- **Actions**: S-069, S-070, S-071, S-068
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[7] in full (r15/r16, r29/r30, r88/r89, r168/r169, r268/r269, r272/r456)
- **Variants**: —
- **Cross-module**: M6 (the day's rate)

### M2-S-201 · A9 — نورالدين: the contract says 40, an override row applies 20, the row is untouched, no in-place verb exists
- **Rules**: M2-R-P6, M2-R-O1
- **Preconditions**: `FX-WIT` A9
- **Fixture**: —
- **Actions**: `a09`'s eight cases; `PUT`/`PATCH /contracts/{id}`
- **Expected UI**: —
- **Expected calculation**: `pay_rate = '40.0000'` throughout; `override(computed 40, applied 20, reason, approver)`
- **Expected API**: the PUT/PATCH `4xx` in the envelope
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[6] — statement 20 vs DATA 40 vs memo 40 vs 13 peers 40 ⇒ −313.33 (phase 5's assertion)
- **Variants**: —
- **Cross-module**: M1 (override doctrine), M6 (PRD §8.2 row 9)

### M2-S-202 · A10 — the date in the name is refused; the witness carries `hire_date = 2026-06-10` and «يوجد بصمة» on the contract
- **Rules**: M2-R-B2, M2-R-P2
- **Preconditions**: `FX-WIT` A10
- **Fixture**: —
- **Actions**: S-023; `GET /tags/{يوجد بصمة}/members`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 workbook** — X7 §5.2 (five names; three «يوجد بصمه» men who are BioTime 8/65/68 at Phosphate)
- **Variants**: —
- **Cross-module**: M4 (FR-ATT-13 mixed sources — M4-R-B7)

### M2-S-203 · The mobilization register as the external rate source: 335 of 338, 118 without a memo, 28 memos without a row
- **Rules**: M2-R-P6, M2-R-G2
- **Preconditions**: `FX-SHUT` extended with the 364 memos
- **Fixture**: —
- **Actions**: preview; count rows whose `daily_rate` matches a memo
- **Expected UI**: —
- **Expected calculation**: the preview cannot know a memo — this is the CUSTOMER's reconciliation, recorded as the reason `no_pay_rate` exists
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit:05/shutdown** §[6]
- **Variants**: —
- **Cross-module**: —

### M2-S-204 · The three customer questions no scenario answers: the 24 missing BioTime ids, `TEJ` vs `TB`, the six FILO departments
- **Rules**: M2-R-P7, M2-R-Q3
- **Preconditions**: —
- **Fixture**: —
- **Actions**: none — these go to the customer (M4-S-219's handover, `QA-11`)
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1 unit:07/transaction-fingerprint** L121/L159; **T1 unit:08-filo** L111–121
- **Variants**: —
- **Cross-module**: M4 (`QA-133` cannot be settled without the third)

## Q. Handovers

### M2-S-205 · → M3: a contract close/amend and a department close write nothing to rostering; the segment-department trigger and the closed-department segment are M3's to assert
- **Rules**: M2-R-Q1
- **Preconditions**: M3-S-042's world
- **Fixture**: the CONTRACT
- **Actions**: S-004, S-072; `SELECT count(*) FROM pattern_assignment` before/after
- **Expected UI**: —
- **Expected calculation**: zero rostering writes
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: see M3
- **Variants**: —
- **Cross-module**: D3 (`QA-112`)

### M2-S-206 · → M4: the resolver's contract (S-051…S-061), the dead sighting queue (S-130…S-132), `device_work_code` (S-076), PD-133's scopes (S-060)
- **Rules**: M2-R-Q2
- **Preconditions**: M4-S-015/016/022/219
- **Fixture**: the CONTRACT
- **Actions**: M4 asserts what the importer does with `resolved/unknown/ambiguous`; M2 has asserted what produces them
- **Expected UI**: T-5, T-7, E-4
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1** (PD-133's 156)
- **Variants**: —
- **Cross-module**: D4 — `QA-156` is the joint finding; M4-S-219's «E-4's map/mark-foreign/dismiss» is answered: they work on seed rows only

### M2-S-207 · → the customer: S-204's three questions
- **Rules**: M2-R-Q3
- **Preconditions**: —
- **Fixture**: —
- **Actions**: —
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: **T1**
- **Variants**: —
- **Cross-module**: D4 / D2

### M2-S-208 · → M5: the merge's classification movers (S-105) and the cohort's tags the engines never see (S-139)
- **Rules**: M2-R-Q4
- **Preconditions**: M5-S-069, `QA-120`
- **Fixture**: the CONTRACT
- **Actions**: —
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: see M5
- **Variants**: —
- **Cross-module**: D5

### M2-S-209 · → M6/M7: contract liveness under the run (S-066, S-079), EOS's inputs (S-144, S-145), the SS pot's free edit (S-027), the primary (S-075), the profile as-of (S-121), E-6's ledgers (S-149), the twelve movers (S-104)
- **Rules**: M2-R-Q5
- **Preconditions**: the re-freeze
- **Fixture**: the CONTRACT
- **Actions**: M6 re-reads `QA-155` FIRST — it is the one identity fact that changes money
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: see M6
- **Variants**: —
- **Cross-module**: D6/D7

### M2-S-210 · → M1: the grid's consequences (S-181, S-182, S-122), the scoping law's holes (S-187), data scopes (S-190), the external projection (S-184)
- **Rules**: M2-R-Q6
- **Preconditions**: M1-S-093/110/122
- **Fixture**: the CONTRACT
- **Actions**: —
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: see M1
- **Variants**: —
- **Cross-module**: D0/DX — `QA-159` sits under `QA-44`; `QA-166` under `QA-90`/`QA-99`

### M2-S-211 · → phases 6–8: `client_approval_enabled`, delegations, the quotation/correction reserves, package consumption, E-9 with the enrolment date if DD-6 requires it, the ~200 overrides as flagged overrides
- **Rules**: M2-R-Q7
- **Preconditions**: unbuilt
- **Fixture**: —
- **Actions**: —
- **Expected UI**: A-1, A-3, E-9
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: —
- **Variants**: —
- **Cross-module**: D7/D8/D9/D11

### M2-S-212 · ← M4/M3/M5: the handover rows addressed to M2 are accounted for
- **Rules**: M2-R-Q2, M2-R-Q1, M2-R-Q4
- **Preconditions**: M4-S-219, M3-S-042 (variants), M5-R-F7
- **Fixture**: —
- **Actions**: M4-S-219 → S-041…S-050, S-127…S-134, S-204; M3-S-042's mobilisation/merge variant → S-096, S-205; M5-R-F7 → S-105
- **Expected UI**: —
- **Expected calculation**: nothing owed back except `QA-156`'s joint ownership
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: —
- **Variants**: —
- **Cross-module**: —

## R. Historical defect classes

### M2-S-213 · The present-green-dead set of this module, one probe each: sightings, identifier POST, person status, `ss_enrolled_from`, E-6, `/identity/resolve`, `expires_on`
- **Rules**: M2-R-S3, M2-R-R4
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: for each control, find its production CALLER (`grep`), not its spec: `unresolved_badge_sighting` INSERT; `POST /persons/{id}/identifiers` from `app/src`; a `person.status` transition; a `ss_enrolled_from` writer; a non-literal `financial-account`; an HTTP test of `/identity/resolve`; a reader of `expires_on`
- **Expected UI**: —
- **Expected calculation**: seven callers
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: zero of seven (`QA-156`, `QA-158`, `QA-157`, `QA-17`, `QA-170`) — PD-50's class («written, tested and wired to nothing») re-found six times
- **Variants**: —
- **Cross-module**: M4-S-223 (its own six)

## S. Performance, ops, process

### M2-S-214 · `GET /persons` first page and the completeness check — recorded, not gated
- **Rules**: M2-R-S1
- **Preconditions**: `FX-SEED` on the real server
- **Fixture**: —
- **Actions**: time `GET /persons` (50 rows); `POST /rule-sets/{active}/completeness`
- **Expected UI**: —
- **Expected calculation**: 6–20 ms; 21–27 ms / 302 cohorts (drift detectors)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: 650 persons (the PRD's population) — extrapolate, do not gate
- **Cross-module**: M1 (`QA-45`: the read audit's volume at scale)

### M2-S-215 · `pnpm db:seed` twice yields identical counts; every witness resolves by job number
- **Rules**: M2-R-S2
- **Preconditions**: a fresh database
- **Fixture**: —
- **Actions**: `seed-idempotent.spec.ts`, `seed-witnesses.spec.ts`
- **Expected UI**: —
- **Expected calculation**: 240 + 10 + 4 + 2 + … persons; 5 sightings; 11 candidates; identical twice
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: —
- **Cross-module**: —

### M2-S-216 · The walk's mutations are restored by reset/migrate/seed; a QA lane clones by TEMPLATE
- **Rules**: M2-R-S2
- **Preconditions**: `opencode-lane-mechanics` (memory)
- **Fixture**: —
- **Actions**: `CREATE DATABASE tajwal_qa_m2 TEMPLATE tajwal_test`
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — process (`QA-28`)
- **Variants**: —
- **Cross-module**: —

### M2-S-217 · Twenty concurrent creates, commits and approves — the allocator's race
- **Rules**: M2-R-S4, M2-R-B1
- **Preconditions**: S-022
- **Fixture**: —
- **Actions**: fire them
- **Expected UI**: —
- **Expected calculation**: twenty distinct numbers
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — spec-derived
- **Predicted at baseline**: ≥ 1 collision (`QA-168`)
- **Variants**: —
- **Cross-module**: —

### M2-S-218 · The phase-1 carried-forward register 9–16 at the baseline — each still open, none in `OPEN-QUESTIONS.md`
- **Rules**: M2-R-S5
- **Preconditions**: the tree
- **Fixture**: —
- **Actions**: S-082 (CF-9), S-028 (CF-10), S-020 (CF-11), S-059 (CF-12), S-008 (CF-15), S-110 (CF-16)
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — build-authored
- **Predicted at baseline**: all six open — `QA-170`
- **Variants**: —
- **Cross-module**: M1 (CF-13, CF-14)

### M2-S-219 · The identity grid's seeded consequence: log in as every seeded account and count who can create a person
- **Rules**: M2-R-O3, M2-R-S3
- **Preconditions**: `FX-SEED`'s nine seeded accounts (no `data_entry`)
- **Fixture**: —
- **Actions**: `POST /persons` as each
- **Expected UI**: —
- **Expected calculation**: —
- **Expected API**: exactly ONE `201` (ريم الشوابكة, `hr`) — `QA-166`
- **Expected DB**: —
- **Oracle**: none — build-authored (`QA-99`)
- **Variants**: —
- **Cross-module**: M1

### M2-S-220 · The read audit at scale: one E-2 open by HR = one row; 650 persons × the office's day
- **Rules**: M2-R-B7, M2-R-S1
- **Preconditions**: `FX-SEED`
- **Fixture**: —
- **Actions**: open E-2 100 times as `qa.sup`; count rows; project to `capacity.md` §3
- **Expected UI**: —
- **Expected calculation**: 100 rows; per-request granularity (`QA-45`)
- **Expected API**: —
- **Expected DB**: —
- **Oracle**: none — measured
- **Variants**: —
- **Cross-module**: M1, ops

---

**Count.** 220 scenarios (`M2-S-001`…`M2-S-220`), twelve fields each; 34 carry a *Predicted at baseline* line — 30 this module's own (S-001, S-004, S-012, S-022, S-025, S-026, S-027, S-042, S-043, S-044, S-046, S-048, S-058, S-066, S-067, S-072, S-079, S-083, S-100, S-114, S-119, S-130, S-131, S-134, S-144, S-145, S-181, S-187, S-213, S-217) and four sharpening an existing record (S-149 `QA-17`; S-112 recording the code's 409 against the gate walk's 422; S-020 and S-218 the phase-1 carried-forward register). Every `M2-R-*` rule is attached to at least one scenario; `SELF-REVIEW.md` holds the mechanical checks.
