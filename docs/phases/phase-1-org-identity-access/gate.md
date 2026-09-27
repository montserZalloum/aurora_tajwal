# Phase 1 — exit gate

## 1. PRD §9 gate, verbatim

> Case group **A** green; `INV-8`, `INV-17` green; a person with 2 concurrent contracts is representable and queryable; **the authorisation matrix suite is green** (§8.5)

**Deviation recorded (PD-14):** `INV-17` ("every advance voucher carries a person key" — `NOT NULL` + FK on `advance`) is asserted in phase 5, where `advance` is created. This gate does not claim it. Phase 5's `gate.md` lists `inv-17.spec.ts`.

## 2. Automated — `pnpm gate:phase 1` (plus `pnpm gate` green)

Case texts are `docs/requirements.md` §10 Group A (lines 462–477).

| Test file | Case / rule | Asserts |
|---|---|---|
| `cases/a/a01-four-id-chains.spec.ts` | **A1** Hussam Al-Zoghby = 82308 internally = TB121 on Attarat device; BioTime IDs 8–68 ≠ job numbers → *four parallel ID chains ⇒ mapping table* | one person carries `internal_reference 82308`, `client_badge TB121` scoped to `ATR-DEV-01`, `biotime_id 12` scoped to the Maint site, and a `statement_serial`; `resolve()` returns the same person for TB121 on that device and for 12 on Maint; TB121 on a *different* device returns `unknown_badge`; a second person may hold `client_badge TB121` on another device (uniqueness within `(kind, scope, period)` only) |
| `cases/a/a02-atwil-two-contracts.spec.ts` | **A2** Atwil (عتويل علي سالم): two rows via name+"1", rates 1.25 + 2.25; rates swap between May and July; source sheet says 2.25/2.25 → *multi-contract person; rate-authority conflict (س53)* | one person, two live Cementra Other contracts with different titles, `pay_rate` `"1.2500"` and `"2.2500"` hourly in May; successor rows from 2026-07-01 carry the swapped rates; `GET /persons/{id}/contracts?as_of=2026-05-15` and `?as_of=2026-07-15` return the right pair each; the rates come from the contracts, and `job_title_grade_rate` is not consulted (spy) |
| `cases/a/a03-zaid-mixed-types.spec.ts` | **A3** Zaid Al-Mashaqbeh: monthly in packing + daily in الشافطة, in two files simultaneously → *mixed types per person; cross-file presence* | one person with a `شهري` contract in التعبئة and a `يوميات` contract in الشافطة, both live on the same day; both appear in `GET /sites/{cementra}/departments/{x}/contracts`; `ContractCohortSource` yields two vectors with the same `person_id` |
| `cases/a/a04-cross-site-assignment.spec.ts` | **A4** Cementra July: 4 «M» persons in the source sheet absent from this payroll (paid elsewhere) → *cross-site assignment; billed-here-paid-there* | four persons hold a live contract at Cementra Other **and** a live contract at another client's site; each is listed under both sites; nothing in the schema forces one site per person (phase 3's `billable` / `cost_charged_to` columns are noted as the billing half) |
| `cases/a/a05-name-keyed-join.spec.ts` | **A5** سامي العموش duplicated without the "1" suffix: second row invisible to totals AND الدوام reads the wrong man's hours → *name-keyed joins break; live row outside totals* | two persons with the identical `name_ar`, distinct job numbers and national ids; `GET /persons?q=سامي العموش` returns both with `total_row_count = 2`; the merge scanner produces **no** candidate for the pair (no id signal); `inv-08.spec.ts` covers the static check |
| `cases/a/a06-shutdown-ghost-rows.spec.ts` | **A6** Shutdown ghost rows: 4 spelling-variant duplicates (452 true vs 456 rows); 11 hand-merged spelling pairs in the advances aggregation → *identity hygiene at bulk scale* | a 456-row mobilization batch preview yields 452 `new_person` + 4 `duplicate_candidate` (national id equal, name spelled differently); commit creates 452 persons and leaves 4 rows uncommitted with the candidate id. **DEVIATION (PD-42, confirmed by running it):** this row's last clause — «the scanner then lists the 4 as `pending`» — is not satisfiable and never was. A `merge_candidate` names TWO persons; `person_national_id_live` makes a national id unique across every non-archived person; and commit deliberately creates nobody for the four. So each of the four national ids is held by exactly one person record and no pair exists to propose. The queue the four DO arrive in is the batch's own uncommitted rows, each carrying `candidate_person_id` — E-8's queue, reviewed by a human, keyed on the id and never on the spelling — and the spec asserts that, plus that the scanner proposes nothing it cannot support, plus that it DOES propose a genuine live-vs-archived pair so «proposes nothing» cannot be satisfied by a scanner that has stopped working |
| `cases/a/a07-no-trainee-entity.spec.ts` | **A7** Trainees سامر/علاء فواز: «تدريب التعبئة», normal monthly hourly rate, cash, no SS/allowances/ref numbers; gone by July → *trainee treatment (س47)* | «تدريب التعبئة» is a `job_title`; the two persons hold ordinary contracts with it, `attendance_type = شهري`, `ss_enrolled = false`, cash disbursement profile; contracts closed 2026-06-30; `information_schema` has no table or column matching `trainee%` |
| `cases/a/a08-effective-dated-title-change.spec.ts` | **A8** Effective-dated title changes in memos («فني سقايل من 29-4»); twin rows split cleanly (0 overlapping days) but effective day paid at OLD rate; one memo undated → never split; one title reverts → *rate-change mechanics + edge cases* | memo date 2026-04-29 ⇒ the form proposes `effective_from = 2026-04-30` (DD-9 shipped default: the memo day is paid at the OLD rate); `amend` closes the row with `effective_to = 2026-04-30` and opens the successor from 2026-04-30 (`[from, to)`: 0 overlapping days; 04-29 resolves the old rate, 04-30 the new); `amend` without `effective_from` → 422; a third `amend` reverting the title creates a third row and the as-of query walks all three |
| `cases/a/a09-hand-rate-override.spec.ts` | **A9** نورالدين احمد (r418): hand rate 20 vs DATA=40=memo=13 peers ⇒ −313.33 → *override vs all sources (س59)* | the contract's `pay_rate` is `"40.0000"` daily; an `override` row against `contract.pay_rate` with `computed_value 40`, `applied_value 20`, a reason code and an approver exists; the contract row itself is unchanged; `PUT /contracts/{id}` with `pay_rate = 20` and no effective date is rejected (a deviation is an override, never an edit); the −313.33 money effect is phase 5's assertion (row 9 of PRD §8.2) |
| `cases/a/a10-structured-hire-dates.spec.ts` | **A10** Tadamon hire dates inside name strings; «يوجد بصمه» annotations → *structured hire dates; per-person source assignment* | `person.hire_date` is `NOT NULL` (insert without it fails at the schema); `POST /persons` with `name_ar = "رجب عبد الحميد سليمان\ 10-6-2026"` → 422 pointing at `hire_date`; the witness person has `hire_date = 2026-06-10` and the tag «يوجد بصمة» on his contract (`applies_to` includes contract) |
| `invariants/inv-08.spec.ts` | **PRD-INV-8** no join keyed on a name; no free-text string produces a terminal verdict | a static scan of `api/src/**` query text finds no `JOIN … ON … name_ar|name_en` and no Drizzle relation on a name column; `resolve()` and the merge scorer have no name input; `merge_candidate.matched_on` rejects the value `name` at the schema (`CHECK`) |
| `gates/p1/two-concurrent-contracts.spec.ts` | PRD P1 gate sentence | a person created with two contracts (different sites, `شهري` + `يوميات`) is returned by `GET /persons/{id}/contracts?as_of=` with both, by `GET /persons?site=` under each site, and by `GET /tags/{id}/members` for a contract-level tag on only one of them |
| `gates/p1/identity-resolution.spec.ts` | PRD §3.5 | the 06:00 out-punch of a night shift resolves although the badge's `valid_to` is that midnight (validity on `entry_date`); a badge reassigned on 2026-08-01 does not capture the 07-31 → 08-01 shift of the previous holder; a badge with two live owners in the same scope → `ambiguous_badge`; an unknown badge → `unknown_badge` and no person row is created |
| `gates/p1/merge.spec.ts` | `FR-EMP-5` | preview lists every mover's counts; execute without the preview hash → 409; after execute every identifier, contract, tag membership, document and disbursement profile points at the survivor; `GET /persons/by-job-number/{merged}` returns the survivor with `merged: true`; the merged person's old badge still resolves; `audit_event(action = merge)` carries the reason |
| `gates/p1/movers-registered.spec.ts` | `FR-EMP-5` forward-compat | every table with a `person_id` column has a registered `Mover` (fails when a later phase adds a table without one) |
| `gates/p1/external-lifecycle.spec.ts` | §5.8, §3.2.9 | invite (external requires `client_id`; staff rejects it) → accept sets `reverify_due_at = +90 d` (or the contract's `external_reverify_days`) → `reverify` advances it → advancing the fake clock past `reverify_due_at` and running the job → `suspended` with an audit event; commercial-contract expiry suspends its reps in the same transaction; offboarding by the client's delegated admin works; sessions are revoked on deactivate |
| `gates/p1/scoped-external-rep.spec.ts` | §7.3 | an external rep with scope `client = CL-02` gets only CL-02 persons from `GET /persons`, `total_row_count` computed within scope, `person.national_id` hidden (not masked), and a read event per request; the same rep cannot call any staff endpoint even after a staff `user_role` row is inserted directly |
| `gates/p1/audited-reads.spec.ts` | §7.3 | `GET /persons/{id}` by a `site_supervisor` writes `audit_event(action = read, entity_type = person)`; by the person's own account writes none; the E-1 list writes one event with the id set |
| `gates/p1/draft-person-guard.spec.ts` | `FR-EMP-8` | inserting an `employment_contract` for a `draft` person fails at the trigger; approving the draft assigns a master job number and allows it |
| `gates/p1/mobilization-preview.spec.ts` | CONVENTIONS §4 | preview returns the four outcomes with counts; commit with a stale hash → 409 `PreviewStale`; commit applies exactly the previewed outcomes (row-by-row diff) |
| `gates/p1/onboarding.spec.ts` | `FR-EMP-8` | documents land in the ObjectStore and `person_document`; OCR stub suggestions populate `ocr_suggestions`; reject requires a reason |
| `gates/p1/contract-cohort-source.spec.ts` | PRD §4.6 | the cohort set over the seeded population includes `person_id` in the vector, reduces equivalence classes, and a person-scope rule for one witness is visible to the completeness check for that person's cohort only |
| `gates/p1/profiles-complete-on-real-population.spec.ts` | PRD §4.6 | the active system rule set and the four profiles pass the completeness check over `ContractCohortSource` with zero errors |
| `gates/p1/site-profile-apply.spec.ts` | PRD §4.4 guardrail 4 | applying Phosphate to JPMC produces a successor draft with the rules retargeted to `site = JPMC`; completeness passes; activation follows the normal guardrails |
| `gates/p1/org-crud-dated.spec.ts` | §3.2.1 | department close sets `closed_on` and keeps the row; a reopened department is a new row with the same code; contract successor rows do not overlap; in-place edit of a started contract → 409 |
| `gates/p1/price-list-preview-diff.spec.ts` | CONVENTIONS §4 | bulk item update with `?preview=true` returns added/changed/removed; active lists reject writes; clone carries `valid_from` |
| `gates/p1/title-rate-not-in-money-path.spec.ts` | "rates live on the contract" | no module under `api/src/money/**` or `api/src/operations/**` references `job_title_grade_rate`; the contract form prefill is the only reader |
| `gates/p1/lookups.spec.ts` | `FR-EMP-6`, §7-7 | banks are a lookup with SWIFT; a disbursement profile with a free-text bank name is rejected; archive keeps the row and blocks new references |
| `gates/p1/seed-idempotent.spec.ts` · `seed-witnesses.spec.ts` | | `pnpm db:seed` twice → identical counts; every witness person resolves by job number and its case fixture loads |
| `authz/matrix*.spec.ts` | §8.5 | every `(role, permission)` and `(role, entity, field)` row for phase 0 + phase 1 asserted allow/deny/visible/masked/hidden; the generator fails on a permission that exists in code but not in the matrix |
| `app/test/pages/a01…a06, a13, a18, e01…e08.spec.tsx` | screens | each wired page renders against msw with OpenAPI examples, shows `total_row_count`, and renders masked values verbatim |

## 3. Manual — in the running app (`pnpm db:reset && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. Log in as HR (ريم الشوابكة): E-1 lists 240 + the witnesses with the footer row count; press **F3**, type `82308` → حسام's file opens; type the merged number of a seeded merge → the survivor opens with the «مدموج» badge.
2. E-2 for عتويل: two contracts listed with rates as monospace LTR strings; the SS wage is visible for HR. Log in as a site supervisor (سامي العبادي): the same file shows `•••` for the SS wage and the national id, and the audit endpoint shows the read event.
3. E-3 for زيد: add a third contract at the same site/department/title overlapping the live one → inline 409 on the dates; change the department → saved with the amber overlap warning; amend the rate with an effective date → two dated rows, `[from, to)`.
4. E-4: the five seeded sightings; map `7741` on `JPMC-DEV-02` to a person with validity from today → it disappears from *open* and appears on the person's identifiers.
5. E-5: open the pending pair from the A6 fixture; the comparison shows national id equal; preview lists identifiers/contracts to move; execute with a reason → `moved` counts; the merged job number now redirects.
6. E-8 on a tablet width: paste/enter 20 rows incl. one duplicate national id → preview shows 19 new + 1 candidate; commit → 19 persons in probation with contracts on the chosen package.
7. E-7 on a tablet width: photograph (upload) an id, OCR suggestions fill the fields, submit; as HR approve it → the person gets a job number and can receive a contract.
8. A-2: close a Cementra department with a reason → «مغلق» badge, row retained; A-1: create a successor contract effective next month → the timeline shows both versions.
9. A-4: edit three price-list cells → the diff modal lists exactly three changes; confirm; the active list is locked and *clone* works.
10. A-13: grant a dated role to a user with a reason; set `person.national_id` to *hidden* for site supervisors → E-2 as the supervisor no longer shows the key at all; try to edit your own roles → blocked.
11. A-18: invite a rep for CL-03 → *invited*; accept through the token link → active with a due date 90 days out; re-verify → advanced; set the CL-03 contract `valid_to` to yesterday → the rep is suspended with an audit event.
12. A-11: *apply Phosphate to JPMC* → a draft appears in A-9 with the retargeted rules; A-12 passes on it.

## 4. Performance

No PRD §7.1 budget names this phase. Record, without gating: `GET /persons` first page over the seeded population, and the completeness check over `ContractCohortSource` (should stay under phase 0's 5 s).

## 5. Evidence to record in `STATUS.md`

Test counts per group (A1–A10, invariants, gates/p1, matrix rows asserted), the two timings from §4, the number of read audit events produced by the manual run, the commit hash of the gate run, the INV-17 deviation line, and the two extra roles seeded (`internal_auditor`, `data_entry`).

---

## 6. Walk record — 3 Sep 2026, `e9f8a6b`

Walked against the real server (`pnpm -C api start`, `http://localhost:3000/api`) over a freshly
reset, migrated and seeded `tajwal_dev`, with cookies obtained from `POST /auth/login` — not
against a stub. Every refusal below is a status code the server actually returned.

### §3 — all twelve items green

| # | Item | Evidence |
|---|---|---|
| 1 | E-1 + F3 | `total_row_count` 261; `82308` → حسام الزغبي; a merged job number redirects to the survivor |
| 2 | E-2 masking | HR reads `national_id` raw; site supervisor gets `•••` + `_masked`; عتويل's May pair `['1.2500','2.2500']`; 5 read audit events |
| 3 | E-3 amend | same site/dept/title → **409 `DatedRowStarted`** naming the overlapping contract; department changed → **201** with two amber `overlap_same_site` warnings; amend at `2026-09-01` → `[2026-06-01, 2026-09-01)` @ `27.0000` and `[2026-09-01, ∞)` @ `31.5000`, successor carrying `supersedes_contract_id` |
| 4 | E-4 sightings | 5 open; mapping `7741` on `JPMC-DEV-02` removes it from *open* and adds the identifier |
| 5 | E-5 merge | 11 candidates; preview lists what moves; execute returns `moved` counts; the merged number redirects |
| 6 | E-8 mobilization | 20 pasted rows → preview **19 `new_person` + 1 `duplicate_candidate`** (row 20: same `national_id`, name spelled differently, `candidate_person_id` set); stale hash → **422 `PreviewStale`**; commit → 19 persons all `probation`, 19 contracts, all on the chosen work package, `شفتات`, `24.5000`, from `2026-09-15`; row 20 wrote nothing; re-commit → `PreviewStale` "already committed" |
| 7 | E-7 onboarding | create → upload (multipart, `id_passport`) → `/ocr` returns 4 suggestions all `accepted:false` **and writes no person column**; engineer confirms via `PUT`; approve before submit → **422**; site supervisor approve → **403**; HR approve → job number **88180**, person `probation`, document survived; the person then receives a contract. The DB trigger `employment_contract_rejects_draft_person` refuses a contract on a still-draft person (exercised directly) |
| 8 | A-2 close / A-1 successor | close with no reason → **422 `ReasonRequired`**; with a reason → **201**, `CEM-D05` retained with `closed_on`, audit event carries the reason; successor with no changed field → **422** ("a version of nothing"); successor at `2026-10-01` → `/versions` shows both, `external_reverify_days` 90 → 120 |
| 9 | A-4 price list | three edited cells → diff modal lists exactly three; active list locked; *clone* works |
| 10 | A-13 roles + fields | grant with no reason → **422**; dated grant → `internal_auditor` `[2026-10-01, 2026-12-31)`, **not** effective today; editing one's own roles → **409 `SelfGrant`**; `person.national_id` → *hidden* for `site_supervisor` → the key is **absent** from the supervisor's E-2 body and gone from `_masked` (PD-26), takes effect on the live session with no re-login, HR unaffected; restored to *masked* afterwards |
| 11 | A-18 external rep | external invite without `client_id` → **422**; invite → `invited`, token stored **hashed** (a `SELECT` on the raw token matches 0 rows); wrong token → **401**; accept → `active`, `reverify_due_at` **90 days out**, token spent (replay → 401); the rep logs in, sees 32 persons (vs HR's 261) with `national_id` absent, `GET /users` → **403**; reverify moves the clock; in-place back-dating of a started contract → **409 `DatedRowStarted`**; a **renewal** (successor still live) suspends **nobody**; ending the last live contract → the rep is `suspended` in the same transaction, audit `suspend` with reason «انتهاء العقد التجاري CNT-2026-033», their live cookie → **401** and login → **401** |
| 12 | A-11 apply Phosphate → JPMC | blank reason → **422 `ReasonRequired`**, nothing written; apply → **201**, successor draft v2 forked from the active v1, **24 retargeted rules** at `scope_level 3` targeting `site = JPMC` beside the 24 inherited legal-entity rules; the draft appears in A-9; A-12 over the real population → **302 cohorts, 0 errors, 0 warnings**; activation refused twice for two different right reasons — **403** for `payroll_accountant` (no `rules.rule_set.activate`: the four-eyes split) and **409 `DryRunRequired`** for `super_admin` (the guard) |

### §4 — performance, recorded not gated

| Measurement | Result | Budget |
|---|---|---|
| `GET /persons` first page (50 of 281) | **6–20 ms** | «< 600 ms locally» |
| Completeness check over `ContractCohortSource` (302 cohorts) | **21–27 ms**, 0 errors, 0 warnings | under phase 0's 5 s |

### §5 — evidence

**Gate run commit:** `e9f8a6b`. **Suites:** `pnpm gate` green — typecheck, lint (0 errors), `lint:money`,
contracts 24/24, **api 1,870/1,870 across 62 files**, **app 511/511 across 24 files**.

| Group | Tests | | Group | Tests |
|---|---|---|---|---|
| A1 | 8 | | A6 | 5 |
| A2 | 12 | | A7 | 7 |
| A3 | 7 | | A8 | 13 |
| A4 | 6 | | A9 | 8 |
| A5 | 9 | | A10 | 6 |
| **Group A total** | **81** | | | |
| `invariants/` (INV-5 18, INV-8 16, INV-10 10, INV-15 8) | 52 | | `gates/p1` (20 files) | 240 |
| `authz/` (matrix 1,202 + coverage 4) | 1,206 | | `gates/p0` | 283 |
| `platform/` | 8 | | | |

**Matrix rows asserted:** **1,090** — 10 roles × 109 permissions, every cell stated explicitly in
`api/test/authz/matrix.ts` and asserted through 1,202 cases. The ten roles include the two seeded
beyond the PRD's eight: **`internal_auditor`** and **`data_entry`**.

**Read audit events from the manual walk:** **9** (`action='read'`, `entity_type='person'`), inside 83
audit events total for the walk (48 `create`, 16 `update`, 9 `read`, 4 `login`, 2 `login_failed`,
1 each of `import`, `approve`, `suspend`, `apply`).

**INV-17 deviation:** as recorded in §1 — `INV-17` is asserted in **phase 5**, where `advance` is
created (PD-14). This gate does not claim it.

**State left behind:** the walk mutated `tajwal_dev` (20 mobilization persons, 2 onboarding drafts,
3 commercial-contract versions on CL-03, one suspended external rep, `CEM-D05` closed). `pnpm
db:reset && pnpm db:migrate && pnpm db:seed` restores the seeded population. `tajwal_test` is
untouched — the suite truncates per test.
