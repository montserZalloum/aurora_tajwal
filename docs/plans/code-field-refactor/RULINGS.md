# Code-field refactor — FINAL rulings (10 Oct 2026)

Status: draft R1–R12 refuted by six adversarial agents (verdicts folded in below), owner answered Q1–Q4 on 10 Oct 2026.
Evidence: `inv/{A-org,B-money,C-roster,D-people,E-system-and-sweep}.md` in this folder (file:line everywhere).
These rulings are BINDING for every lane. A lane that finds evidence against a ruling STOPS that part and reports it;
it never silently deviates.

## Owner spec (verbatim intent)
Remove `code` fields that serve no genuine business purpose (UI, API, DB, validation, logic). Stable ids for
relationships. Explicit version-group (series) relationships for versioned entities. KEEP semantic business
identifiers, constants/enums, external identifiers (SWIFT, ISO). Never replace a meaningful business identifier with
an arbitrary DB id. Preserve functionality and data integrity. Fix existing issues caused by hardcoded codes.
New migrations with safe data handling. Regression tests for every affected workflow. Identical financial results
for equivalent inputs. No unnecessary changes outside scope.

## Owner answers (10 Oct 2026)
- Q1 commercial contract number: KEEP as optional «رقم العقد» (no constraint, no linking role, editable).
- Q2 non-labour item number: DROP (versions linked by a series id; items shown by `description_ar`).
- Q3 ordinary reason codes: DROP the user-typed code (reserved reasons get a hidden `system_key`; timesheet
  import matches the reason column by Arabic name, accepting a legacy code only while the column exists — i.e.
  until the drop migration in the same lane, so in practice: by name).
- Q4 readiness tags: A-16 can MARK a tag as the medical / safety / equipment readiness tag; nothing is seeded.

## Mechanics that apply to every lane
- New numbered migrations only, in the lane's assigned range; never edit an applied migration.
- A column is dropped in the LAST migration of its lane, after every reader (api, app, contracts, seeds, fixtures,
  specs, `tools/e2e/actions`) is gone. Migrations that rewrite data first REPORT (RAISE) on any row they cannot
  map unambiguously; they never guess.
- Seeds keep their code strings as SEED-LOCAL constants so `seedId(ns, key)` ids never move (seed-idempotent
  gate). Seeds never read a dropped code back from the DB (p2/p3/p5/p7/p8 walks that do `WHERE code = …` switch to
  seedId keys).
- Duplicate guard replacing a dropped UNIQUE code: `UNIQUE (<scope>, lower(btrim(name_ar))) WHERE <live>`; scope =
  legal_entity_id where the table has one (job_title), site/department scope where the old code index had it
  (shift_type: a site-scoped name may not duplicate a catalogue (site NULL) name either), global otherwise.
  A collision (create OR un-archive) returns a handled 409 with an Arabic message naming the name; no raw 23505.
- Display: everywhere a code chip/hint was shown, show `name_ar` (plus period/window where the screen needs to
  disambiguate). No raw ids on screen.
- Contracts (Zod), api, app, seeds, fixtures, specs and `tools/e2e/actions` change in the same lane.

## KEEP (with justification)
| Field | Why |
|---|---|
| roster_pattern.code | Business vocabulary (client Excel "Type": A1, MHD1, KK, M); PD-628 "regeneration identity stays code + period type + start date"; PD-84; BR-14 identity index 0202 unchanged. NOT in scope beyond the `usePatternNames` fix. |
| cycle_definition.code | The label of every cycle-backed assignment (cycle-cache.ts:102 copies it); owner types client vocabulary into it (A1, B1, MOON). Unchanged. |
| grade.code | The grade letter IS the label (name_ar nullable), UNIQUE(job_title_id, code). |
| nationality.code | ISO-3166 alpha-3 external standard; report builder `nationality_code`. A-6 keeps «الرمز» for this kind only. |
| client_roster_declaration.declared_shift_code | Client's own vocabulary (D/N/OFF, 12X2), natural key of the import. |
| legal_entity, role, permission, rule_template codes | Semantic system constants, no user form. legal_entity code→id resolver plumbing (≈108 reads, 29/58 active rules with `legal_entity='TAJWAL'` under version_hash) is OUT OF SCOPE — reported as follow-up. |
| commercial_contract number | Owner Q1: kept as optional «رقم العقد» (see R2). |
| device work codes, document numbers, PO numbers, voucher numbers, enums, error codes, report/semantic keys | External / system identifiers. |
| bank.swift | External identifier. |

## R1 price_list — series, drop code  (lane L5, with R2)
- Add `price_list.series_id TEXT NOT NULL` (new table `price_list_series(id, legal_entity_id,
  owner_commercial_contract_id, created_at)` or a plain id column — lane's choice, justify). Backfill: one series per
  distinct `(legal_entity_id, commercial_contract_id, code)` (= today's lineage, PD-500 "(contract, code)").
- Pointers (`commercial_contract.price_list_id`, `department.price_list_override_id`) stay VERSION ids; every lineage
  reader replaces `code = code` with `series_id = series_id`: rate-resolver (lineageFromPointer, lineageVersionInForce,
  contractPriceList incl. the no-pointer path, departmentOverrideLineage, departmentPriceListItem), billing run
  lump-sum (run/service.ts ~2505-2575), completeness checker (~250-322), quotations loadPriceListSource.
- Version creation: `create` and `cloneAndApply` take an optional `series_id`. The A-4 «new version of list …» path
  and the quotation-acceptance fallback JOIN the series of the pointed version when it belongs to the same owner
  contract; otherwise they start a new series. (Today a same-code `create` appends to the lineage — a dated annual
  list can only be followed that way, since a clone needs its source in force: price-list.service.ts:151.)
  Clone copies series_id. `update` may not change series_id or commercial_contract_id.
- Department-override exclusion in the no-pointer path becomes series-based. Today it matches by CODE across owner
  contracts in the chain (rate-resolver.ts:280, checker.ts:282, quotations ~511); with series it matches the same
  series only. Record as a PD-500 clarification with a test that pins the new rule and a test proving no existing
  seed/fixture/dev case changes price.
- Remove the `?? contract.code` fallback (quotations/service.ts:661).
- Billing run `input_snapshot` hashes `pl.code` (run/service.ts:529, 819, 2861-2887): replace with series_id and
  document that every existing run's snapshot hash changes once (re-run dedupe will not match pre-refactor runs).
  The lane must state exactly what that means operationally (does a re-run create a new version? is that safe?).
- Ambiguity semantics unchanged (read-time AmbiguousRuleResolution; no new EXCLUDE). Drop `code` last; A-4/A-1 show
  `name_ar` + period. Supersede PD-499/PD-500 wording with a new PD.

## R2 commercial_contract — series; code → optional `contract_number`  (lane L5)
- Add `series_id NOT NULL` = root of the `supersedes_commercial_contract_id` chain. The migration FIRST lists every
  row whose root grouping differs from its `(client_id, code)` grouping and ABORTS if any exist (dev/fresh: 0).
- EXCLUDE `(series_id WITH =, daterange(valid_from, valid_to,'[)') WITH &&)` replaces `commercial_contract_no_overlap`.
  A trigger enforces that every row of a series shares `client_id` and `legal_entity_id`. Two parallel contracts of
  one client stay legal (different series).
- Readers by code → series: versions()/versionsPage, createSuccessor, findOverlappingContract, billing corrections
  CONTRACT_LINEAGE_CTE (`successor.code = predecessor.code` → series), A-8 contractChains, A-1 `chainOf`
  (A01Clients.tsx:102-104, 313). Expose `series_id` on CommercialContractRow. Keep supersedes link.
- Rename `code` → `contract_number` (nullable, editable, no constraint; a successor inherits it by default and the
  user may change it). A-1 create/edit: optional «رقم العقد». Labels: `contract_number` when present, else client name + valid_from; must
  disambiguate two live contracts of one client (add valid_from/period when needed).
- Notification/audit text that embeds the contract code keeps working with contract_number (or name+date).

## R3 invoice_template — series, drop code; contract-pointer path resolves the series  (lane L6)
- Add `series_id` (backfill per `(legal_entity_id, code)`); pre-flight RAISE on any group whose versions point at
  different `commercial_contract_id`s. UNIQUE (series_id, valid_from) replaces `invoice_template_code_version`.
- `create(series_id?)`: with a series → new version of it (today's same-code append), else new series.
  `update` cannot change series_id or commercial_contract_id (forbid; today :351-356 allows per-version change).
- `resolveTemplateId` — ONLY the contract-pointer path changes: resolve the version of the pointed template's series
  in force on the FIRST DAY of the invoice period (deterministic). An explicitly requested template keeps raising
  `resourceNotInForce` (invoices/service.ts:1239). This fixes the silent empty-default-layout fallback when a
  successor version starts (no PD/test pins the fallback) — intentional behaviour change, documented, with a red
  proof test.
- Drop code from schemas, seeds (`p7/catalog.ts` keeps the key seed-locally).

## R4 department — series; drop code; explicit reopen  (lane L7)
- Add `series_id` (backfill per `(site_id, code)`; equals today's behaviour). EXCLUDE (series_id, daterange) replaces
  `department_no_overlap`. `findOverlappingDepartment` by series. Trigger: all rows of a series share `site_id`.
  `PUT` may no longer change `site_id`.
- Reopen is explicit: `POST /departments` with `reopens_department_id` → copies series_id + site; a new department
  mints a series. A-2 gets «إعادة فتح القسم» on a closed department (replaces "create with the same code").
  Id-keyed references (data_scope, pattern scopes, assignments, accounting periods, price-list overrides) do NOT
  follow a reopen — unchanged behaviour (PD-49).
- Device-file external `department_code` evidence untouched.

## R5 roster_pattern — KEEP code and identity; one fix  (lane L4)
- Fix `usePatternNames` being called with pattern CODES (T01MonthlyGrid ~619, T02DailySheet ~261, T13RosterMismatch ~86,
  T14RosterVsActual ~176): pass ids or drop the fallback. Nothing else changes. (Whether `PUT /patterns/:id` should
  refuse a code change on generated patterns is reported as an owner follow-up, not changed.)

## R6 shift_type — drop code  (lane L4)
- Drop column + `shift_type_code_live`; name guard per (legal_entity, site-or-catalogue) where a site-scoped name may
  not duplicate a catalogue name. R-1 form/grid, R-2 picker hint and preview chip show name + window (HH:MM–HH:MM).
  cycle_definition.code is KEPT (see table).

## R7 leave_type — `kind` enum; drop code  (lane L1)
- `kind TEXT NOT NULL CHECK (kind IN ('annual','sick','bereavement','unpaid','other'))` +
  `UNIQUE (legal_entity_id, kind) WHERE kind <> 'other'`. Backfill `lower(code)` when in the set else `'other'`;
  RAISE on duplicates.
- `sick_tiers` gate (tier-pct.ts:82 and its callers pay.calculator, run/inputs, day-facts) reads `kind = 'sick'`.
- Rest-week lookup keys `counts_toward_rest_week_by_type` by `kind`; `'other'` is never looked up (falls to the
  type's own column) — identical to today because codes were unique. No frozen-rule rewrite.
- Delete the never-read `approvedLeave.leaveTypeCode` (compute.ts:314, payroll/index.ts:486).
- Control totals `leave_liability_days:<code>` → `leave_liability_days:<leave_type_id>` (0 rows; migration rewrites
  any found).
- Completeness checker (checker.ts:571-585) groups by `lt.id`.
- A-7: «النوع» select offering only kinds not already used in the entity (+ «أخرى»); code field removed.
- Update comments binding behaviour to the code (leave_policy.ts:17,85; tier-pct.ts:37; requests.service.ts:326;
  control-total.ts:43) and the tests listed by the refuter. Then drop code + name guard per entity.

## R8 tag — rules by id; readiness via system_kind; drop code  (lane L3)
- Rule targeting `tag` values become tag IDs: subject vector `array_agg(DISTINCT t.id)` (subject-vector.ts),
  A-10 picker `value: t.id`, contracts TargetingSubject.tags doc. Seed cohort source (completeness/cohort-source.ts:62,
  db/seed/system-rule-set.ts:209,223) uses seed tag ids.
- Migration RAISEs if ANY rule (any rule_set status, drafts included) holds a `{"attr":"tag"…}` condition (0 today).
- `tag.system_kind TEXT NULL CHECK (IN ('ready_medical','ready_safety','ready_equipment'))`, UNIQUE (legal_entity_id,
  system_kind) WHERE NOT NULL; A-16 create/edit lets the user mark it (owner Q4); nothing seeded;
  mobilization.repository readReadinessTagIds reads by system_kind.
- A-16 create fixed: `code` removed from createTagSchema AND `tag.code` NOT NULL dropped in the same release (or the
  column dropped outright in this lane). E-1 tag filter sends `t.id`; E-2 (E02EmployeeFile.tsx:260) and E-3 label maps
  keyed by id; A-12 resolves tag ids to names and shows legacy raw strings as-is; rm_person.tags → names (new
  migration replacing the view).
- `resolution_trace.subject_ref.tags` (historic snapshots, never rendered/replayed) left as-is.

## R9 reason_code — system_key; decision enum; drop user code  (lane L2)
- `system_key TEXT NULL`, UNIQUE (legal_entity_id, system_key) WHERE NOT NULL. Reserved: close override blocker
  (RC-CL1), payroll classification override (RC-P12), negative-net carry_forward / employer_absorbs /
  documented_suspension (RC-P08/09/10), billing CORRECTION_DETECTED, migration MIG-* (PERSONAL-RATE, SS-POT, HOLD,
  EXEMPT, INFLIGHT, UNEXPLAINED, CONTROL-EXPLAINED, OPENING-POST). RC-P04 is NOT reserved (no api/src use).
- A new migration backfills system_key on existing rows and INSERTS every missing reserved row for EVERY existing
  legal entity (fresh lacks RC-CL1/RC-P08-10/RC-P12; dev's 2nd entity has only RC-CL1). Seeds call the same routine
  (one id derivation; remove the duplicated sha256/md5/literal-id copies). THEN remove ensure-on-read creation
  (periods.service.ts:433-446, run/service.ts:384-420 incl. the dead entity-suffix loop, corrections/support.ts:317-350,
  opening-balance.service.ts:337-372); a missing/retired reserved row = loud, handled error.
- Do NOT dedupe RC-CL1 (one row per legal entity is correct).
- Negative-net: `decision` enum stored on the override (input + subject_ref); reason stays REQUIRED (PD-571 RP-3
  "reasoned %", PD-578); backfill decision on pending/approved overrides from RC-P08/09/10; `apply`
  (overrides/service.ts ~1323) reads the stored decision. NegativeNetDecision.tsx picks a decision + a reason.
- Migration overrides API: `reason_code` (a code string) → `kind` enum (+ reason_code_id); subject_ref stores the
  enum; contracts migration/standing-override.ts:15 changes; 0 stored rows today.
- `MIG-UNEXPLAINED` KPI (read-model-runners.ts:116,153; RP3Exceptions.tsx:108; MigratedOverridesPanel.tsx:92) and
  `MIG-CONTROL-EXPLAINED` (opening-balance.service.ts:1600; ExplainDrawer.tsx:30) → system_key.
- `internal_transfer.reason = 'MIG-INFLIGHT'` (opening-balance.service.ts:1903) → system_key-derived.
- `suspense_balance.reason_code_id` nullable FK; backfill migration rows; financial-account.service join by id.
- `reasonCodeIdFor` dual `id OR code` (read-model-runners.ts:55) → id only.
- Timesheet import matches the reason column by Arabic name (Q3); A-21 and A-6 reason kinds lose «الرمز»;
  RP-3 shows name. Then drop `code` (+ name guard per (legal_entity, domain)). Fix stale "global uniqueness" comments.
- New PD amending PD-121 («well-known code» → system_key).

## R10 lookups — drop code on job_title, contract_type, bank, allowance_type, settlement_category,
## non_labor_kind, exchange_house  (lane L4)
- Generic lookup service per kind (createColumns, `code ILIKE`, `ORDER BY code`, LookupCodeExists); A-6 keeps «الرمز»
  only for nationality; A-5 job title form loses it (grade keeps its letter). Fix the false comment
  packages/contracts/src/lookups.ts:86-91. Remove code readers: name-resolvers.ts:172, job-title.service.ts:82,107,110,
  E03 hint, `tools/e2e/actions/smoke.ts` `jt.code` (≈256,313-317).
- Name guards per mechanics (job_title per legal entity; others global, WHERE archived_at IS NULL).
- Rule-editor grade picker: offer real grade ids labelled «المسمى · الحرف» (grades are per title; the runtime subject
  carries grade_id) — replaces the seed-data letter list (ConditionBuilder.tsx ~7, 64). A-12 cohort labels resolve
  contract_type/grade/nationality ids to names (A12Completeness.tsx:96-100).
- Bank payment file printing `bank_id` / omitting SWIFT: OUT OF SCOPE (not caused by a code field; needs the
  customer's bank format) — reported. Seed cohort source projecting seed codes (cohort-source.ts:58-60): reported.

## R11 client, site, site_profile — drop code  (lane L8)
- Drop columns + ClientCodeExists/SiteCodeExists + site_profile clone code minting. Pickers/filters show name_ar
  (B-4 client filter, A-2, A-11, A-13 grants hints, E-3 hints, name-resolvers). Seeds take site/client keys from
  seed-data constants + seedId, never from a DB code (p3/month.ts, p2/assignments.ts, p5/walk.ts, p7/walk.ts,
  p8/close-period.ts, import-batch keys).
- `pwa/device.ts DEFAULT_SITE_ID = 'JPMC'` removed: an unprovisioned tablet picks its site on T-11.
- A20TravelMatrix hardcoded site-code prose: resolve by id from data or remove the example sentence.

## R12 non_labor_item — series, drop code (owner Q2)  (lane L6)
- `series_id` additive; usage (`non_labor_usage.non_labor_item_id`) and `invoice_line` keep pinning the version row.
- Backfill: chain rows of one (contract, code) ONLY when predecessor.valid_to = successor.valid_from and the
  predecessor was not ended by `retireItem` (archive audit event); otherwise a new series.
- Live uniqueness per (series) replaces `non_labor_item_code_live`; B-3 shows description; usage picker offers
  series and resolves the version in force on `used_on`. Run snapshot (`nli.code`, run/service.ts:612) → series_id
  (document hash change as in R1). Drop code.

## R13 A-10 SLA role param  (lane L3)
- `queue_sla.escalates_to_role` (top-level) rendered as a picker over active staff-realm roles (value = role.code,
  no JSON rewrite); server validates the role code exists on save. `by_kind.*.notify_role` / per-kind overrides:
  REPORTED follow-up (object param rendered as free text today), not changed.
