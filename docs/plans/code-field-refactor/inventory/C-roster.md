# C-roster: code-field inventory for shift_type, cycle_definition, roster_pattern, client_roster_declaration

Repo state: main 5faacc3e, GitNexus index from 2026-10-08 (commit 5faacc3e). All paths relative to the repo root. Read-only analysis; no repo file touched. R02Cycles.tsx read as-is (uncommitted edits by another session; line numbers below are from the working tree at read time).

## 0. Headline findings

1. `roster_pattern.code` is the ONLY one of the four with real business-vocabulary weight. Client Excel files key every employee by it: column E "Type" of the SALARY sheet in `docs/files-sent-from-them/Maint_Salary_5_2026.xlsx` holds `M`, `MHD1`, `MHD12`...; `Phosphate_Salary_7_2026.xlsx` holds `A1`, `M`, `KK`, `K`, `GAS1`, `GAS2`, `B1`-`B4`; `roster (1).xlsx` has `Type` = `A1`..`B4` with hours per day per column. The PRD/requirements/DECISIONS call it "pattern name/code" (BR-14). BUT its current identity rule (code + site/dept + period_kind + period_start) is a version-key-by-string; the "same code = same thing across months" semantics is used in R-5 (filter, split default), the cycle-cache copy, and regeneration.
2. `shift_type.code` (SH-D8, SH-D12 ...) and `cycle_definition.code` (fixed_morning, CY-A1, JPMC-K ...) appear in NO client document. They are project-invented (seed-data). INTERNAL-ONLY. shift_type.code is read by almost nothing (CRUD, list sort, R-1 grid, R-2 picker hint, one seed key, one seed lookup, e2e).
3. `client_roster_declaration.declared_shift_code` is client vocabulary (D/N/OFF, 12X2, 6X1) and is the natural-key of that table. KEEP; out of scope for drop. Note the declared code goes through the shared `code` regex that forbids `*`, so the client's literal "12*2" cannot be a code - it lives in `duty_string`; seed stores code `12X2` with `legacyIdCode: '12*2'` for id stability (`api/db/seed/p2/declarations.ts:69-70`).
4. SURPRISE A: `roster_pattern.code` is a mutable text and `PUT /patterns/:id` lets you change it (`api/src/operations/rostering/pattern.service.ts:125-133`), including on generated patterns. Regeneration finds its target by code (`generator/yearly-plan.ts:153-168`), so renaming a generated pattern makes the next regenerate create a twin.
5. SURPRISE B: the cycle cache (period_kind `cycle`) pattern's code is DERIVED: `code` for offset 0 else `code || '@' || offset` (`generator/cycle-cache.ts:102`, and migration 0735 backfill `0735_cycle_backed_assignments.sql:~77`). It is copied from the cycle at creation and never updated; a cycle rename leaves the cache pattern's code stale. All assignments to generated patterns are stored against this pattern, so every reader (T-1, R-5, flip, sync, reports) displays the cycle code as "pattern code".
6. SURPRISE C: `usePatternNames(ids)` is called with pattern CODES in T01MonthlyGrid:619-623, T02DailySheet:261-265, T13RosterMismatch:86-90, T14RosterVsActual:176-180 (it fans out `GET /patterns/${id}` with a code, `app/src/api/name-resolvers.ts:84-99`). Only a fallback path (`!row.pattern_name_ar`), so probably dormant, but it proves "code used as an id" leaked into the app.
7. SURPRISE D: pattern_code is baked into hashes/persisted derived data: `rosterVersionHashFor` (`api/src/surfaces/sync/sync-support.ts:198`, offline-slice version 3), assignment-governance fingerprint (`api/src/operations/rostering/assignment-governance.ts:131`), `rostering_projection.breakdown` JSON key `pattern_code` (0201/0204/0207/0297/0311/0745), `roster_coverage_exception_day.baseline_pattern_code` (0745:150, persisted snapshot text), `flip_event.preview_report` JSON (`new_pattern_code`, `outgoing/incoming_pattern_code`, contracts `rostering/flip.ts:17-21,97,154-157,205,269-272`), audit `after.code` (`cycle.service.ts:265`). Changing what is emitted changes hashes (offline slice staleness, assignment-governance "no change" test).
8. The schema comment `0200_rostering.sql:21-23` and `contracts/src/rostering/pattern.ts:9` say it outright: "A bare pattern name is not a key and never was." The proposed id-based design must preserve the BR-14 distinction (M at GAS vs M at Cementra) - an id-based identity gives that for free; what it must replace is the "same code across months/slices = same series" notion.

---

## 1. SHIFT_TYPE

### 1.1 Schema
- Column: `code TEXT NOT NULL` - `api/db/migrations/0200_rostering.sql:106`.
- Unique index: `shift_type_code_live ON shift_type (legal_entity_id, COALESCE(site_id,''), code) WHERE retired_at IS NULL` - `0200_rostering.sql:133-134`.
- `COMMENT ON COLUMN shift_type.site_id` (0200:143-146): "NULL = a catalogue entry usable by every site ... one unscoped code duplicated across the estate is exactly what must be caught." (ruling about the code uniqueness).
- `COMMENT ON TABLE shift_type` (0200:136-142): talks about window + handover; "needs a configuration change, not a data migration" - no ruling about code.
- No trigger/view/read-model/EXCLUDE mentions shift_type.code. Later migrations touching shift_type: 0203 (comment only, name_en), 0726 (search_path on check functions), 0745 (covered_shift_type_id FK - id based). `rm_*` views in 0802 do not select shift code.
- shift_type has NO unique constraint on name_ar; dropping code would remove its only duplicate guard.

### 1.2 Non-test references (by role)
IDENTITY/LOOKUP
- `api/db/seed/p5/walk.ts:261` `SELECT id FROM shift_type WHERE code = 'SH-D10' ...` (seed lookup by code).
- `tools/e2e/actions/r1.ts:22` row located by `filter({ hasText: input.code })`; `tools/e2e/actions/smoke.ts:883-897` uses shift.code as key and in names.
SEED-KEY
- `api/db/seed/p2/keys.ts:43-44` `shiftTypeId(code, site) = seedId('shift_type', `${site ?? '*'}:${code}`)`; consumers: `p2/shift-types.ts:68`, `p2/cycles.ts:197`, `p2/patterns.ts:315,351`.
- Source data `packages/seed-data/src/roster.ts:16-26` (SH-D8, SH-D12, SH-N12, SH-GAS12, SH-GLD16, SH-A8, SH-N8, SH-D10, SH-HK) and `seed/p2/shift-types.ts` (loads).
CONSTRAINT
- Index above only.
DISPLAY
- `app/src/pages/roster/R01ShiftTypes.tsx:214` column "الكود" (`Code` chip), `:451` reinstate confirm text `«name» (code)`.
- `app/src/pages/roster/R02Cycles.tsx:282` picker option hint/keywords = s.code (hint s.code, keywords s.code); `:361` + `:676` per-day cell shows `d.name` + small `Code` (text-[8px]) for shift code in the generate preview grid.
INPUT
- `app/src/pages/roster/R01ShiftTypes.tsx:41,51,55,187,378` (form field `code`, uppercased, disabled in edit mode) ; testid `r1-code` (`app/src/testids.ts:256`).
- Contracts: `packages/contracts/src/rostering/shift-type.ts:39` (`code` from common.ts), `:151` (row type); `common.ts:122-126` `code` = `^[A-Za-z0-9][A-Za-z0-9._-]*$`, max 40 ("ASCII set the customer's own sheets use ... cannot be typed on devices the site engineers carry").
- API write: `api/src/operations/rostering/shift-type.service.ts:23` (column list), `:50-57` (INSERT), `:78-86` (UPDATE sets code, though UI disables it in edit).
SEARCH/SORT
- `shift-type.service.ts:171` `orderBy: ['code ASC','id']`.
EXPORT/PRINT, IMPORT-MATCH: none. No report or import reads shift_type.code.
Not consumers: every runtime reader (shift windows, cleaning, sync, grid suggested segments) joins `shift_type st ON st.id = pd.shift_type_id` and reads window columns only (`attendance/records/shift-window.ts:41,87`, `segments/entry-date.ts:211`, `grid/suggested-segments.ts:204`, `rostering/flip/transition.ts:165`, `coverage-exception/service.ts:57,70` reads st.name_ar).

### 1.3 Test footprint
- api/test: fixtures `api/test/fixtures/p2/index.ts:336-341` `seedShiftTypesFixture` (tuple includes code), `:323` comments; used across ~63 files that call seedShiftTypes/Cycle/PatternFixture. `INSERT INTO shift_type` raw in 4-5 specs (total 8 raw INSERT occurrences across shift_type/cycle_definition/roster_pattern in api/test).
- app/test: `pages/r01*.spec.tsx`, `r02.spec.tsx` (shift option hints).
- tools/e2e: `actions/r1.ts` (code input + hasText row find), `actions/smoke.ts:883-897`, `smoke-admin-roster.ts:87`.
- contracts tests: `packages/contracts/test/rostering.spec.ts` (create schema), `cycle-expansion.spec.ts` (shift_type_id only).

### 1.4 Business-identifier evidence
- No client file uses SH-* codes. docs/PRD: FR-ROS-1/3a describe "shift type carries a time window and handover moment" with names (`requirements.md:131`); docs/screens.md:81 R-1 "Window, crosses-midnight, nominal hours, handover moment" - no code mentioned. Training lesson `docs/end-user-training/lessons/08-pattern.html:72` tells a learner to type codes by convention.
- Client roster Excel shows HOURS per day per Type, never a shift letter.
- Verdict: INTERNAL-ONLY (seed/convention labels). A short label for dropdown disambiguation is a UI nicety; `name_ar` (+ window) is the user-facing handle.

### 1.5 Hardcoded literals
- Only `SH-D10` in `db/seed/p5/walk.ts:261` and seed `p2/patterns.ts` (spec.shiftCode: 'SH-D8', 'SH-HK', 'SH-D10', 'SH-D12' via keys). No logic literal in `api/src` or `app/src`.

### 1.6 Mutability
- Create-time only in UI (field disabled in edit, `R01ShiftTypes.tsx:378`) but API UPDATE allows it (`shift-type.service.ts:78`). Changing it breaks nothing structurally (all FK by id) except the live-uniqueness semantics and seed ids on a re-seed (seed id derives from the code).

### 1.7 Proposed treatment: DROP COLUMN (or SHORT LABEL), confidence 70%
- Option A (recommended): drop `code`, drop `shift_type_code_live`; add `UNIQUE (legal_entity_id, COALESCE(site_id,''), name_ar) WHERE retired_at IS NULL` if duplicate guard is wanted (check seeds: names are unique, e.g. `نهاري 8 ساعات`; the p5 seed 'SH-D10' name `يوميات 10 ساعات`). Picker label: name_ar + window text (HH:MM-HH:MM). 
- Option B: keep as optional short label (nullable, no uniqueness) if owners want a dense-UI chip in the R-2 preview grid (`R02Cycles.tsx:676`) - the only place a short code is actually used for density; name + window is a good enough replacement.
- Call sites to change: 0200 index + new migration (DROP INDEX, DROP COLUMN); `shift-type.service.ts:23,50-57,78-86,171` (sort by name_ar,id); `contracts shift-type.ts:39,151`; `common.ts` (nothing); `R01ShiftTypes.tsx:41,51,55,187,214,378,451`; `R02Cycles.tsx:282,361,676`; `testids.ts:256 r1.code`; seed: `p2/keys.ts:43-44` (key must be re-derived: e.g. `${site}:${name_en||name_ar}` or a stable seed slug kept INSIDE seed-data, not the DB), `p2/shift-types.ts:68`, `p2/cycles.ts:197`, `p2/patterns.ts:315,351`, `p5/walk.ts:261` (look up by name_ar/seed id); `packages/seed-data/src/roster.ts` keep its local `code` as seed-slug; e2e `r1.ts:10,22`, `smoke.ts:883-897`; fixtures `api/test/fixtures/p2/index.ts:336-341,409-418`; app tests r01/r02.
- Data migration: pure drop; check live duplicates of name_ar first (if two live shifts share a name in a scope, rename before adding the unique index). Seed ids unchanged IF the seed key is kept as-is in seed code (idempotent seed ids must not move - PD-100; `api/db/seed/ids.ts` rule "idempotent means IDENTICAL").

---

## 2. CYCLE_DEFINITION

### 2.1 Schema
- Column `code TEXT NOT NULL` - `0200_rostering.sql:160`.
- Unique index `cycle_definition_code_live ON cycle_definition (legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), code) WHERE retired_at IS NULL` - `0200:182-183`.
- Comments: `COMMENT ON TABLE cycle_definition` (0200:185-194) describes A/B as "the SAME cycle read at different crew offsets"; no ruling about code. `COMMENT ON COLUMN ... anchor_date/boundary_day/transition_day_rule` (0200:195-212) no code. `0203_cycle_name_en.sql:20` name_en.
- Later migrations: 0203 (name_en), 0726, 0735 (the cycle cache copies `cd.code` into `roster_pattern.code`, `0735:~77`), 1090 (comment only).
- No trigger, view or read model selects cycle code.

### 2.2 Non-test references
IDENTITY/LOOKUP
- `api/src/operations/rostering/cycle.service.ts:66,80-89,108-117` (INSERT/UPDATE), `:189` orderBy code, `:249` passes `input.pattern_codes`, `:265` audit `code`, `:287-294` generatedPatterns lists pattern code.
- `generator/yearly-plan.ts:88` (`loadCycle` selects code), `:210` default pattern name `${cycle.name_ar} — ${args.code}` (cycle's NAME + pattern code).
- `generator/cycle-cache.ts:102` copies cycle code to cache pattern code (see 3).
SEED-KEY
- `api/db/seed/p2/keys.ts:47` `cycleId(site, code) = seedId('cycle_definition', `${site}:${code}`)`; users `p2/cycles.ts:216`, `p2/patterns.ts:104,113,122`. Seed codes in `p2/cycles.ts:75-185`: fixed_morning, fixed_evening, flipping, GAS-ALT12, GLD-GUARD16, CEM-6X1, SHD-7X0, JPMC-K, JPMC-M1..M5. `packages/seed-data/src/roster.ts:41-45` CY-A1, CY-A2, CY-B1, CY-C1, CY-SH.
DISPLAY
- `R02Cycles.tsx:214,312,395,498(data-row-key={c.code}),509 Code chip`; `R03Patterns.tsx:142` shows `cycleQuery.data.code` as chip next to pattern.
INPUT
- `R02Cycles.tsx:223,395,709` (create form, testid `r2-create-code`, uppercased), contracts `packages/contracts/src/rostering/cycle.ts:68` (create), `:164,188,208` row types.
SEARCH/SORT
- `cycle.service.ts:189` orderBy code.
EXPORT/IMPORT: none.
E2E: `tools/e2e/actions/r2.ts:9` reads `data-row-key` as the code (cycle lookup by code), `:12-17` createCycle code, `smoke.ts:904-920,977-992` use cycle code as handle (`generatePatterns(hrPage, { cycle: code ...})`).

### 2.3 Test footprint
- api/test: `seedCycleFixture` `fixtures/p2/index.ts:409-452` (tuple with code; INSERT with code); gates p2 (generator, cycle cache, flip, dedup) etc. - the pattern-related counts below also include cycle code usage.
- app/test: `r02.spec.tsx` (7 pattern_code(s) hits), cycle row `data-row-key`.
- e2e: `r2.ts`, `smoke*.ts`.

### 2.4 Business-identifier evidence
- No client file contains a cycle code. Client's own words: "A و B نفس الدورة" is a modelling insight in `0200` comment; the seed names are `CY-A1`, `fixed_morning`, `JPMC-K` (project invented). Training: `docs/end-user-training/golden-path-wadi-nour` course uses `GP-A1` as a convention; `docs/self-learning/JOURNEY.md:224` "pattern code = cycle code (B1, B2, B3, A1)" - a learner convention that couples cycle code and generated pattern code.
- Verdict: INTERNAL-ONLY. name_ar is the human handle (R-2 shows name; code is a chip).

### 2.5 Hardcoded literals
- None in logic. `cycle-cache.ts:102` builds `'@'` suffix.

### 2.6 Mutability
- UPDATE sets code (`cycle.service.ts:108-117`; R-2 edit form passes `selected.code` at `R02Cycles.tsx:312`). Changing the cycle's code does NOT update cache pattern code (copied once) nor generated snapshots; no FK/cache breaks because linkage is `generated_from_cycle_id`; only displayed codes diverge. `refreshCycleCache` after cycle edit (`cycle-cache.ts:~320`) rewrites days, not codes.

### 2.7 Proposed treatment: DROP COLUMN, confidence 65%
- Replace identity with id (already the FK everywhere). Duplicate guard: UNIQUE (legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), name_ar) WHERE retired_at IS NULL.
- Call sites: new migration (DROP INDEX cycle_definition_code_live, DROP COLUMN code); `cycle.service.ts:66,80-89,108-117,189,265,287-294`; `generator/yearly-plan.ts:88,210`; `generator/cycle-cache.ts:98-103` (cache pattern code derivation - see roster_pattern); `contracts cycle.ts:68,164,188,208`; `R02Cycles.tsx` (214,223,312,395,498,509,709, data-row-key -> id); `R03Patterns.tsx:142`; seed `p2/keys.ts:47`, `p2/cycles.ts`, `p2/patterns.ts:104-122`; `seed-data/roster.ts` (keep as seed slug); e2e `r2.ts:9-17` (switch to name/id), `smoke.ts:904-992`; `testids.ts r2.createCode`; fixtures `p2/index.ts:409-452`; app tests.
- Data migration: pure drop; verify live duplicates of name_ar per scope. Re-seed ids must stay stable: keep seed key text unchanged inside seed code (seedId input need not be a DB column).
- Caveat: 0735 backfill SQL already ran; it reads cd.code only at migration time (immutable history), so dropping later is safe as long as new code stops reading it.

---

## 3. ROSTER_PATTERN

### 3.1 Schema
- Column `code TEXT NOT NULL` - `0200_rostering.sql:224` (inside CREATE TABLE at :215).
- Identity unique index: originally `roster_pattern_identity_live (legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), code, period_start) WHERE retired_at IS NULL` (`0200:243-244`), REPLACED by `0202_flip_preview.sql:187-191` adding `period_kind` (PD-84): `(legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), code, period_kind, period_start) WHERE retired_at IS NULL`.
- Other indexes: `roster_pattern_scope_period (scope_site_id, period_start, period_end)` (0200:246), `roster_pattern_person` (:247), `roster_pattern_one_cycle_cache (generated_from_cycle_id, crew_offset) WHERE period_kind='cycle' AND retired_at IS NULL` (`0735:31-33`; keyed by ids, not code).
- Existing explicit links: `generated_from_cycle_id` (cycle), `sliced_from_pattern_id` (slice -> yearly plan), `dedup_of_pattern_id`, `crew_offset`, `generator_version`, `retired_at`, `last_generated_at` (1090). There is NO series/group link: "A1 in July" and "A1 in October", or "KK May" vs "KK July", are related only by `code` text.
- Constraints: `roster_pattern_period_kind_check` (0735:23-28 adds 'cycle'), `roster_pattern_cycle_is_generated` (0735).
- Comments quoting rulings:
  - `0200:21-23` header: "roster_pattern BR-14 identity: (code, site/department, period). M is 200 h at GAS and 168 h at Cementra in the same May; KK is 31 d/248 h in May and 26 d/208 h in July at the same site. A bare pattern name is not a key and never was."
  - `COMMENT ON TABLE roster_pattern` `0200:249-255`: "BR-14: pattern identity is (code, site/department, period) - never the bare code ... A cross-file join on a pattern name is invalid and the unique index is what says so."
  - `COMMENT ON COLUMN crew_offset` `0200:256-259`: idempotent per (cycle, range, generator_version, crew_offset).
  - `COMMENT ON COLUMN dedup_of_pattern_id` `0200:264-267`: "M ≡ MHD4, MHD1 ≡ MHD12".
  - `0202:172-186` explains why period_kind joined the key (yearly A1 and its January slice).
  - `0735:1-20` cycle cache: "period_start/period_end on a cycle pattern are the cache's current bounds, not a validity period".
- Read models / views / functions that expose `rp.code AS pattern_code`:
  - `rostering_projection_walk` (0204:126,142,227-229,299; 0207:114,132,217,291; 0297:109,127,212,286; 0311:108,127,212,286; 0745:458,479,564-567,639) -> JSON key `pattern_code` in `rostering_projection.breakdown` (0201:114 comment) and `rostering_day()` column `pattern_code` (`0299_rostering_day_grain.sql:44,68`).
  - `rm_roster_assignment` view `0802_p8_read_models.sql:453` (`rp.code AS pattern_code`), exposed in reports as semantic field `roster_assignment.pattern_code` (`api/db/seed/p8/semantic-fields.ts:265`; roots `api/src/surfaces/reporting/roots.ts:5`, permissions `root-permissions.ts:22`).
  - Persisted text snapshots: `roster_coverage_exception_day.baseline_pattern_code TEXT` (`0745:150`), table-level in coverage exception create `coverage-exception/service.ts:466-477`.
  - `flip_event.preview_report` JSON stores outgoing/incoming/new pattern codes (built in `flip/preview.ts:133-148,168,263-294,546,632,679`).
- Triggers: `pattern_assignment_matches_contract` (0200/0311) uses ids, not code.

### 3.2 Non-test references

IDENTITY/LOOKUP (code used to FIND a row)
- `api/src/operations/rostering/generator/yearly-plan.ts:153-168` `findLivePattern` WHERE `code=$4 AND period_kind AND period_start` (regeneration target); `:393` call; `:432-436` "A longer range under the same identity (same code, type and start) extends"; `:377-378` `request.patternCodes[index]`.
- `generator/slices.ts:60-82` `findLiveSlice` WHERE code = yearly.code AND period_kind='monthly_slice' AND period_start (slice idempotence); insertSlice copies `yearly.code` to every slice `:101,117`.
- `generator/cycle-cache.ts:98-103` cache pattern `code = cycle.code` / `code||'@'||offset`; `:305,324-345` `refreshCycleCache` selects/returns code and orders by it (`ORDER BY period_kind='cycle' DESC, code, period_start, id`).
- `api/src/operations/rostering/assignment.service.ts:322-324` list filter `WHERE pattern_code = $n` (R-5's «pattern» filter is by code across slices); `:69-79` pattern_options "One option per code ... first name seen for a code is kept"; `:334` `jsonb_agg(DISTINCT jsonb_build_object('code', o.pattern_code, 'name_ar', ...))`.
- `api/src/operations/rostering/declaration.service.ts:95-115 patternCodeMap`, `:217-227,355-356,389,412` map mapped_pattern_id -> code for output.
- `app/src/pages/roster/R05AssignmentTimeline.tsx:358-373` (options by code), `:473` `splitPatterns.find(p => p.code === selectedSeg.pattern_code)` (finding "same pattern next month" by code - VERSION-KEY use), `:636` `data-row-key=${contract}:${valid_from}:${pattern_code}`, `:648 barToneFor(seg.pattern_code)` hash->colour (`:110-114`), `:373 legendCodes`.
- `app/src/pages/roster/R02Cycles.tsx:412-430` regeneration matching: `generatedPatterns.filter(p => p.code === typedCode)`, `:850-859` "pattern «code» with same type and start exists - generation updates its days".
- `app/src/api/name-resolvers.ts:84-99` `usePatternNames` maps both id and code into `byId`.
- `tools/e2e/actions/r3.ts:12` finds pattern by id OR code OR name; `r5.ts:67` segment row by `$=":${validFrom}:${pattern}"` (code).
VERSION-KEY (code ties months together)
- `slices.ts:77` and `:101`; `assignment.ts:57` contracts comment: "A pattern CODE, not an id: a monthly slice is a new row every month under the same code" (`packages/contracts/src/rostering/assignment.ts:57-58`); R-5 split default `R05AssignmentTimeline.tsx:462-473`.
CONSTRAINT
- `roster_pattern_identity_live` only.
DISPLAY
- Contracts fields carrying `pattern_code` (read-model/response): `rostering/projection.ts:63`, `assignment.ts:72,113`, `flip.ts:17,20,97,154,157,205,269,272`, `special-period.ts:148 roster_pattern_code`, `coverage-exception.ts:148,219`, `declaration.ts:86,104 mapped_pattern_code`, `attendance/grid.ts:409,747,897,1056`, `attendance/sync.ts:283`, `list-totals.ts:161-164 pattern_options {code,name_ar}`, `pattern.ts:153,180,220-223 code/duplicate_of_code`.
- app display (chips next to the Arabic name, always `Code` component): R03Patterns.tsx:113 (title), :285 column "الكود", :320, :426, :432, :468; R04YearlyPlan.tsx:100; R02Cycles.tsx:631-632 (generated row table; `data-row-key={p.code}`); R05:73,653,679; R06Flip.tsx:213,335,386,387; R07Matloub.tsx:82,88,124-130 (`PatternName` shows code only if the name doesn't include it),166-181; R08SpecialMonths.tsx:271; R09ClientDeclaration.tsx:85-89,300,311; R11TransitionDays.tsx:77-81,111-112,204; R12CoverageExceptions.tsx:427,831; T01MonthlyGrid.tsx:619-623,1227-1233 (code at text-[9px]); T02DailySheet.tsx:261-265,968-971; T10OfflineCapture.tsx:108,265,479; T13RosterMismatch.tsx:86-104; T14RosterVsActual.tsx:117,144,176-180.
- api sources of those fields: `assignment-support.ts:83`; `assignment.service.ts:55,114,171`; `flip/preview.ts`; `projections/read.ts:129-137,265-267`; `projections/roster-day.ts:48,76`; `coverage-exception/support.ts:57,107,121,137,308`; `special-period.service.ts:47`; `attendance/grid/comparison.service.ts:51,383-393,557,709` (first non-null pattern_code of the contract's roster rows); `surfaces/sync/sync.service.ts:1768,1800-1815` (offline slice `pattern_code` per contract).
SEARCH/SORT
- `pattern.service.ts:310` orderBy `['scope_site_id ASC','code ASC','period_start ASC','id']`; `dedup.ts:20,61,103,123` (duplicate finder displays code); `declaration.service.ts:376` orderBy declared_shift_code; R-5 sort `legendCodes ... .sort()`; `cycle-cache.ts:330`.
INPUT
- `contracts rostering/pattern.ts:60` (create), `rostering/cycle.ts:137` `pattern_codes: z.array(code).min(1)` + `:143-147` "one pattern code per crew offset"; UI `R03/PatternEditor.tsx:24,28,33,71,104` (field "الرمز", testid `r3-code`), `R02Cycles.tsx:234-235,447 pattern_codes:[generateForm.code.trim()],844` (testid `r2-pattern-code`, uppercase), `app/src/api/rostering.ts:857` (pattern_code query param).
SEED-KEY
- `api/db/seed/p2/keys.ts:56` `authoredPatternId(site, dept, code, periodStart)`; `:79-100` `generatedPatternId`/`slicePatternId` keys include code (mirrors `generator/yearly-plan.ts:190-198` and `slices.ts:95-103`); callers `p2/patterns.ts:109,118,127 (patternCodes: ['A1','B1'], ['A2','B2'], ['A3','A4','B3','B4']),298,371-425`, `p2/assignments.ts:142,171`, `p2/calendar.ts:235,300-301`, `p2/declarations.ts:96`. Row ids for derived rows (PD-100, RowIdSource) are SHA of key text, so dropping code from key changes every seeded id unless seed keeps the legacy key text.
- Migration-minted ids: `0735` id `'0735'||upper(substr(md5(cycle_id||':'||offset),1,22))`; runtime `cyclePatternId(cycle.id, offset)` in cycle-cache (id-based already).
EXPORT/PRINT
- Reports: `roster_assignment.pattern_code` semantic field (above). No PDF/Excel specific to R-3/R-7 code beyond that.
IMPORT-MATCH
- No roster import by pattern code exists in the product: roster comes from generator/R-3/R-5. Timesheet import (`contracts attendance/timesheet-import.ts`) `code` is a row-error enum (`timesheetRowCode`), unrelated. Client-declaration import maps declared code -> pattern via a human-set `mapped_pattern_id` (id) - no code matching.
HASH/PERSISTED
- `surfaces/sync/sync-support.ts:198` rosterVersionHashFor includes `row.pattern_code`; `assignment-governance.ts:131` concat_ws includes `d.pattern_code`; `rostering_projection.breakdown` JSON; `roster_coverage_exception_day.baseline_pattern_code`; `flip_event.preview_report`; `audit` `after.code` (`cycle.service.ts:265`), audit entity label `roster_pattern` (`contracts/src/audit.ts:252,303`).

### 3.3 Test footprint
- api/test: 39 files / ~120 hits of pattern_code/patternCode/pattern_codes/declared_shift_code etc. (dirs: gates/p2 9, cases/b 8, operations 7, gates/p3 6, corpus/units/* ~10, attendance 2, invariants 1, gates/p8 1, perf 1, fixtures/p8 1); ~100 files reference roster_pattern/shift_type/cycle_definition or the create helpers; 8 raw `INSERT INTO shift_type|cycle_definition|roster_pattern` lines in 7 files.
- Fixture helpers taking a code: `seedPatternFixture({siteId, code, days})` `api/test/fixtures/p2/index.ts:517` (used e.g. `fixtures/p2/fixtures.spec.ts:144 code:'M2'`), `seedPatternDays :570`, `seedCycleFixture :409`, `seedShiftTypesFixture :336`, `seedDeclarationFixture :1246`, `PHOSPHATE.patterns[code]` lookup `:147`. Named constants `ASSIGNMENTS_ON_MHD1/MHD4/MHD12` in `gates/p2/dedup-finder.spec.ts`; `MHD12_MAY` in `app/test/pages/r03.spec.tsx`.
- app/test: 22 files, ~123 hits (r05 21, r11 13, r07 13, r09 9, r08 7, r02 7, t10 4, t01 4 ...).
- contracts tests: `rostering.spec.ts`, `cycle-expansion.spec.ts`, `attendance-segments.spec.ts` (shape only).
- tools/e2e: 3 files / 7 hits (`r2.ts`, `smoke.ts`, `smoke-oc-s2.ts`) + `r3.ts:12,26,39,50,64`, `r5.ts:58-67`.
- corpus tests: `api/test/corpus/units/05-maint|05-golden|05-gas|07-phosphate|07-tadamon` model the Excel cases (M/K/KK/MHD*) in test data.

### 3.4 Business-identifier evidence (quote)
- Client files: Maint_Salary_5_2026.xlsx SALARY!E (header "Type"): `M` (E4), `MHD1` (E6), `MHD12` (E17); Phosphate_Salary_7_2026.xlsx SALARY!E: `A1` (E4), `M`, `KK`, `K`, `GAS1`, `GAS2`, `B1..B4`; GAS_Salary: `M`, `K`, `GAS1`, `GAS2`, `D`; roster (1).xlsx: Roster!B "Type" = A1..B4 (A = fixed morning, per-day hours 6/12). Maint client sheet "May 2026 MHD Maint. MP (2)" also has `D`, `N`, `OFF` (declared codes).
- `docs/requirements.md:141` FR-ROS-8: "translated into internal patterns (MHD1-MHD19)"; `:142` FR-ROS-9 "M ≡ MHD4, MHD1 ≡ MHD12 cell-for-cell"; `:321` BR-14 "pattern identity = (name, site/department, month). Cross-file joins on bare pattern names are invalid."; `:485` B1 "Same code, different meanings: M=200 (GAS) / 168 (Cementra/Maint); K=8×31 / 12×27 (Golden)"; `:490` B6; `:529` E4 "Awni (2000, MHD19)". `docs/PRD.md:1426,1430`. `docs/phases/DECISIONS.md:140` (PH conventions list `M`+`MHD1-19`, `M`, `GAS1/GAS2`), PD-77 (pattern_codes REQUIRED), PD-84, PD-85, PD-100.
- Screens: `docs/screens.md:83` R-3 "Pattern registry ... Scoped by (site/department, period)"; training lessons `docs/end-user-training/lessons/08-pattern.html:72` "في رمز النمط اكتب BDG-D8-A"; ops-guide phase 3 `03-cycles-and-patterns.html`; self-learning `JOURNEY.md:224`.
- Note on MHD1-19: the PRD says these are "internal patterns" the PRODUCT creates to translate the client's D/N/OFF, but the Maint SALARY sheet's column E already carries MHD1..MHD19 per employee, i.e. the payroll operators' own vocabulary - not a product-only artefact.
- Verdict: BUSINESS-IDENTIFIER (as a scoped human label, "الرمز"/"Type"). Not unique in time or place - the code only has meaning inside (site/department, month). It is NOT a surrogate for an id; the identity BR-14 already refuses "bare code as key".
- Dense-grid UI note: pattern code is shown as 9px chip in T-1/T-2 rows, 8px in R-2 preview; the Arabic `pattern_name_ar` is shown first and the code only supplements. A short label is a genuine UI need only for dense/printed contexts (T-1 grid, T-2 sheet, T-10 offline, R-5 bar text, R-7 card); the Arabic name works elsewhere. For printed rosters planners know "A1/B1/MHD7".

### 3.5 Hardcoded literals
- None in logic for A1/MHD/etc. Only in seeds/tests. Logic-level literals about codes: `cycle-cache.ts:102` `'@'` separator (derived code, parse-free), `R05AssignmentTimeline.tsx:110-114` colour hash of the code (not stable if code is dropped; use series id/pattern id hash).

### 3.6 Mutability and what breaks on change
- API: PUT allows code change on any pattern (`pattern.service.ts:125-133`). Effects:
  - Regeneration: `findLivePattern` (yearly-plan.ts:153-168) will not find the renamed row -> new twin pattern (and the old one stays live, still carries assignments). R-2 shows "same code" twin warning (`R02Cycles.tsx:850-859`).
  - Slices: `findLiveSlice` (slices.ts:60-82) keyed on yearly.code; renaming the yearly plan after slices exist -> next slice request creates a duplicate-month slice with the new code (old slices keep old code); R-5 filter by pattern_code then splits one series in two; split default "row carrying its code" (R05:473) loses the match.
  - Assignments are stored by `roster_pattern_id` (not code) so payroll, billing, projections stay correct: only display/filter semantics change. `rostering_projection.breakdown` carries the code as of last refresh (stale until re-walk); `baseline_pattern_code` in coverage exception days and `flip_event.preview_report` are historical snapshots (correct to freeze).
  - Yearly plan <-> slices: link is `sliced_from_pattern_id` (id) AND shared `code`. A yearly plan regenerate (`yearly-plan.ts:432-460`) rewrites the yearly plan days only; slices are copies and are not auto-refreshed except via `refreshCycleCache` (cycle edit) which syncs "every live snapshot" including slices (`cycle-cache.ts:~320-345`, PD-628).
  - Retire/versioning: bumped `generator_version` retires the old row and INSERTS a new row with the same identity (yearly-plan.ts:405-424), "versioned entity" with the version axis = (retired_at, generator_version) under the same code.
  - Cycle cache pattern code is a copy: renaming the cycle leaves it stale; renaming offset changes nothing.

### 3.7 Proposed treatment: SHORT LABEL (keep as scoped label) + SERIES ID, confidence 60% (needs owner ruling on whether the planner-facing "Type" must stay)
Today's identity rule to preserve: (legal_entity, site, dept-or-site-wide, code, period_kind, period_start) WHERE not retired. It simultaneously encodes (a) scope (site/dept), (b) the planner label, (c) the series = "same pattern over months" and (d) the version (retire + reinsert on generator_version bump) and (e) "yearly plan vs its January slice" (period_kind).
Proposed shape:
- Add `roster_pattern_series` (id, legal_entity_id, scope_site_id, scope_department_id nullable, label (the former code, nullable? see below), name_ar, name_en, person_id nullable) OR simply a `series_id TEXT` column on roster_pattern pointing at the first (root) pattern / a series row. Each monthly slice, yearly plan, date_range snapshot and its re-generations (after a generator_version bump) share the series_id. The cycle cache pattern gets series_id = its own id or a cycle-derived series (one per cycle+offset; it already has a natural id key `roster_pattern_one_cycle_cache`).
- New identity unique index: `(series_id, period_kind, period_start) WHERE retired_at IS NULL` replaces the code-based index; scope (site/dept) moves to the series row (or stays on pattern and is validated).
- Regeneration: `POST /cycles/{id}/generate` would take `series_id` (or `roster_pattern_id`) per crew offset instead of `pattern_codes[]`; if absent (first generation) a new series is created with a label from the caller. `findLivePattern` looks up by `(series_id, period_kind, period_start)`.
- Slices: `findLiveSlice` by `(series_id of yearly, 'monthly_slice', period_start)`; `insertSlice` copies series_id (not code).
- R-5 filter `pattern_code` becomes `series_id` (options list = series with labels); split default = row of the same series live on the date. Contract `listAssignmentsQuerySchema.pattern_code` -> `pattern_series`.
- Label: KEEP the former code as `label` (short, non-unique, display-only, optional) because (i) client Excel 'Type' column uses them (A1, MHD7, M, KK), (ii) T-1/T-2/T-10/R-5 dense UI shows it, (iii) dedup finder prints them, (iv) users search by them. Add uniqueness only per (series-scope, label) if required for UX (e.g. unique per site/dept + label WHERE series live) - but not per period. Do NOT make the label a key, and do not derive the cycle-cache label via `'@'` string concatenation (`cycle-cache.ts:102`): make it a display function of (cycle.name_ar, crew_offset).
- Alternative minimal approach (lower risk, "KEEP"): leave code as business label and just add `series_id` + explicit version link; keep unique index but include series. Recommend this minimal path first.
Data migration notes:
- Backfill series_id by grouping existing rows on `(legal_entity_id, scope_site_id, COALESCE(scope_department_id,''), code)` ignoring period/kind/version (this reproduces today's "same code = same thing" exactly, including slices and retired generator versions). Cycle-cache (`period_kind='cycle'`) rows: group by (generated_from_cycle_id, crew_offset). Check in prod-like data whether any group mixes things that today's code-equality merges incorrectly: personal patterns (KK/F with person_id) - group also by person_id; authored vs generated with same code (e.g. A1 duplicated at dedup dept: `seed/p2/patterns.ts:407-425 a1DupId`, `a3DupId` are authored copies in a different department scope so different group).
- Existing partial uniqueness `roster_pattern_identity_live` must be dropped/recreated after backfill; new live-unique (series_id, period_kind, period_start).
- Reads that must switch from code to id/series: `assignment.service.ts:322-334`, `R05` option/legend/colour/split logic, `cycle.service.ts:287-294` (generatedPatterns shows code -> label), `declaration.service.ts:95-115,355`, all `rp.code AS pattern_code` SQL (`rostering_projection_walk` 0745 latest version at :458; `rm_roster_assignment` 0802:453; `read.ts:265-267`; `special-period.service.ts:47`; `assignment-support.ts:83`; `assignment.service.ts:55,114,171`) - keep emitting `pattern_label`/`pattern_code` for display but ensure no logic or key uses it.
- Persisted snapshots (`baseline_pattern_code`, `flip_event.preview_report`, projections) can stay as frozen text; projections refresh naturally. Hash inputs: `rosterVersionHashFor` and assignment-governance fingerprint include code; replacing code with series_id/label in those changes every hash value once (bump hash version; offline slices will be seen as changed once; assignment-governance may report a one-off diff) - prefer to keep emitting the label unchanged to avoid churn.
- Seed ids: `generatedPatternId`/`slicePatternId`/`authoredPatternId` key on code; do not change the key text (just keep passing the legacy code from seed-data) or all seeded rosters ids move; `seed-idempotent.spec.ts` gate would fail.
Call sites that MUST change (if code -> series/label): migration (new column/table, backfill, new unique index, drop old); `generator/yearly-plan.ts:59,79,88,153-168,179-215,320,377-460`; `generator/slices.ts:27,38,60-135,169`; `generator/cycle-cache.ts:98-103,305-345`; `pattern.service.ts:48,69,84,100-133,310`; `pattern-support.ts:84`; `cycle.service.ts:240-300`; `assignment.service.ts:55,69-79,114,171,318-334`; `assignment-support.ts:83,123`; `dedup.ts`; `declaration.service.ts`; `flip/preview.ts`; `coverage-exception/*`; `projections/*`; `special-period.service.ts:47`; SQL functions 0745 etc.; contracts `cycle.ts:137-147` (pattern_codes), `pattern.ts:60,153,180,220`, `assignment.ts:58,72,113`, `list-totals.ts:161-164`, `flip.ts`, `declaration.ts`, `special-period.ts:148`, `coverage-exception.ts`, `attendance/grid.ts`, `attendance/sync.ts:283`; app: all files listed in DISPLAY (display only if label retained) + R02 generate (series selection instead of typed code), R03 PatternEditor, R05 (filter/split/colour), `name-resolvers.ts:84-99`, `testids.ts:271,283`; seeds (keys, patterns, assignments, calendar, declarations); fixtures and ~39 api + 22 app test files; e2e r2/r3/r5/smoke.

---

## 4. CLIENT_ROSTER_DECLARATION (R-9 D/N/OFF duty codes)

### 4.1 Schema
- `declared_shift_code TEXT NOT NULL` `0200_rostering.sql:676`; `CONSTRAINT client_roster_declaration_one_per_code UNIQUE (commercial_contract_id, department_id, period, declared_shift_code)` `:686-687`; index `client_roster_declaration_period (department_id, period)` `:690`; `mapped_pattern_id TEXT REFERENCES roster_pattern(id)` `:681` (id-based mapping already); `duty_string TEXT` (the literal "12*2"/"6*1"); `raw_source JSONB`.
- `COMMENT ON TABLE` `0200:692-697`: "BR-24, FR-ROS-8. What the CLIENT says it is buying: D/N/OFF calendars and duty strings like "12*2" and "6*1" ...". 0708 comment lines `0708_profitability_coverage.sql:21,92,141` (coverage snapshot sums declared_headcount over declared shift codes, "one row per declared_shift_code"; unmapped declaration makes ... ). 
- Later alters: none besides 0708 read model; `rm_coverage_commitment` view (0802) is at contract/department/site-period grain.

### 4.2 Non-test references
IDENTITY/LOOKUP (natural key of the table)
- `declaration.service.ts:34` (header), `:83-90 findExistingDeclaration` by code, `:205-211` import loop, `:241-249` INSERT, `:303,323`; `declaration.service.ts:376` orderBy declared_shift_code.
- `variance.ts:45,126,142` (`unmapped` list of declared codes), contracts `rostering/declaration.ts:41,55-62` ("appears more than once in this batch" dedup), `:80-86,100-104`.
SEED-KEY
- `api/db/seed/p2/keys.ts:119` `declarationId(contractId, dept, period, code)`; `p2/declarations.ts:48-99` codes `D`, `N`, `OFF`, `12X2` (legacyIdCode `12*2`, :70).
DISPLAY/INPUT
- `app/src/pages/roster/R09ClientDeclaration.tsx:56-89,273-311,451`; `R09/declaration-editor.ts:120,168,185-190`; `R09/DeclarationEditorModal.tsx:59,128,267`; labels "رمز العميل"/"رمز الشفت".
IMPORT-MATCH
- The declared-code import itself (`PgDeclarationService.import`, preview-then-confirm). Re-import of the same file "answers unchanged" via code key (header `declaration.service.ts:33-37`). Mapping to patterns is a human act `setMapping` by `mapped_pattern_id`, never by code (header :39-41, "MAPPING IS A POLICY, NEVER AN INFERENCE (س62)").
EXPORT: variance report (R-10) lists unmapped codes.
CONSTRAINT: the unique key above.

### 4.3 Test footprint
- `seedDeclarationFixture` `api/test/fixtures/p2/index.ts:1246-1256`; gates p2 (b6, declaration, variance); app/test `r09.spec.tsx` (9 hits), `r10`; `api/test/cases/b/b6*`.

### 4.4 Evidence
- Client source: Maint "May 2026 MHD Maint. MP (2)" sheet and Cementra declare D/N/OFF; `requirements.md:141,490` (B6); `docs/PRD.md:1426`; `screens.md:89` R-9 "Imported client plan (D/N/OFF, "12*2")". Seed raw_source: `{ department: 'الإنتاج', code: 'D', period: 'آب 2026', headcount: 15, source: 'كشف العميل — سمنترا' }` (`seed/p2/declarations.ts:52`).
- Verdict: BUSINESS-IDENTIFIER / EXTERNAL IDENTIFIER (client vocabulary, per client contract/department/period). IN SCOPE: NO. KEEP. They are the natural key of an import and are never to be replaced with an arbitrary id. (Row `id` already exists; the unique constraint is correct.)

### 4.5 Literals / mutability
- No literal 'D'/'N' in logic. Mutability: the code is the import key; editing the code in R-9 editor (`declaration-editor.ts:168`) changes the row's identity (treated as delete+add by importer rather than rename, since `findExistingDeclaration` uses it). `mapped_pattern_id` survives only if the same code is re-posted (header :39-41).

### 4.6 Proposed treatment: KEEP (external identifier), confidence 90%
- Optionally rename column to `client_shift_code` for clarity (not necessary). The `code` regex excludes `*`; if later clients' codes need other chars, move to a looser `clientCode` zod (not the shared ASCII `code`).
- Note `mapped_pattern_id` already is an id; when roster_pattern gets a series, consider mapping to the SERIES instead of one monthly row (today it points at an exact pattern row, e.g. `authoredPatternId(CEMENTRA_SITE, dept, 'CEM-D8-A', '2026-01-01')` - a yearly authored plan; mapping to a monthly slice would go stale each month). R-9 picker offers eligible patterns via `patternFitsDepartment` (`declaration.service.ts:144-175`).

---

## 5. Cross-cutting: places where "code" ISN'T the entity's own code but pattern/shift code leaks as text
- `rostering_projection.breakdown` JSON `pattern_code`; `rostering_day()`; `rm_roster_assignment`; reports semantic field `roster_assignment.pattern_code` (`identity(...,'pattern_code','نمط الروستر',...,'enum')` - labelled "enum", treats code as an enumerated value).
- Sync slice: `contracts attendance/sync.ts:283`, `api surfaces/sync/sync.service.ts:1768-1815`, `sync-support.ts:198`; PWA T-10 shows the code (`T10OfflineCapture.tsx:108,265,479`). Offline Dexie store would hold the code as display text.

## 6. GitNexus impact (index 2026-10-08 @5faacc3e; upstream)
| symbol | file | risk | direct / total | direct callers |
|---|---|---|---|---|
| generatePatternsFromCycle | api/src/operations/rostering/generator/yearly-plan.ts | HIGH | 2 / 5 (3 modules) | rostering/index.ts `generateFromCycle`; seed `loadGeneratedPlans` -> `cycle.service.ts generate` -> `cycle.controller.ts generate`; `seed/p2/patterns.ts loadPatterns` |
| sliceYearlyPlanFromPattern | generator/slices.ts | HIGH | 1 / 4 | `pattern-slice.controller`/index sliceYearlyPlan; seed p2 patterns |
| assignablePatternId | generator/cycle-cache.ts | HIGH | 2 / 6 | `assignment.service.ts insertSegment`, `flip/confirm.ts open` -> `confirmFlip`, `put` (x2) -> `flip.factories confirm` |
| cyclePatternFor | generator/cycle-cache.ts | HIGH | 1 / 5 | `assignablePatternId` + `Flip` path |
| refreshCycleCache | generator/cycle-cache.ts | LOW | 1 / 2 | `Segments` direct (cycle update) |
All "processes_affected: 0" (process graph sparse); risk is driven by module spread (P2 seeds, Rostering, Generator, Flip). `riskSharedAxes` LOW but per CLAUDE.md the HIGH must be warned about before editing. Note: fields-only changes (SQL text, JSON keys) are invisible to symbol impact; use the grep-based call-site lists above.

## 7. Recommended order if the refactor proceeds
1. Decide shift_type/cycle_definition DROP (cheap, low blast radius, seed key text preserved).
2. For roster_pattern: introduce series_id first (additive, backfilled), switch regeneration/slices/R-5 filters to series_id, keep `code` as display label; only later decide whether to relax uniqueness/make nullable. Dropping `roster_pattern.code` outright would remove the planner's "Type" column and break dense UIs and the client Excel mapping - not recommended.
3. client_roster_declaration unchanged; consider re-pointing `mapped_pattern_id` to a series.
