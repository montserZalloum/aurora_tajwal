# Code-field refactor — DRAFT rulings (orchestrator, 10 Oct 2026) — TO BE REFUTED

Owner spec: eliminate unnecessary `code` fields (UI, API, DB, validation, logic); stable IDs for relationships;
explicit version-group relationships for versioned entities; KEEP semantic business identifiers, constants/enums,
external identifiers; never replace a meaningful business identifier with an arbitrary DB id; preserve functionality
and data integrity; resolve existing issues caused by hardcoded codes; avoid unnecessary changes outside scope.

Inventories: scratchpad/codes/inv/{A-org,B-money,C-roster,D-people,E-system-and-sweep}.md (file:line evidence).
DB facts (tajwal_dev + tajwal_fresh, both at migration 1190, pre-production data volumes): 0 rules with tag
conditions; 29/58 rules with legal_entity='TAJWAL' conditions; 6/7 rules carry `counts_toward_rest_week_by_type`
(keys annual/sick/bereavement/unpaid); 0 unlinked same-code commercial_contract groups; 0 price_list clones that
change code/contract; 0 duplicate live names in any scope (client, site, job_title, shift, cycle, reason);
0 migration_control_total leave_liability keys; dev has `close/RC-CL1` twice.

General mechanics (apply to every ruling):
- New numbered migrations only (never edit applied ones). DROP COLUMN only after every reader is gone.
- Seeds keep their code strings as SEED-LOCAL keys so `seedId(ns, key)` ids do not move (seed-idempotent gate).
- Where a dropped code was the only duplicate guard, add `UNIQUE (scope…, lower(btrim(name_ar))) WHERE live`
  (pending owner Q4).
- Display falls back to `name_ar` everywhere a code chip/hint was shown.

## R1 price_list — SERIES, drop code
Add `price_list.series_id TEXT NOT NULL` (backfill one series per distinct (legal_entity_id, commercial_contract_id,
code) — exactly today's lineage grouping). Pointers (`commercial_contract.price_list_id`,
`department.price_list_override_id`) stay pointing at a VERSION id; every "lineage" reader replaces
`pl.code = pointer.code` with `pl.series_id = pointer.series_id` (rate-resolver lineageFromPointer /
lineageVersionInForce / contractPriceList no-pointer path / departmentOverrideLineage, billing run lump-sum
:2505-2575, completeness checker :250-322, quotations loadPriceListSource + the `?? contract.code` fallback).
Clone copies series_id; a first list mints a new series; update cannot change series_id or commercial_contract_id.
Ambiguity semantics unchanged (read-time AmbiguousRuleResolution, no new EXCLUDE). Then DROP code.

## R2 commercial_contract — SERIES; code → optional «رقم العقد» (pending owner Q1)
Add `commercial_contract.series_id NOT NULL` (backfill: root of the supersedes chain; verify equals (client_id, code)
grouping). EXCLUDE becomes (series_id, daterange). Readers by code → series: versions()/versionsPage, successor
insert, findOverlappingContract, billing corrections CONTRACT_LINEAGE_CTE (`successor.code = predecessor.code` →
series), A-8 contractChains grouping. Keep `supersedes_commercial_contract_id`. If owner keeps the number: rename
`code` → `contract_number` nullable, no constraint, editable, displayed; else drop and label = client + valid_from.

## R3 invoice_template — SERIES, drop code; fix silent default-layout
Add `series_id` (backfill per (legal_entity_id, code)); UNIQUE(series_id, valid_from) replaces
`invoice_template_code_version`; prepareVersionRange/update by series; `resolveTemplateId` resolves "the version of
the pointed template's series in force for the invoice period" (today: pointed version only → null → empty default
layout once a successor version starts — an intentional behaviour fix, documented). Drop code from schemas/seeds.

## R4 department — SERIES; drop code; explicit reopen
Add `department.series_id` (backfill per (site_id, code)); EXCLUDE (series_id, daterange) replaces
department_no_overlap; findOverlappingDepartment by series. New explicit "reopen" (POST with `reopens_department_id`
→ copies series_id + site; brand-new department mints a series). A-2: «إعادة فتح القسم» action on a closed
department replaces "create with the same code". Device-file `department_code` evidence untouched (external).

## R5 roster_pattern — SERIES; code KEPT as business label (not a key)
Evidence: client Excel "Type" column (A1, MHD1, KK, M) — business vocabulary → KEEP the column (label, editable,
NOT NULL as today). Add `series_id` (backfill per (legal_entity, site, dept-or-'', code, person_id); cycle cache rows
per (generated_from_cycle_id, crew_offset)). Identity index → (series_id, period_kind, period_start) WHERE live.
Regeneration (`findLivePattern`), slices (`findLiveSlice`, insertSlice copies series_id), R-5 pattern filter/split
default (`pattern_code` query param → `pattern_series_id`), R-2 regenerate-match → by series. Display/hash/JSON
`pattern_code` emission unchanged (no hash churn). Fix `usePatternNames` called with codes.

## R6 shift_type, cycle_definition — DROP code
shift_type: drop column + `shift_type_code_live`; name-unique guard; pickers show name + window.
cycle_definition: drop column + `cycle_definition_code_live`; name-unique guard. The cycle-cache pattern label
(`roster_pattern.code` of period_kind='cycle', today cycle.code / cycle.code@offset) is derived instead from the
label the planner typed for that crew offset when generating (R-2 `pattern_codes`) if one exists, else from a
short derived label of the cycle name + offset; existing cache rows keep their current label (no relabel).

## R7 leave_type — `kind` enum; drop code
Add `kind TEXT NOT NULL CHECK (kind IN ('annual','sick','bereavement','unpaid','other'))`, backfill
lower(code) when in that set else 'other'. Every semantic code use → kind: tier-pct `'sick'` (+ callers
pay.calculator, run/inputs, compute, day-facts, payroll/index), requests.service rest-week lookup keys the existing
rule JSON by `kind` (existing keys already ARE kind names → no frozen-rule rewrite; types of kind 'other' fall back to
the column exactly as an unknown code does today). Control totals `leave_liability_days:<code>` → `<leave_type_id>`
(0 rows exist). A-7 gets a «النوع» select (annual/sick/bereavement/unpaid/other). Then drop code (+ name guard).

## R8 tag — rules by id; system_kind; drop code
Rule targeting `tag` values become tag IDs (subject vector `array_agg(t.id)`, A-10 picker value t.id) — same as
every other targeting attr; 0 existing tag conditions, migration asserts none in non-draft sets (RAISE if found).
READY_* readiness → `tag.system_kind` (ready_medical/ready_safety/ready_equipment, unique per entity WHERE NOT NULL),
seeded. Fix: A-16 create (schema requires code the UI never sends — removed), E-1 tag filter (sends code to an id
filter), rm_person.tags → names. Then drop code.

## R9 reason_code — `system_key` for reserved rows; user `code` per owner Q3
Add `system_key` (unique per (legal_entity, system_key) WHERE NOT NULL) for RC-CL1, RC-P12, RC-P08/09/10,
CORRECTION_DETECTED, RC-P04, MIG-*; every literal lookup → system_key; negative-net decision → explicit enum on the
override (reason optional); migration overrides API input `reason_code` (a code) → kind enum; ensure-on-read
auto-creation removed (seed/migration create the reserved rows; missing = loud error); suspense_balance gains
`reason_code_id`. Dedupe the duplicate close/RC-CL1. If owner drops user codes: A-21 loses the field, timesheet
import matches reasons by Arabic name, RP-3 shows name; then drop code.

## R10 lookups — DROP: job_title, contract_type, bank, allowance_type, settlement_category, non_labor_kind,
exchange_house. KEEP: grade (letter IS the label; name_ar nullable), nationality (ISO-3166 alpha-3, external).
Generic lookup service: per-kind createColumns/search/sort/LookupCodeExists; A-6/A-5 forms lose «الرمز».
Bank: SWIFT kept. Bank payment file printing `bank_id` and omitting SWIFT is an existing defect NOT caused by a
code field → out of scope, reported (needs the customer's bank format).
Fix code-vs-id bugs found on the way: rule-editor grade picker (letters vs grade_id), A-12 raw ULID labels.

## R11 client, site, site_profile — DROP code
All joins already by id. Remove A-1/A-2 inputs, uniqueness errors (ClientCodeExists, SiteCodeExists), clone code
minting. Fix `pwa/device.ts DEFAULT_SITE_ID='JPMC'` (code in an id slot) and A20TravelMatrix hardcoded site codes.
B-4 client filter shows name.

## R12 KEEP (with justification)
legal_entity.code, role.code, permission.code, rule_template.code — semantic system constants, no user form.
Role code typed free-text in A-10 SLA params (`escalates_to_role`, `notify_role`) → replace input with a role
picker (stored value stays the role code; no JSON rewrite). legal_entity code→id plumbing in the resolver
(CRITICAL blast radius, no user-facing field) is OUT of scope; reported as follow-up.
client_roster_declaration.declared_shift_code (client vocabulary), device work codes, document numbers, PO
numbers, enums/error codes — KEEP.
non_labor_item: SERIES (`series_id`, backfill per (contract, code)); item number per owner Q2.
