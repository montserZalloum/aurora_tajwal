# A-org inventory: `code` on client, site, department, commercial_contract, site_profile

Read-only analysis, repo `/Users/montaser/projects/corex-customers/tajwal`, HEAD `5faacc3e` (working tree has unrelated edits).
All paths are relative to the repo root. Line numbers are as of this snapshot.
Method: SQL-text scans (alias-aware python scanner + multi-line template scanner over `api/src`, `api/db/seed`, `api/db/migrations`), regex scans over `packages/contracts/src`, `app/src`, `tools`, docs; read-only `psql` against `tajwal_dev` (SELECT only, `default_transaction_read_only=on`).

## 0. Headline findings (read this first)

1. **Runtime logic almost never finds a row by these codes.** In `api/src` (non-test) the ONLY logic uses of the codes are: (a) the uniqueness/EXCLUDE guards in `kernel/org/*`, (b) `commercial_contract.code` as a *version-chain key* (3 places), (c) `ILIKE` search in `client.service.ts:115` and `work-package.service.ts:128`, (d) display strings. Nothing in `api/src` does `WHERE site.code = 'X'` / `client.code = 'X'` / `department.code = 'X'`. Everything relates by `*_id`. The hard-coded literals live in **seeds, tests, e2e smoke actions, and two spots in `app/src`** (see sec. 6).
2. **commercial_contract.code is doing two jobs**: a human contract number ("رقم العقد", typed in A-1) AND the version-group key (EXCLUDE `(client_id, code, period)`, `versions()` listing, A-8 holiday column grouping, billing-corrections lineage CTE). The explicit version link `supersedes_commercial_contract_id` ALREADY exists and is what billing's contract-chain uses (`money/billing/pricing/contract-chain.ts:6-40`), so a `series_id` is a small step; the contract number itself should stay as a business identifier.
3. **department.code is a pure version-key + label**: same code on a later `opened_on` = "the same department reopened" (0101:20-21, 160-164). No external system uses it. UI shows it read-only after creation (`A02Sites.tsx:916`). Candidate for REPLACE WITH SERIES/GROUP ID + optional display code.
4. **None of client/site/department/contract/site_profile codes appear in any client-supplied file or in requirements/PRD/DECISIONS/meeting notes.** The only real codes in client files are *device vendor* department codes (FILO `Department Code` 122/125/127/130/133/147; BioTime `Department: قسم الميكانيك[1]`), which are EXTERNAL identifiers stored as evidence only and never joined to `department.code`. The self-learning journey states it outright: "the source has no client code" (`docs/self-learning/JOURNEY.md:61`), "no source code" for site (`:121`) and department (`:132`).
5. **Surprises**: (i) `app/src/pwa/device.ts:22` `DEFAULT_SITE_ID = 'JPMC'` feeds a *site code* into a `site_id` slot (latent bug, see sec. 6). (ii) `app/src/pages/admin/A20TravelMatrix.tsx:256,258` hard-code site codes `CEM/SHD/GLD/AMCO` in prose. (iii) `app/src/api/name-resolvers.ts:115,123,131` index name maps by `[row.id, row.code]` (code as an alternate id key). (iv) `price_list` copies the same "same code = same version-group" pattern (`pl.code = pointer.code`) in billing (`money/billing/run/service.ts:2521,2566`, `pricing/rate-resolver.ts:195,280`, `quotations/service.ts:511`): out of my scope but it must move together with contract versioning. (v) `site_profile.code` is a catalogue key only; its 5 values double as seed "flavor" switches (`api/db/seed/rule-parameters.ts:34,108-139`), never as runtime dispatch. (vi) tests: `seedOrgFixture` is imported by **316** api test files, and 24+15+13+8+2 direct `INSERT ... code` statements exist in tests.
6. Dev data (tajwal_dev, 9 Oct): 7 clients, 8 sites, 35 departments, 7 contracts, 5 site_profiles. **0** contract rows share a `(client_id, code)`; **0** department codes reused across sites or repeated within a site; **0** contract codes shared across clients. So today the version-chain-by-code has never been exercised in the dev DB (backfill is trivially one-row-per-series there), but tests/QA create such chains.

---

## 1. client

### 1.1 Schema
- `api/db/migrations/0101_org.sql:31-41` `CREATE TABLE client (... code TEXT NOT NULL UNIQUE ...)` (`:34`). Implicit unique constraint name `client_code_key` (referenced in `api/src/kernel/org/client.service.ts:145,156`).
- No EXCLUDE/trigger/view/read-model references `client.code`. `0802_p8_read_models.sql:93` joins `client cl` but exposes names only (checked: no `cl.code`).
- No COMMENT ON for `client.code`. Only `COMMENT ON COLUMN client.tags` (`:45-48`). Header comment 0101:1-27 does not rule on client codes.
- Later migrations: none alter `client.code` (no `ALTER TABLE client` anywhere).
- Spec origin: `docs/phases/phase-1-org-identity-access/spec.md:10` `client(id, legal_entity_id, code UNIQUE, ...)`; API payload `:321`.

### 1.2 Non-test references
IDENTITY/LOOKUP
- none in `api/src`. (Seeds: `api/db/seed/p1/keys.ts:61` `clientId = seedId('client', code)`; used 22x, see SEED-KEY.)
CONSTRAINT
- `api/src/kernel/org/client.service.ts:18-29` `clientCodeExistsError` (409 `ClientCodeExists`, bilingual message embeds the code, `details:{code}`); `:145,156` map PG unique violation `client_code_key` on create/update.
- `api/src/kernel/org/support.ts:97-110` `isUniqueViolation(error, constraint)` helper (doc mentions `client.code`).
- `packages/contracts/src/errors.ts:159-165` `ClientCodeExists` domain code (doc says 409, `{code}`, archived rows count).
INPUT / write
- `packages/contracts/src/common.ts:122-126` shared `code` Zod: `string().min(1).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)`.
- `packages/contracts/src/org.ts:161` `createClientSchema.code`; `:167` `updateClientSchema = createClientSchema` (PUT = full body, code included); `:182` `ClientRow.code`.
- `api/src/kernel/org/client.service.ts:41` COLUMNS includes `code`; `:51-54` INSERT; `:64-67` UPDATE `SET code = $2` (code is mutable server-side).
- `app/src/pages/admin/A01Clients.tsx:357,389,398` new-client `nCode`; `:921` `<Input data-testid=a1-client-code>`; `:364,429,438,956` edit dialog `eCode` ("تعديل بيانات العميل" edits the code and two names, comment `:422-426`: "Every contract, site and invoice points at the client's id, so a new code re-labels them and orphans nothing"); `:416,454,949` error mapping for `ClientCodeExists`.
DISPLAY
- `A01Clients.tsx:603` list column "الرمز"; `:941,1011` modal `refId={selected?.code}`.
- `app/src/pages/admin/A02Sites.tsx:710` client picker label `{c.name_ar} — {c.code}`.
- `app/src/pages/admin/A13/grants.ts:149` scope-grant picker `hint: c.code`.
- `app/src/pages/employee/E03ContractLinking.tsx:275,279` hint `[item.client_name_ar, item.commercial_contract_code]` (that is the *contract* code).
- `app/src/pages/billing/B04Profitability.tsx:180` client filter option `label: row.code` (client shown ONLY by code there).
- `app/src/api/name-resolvers.ts:131` `useClientNames` maps `[row.id, row.code] -> name_ar` (code accepted as an alternate key).
SEARCH/SORT
- `client.service.ts:115` `c.code ILIKE ... OR name_ar ... OR name_en ...`; `:123` `orderBy ['code ASC','id ASC']`. Doc `kernel/org/index.ts:101` "Matches code and both names. A FILTER only, never a join key (INV-8)".
EXPORT/PRINT/IMPORT/NOTIFY/AUDIT
- None. Audit rows carry `code` inside before/after JSON automatically (Repository.writeAudited) but `app/src/pages/portal/audit-field-labels.ts` has no client/site/department/contract `code` label (checked).
SEED-KEY
- `packages/seed-data/src/core.ts:67-73` `CLIENTS[].id = 'CL-01'..'CL-07'` (prototype ids) -> `api/db/seed/p1/org.ts:111` `INSERT INTO client (... code ...)`; ids = `seedId('client', code)` (`p1/keys.ts:61`).
- `clientId(` callers (22): p1/org.ts, p1/users.ts, p1/price-lists.ts, p6/external.ts, p6/delegations.ts, p6/chains.ts, p7/*, p8/users.ts etc.

### 1.3 Test footprint
- Direct `INSERT INTO client (... code ...)`: 15 statements in 14 api/test files (e.g. `api/test/fixtures/p1/index.ts:247`, `fixtures/p3/index.ts:133`, `fixtures/p8/reporting-world.ts:398`, `workflow/approval-routing/t-tenancy.spec.ts` x6, `gates/p3/tenancy-probe.spec.ts`, `gates/p8/*`).
- Rough hits (patterns `clientId('`, `client.code`, `clientCode`, `'CL-0`, `ClientCodeExists`, `createClient(`, `INSERT INTO client`): api/test 37 files / 78 hits; app/test 14 files / 59 hits; tools/e2e/actions 4 files / 107 hits (`smoke.ts` 74, `smoke-approval-routing.ts` 61 combined with other entities, `a1.ts`, `a3.ts`).
- Fixture helpers with a code parameter: `api/test/fixtures/p1/index.ts:197-216` `SeedOrgOptions.clientCode/siteCode/contractCode`, `OrgFixture.clientCode`; `seedOrgFixture` (`:232`, imported by 316 api test files). e2e: `tools/e2e/actions/a1.ts:41` `createClient({code,...})`, `a1.ts:55` `createCommercialContract({clientCode, code})`, `a3.ts:7-8` `clientCode`/`commercialContractCode`; row lookup by text `a1ClientRow(page, clientCode)` in `tools/e2e/actions/a1.ts` (hasText code). Compiled copies in `tools/e2e/dist/` also contain them (rebuild artifacts).
- Test-only `ON CONFLICT (code)` dependence: none for client.

### 1.4 Business-identifier evidence: **INTERNAL-ONLY** (confidence high)
- Not in requirements.md, PRD.md, DECISIONS.md, screens*.md, meeting notes (searched `client code|رمز العميل|CL-0`: no hits outside seed-data / training).
- Client Excel files (`docs/files-sent-from-them/*.xlsx`, shared strings scanned): no client code or contract no. at all.
- `docs/self-learning/JOURNEY.md:61` "the source has no client code; taken from the file name `Phosphate_Salary_7_2026.xlsx`". `docs/end-user-training/محمد-ابراهيم-محمد-علاونه/PLAN.md:18` "احفظ رمز العميل" (training convention `CL-RQM`). `CL-01..07` are prototype ids from `packages/seed-data/src/core.ts:67-73`.
- Users do see and type it ("الرمز" column/field in A-1), and E2E harness finds rows by it, but it is an arbitrary operator-chosen label; names are the real identity (PD-49 principle `docs/phases/DECISIONS.md:96` name-keyed joins are the failure mode, codes are not the cure).

### 1.5 Hardcoded literals
- `api/src`: none. `app/src`: none. Seeds/tests: `'CL-01'` etc. in `tools/e2e/actions/smoke*.ts` (`smoke.ts:215,233`, `smoke-approval-routing.ts:142,199,204,288,402`), `clientCode: 'PHOSPHATE'` (`smoke.ts:452`). These hide nothing in prod but make the smoke suite break if codes change.

### 1.6 Mutability
- UI: editable (A-1 edit dialog `A01Clients.tsx:429-456`), API `PUT /clients/{id}` (`org.client.update`, `client.controller.ts:76-77`). Archived clients keep their code reserved (`client.service.ts:18-29`).
- Impact of change: nothing relational breaks (all FKs by id). Breaks only: e2e/QA scripts and docs that quote the code; human recognition.

### 1.7 Proposed treatment: **DROP COLUMN** (or demote to optional non-unique "reference/short label"); confidence medium-high (70%)
- Nothing in runtime keys on it. Owner-decision flag: operators may like a short label in pickers (`A02Sites.tsx:710`, `A13/grants.ts:149`, `B04Profitability.tsx:180`); if kept, make it `NULL`-able `external_ref` with no UNIQUE (or keep UNIQUE but not required). Names (`name_ar`) already exist everywhere pickers need a label; B04 shows code *instead of* name (switch to `name_ar`).
- Migration: `ALTER TABLE client DROP COLUMN code` (drops `client_code_key`). No backfill. Delete `ClientCodeExists` (errors.ts:159-165) + client.service guard + A01 handlers (`A01Clients.tsx:416,454,949`).
- Call sites to change: `0101` (new migration), `client.service.ts:18-29,41,51-54,64-67,115,123,145,156`, `packages/contracts/src/org.ts:161,167,182`, `errors.ts:165`, `app/src/pages/admin/A01Clients.tsx:357-398,422-456,603,921,941,956,1011`, `A02Sites.tsx:710`, `A13/grants.ts:149`, `B04Profitability.tsx:180`, `name-resolvers.ts:131`, `app/src/testids.ts:66`, `api/db/seed/p1/org.ts:111`, `p1/keys.ts:61` (seed id key can stay a seed-only string constant), `packages/seed-data/src/core.ts` (keep `id` as seed key), all 15 test INSERTs + `fixtures/p1/index.ts:197-259`, e2e `a1.ts/a3.ts/smoke*.ts` (select client by name), docs/ops-guide/training text mentioning the field.

### 1.8 GitNexus (`node .gitnexus/run.cjs impact ... --direction upstream --repo .`)
- `PgClientService` (class, `client.service.ts`): risk LOW, 21 impacted, direct 2 (module Org; `org.factories.ts`), 0 processes.
- Note: SQL-string coupling is invisible to the graph; trust the scans above, not the LOW label.

---

## 2. site

### 2.1 Schema
- `api/db/migrations/0101_org.sql:105-119` `CREATE TABLE site (... code TEXT NOT NULL UNIQUE ...)` (`:109`). Constraint `site_code_key` (`site.service.ts:158,169`). `CREATE INDEX site_client ON site (client_id)` `:121`.
- `profile_id TEXT REFERENCES site_profile(id)` (id-based, `:114`).
- COMMENTs: only `site.geo_lat` (`:125`), `site.timezone` (`:130`); none on `code`.
- No view/read-model exposes `site.code` (0802 joins `site s` for names only: `:86,:461`). Travel matrix is id-based (`travel_time_matrix site_a_id/site_b_id`, `travel-matrix.service.ts:98,245`).
- Later migrations altering site: none touching code.
- Spec: `phase-1 spec.md:27` `site(id, client_id, code UNIQUE, ...)`.

### 2.2 Non-test references
CONSTRAINT: `site.service.ts:12-25` `siteCodeExistsError` (409 `SiteCodeExists`, message AR "رمز الموقع «x» مستخدم من قبل لموقع آخر"), `:158,169`; `errors.ts:159` `SiteCodeExists`; `support.ts:97-110`. UI duplicate pre-check: `app/src/pages/admin/A02Sites.tsx:250-258` (client-side `sites.some(s => s.code.trim() === ...)`), `:270-271` server error mapped.
INPUT: `contracts/org.ts:355` `createSiteSchema.code`, `:383` `SiteRow.code`; `site.service.ts:36` COLUMNS, `:48,56` INSERT, `:77,84` UPDATE `SET code = $2`; A02 form `A02Sites.tsx:204,215,225,715-716` ("رمز الموقع" required, hint latin/digits/dot/dash/underscore; testid `a2-site-code` at `testids.ts:47`). **No site edit hook in UI** (only `useUpdateDepartment` is wired, `A02Sites.tsx:136`); `PUT /sites/{id}` (`site.controller.ts:76-77`) exists API-side only.
DISPLAY: `A02Sites.tsx:363` column "الرمز", `:509` detail card, `:710/737/783` pickers; `app/src/pages/admin/A11SiteProfiles.tsx:373` `{site.name_ar} ({site.code})`; `A13/grants.ts:153` hint; `app/src/pages/employee/E03ContractLinking.tsx:260` hint; `B04Profitability.tsx:196` `name_ar || code`; `name-resolvers.ts:115` `[row.id, row.code]`.
SEARCH/SORT: `A02Sites.tsx:93` client-side search over `[site.code, site.name_ar, site.name_en, site.geo_label]`; `site.service.ts:136` `ORDER BY code ASC, id ASC`.
IDENTITY/LOOKUP in app: `app/src/pages/admin/A20TravelMatrix.tsx:75` `siteIdByCode`, used at `:181-182` by `pairMention('CEM','SHD')`/`('GLD','AMCO')` (`:256,258`), comment `:174-179` says "SITE CODE (`SiteRow.code`, 'CEM'/'SHD', a short business code, never the live id)". `app/src/pwa/device.ts:22` `DEFAULT_SITE_ID = 'JPMC'` (see sec 6).
IMPORT-MATCH: none (device files carry serial/department string only; site resolved via device->site_id).
SEED-KEY: `packages/seed-data/src/core.ts:38-45` `SITES[].id = CEM/JPMC/GLD/GAS/TAD/AMCO/ATR/SHD`; `api/db/seed/p1/org.ts:151,189` INSERT; `p1/keys.ts:63` `siteId = seedId('site', code)` (53 callers across p1..p8 seeds). `api/db/seed/p5/walk.ts:186,254,272,319,391,873,938` `s.code = 'SHD'|'GAS'|'CEM'|$1`; `api/db/seed/p7/walk.ts:1141` `s.code = 'GAS'`; `p2/assignments.ts:129` `s.code AS site_code`; `p3/month.ts:275,789` `site.id -> site.code` for import-batch key (`attendance-2026-08:CEM`), throws if missing.
EXPORT/PRINT: none.

### 2.3 Test footprint
- Direct `INSERT INTO site (... code ...)`: 13 statements / 11 api files (`fixtures/p1/index.ts:280,427` (`ON CONFLICT (code) DO UPDATE` at `:429` depends on the UNIQUE index), `fixtures/p3/index.ts:139`, `gates/p3/*`, `gates/p7/billing-sheet*.spec.ts`, ...).
- Rough hits: api/test 28 files / 83; app/test 1 / 3; tools/e2e/actions 4 / 34 (`smoke.ts:176-195,364-375,883`, `a2.ts` createSite `{client, code, ...}` (`a2.ts:14`), `t7.ts:59-73` `siteCode` filter option match `node.getAttribute('value') === siteCode`).
- Fixture helpers: `seedOrgFixture({siteCode})` + `OrgFixture.siteCode`, `seedSiteGeoFixture` (`fixtures/p1/index.ts:411`).

### 2.4 Business-identifier evidence: **INTERNAL-ONLY** (confidence high; one wrinkle)
- No site code in any client file/requirements/PRD/meeting notes. Self-learning `docs/self-learning/JOURNEY.md:121` "`PH-001` (convention, no source code)". Golden-path training uses `GP-SITE-01` (invented, `docs/end-user-training/golden-path-wadi-nour/_notes/plan.md:15`).
- Wrinkle: the people say "CEM / JPMC / SHD" in the prototype/seed vocabulary and `docs/system-coach/README.md:44` queries by `s.code='JPMC'`; these are mnemonic *names*, same as `name_en` ("JPMC Shadeeh", `core.ts:39`).
- Devices: `core.ts:196`/attendance seed uses device serials `CEM-DEV-01` etc. (device serial, external; not the site code).

### 2.5 Hardcoded literals
- `app/src/pages/admin/A20TravelMatrix.tsx:256,258` `'CEM','SHD','GLD','AMCO'` : if a site is renamed/deleted the prose silently says «غير مقيَّمة» (written to degrade, but the sentence is still wrong content). **Hides bug**: a site created through the UI with a different code never matches.
- `app/src/pwa/device.ts:22` `DEFAULT_SITE_ID='JPMC'` is passed as a **site id** (`effectiveSiteId`, `device.ts:69-70`) into `GET /sync/*` where the server looks up `site.id` (`sync.service.ts:1360-1371` `loadSliceSite` -> 404 "site JPMC does not exist"). On any DB where site ids are ULIDs (all real DBs; seeds use `seedId`) an unprovisioned tablet gets 404. Latent; test `t10.spec.tsx` pins `site=JPMC` (`device.ts:17-19` comment).
- Seeds: `p5/walk.ts` `s.code='SHD'|'GAS'|'CEM'`; `p7/walk.ts:1141`; `tools/e2e/actions/smoke.ts:100,111,112,677,883`.
- `app/src/pages/admin/A15Devices.tsx:45,121-122` comments: earlier bug where prototype ids ('CEM','JPMC') filtered `d.site_id='CEM'` to nothing: precedent for confusing site code with site id.

### 2.6 Mutability
- UI: create only (no edit in A-2 for sites). API: `PUT /sites/{id}` (`org.site.update`) can change code. Break-if-changed: A20 prose, e2e smoke selectors, `p3/month.ts` import-batch keys (seed only). Nothing relational.

### 2.7 Proposed treatment: **DROP COLUMN** (or optional non-unique label) ; confidence medium (65%)
- Same as client. Plus remove literal-code usages: A20 prose should resolve pairs by id (config) or drop the examples; `DEFAULT_SITE_ID` should be removed (use null + force provisioning on T-11).
- Migration: `ALTER TABLE site DROP COLUMN code` (drops `site_code_key`); no backfill. If an optional label is kept, backfill = existing code.
- Call sites: `0101` (new migration), `site.service.ts:12-25,36,48,56,77,84,136,158,169`, `contracts/org.ts:355,383`, `errors.ts:159`, `A02Sites.tsx:65,93,204-257,270,363,509,710,715,737,783`, `A11SiteProfiles.tsx:373`, `A13/grants.ts:153`, `E03ContractLinking.tsx:260`, `B04Profitability.tsx:196`, `name-resolvers.ts:115`, `A20TravelMatrix.tsx:75,174-182,256,258`, `pwa/device.ts:22,70`, `testids.ts:47`, seeds listed above (esp. `p5/walk.ts`, `p7/walk.ts:1141`, `p3/month.ts:275,789`, `p2/assignments.ts:129`), fixtures + 13 test INSERTs (`ON CONFLICT (code)` at `fixtures/p1/index.ts:429` must change to `(id)`), e2e `a2.ts`, `t7.ts`, `smoke*.ts`.

### 2.8 GitNexus
- `findOverlapping*` n/a. `PgSiteService` not separately run; `siteProfileClone` etc. see sec 5. Treat site as LOW graph-risk / HIGH test-fixture blast radius.

---

## 3. department

### 3.1 Schema
- `0101_org.sql:135-149` `CREATE TABLE department (id, legal_entity_id, site_id, code TEXT NOT NULL (:139), name_ar, name_en, opened_on, closed_on, outside_base_contract, price_list_override_id, cost_centre, ...)`.
- `0101:152-156` `ALTER TABLE department ADD CONSTRAINT department_no_overlap EXCLUDE USING gist (site_id WITH =, code WITH =, daterange(opened_on, closed_on, '[)') WITH &&)`. `:158` `CREATE INDEX department_site ON department (site_id, opened_on DESC)`.
- RULINGS in comments:
  - `0101:18-21` "department is dated in place: opened_on/closed_on. A department that closes and comes back is a NEW row with the same code and a later opened_on, which is why the exclusion is on (site_id, code, period) and not a UNIQUE on (site_id, code). Cementra's التشدير/الشافطة/الغسيل are exactly this shape."
  - `0101:160-164` `COMMENT ON TABLE department`: "A DATED entity, not a lookup ... a department that reopens is a new row with the same code and a later opened_on. Rostering (phase 2) assigns patterns at department level and needs the department that was live on the day, not the one that is live now."
- `0102:207-209` adds `department_price_list_override_fk` (not code).
- Later migrations: none alter `department.code`. No view exposes it (0802 `:87,:462` joins `department d` for names only). `department_id` FK is used by 20+ tables (`roster_pattern.scope_department_id`, `employment_contract.department_id`, `attendance_record.department_id`, `accounting_period.department_id`, `client_roster_declaration.department_id` (0200:664), `daily_sheet.department_id`, ...).
- Spec: `phase-1 spec.md:31-34` ("PLAN: a department that closes and returns is a NEW dated row with the same code").

### 3.2 Non-test references
VERSION-KEY
- `kernel/org/support.ts:148-165` `findOverlappingDepartment({siteId, code, openedOn, closedOn})` queries `WHERE site_id=$1 AND code=$2 AND daterange && daterange` to turn the EXCLUDE violation into a friendly 409 (`:60-71` overlap error).
- `kernel/org/department.service.ts:23` doc ("the same (site_id, code), which is exactly what the department_no_overlap EXCLUDE ..."); `:64,72,89` INSERT + overlap finder; `:110,118,134` UPDATE `SET site_id=$2, code=$3` + overlap finder.
- `kernel/org/department.controller.ts:50` doc "the way a department REOPENS: same site_id and code, a later opened_on"; `kernel/org/index.ts:62,254`.
CONSTRAINT: EXCLUDE above; `DepartmentHasDependents` (`errors.ts:545`, `department.service.ts:292`) is id-based.
INPUT: `contracts/org.ts:401` `createDepartmentSchema.code`; `:417` `updateDepartmentSchema = create` (full body); `:440` `DepartmentRow.code`; `department.service.ts:41` COLUMNS; `A02Sites.tsx:279,288,298,835` (`dCode`, `<Input data-testid=a2-department-code>`; testid `testids.ts:50`); `:625-645` edit drawer sends `code: drawerDept.code` unchanged; `:916` shows "رمز القسم" **ReadOnly** after creation.
DISPLAY: `A02Sites.tsx:388` column "الرمز"; `A13/grants.ts:161` hint `${d.code} · ${site.name_ar}`; `E03ContractLinking.tsx:266` hint `department.code`; `name-resolvers.ts:123` `[row.id, row.code]`; `R02Cycles.tsx:676` `d.code` next to `d.name` (pattern-conflict dept list).
SEARCH/SORT: `department.service.ts:187` `ORDER BY code ASC, opened_on ASC, id ASC`; no text search.
IMPORT-MATCH: **by NAME, not code**: `operations/attendance/queues/rechecks/department-string-mismatch.ts:33` compares `dept.name_ar` to the FILO `raw_department` string; `operations/attendance/resolution.service.ts:105-109,146,161` reads `foreign_evidence.department`. External dept code is stored as evidence only: `ingestion/filo-xls.parser.ts:175,235` (`department_code: deptCode`), `ingestion/biotime-export.parser.ts:74-80,372-378` (`department`, `department_id` parsed from `Department: <name>[<id>]`), `ingestion/import-template-reader.ts:500,613-615` (`'Department Code' -> department_code`, evidence), `packages/contracts/src/attendance/import-templates.ts:45,64` (`department_code` target field, label "رمز القسم — بيانات مرجعية فقط"), `contracts/attendance/punch.ts:394`.
SEED-KEY: `api/db/seed/p1/org.ts:20-24,66-69` **derived codes** `departmentCode(site, i) = ${site}-D${nn}` ("the codes are DERIVED here (CEM-D01) rather than typed, which is what keeps them stable across a re-seed"), `:85-101` extras `CEM-PACK/CEM-SUCT/CEM-SHRD/CEM-WASH`, `:189-214` INSERTs, `:81` `departmentIdFor(site, name)`; `p1/keys.ts:65-66` `departmentId = seedId('department', `${site}:${code}`)`; callers: `departmentId(` 12, `departmentIdFor(` 32, `departmentCode(` 14 (`p2/{assignments,calendar,declarations,patterns}.ts`, `p3/estate.ts:419`, `p1/{persons,witness-persons}.ts`). Codes also feed other seed ids: `p2/calendar.ts:300-301` `authoredPatternId('CEM', departmentCode(...), ...)`; `p5/walk.ts:73-83,184-215,501-503,571-572,619,627-632,647,854` `walkAccountingPeriodId('CEM-D03', ...)`, `departmentIdByCode('GAS','GAS-D02')`; `p7/walk.ts:1141`; `p8/close-period.ts:11` `d.code = 'TAD-D03'`.
EXPORT/PRINT: none. Daily-sheet print uses names.

### 3.3 Test footprint
- Direct `INSERT INTO department (... code ...)`: 24 statements / 20 api files (`fixtures/p1/index.ts:297,1783`, `fixtures/p2/index.ts:1302`, `perf/seed-payroll.ts:171`, many gates).
- Rough hits: api/test 24 files / 43; app/test 3 / 16; packages/contracts tests 1 / 4; tools/e2e/actions 2 / 61 (`smoke.ts:100,111-112,185,677`, `smoke-approval-routing.ts:97,107-124,195,247,356-366,487,545`: `CEM-D02/CEM-D03/QP8-C2-NC-DEPT`; `smoke-admin-roster.ts:35` `ORDER BY code`).
- Fixture helpers: `seedOrgFixture` (creates `التعبئة` open + `الغسيل` closed with same-code reopen at `fixtures/p1/index.ts:293-301`, comment `:295` "rows with one code would have to be consecutive, and these two overlap on purpose"); e2e `a2.ts:52 createDepartment({site, code, ...})`.

### 3.4 Business-identifier evidence: **INTERNAL-ONLY** for `department.code`; the device vendor's department code is a real EXTERNAL identifier but a different thing. Confidence high.
- Real external codes: `verification-scripts/08-filo/filo_20260815.py:92-99` `EXP_DEPARTMENTS = {"122": "Contractors - TOPKEY - ITI - Boiler & Aux", "125": "ITI Contractors - MH Maintenance", "127": "Contractors - Tejwal Housekeeping", "130": ..., "133": "Contractors - Gas - TEJ", "147": "BMD-HESSB Running Maintenance"}` (header at `:66-67` "Department Code"); `docs/phases/phase-3-attendance/spec.md:248` documents the column; BioTime export `docs/files-sent-from-them/Transaction_July_2026.xlsx` "Department: قسم الميكانيك[1]". These are client-system codes, stored only as `punch_event.foreign_evidence`.
- `department.code` values `CEM-D02` etc. exist only in seed/training/e2e (derived, `p1/org.ts:20-24`); `docs/end-user-training/client-demo/REHEARSAL.md:80` lists "رمز القسم واسمه العربي" among fields to scrub when re-checking the live environment. `docs/self-learning/JOURNEY.md:132` "الفوسفات (convention, the source lists one department for all; chosen as the single code)".
- `docs/handoffs/2026-09-20-human-names-inventory.md:422` open question "Should business codes such as pattern codes, package codes, and contract codes remain visible as secondary hints beside names?" (not answered in the repo).

### 3.5 Hardcoded literals
- Seeds: `CEM-D0x`, `GAS-D02`, `TAD-D03`, `CEM-PACK`, `CEM-SUCT` (see 3.2). Tests/e2e: `CEM-D02`, `CEM-D03`, `TAD-D03`, `QP8-C2-NC-DEPT`.
- `api/src`: none. Risk: seeds derive code from the *array position* in `seed-data` `SITES[].departments` (`departmentIdFor` throws if name not found, `p1/org.ts:72-81`): reordering seed-data silently remaps department ids ("CEM-D02" becomes another department). Existing fragility, not a prod bug.

### 3.6 Mutability
- UI: create (A-2) and read-only afterwards; API `PUT /departments/{id}` (`org.department.update`) accepts a new code (EXCLUDE re-checked via `findOverlappingDepartment`). Reopen = POST with the same code + later `opened_on` (UI `A02Sites.tsx:835` "new department"; comment `:36-41` rows keyed on `id` "rather than folded together by their code").
- If code changes: reopen-detection (EXCLUDE) stops linking old/new rows (a "reopened" dept stops conflicting with its previous period; two rows may legitimately overlap, which is allowed only if the EXCLUDE is dropped). Nothing else breaks (all joins by id).

### 3.7 Proposed treatment: **REPLACE WITH SERIES/GROUP ID** (`department_series_id` or `department_group_id`, explicit; EXCLUDE becomes `(department_series_id, daterange)`), then DROP `code` (or keep as optional display label) ; confidence medium-high (70%)
- Reopen = new row sharing the `series_id` of the previous incarnation (explicit "reopen" action picks the series; a brand-new department mints a new series). Needs UI: today "same code" implicitly means reopen (A-2 `:835`); new design must ask "Reopen existing department X?".
- Migration: add `department_series_id TEXT NOT NULL`; backfill = one series per `(site_id, code)` group (`UPDATE department SET department_series_id = first_value(id) OVER (PARTITION BY site_id, code ORDER BY opened_on)` or seedId); add `EXCLUDE (department_series_id WITH =, daterange(opened_on, closed_on,'[)') WITH &&)`; drop old EXCLUDE; drop `code`. Dev data: 35 depts, zero repeated (site,code) -> 35 series.
- Data-integrity caveat: departments with the same *name* but different codes within a site may be the real "reopened" (human) case; backfill by code preserves current behaviour exactly.
- Call sites to change: `0101` (new migration); `support.ts:148-165` `findOverlappingDepartment` (key becomes series_id); `department.service.ts:23,41,64-72,89,110-118,134,187`; `department.controller.ts:50`; `kernel/org/index.ts:62,254`; `contracts/org.ts:401,417,440`; A02 `:279-298,388,633,835,916`; `A13/grants.ts:161`; `E03ContractLinking.tsx:266`; `name-resolvers.ts:123`; `R02Cycles.tsx:676`; `testids.ts:50`; seeds (`p1/org.ts` whole derived-code scheme, `p1/keys.ts:65-66` keep seed key string, `p5/walk.ts`, `p7/walk.ts:1141`, `p8/close-period.ts:11`, `p2/calendar.ts:300-301`); fixtures + 24 test INSERTs; e2e `a2.ts`, `smoke.ts`, `smoke-approval-routing.ts`, `smoke-admin-roster.ts:35`.
- Do NOT touch the device-file external dept code (`department_code` evidence field): keep as EXTERNAL IDENTIFIER / evidence.

### 3.8 GitNexus
- `findOverlappingDepartment`: risk LOW, 6 impacted, direct 2 (create/update in `department.service.ts`), 0 processes.
- `departmentId` (`api/db/seed/p1/keys.ts`): risk MEDIUM, 43 impacted, direct 5 (222 same-named symbols; disambiguated by file).
- `PgDepartmentService` (graph augment): called by `createDepartmentService`.

---

## 4. commercial_contract

### 4.1 Schema
- `0101_org.sql:51-73` `CREATE TABLE commercial_contract (id, legal_entity_id, client_id, code TEXT NOT NULL (:55), valid_from, valid_to, price_list_id, invoice_template_id, holiday_recognition_policy_id, special_month_billing_face, billable_default, client_approval_enabled, supersedes_commercial_contract_id TEXT REFERENCES commercial_contract(id) (:67), quotation_id, correction_policy, status, ...)`. NOTE: **no unique on code alone**; `code` is only unique inside a live period.
- `0101:77-83` `-- Two versions of the same contract code may not both be live on one day: that is what makes "the contract as of D" a single row and A-1's timeline a chain rather than a set.` `ALTER TABLE commercial_contract ADD CONSTRAINT commercial_contract_no_overlap EXCLUDE USING gist (client_id WITH =, code WITH =, daterange(valid_from, valid_to, '[)') WITH &&)`.
- `0101:85-86` `commercial_contract_client (client_id, valid_from DESC)`, `commercial_contract_supersedes (supersedes_commercial_contract_id) WHERE NOT NULL`.
- Header ruling `0101:11-14`: "commercial_contract is versioned by SUCCESSOR ROWS. A renewal or an effective-dated change closes the current row and opens another with the same code, linked by supersedes_commercial_contract_id. A-1's version timeline is a walk down that chain. Rows are never edited in place once valid_from has passed".
- `0101:99-102` `COMMENT ON COLUMN commercial_contract.supersedes_commercial_contract_id`: "The predecessor this row replaced. A renewal or an effective-dated change is a NEW ROW, never an edit: the July invoice must still be explicable by the contract version that was live in July."
- Later migrations touching the table (none touch `code`): `0102:203-205` price_list FK; `0105_iam_completion.sql:43` (`external_reverify_days`); `0200_rostering.sql:657` (`special_period_billing_face`); `0701_billing_contract_parameters.sql:24,51`; `0704_invoices_templates_credit_notes.sql:339,351`; `0705_corrections.sql:35,43` (drops/recreates a constraint on `correction_policy`); `1137_cross_phase_approval_seams.sql:11`.
- Referencing tables (all by id): `work_package.commercial_contract_id` (0101:171+), `price_list.commercial_contract_id`, `invoice_template.commercial_contract_id`, `client_roster_declaration.commercial_contract_id` (0200:663), `client_holiday_recognition.commercial_contract_id`, `billing_*`, `employment_contract` linkage, `external_user_link`.
- The explicit version link is ALREADY used by money: `api/src/money/billing/pricing/contract-chain.ts:6-40` recursive CTE on `supersedes_commercial_contract_id` only (no code).

### 4.2 Non-test references
VERSION-KEY (the core issue)
- `api/src/kernel/org/commercial-contract.service.ts:302-311` `versions(id)`: `WHERE client_id=$1 AND code=$2 ORDER BY valid_from` (A-1 timeline); `:317-330` `versionsPage` `c.client_id=$1 AND c.code=$2`; successor INSERT copies `predecessor.code` `:204,216,243`; overlap precheck `:243-246` with `predecessor.code`.
- `kernel/org/support.ts:181-200` `findOverlappingContract({clientId, code, validFrom, validTo, excludeId})` (EXCLUDE mirror).
- `api/src/money/billing/corrections/detector.ts:392-408` `CONTRACT_LINEAGE_CTE`: `successor.supersedes_commercial_contract_id = predecessor.id AND successor.client_id = predecessor.client_id AND successor.code = predecessor.code` (R-42): **code equality is an extra join condition on top of the supersedes link**; a code edit mid-chain would silently end the lineage and change which correction policy applies.
- `app/src/pages/admin/A08Holidays.tsx:316-325` groups contracts into "chains" by `${contract.client_id}|${contract.code}` (comment: "a change is a new version row with the same (client_id, code), linked by supersedes"); `:1009` shows `<Code>{contract.code}</Code>`.
- Docs-in-code: `kernel/org/index.ts:52,191,215,335,364`; `contracts/org.ts:12,16,234-235,292`; `app/src/api/org.ts:219-220,424-425` ("GET /clients/{id}/commercial-contracts, the WHOLE chain of every code the client has, ordered by (code, valid_from)"); `A01Clients.tsx:51,59-62` ("a second code would be a second contract, and this screen keys everything on the chain").
CONSTRAINT: `commercial_contract_no_overlap` -> `withOverlapMapped('commercial_contract', ...)` (`support.ts:60-71`, `ValidationFailed`/409 `DatedRowStarted`-style overlap).
INPUT
- `contracts/org.ts:205` `createCommercialContractSchema.code`; `:234-235` successor schema deliberately omits `client_id` and `code` ("a successor is the same contract under the same code"); `:282` `CommercialContractRow.code`, `:292` "null on the first version of a code".
- `commercial-contract.service.ts:43,77,86,105,125,132,150` INSERT/UPDATE (`UPDATE ... SET code = $2` allowed only while `valid_from` is in the future: guard `:340-356` `DatedRowStarted`).
- A-1: `A01Clients.tsx:375,462,480` create form `createCode`, `:1028-1029` field "رقم العقد" required, placeholder `CNT-2026-052`, testid `a1-contract-code` (`testids.ts:68`); `:152-158` error text "رقم العقد مطلوب - حروف لاتينية ..."; `:514` edit keeps `code: current.code`; `:322` `codeOfContract` map; `:752` Stat "رقم العقد"; `:1049,1076` modal `refId`.
DISPLAY (contract has NO name column: the code is its only human label)
- Pickers/labels showing only `contract.code`: `app/src/pages/billing/B01BillingLines.tsx:357`, `B02InvoiceBuilder.tsx:77-102,312,424` ("يُستخدم القالب المرتبط بالعقد <Code>"), `B03NonLabor.tsx:261`, `B04Profitability.tsx:164`, `B05BillingSheet.tsx:238,322`, `B07Quotations.tsx:272`, `app/src/pages/roster/R09ClientDeclaration.tsx:338,496`, `app/src/pages/admin/A04PriceLists.tsx:496,600,740,773`, `A03WorkPackages.tsx:283,588,609`, `A08Holidays.tsx:1009`, `E03ContractLinking.tsx:275,279`. Human-names inventory `docs/handoffs/2026-09-20-human-names-inventory.md:47` "Contract has no name_ar; use client name plus code".
- API: `kernel/org/work-package.service.ts:30` `cc.code AS commercial_contract_code` (display join), `:128` search `cc.code ILIKE`; `kernel/identity/work-package-options.ts:19` same; `kernel/identity/contract.repository.ts:84,190,247,276,322` `cc.code AS work_package_commercial_contract_name` (+GROUP BY); `packages/contracts/src/identity.ts:199` `commercial_contract_code`, `org.ts:507`.
- Notifications: `kernel/iam/external.service.ts:907` SELECT `cc.code`, `:938` suspension reason `انتهاء العقد التجاري ${contract.code}`, `:947` audit `after.commercial_contract_code`, `:967` notification body (persisted text; it embeds the number).
- Billing: `money/billing/quotations/service.ts:545-548,661` selects `c.code`, `priceListCode: source?.code ?? contract.price_list_code ?? contract.code` (falls back to the contract code as a price-list code; coupling to price_list.code).
SEARCH/SORT: `commercial-contract.service.ts:288` `ORDER BY code ASC, valid_from ASC, id ASC`; `work-package.service.ts:128`.
EXPORT/PRINT: invoices do NOT use it (invoice number is `document_number_sequence`, `0704:1-10,134-136`). B-02 template preview shows it in prose only.
SEED-KEY: `packages/seed-data/src/core.ts:67-73` `CLIENTS[].contractNo = 'CNT-2026-011'... 'CNT-2026-045'`; `api/db/seed/p1/org.ts:125` INSERT; `p1/keys.ts:62` `commercialContractId = seedId('commercial_contract', contractNo)` (11 callers); `employees.ts:87,107` `CNT-${jobNo}-1` are *employment* contract ids (different entity).
IMPORT-MATCH: none (no Excel/CSV maps to contract code).

### 4.3 Test footprint
- Direct `INSERT INTO commercial_contract (... code ...)`: 8 statements / 8 api files (`fixtures/p1/index.ts:261`, `gates/p7/billing-sheet.spec.ts`, `commercial-contracts-root-list.spec.ts`, ...).
- Rough hits: api/test 9 files / 11 (many more through `seedOrgFixture`); app/test 4 / 33 (e.g. `app/test/pages/a08.spec.tsx` groups chains by code); tools/e2e/actions 5 / 42 (`a1.ts:55,79` createCommercialContract/Successor `{clientCode, code}`, `a3.ts:7-8,25-66` picks option by `hasText: commercialContractCode`, `smoke.ts:129-175,251,333`, `smoke-approval-routing.ts:226,230`).
- Fixtures: `seedOrgFixture({contractCode})`.

### 4.4 Business-identifier evidence: **UNCLEAR, leaning BUSINESS-IDENTIFIER (contract number)** ; confidence medium
- For: UI label is literally "رقم العقد" (contract number) (`A01Clients.tsx:752,1028`), placeholder `CNT-2026-052` (`:1029`), prototype contractNo values `CNT-2026-011` (`core.ts:67-73`), `docs/system-coach/knowledge/D1/client-navigation.md:12,20` ("لا يوجد حقل اسم مستقل؛ يُعرض «رقم العقد» تحت اسم العميل"), and the contract has no name field so the number is the only way to tell contracts apart in 12+ pickers (see DISPLAY). work_package already carries a *separate* client `po_number` (`0101:171-190`; client xlsx has `mhd p.o :om106252`, Shutdown file), so contract numbers are plausibly a thing the company writes on invoices/quotes.
- Against: no client file, requirement, PRD line or meeting note mentions a contract number; real inputs for training had to invent one (`docs/system-coach/...` uses seed `CNT-2025-204`). `CNT-` values are prototype inventions.
- Recommendation: treat as a BUSINESS identifier **optional+editable** `contract_number` (not the version key), keep displaying it; ask owner whether real contract numbers exist (open question).

### 4.5 Hardcoded literals
- `api` runtime: none. Tests/e2e: `'QA-R03-SMOKE-A1-CC'`, `'C2-SMOKE-CONTRACT'` (`smoke-approval-routing.ts:226,230`), `commercial_contract WHERE code='${contractCode}'` x6 in `smoke.ts`. These count rows by code (they assume code=chain).

### 4.6 Mutability
- UI: code set at creation only (`A01Clients.tsx:480`); successor cannot alter it (schema omits it). API `PUT /commercial-contracts/{id}` (`org.commercial_contract.update`) can change `code` while `valid_from` > today.
- If changed on a not-yet-started *successor* row, it detaches from its predecessor under: `versions()` (code query), A-8 grouping, `detector.ts:406` lineage CTE (correction policy resolution), EXCLUDE (could then overlap the predecessor). Supersedes link remains, so billing's contract-chain (`contract-chain.ts`) still works: inconsistent behaviour between code-keyed and link-keyed readers = exactly the "same code = same thing" hazard.

### 4.7 Proposed treatment: **REPLACE WITH SERIES/GROUP ID (version link) + KEEP code as optional BUSINESS "contract_number"** ; confidence medium-high (70%) on the series part, medium (55%) on keeping the number
- Add `commercial_contract_series_id TEXT NOT NULL` (first version: its own id; successors inherit; renewals/successor endpoint set it from predecessor). EXCLUDE becomes `(commercial_contract_series_id WITH =, daterange(valid_from,valid_to,'[)') WITH &&)` (client_id is implied by the series, but add a CHECK/trigger that all rows of a series share `client_id`). Replace `versions()/versionsPage`, A-8 `contractChains`, detector CTE, `findOverlappingContract` with series id. Optionally keep `supersedes_commercial_contract_id` (still useful as ordered predecessor pointer; or derive order from `valid_from`).
- `code` -> rename `contract_number` (nullable, editable, NOT part of any constraint; maybe UNIQUE per client non-partial if the owner says numbers are unique). If the owner says no real numbers exist: DROP and show `client name + valid_from` as label (needs a derived label helper used by 12+ pickers).
- Migration: `ADD COLUMN commercial_contract_series_id`; backfill = walk `supersedes_commercial_contract_id` roots (rows with NULL predecessor: series = own id; others inherit) and **verify** it equals grouping by `(client_id, code)`; where a `(client_id, code)` group has rows NOT linked by supersedes (possible via plain POST with the same code after a gap; the EXCLUDE only forbids overlap), decide by owner: merge into one series (matches current behaviour of timeline/A-8/detector? detector requires link AND code, A-1/A-8 require code only) or split. Report query first: `SELECT client_id, code, count(*), count(supersedes_commercial_contract_id) FROM commercial_contract GROUP BY 1,2 HAVING count(*)>count(supersedes_commercial_contract_id)+1` (dev: 0 rows). Then add constraint, drop old EXCLUDE. Keep `price_list` lineage in step (see sec 7).
- Call sites to change: `0101` (new migration), `commercial-contract.service.ts:43,77-105,125-150,204-246,288,302-330` , `support.ts:181-200`, `detector.ts:392-408`, `A08Holidays.tsx:316-325`, `contracts/org.ts:205,234-235,282,292`, `app/src/api/org.ts:219-220,424-425`, `A01Clients.tsx:51-62,152-158,322,375,462,480,514,752,1028-1029`, `kernel/iam/external.service.ts:907,938,947,967`, `work-package.service.ts:30,128`, `work-package-options.ts:19`, `contract.repository.ts:84,190,247,276,322`, `identity.ts:199`, `quotations/service.ts:545-548,661`, pickers (B01 `:357`, B02 `:77-102,312,424`, B03 `:261`, B04 `:164`, B05 `:238,322`, B07 `:272`, R09 `:338,496`, A04 `:496,600,740,773`, A03 `:283,588,609`, E03 `:275,279`), `testids.ts:68`, seeds `p1/org.ts:125`, `p1/keys.ts:62`, `p1/price-lists.ts`, `p7/*`, 8 test INSERTs + `seedOrgFixture`, e2e `a1.ts`, `a3.ts`, `smoke.ts`, `smoke-approval-routing.ts`.

### 4.8 GitNexus
- `findOverlappingContract` (`support.ts`): risk LOW, 9 impacted, direct 3, 0 processes.
- `PgCommercialContractService`: risk LOW, 22 impacted, direct 2.
- `contractVersionInForce` (`detector.ts`): risk LOW, 8 impacted, direct 2, modules Corrections + Allowances.
- SQL-embedded readers (A-8, `CONTRACT_LINEAGE_CTE`, quotation SELECTs) are not edges in the graph; do not rely on LOW.

---

## 5. site_profile

### 5.1 Schema
- `0006_rules.sql:210-219` `CREATE TABLE site_profile (id, legal_entity_id, code TEXT NOT NULL UNIQUE (:213), name_ar, description, rule_set_id TEXT NOT NULL REFERENCES rule_set(id), cloned_from_id TEXT REFERENCES site_profile(id), created_at)`; unique constraint `site_profile_code_key`.
- `0006:221-225` `COMMENT ON TABLE site_profile`: "Guardrail 4. A profile IS a rule_set of kind = site_profile whose rules target the placeholder site $PROFILE. clone() copies the set; apply(profile, site) ... copies its rules into the successor draft with the real site..." (no ruling on `code`). `site.profile_id REFERENCES site_profile(id)` (`0101:114`). No later migrations alter it. No views.

### 5.2 Non-test references
IDENTITY/LOOKUP: `api/src/kernel/rules/site-profile.controller.ts:41` `SELECT sp.id, sp.code, sp.name_ar, ...` with `orderBy ['code ASC','id ASC']` `:44`; `:73-83` clone endpoint `SELECT id, code, rule_set_id FROM site_profile WHERE id = $1` (by id).
CODE GENERATION: `site-profile.clone.ts:62-66,86,120-123,141` `cloneCodeFor(source.code) = `${sourceCode}-${ulid().slice(-6)}`` ("MAINT-3F2A19"); comment: "The browser cannot propose one ... a collision is the one thing the site_profile.code UNIQUE index will refuse". `contracts/rules/queries.ts:78-91` `siteProfileCloneSchema` has no code ("the code, the rule-set id, the provenance are the server's").
DISPLAY: `app/src/pages/admin/A11SiteProfiles.tsx:253,255` `data-row-key={p.code} refId={p.code}`; `:100` (rule *template* code, different entity); `A02Sites.tsx:737,783` profile picker `{p.name_ar} - {p.code}`; `app/src/api/site-profiles.ts:16` type. `A09RuleSets.tsx` n/a.
SEED-KEY: `api/db/seed/site-profiles.ts:41-70,148-151,158-159,187-188,200-214`: codes `PHOSPHATE, MAINT, GOLDEN, SHUTDOWN, CHECKOUT`; `seedId('site_profile', profile.code)`, `seedId('rule', `${code}:${kind}`)`, `seedId('rule_set', `site_profile:${code}`)`; `api/db/seed/rule-parameters.ts:34,108-139` `ProfileFlavor` type switches parameter values by flavor (seed-time only); `p1/org.ts:57-61` `PROFILE_BY_SITE = {JPMC:'PHOSPHATE', GLD:'GOLDEN', SHD:'SHUTDOWN'}`; `p1/keys.ts:66` `siteProfileId(code)`; `packages/seed-data/src/core.ts:43` `billingProfileCode: 'CHECKOUT'`.
APPLY: `site-profile.apply.ts:38,72-105` rule targeting uses the `$PROFILE` TOKEN and then the real **siteId** (`value: siteId`, `:75`); no code involved.
No export/import/portal/notification uses.

### 5.3 Test footprint
- Direct `INSERT INTO site_profile (... code ...)`: 2 statements / 2 api files (`api/test/gates/p1/site-profile-clone-apply.spec.ts`...). Rough hits: api/test 10 files / 39; app/test 3 / 7; tools/e2e 1 / 1. Specs assert `'PHOSPHATE'|'MAINT'` and clone code pattern `-xxxxxx`.

### 5.4 Business-identifier evidence: **INTERNAL-ONLY** (catalogue key); confidence high
- Profile names ("الفوسفات", ...) are Tajwal's own template names (`site-profiles.ts:48-70` descriptions reference requirements.md §9.1). Nothing external. Clones are system-generated codes (`MAINT-3F2A19`), proving the operators never type it.

### 5.5 Hardcoded literals
- Seeds only (`PHOSPHATE`/`MAINT`/`GOLDEN`/`SHUTDOWN`/`CHECKOUT`, `PROFILE_BY_SITE`). `api/src` has no `profile.code === ...` dispatch (scanned). No bug.

### 5.6 Mutability
- No update endpoint at all; code assigned at seed or at clone; immutable de facto.

### 5.7 Proposed treatment: **DROP COLUMN** (or KEEP SYSTEM CONSTANT for the 5 seeded templates as a `seed_key`/template key if seed idempotency wants it) ; confidence medium-high (70%)
- Replace display with `name_ar`; clone needs no code (remove `cloneCodeFor`). Seeds: keep a seed-only key (JS constant) to derive `seedId`s; `rule-parameters.ts` flavor switch stays a TS enum, not DB.
- Migration: `ALTER TABLE site_profile DROP COLUMN code` (drops `site_profile_code_key`); no backfill; `0006` is an old applied migration, so a NEW migration, never edit.
- Call sites: `site-profile.controller.ts:26,41,44,73-83`, `site-profile.clone.ts:29,40,48,62-66,86,120-123,141`, `A11SiteProfiles.tsx:253,255`, `A02Sites.tsx:737,783`, `app/src/api/site-profiles.ts:16`, `api/db/seed/site-profiles.ts:148-151,158-159,187-188,200-214`, tests (2 INSERTs, clone-code assertions), e2e `a11.ts` (profile picked by label), `smoke.ts:367-375`.

### 5.8 GitNexus
- `siteProfileClone`: risk LOW, 1 impacted, direct 1 (controller).

---

## 6. Cross-cutting: references that reference these codes elsewhere

- **work_package**: no `code` column (`0101:171-190`); identified by `po_number` (client's PO, real external identifier: Shutdown xlsx `mhd p.o :om106252`), `name`, plus FK to contract. Seed key `workPackageId(code)` is seed-only (`p1/keys.ts:68`, 4 callers). Display depends on `commercial_contract_code` joins (see 4.2). KEEP `po_number`.
- **price_list.code** (not in my entity list but coupled to contract versioning): same "same code = same version group" pattern, `0101`/`0102`; `money/billing/pricing/rate-resolver.ts:165,191-195,263-282`, `money/billing/run/service.ts:2521,2556,2566`, `quotations/service.ts:493-514,661`, `kernel/org/price-list.service.ts:381-386,456-459,505-562` ("a clone normally keeps the code it came from; (code, valid_from) is what tells two versions apart", `contracts/org.ts:537-539`). Must be migrated in the same wave as `commercial_contract_series_id` (price lists belong to a contract version; `priceListOwnerInContractChainSql` already follows supersedes).
- **Invoices**: number from `document_number_sequence`, no client/contract code (`0704:1-10`).
- **Roster declarations**: `client_roster_declaration` keys by `commercial_contract_id, department_id, period, declared_shift_code` (`0200:664-687`); `declared_shift_code` is the *client's own D/N/OFF shift code* (a real external code, not in scope) and is the only "code" there. Department/contract by id.
- **Portal / client approval**: no code usage in `api/src/surfaces/portals/*` or `app/src/pages/portal/*`.
- **Imports**: attendance device files carry an EXTERNAL department code/id as evidence only (`filo-xls.parser.ts:175,235`; `biotime-export.parser.ts:74-80,372-378`; `import-template-reader.ts:500,613`; contracts `import-templates.ts:45,64`); matching is by department NAME (`department-string-mismatch.ts:33`). Timesheet/opening-balance/migration tools match by ids/job numbers (`opening-balance.service.ts:570`). No importer maps client/site/department/contract codes.
- **Audit / notifications**: audit before/after JSON has `code` for these entities (no UI label map). Contract-expiry notification persists the code in free text (`external.service.ts:938,967`).
- **Hard-coded code literals in app/src** (summary): `A20TravelMatrix.tsx:256,258`; `pwa/device.ts:22`. In api/src: none. In seeds/tests: many (see sections).
- **Rule engine**: rule targeting `attr: 'site'` uses site **id** (`site-profile.apply.ts:75`; `targeting/compiler.ts:53`). Good: no code in rules.
- **Docs that quote the codes** (will need an edit): `docs/system-operational-map/DEPENDENCIES.md:127,133,134`, `SCREEN-INVENTORY.md:150,168`, `docs/operations-guide/**`, `docs/end-user-training/**`, `docs/system-coach/**` (e.g. `client-navigation.md:12,20`, `README.md:44` queries `s.code='JPMC'`), `docs/self-learning/JOURNEY.md:61,121,132`, `docs/phases/phase-1-org-identity-access/spec.md:10-34,321-324,372`, `docs/handoffs/2026-09-20-human-names-inventory.md:47,422`.

## 7. Suggested sequencing and risks (for the refactor plan)
1. commercial_contract + price_list series ids first (only real behavioural risk: backfill grouping vs. unlinked same-code rows; report query in 4.7).
2. department series id (needs a "reopen" UX decision).
3. client / site / site_profile code drop (mechanical; biggest cost is ~70 test INSERTs, `seedOrgFixture` (316 importers), e2e actions that select by code, and seed derived keys). Decide first whether to keep an optional human label.
4. Fix the two literal bugs independent of the schema: `DEFAULT_SITE_ID='JPMC'` and A20 prose.
5. Owner questions: (a) do real contract numbers exist (keep `contract_number`)? (b) is a short client/site label wanted in pickers? (c) what does "reopen department" look like in A-2?
6. Never edit applied migrations (re-clone rule: memory "edited migration skips whole suite"); add a new numbered migration; re-clone the lane DB templates after.
