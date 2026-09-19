# M1 — Platform & access · scenario catalog

Baseline **`QA-BASELINE-1`** (`8010a27`). Rules are `M1-R-*` in `RULES.md`. Open items are `QA-nn` in `qa/OPEN-QUESTIONS.md`.

**Expected results come from the sources named in each scenario's rule rows — never from the running application.** Where reading the code at the baseline predicts a different outcome, the scenario says so under *Predicted at baseline*; that prediction is a hypothesis for the tester, not an expected result.

## 0. Conventions

- **Levels**: `API` (HTTP through `api/test/support/app.ts`-style harness or curl) · `DB` (owner-role SQL assertions) · `UNIT` (contracts/lint) · `UI` (browser, manual until Playwright is authorised) · `OPS` (scripts, boot, clock).
- **Oracle column**: for M1 only `truncate` has a customer-workbook oracle (RULES N3). Every other row names the nearest evidence honestly ("none — spec-derived").
- **Envelope**: every non-2xx response is asserted to carry exactly `{code, message_ar, message_en, details, trace_id}` (RULES O1) — stated once here, implied everywhere below.
- **Clock**: scenarios that move time use the harness's fake clock (`servicesAt()` / `asOf`) — never `sleep`. Business "today" is Asia/Amman (RULES N5).
- **Two legal entities**: LE-1 is the seeded default (`TAJWAL`); **LE-2 must be inserted by owner-role SQL** — no API creates a legal entity (RULES K4). Every by-id scenario carries a tenancy variant (RULES K3).

## 1. Shared fixtures (`FX-*`)

| Id | Content | Built by |
|---|---|---|
| FX-LE1 | The seeded default legal entity (`legal_entity.code = 'TAJWAL'`, `is_default = true`) | `pnpm db:seed` |
| FX-LE2 | A second legal entity `code = 'QA-LE2'`, `is_default = false`, plus one staff account `qa2.super` (super_admin) whose `user_account.legal_entity_id` and `data_scope(kind = legal_entity)` both point at LE-2 (`support/app.ts` `asStaffOf` shape) | owner SQL |
| FX-ACC | One staff account per role in LE-1, login `qa.<role>` (`qa.super`, `qa.pm`, `qa.sitemgr`, `qa.sup`, `qa.dept`, `qa.hr`, `qa.pay`, `qa.audit` = internal_auditor, `qa.entry` = data_entry), password `SEED_DEFAULT_PASSWORD`, `status = active`, one `user_role` each with `valid_from = 2020-01-01`, `data_scope legal_entity LE-1`; plus `qa.rep` in the **external** realm bound to client `CL-02` (`external_user_link`, `data_scope client CL-02`) | owner SQL / `seedUser()` |
| FX-SEEDED-ACC | The eight seeded accounts (`U-104` … `U-171`, `packages/seed-data/src/core.ts` L195–204) with the P0 role map (`api/db/seed/accounts.ts` L18–27) | `pnpm db:seed` |
| FX-ORG | The seeded org: clients `CL-01…CL-04`, sites `JPMC`, `CEM`, `GLD`, `AMCO`, …; 240 persons + witnesses; the department «الصيانة المركزية» under JPMC | `pnpm db:seed` (p1) |
| FX-RS-V1 | The seeded **active system rule set v1** (one system-scope rule per kind with template defaults; window normalised to the corpus year start by P4-FIX-11), with its seeded completeness and dry-run reports | `pnpm db:seed` |
| FX-RS-3SCOPE | A draft fork of FX-RS-V1 with four `ph_multiplier` rules: system `1.5` (inherited, scope 0), site `JPMC` `1.25` (scope 3, priority 0), department «الصيانة المركزية» `1.75` (scope 4, priority 0), person `P-W1` (a JPMC maintenance worker) `2.0` via `person in [P-W1]` (scope 6) | `seedDraftRuleSet()` + `POST /rule-sets/{id}/rules` |
| FX-RS-TIE | A draft with two `ph_multiplier` rules both `site eq JPMC`, `priority 0`, multipliers `1.25` and `1.5` | same |
| FX-RS-GAP | A draft whose only `rounding` rule targets `department not_in [<every seeded department>]` so at least one cohort has no rounding rule | same |
| FX-GOLDEN | Person `P-G1`, one monthly contract salary `600.0000`, period `2026-05`, pattern 8 h × 26 available days (Sat–Thu weeks [6,6,6,6,2]), 25 worked days; inputs `roster_hours 208`, `basic_hours 200`, `holiday_allowance 0`, `authorised_overtime 0` | `api/test/fixtures/p0` monthly golden inputs |
| FX-TPL-V2 | A `pay_model.monthly` template version 2 with one added optional parameter | `seedTemplateVersion()` |
| FX-TAG | Tag `code = 'QA_BADGE'` (`applies_to = [contract]`), membership for contract `C-W1` from `2026-05-10`, reason «اختبار» | `POST /tags`, `POST /tags/{id}/members` |
| FX-REP | Client `CL-03` with commercial contract `CNT-2026-033` (`valid_to = 2026-12-31`, `external_reverify_days = 90`); an invited-then-accepted external rep `rep.cl03`; a second external account `admin.cl03` on the same client | `POST /users/invite` + accept |
| FX-CLOCK | Fake clock pinned to `2026-09-17T09:00:00+03:00` unless a scenario says otherwise | harness |

---

## A. Targeting (Layer 1)

### M1-S-001 · A condition on an attribute outside the closed set is refused at save
- **Rules**: M1-R-A1, M1-R-A2, M1-R-C4
- **Preconditions**: FX-RS-V1 forked to a draft `D`; session `qa.hr` (holds `rules.rule.create`)
- **Fixture**: `POST /api/rule-sets/{D}/rules` body `{kind: 'ph_multiplier', targeting: {all: [{attr: 'shift_type', op: 'eq', value: 'N'}]}, priority: 0, scope_level: 3, template_id: <ph_multiplier v1>, parameters: {multiplier: '1.5'}}`
- **Actions**: send the request
- **Expected UI**: A-10 shows the per-field error under the targeting builder in Arabic (`message_ar`); the form is not cleared
- **Expected calculation**: n/a
- **Expected API**: `422` `code = 'ValidationFailed'`, `details.fields[]` contains an entry whose `path` addresses `targeting.all[0].attr` with `message_ar` and `message_en`
- **Expected DB**: no `rule` row; no `audit_event` for the rule (a refused write is not a write)
- **Oracle**: none — spec-derived (P0 spec §2.1 L183)
- **Variants**: (a) unknown operator `op: 'like'` → 422; (b) `between` on `site` → 422 (between is date_range only); (c) `has` on `department` → 422 (tag only); (d) same request against an **active** set → `409 RuleSetFrozen` wins over validation (state before shape — verify which the API reports first; the sources do not say → record the answer, do not assert an order)
- **Cross-module**: none

### M1-S-002 · The declared `scope_level` must equal the most specific attribute present
- **Rules**: M1-R-A3
- **Preconditions**: as S-001
- **Fixture**: body targeting `{all: [{attr: 'site', op: 'eq', value: 'JPMC'}]}` with `scope_level: 0`
- **Actions**: send; then resend with `scope_level: 3`; then with targeting `{all: [{attr:'site',op:'eq',value:'JPMC'},{attr:'person',op:'in',value:['P-W1']}]}` and `scope_level: 3`
- **Expected UI**: A-10 derives and displays the scope label («شخص» for the third case) and refuses to submit a mismatch
- **Expected API**: 1st → `422 ValidationFailed` (`details.fields[].path = 'scope_level'`); 2nd → `201` with `scope_level = 3`; 3rd → `422` (a person condition makes the rule scope 6 — never lower)
- **Expected DB**: exactly one `rule` row after the three calls, `scope_level = 3`
- **Oracle**: none — spec-derived (P0 spec §1.2 L54–57, §2.1 L184)
- **Variants**: `department` with `scope_level 3` → 422 (department is 4); `client` → 1; `commercial_contract` → 2; `date_range` alone → the sources do not state its level (period = 5?) → **record, do not assert** (QA-82)
- **Cross-module**: none

### M1-S-003 · Person include / exclude — the customer's three examples
- **Rules**: M1-R-A3, M1-R-B7; third meeting §4.2
- **Preconditions**: FX-RS-3SCOPE without its person rule; a person `P-MGR` holding a contract at **every** seeded site
- **Fixture**: rule 1 `ph_multiplier 1.25` targeting `{all: [{attr:'site',op:'eq',value:'JPMC'},{attr:'person',op:'not_in',value:['P-MGR']}]}` scope 6; rule 2 `ot_rule flat_per_hour 1.00` targeting `{all:[{attr:'person',op:'in',value:['P-W1']}]}` scope 6; rule 3 `ph_multiplier 1.75` targeting `{all:[{attr:'nationality',op:'eq',value:'EG'}]}` scope 0
- **Actions**: save the three rules; run the completeness check for `2026-05`; resolve `ph_multiplier` for `P-MGR@JPMC`, for `P-W1@JPMC`, and `ot_rule` for `P-W1`
- **Expected UI**: A-10 person picker (server-backed, P5-FIX-14) lists persons by name/job number; saved rule shows scope «شخص»
- **Expected calculation**: `P-MGR@JPMC` → the site rule does **not** match (excluded) → falls to the next winner (system 1.5 or the nationality rule if Egyptian); `P-W1@JPMC` → 1.25 (site rule matches); `ot_rule(P-W1)` → the personal flat 1.00 wins at scope 6
- **Expected API**: three `201`s; resolutions as above with trace `because` naming `scope=person(P-W1) > scope=site(JPMC)` for the OT case
- **Expected DB**: `rule.scope_level` = 6, 6, 0
- **Oracle**: none — the customer's examples are stated at third meeting §4.2 L158 (a manager present at every site; an individual hourly deal; a nationality-dependent calculation), not computed anywhere
- **Variants**: `person not_in` with an empty list → 422 or match-everyone? **not stated** (QA-82)
- **Cross-module**: M2 (person register), M5 (multipliers applied)

### M1-S-004 · An absent attribute satisfies a negative condition, identically in JS and SQL
- **Rules**: M1-R-A4
- **Preconditions**: a draft with a rule targeting `{all:[{attr:'department',op:'not_in',value:['DEP-X']}]}`; a person `P-ND` whose live contract has **no** department
- **Fixture**: as above; period `2026-05`
- **Actions**: (a) `resolve(kind, P-ND)` through the resolver; (b) run the completeness check and read the cohort row for `P-ND`'s vector
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: the rule **matches** `P-ND` in (a) **and** the cohort containing `P-ND` shows the rule among `matches` in (b) — the two halves agree
- **Expected API**: completeness report has **no `gap`** row for that cohort on that kind
- **Expected DB**: n/a
- **Oracle**: none — PD-22
- **Variants**: `{not: {attr:'department',op:'eq',value:'DEP-X'}}` (NULL-safe `not` group) → same; `department in ['DEP-X']` with no department → does **not** match
- **Cross-module**: none

### M1-S-005 · `date_range` conditions are half-open
- **Rules**: M1-R-A5
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: rule with `{attr:'date_range',op:'between',value:{from:'2026-05-01',to:'2026-06-01'}}`
- **Actions**: resolve on `2026-05-31`, `2026-06-01`; then with `to: null` on `2027-01-01`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: matches on 05-31; **does not** match on 06-01; open-ended matches 2027-01-01
- **Expected API / backend state**: n/a beyond the resolution
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PD-23; the same convention PD-39 applied to case A7's contract close
- **Variants**: `from > to` → 422 (not stated in the sources — record)
- **Cross-module**: none

### M1-S-006 · Tags live on the contract, are dated, and resolve as-of the subject date
- **Rules**: M1-R-A6, M1-R-A7, M1-R-H3 (reason on membership)
- **Preconditions**: session `qa.hr` (`tags.tag.create`, `tags.tag_membership.create`)
- **Fixture**: FX-TAG; a draft rule `ph_multiplier 1.25` targeting `{all:[{attr:'tag',op:'has',value:'QA_BADGE'}]}`
- **Actions**: A-16: create the tag with `applies_to = [contract]`; add membership for `C-W1` from `2026-05-10` with reason «اختبار»; attempt to add a membership **without** a reason; resolve `ph_multiplier` for the contract's person on `2026-05-09` and on `2026-05-10`; `GET /tags/{id}/members?as_of=2026-05-09`
- **Expected UI**: A-16 lists the tag, its `applies_to`, and the membership as-of today; the add dialog demands a reason
- **Expected calculation**: 05-09 → the tag rule does not match (system default wins); 05-10 → 1.25
- **Expected API**: membership without reason → `422 ReasonRequired`; `members?as_of=2026-05-09` → `rows = []`, `total_row_count = 0`
- **Expected DB**: `tag_membership(subject_kind='contract', subject_ref=C-W1, valid_from='2026-05-10', reason='اختبار', granted_by=qa.hr)`; an `audit_event(entity_type='tag_membership', action='create')` visible via `GET /audit?entity_type=tag_membership` (P0 gate §3 item 7)
- **Oracle**: none — third meeting §5.4 (T4) decides the level; the customer's tag vocabulary is req §9.4 L443
- **Variants**: (a) `applies_to = [person]` tag applied to a contract → 422; (b) a tag whose code is an attendance type (`شفتات`) — the design says attendance type is never a tag: the API should not *need* to refuse the code, but a rule targeting it must not alter attendance-type resolution → assert no effect on `attendance_type` targeting; (c) `PATCH /tags/{id}/members/{memberId}` closing a membership (`valid_to`) → the rule stops matching from that date; (d) **`PUT /tags/{id}` (rename) — spec'd, no route** (RULES D9)
- **Cross-module**: M2 (contracts), M5

---

## B. Resolution (Layer 2)

### M1-S-010 · Overlapping targeting across four scope levels resolves deterministically — the person wins for the person only
- **Rules**: M1-R-B2, M1-R-B4, M1-R-B5, M1-R-B7
- **Preconditions**: FX-RS-3SCOPE completeness-clean, dry-run attached, activated by `qa.super` (created by `qa.hr`) for period `2026-05`
- **Fixture**: subjects: `P-W1` (JPMC, «الصيانة المركزية»), `P-W2` (same department, another person), `P-W3` (JPMC, another department), `P-W4` (site CEM)
- **Actions**: resolve `ph_multiplier` on `2026-05-15` for each subject, 100 times each
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: `P-W1 → 2.0` (scope 6); `P-W2 → 1.75` (scope 4); `P-W3 → 1.25` (scope 3); `P-W4 → 1.5` (scope 0); identical on every one of the 100 calls
- **Expected API**: `GET /traces/{id}` for each shows a step `{kind:'ph_multiplier', matched:[…all matching ids…], won:<id>, because:'scope=person(P-W1) > scope=department(…)'}` (wording per P0 spec §2.2 L198; assert the winning scope name, not the exact prose)
- **Expected DB**: four `resolution_trace` rows per resolution batch (append-only), partition = month of `computed_at`
- **Oracle**: none — P0 gate §2 `resolution-three-scopes` row; the *shape* is req §9.3 L423–425 "parameters resolved by scope chain … every resolution auditable"
- **Variants**: same priority, higher scope always wins even if lower-scope priority is 99; equal scope, higher priority wins
- **Cross-module**: M5 consumes the multiplier

### M1-S-011 · A tie halts, names both rules and the subject, and never falls through to `rule_id`
- **Rules**: M1-R-B2; PD-24
- **Preconditions**: FX-RS-TIE activated for `2026-05` (activation must be forced past the completeness `ambiguous` error by fixture — the check would otherwise block it: see S-040 for the honest path; here the resolver is the subject)
- **Fixture**: subject `P-W3@JPMC`, date `2026-05-15`; rule ids `R-A` < `R-B` lexically
- **Actions**: resolve `ph_multiplier`; then call the classification run for JPMC × 2026-05 (M5) to observe the halt propagate
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: **no value** — the run halts
- **Expected API**: `409` `code = 'AmbiguousRuleResolution'`, `details.rules = ['R-A','R-B']` (ascending), `details.subject` naming `P-W3`, `details.kind = 'ph_multiplier'`; the classification run reports the halt for that subject and continues for others (STATUS P4-T09 "a late date-specific ambiguity atomic for the whole subject while other subjects continue")
- **Expected DB**: no `resolution_trace` row claiming a winner for that subject-kind-date; the run row records the halted subject
- **Oracle**: none — PRD §4.2 v1.1 correction L1023 is explicit that a silent tiebreak is the failure this layer exists to prevent
- **Variants**: (a) swap insertion order of the two rules → same pair, same order in `details.rules` (PD-24); (b) three-way tie → all three named; (c) tie at scope 6 (two person rules for the same person) → halt (the customer's own exception mechanism can collide)
- **Cross-module**: M5, M6 (halts)

### M1-S-012 · No rule of a kind for a subject is a halt, not a default
- **Rules**: M1-R-B3
- **Preconditions**: FX-RS-GAP activated by fixture bypass (as S-011)
- **Fixture**: subject in the un-targeted department
- **Actions**: resolve `rounding`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `409 NoRuleResolves` naming `kind` and `subject`
- **Expected DB**: no trace row
- **Oracle**: none — P0 spec §2.2 L195; the −59.62 JOD disease (PRD §4.4 guardrail 1) is the corpus reason an empty parameter must not resolve to zero (case G4, T1 for the *motivation*)
- **Variants**: the attendance payable layer (PD-195) reports `applied:false, rule_id:null` instead — **M4 owns that exception**; assert here only that the kernel resolver throws
- **Cross-module**: M4

### M1-S-013 · The window law — a superseded set still governs its own dates
- **Rules**: M1-R-B1, M1-R-D4, M1-R-D10; PD-351
- **Preconditions**: FX-RS-V1 active with `effective_from = 2026-01-01`; a draft v2 (fork) with `ph_multiplier` system rule changed `1.5 → 1.75`, completeness-clean, dry-run attached
- **Fixture**: FX-CLOCK pinned to `2026-06-16`; activation body `{reason: 'اختبار النافذة'}` by `qa.super` — `activate()` takes `effective_from = today()` (`activation.service.ts` L196); **no request field chooses the effective date** (PRD §3.2.8 makes the set effective-dated but no source says the operator picks the date → QA-83)
- **Actions**: activate v2; resolve `ph_multiplier` for a system-scope subject on `2026-06-15` and on `2026-06-16`; read both `rule_set` rows
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: `06-15 → 1.5` (v1), `06-16 → 1.75` (v2)
- **Expected API**: activate → `200/201` with the activated set; `GET /rule-sets` shows v1 `status = superseded`, `effective_to = 2026-06-16`, `superseded_by = v2`; v2 `active`, `effective_from = 2026-06-16`
- **Expected DB**: `rule_set_one_active_system` holds (one `active` system set); `rule_set_system_windows_disjoint` holds; a direct `INSERT` of a third system set overlapping either window is refused by the constraint
- **Oracle**: none — PD-351 resolved Q-P4-2 "from the documents" (PRD §3.4 decision time, AD-2)
- **Variants**: (a) two activations on the **same day** (v2 then v3, clock unchanged) → v2's window would be empty `[06-16, 06-16)`: the sources do not say whether this is refused or v2 simply never governs a date — record (QA-83); (b) activating while a payroll run for the current month is open → **no stated rule** (`COVERAGE-PLAN` D0 edge; QA-83); (c) re-run May 2026 after v2 is active → May resolves v1 (AD-2, D10)
- **Cross-module**: M5, M6 (`rule_snapshot_id`)

### M1-S-014 · Winning parameters are merged over the template version's defaults
- **Rules**: M1-R-B6, M1-R-C1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: a `grace_policy` rule saving only `{lateness_grace_minutes: 10}`; template default `discretion_ceiling_hours = '1.0'`, `first_day_back_allowance_enabled = true` (PD-121)
- **Actions**: resolve `grace_policy` for any subject; read the trace `parameter` steps
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: `lateness_grace_minutes = 10`, `discretion_ceiling_hours = '1.0'` with `from` naming the template default, not the rule
- **Expected API / backend state**: n/a
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 spec §2.2 L199; guardrail 1 (req L447)
- **Variants**: a rule saving a parameter the schema does not know → 422 (S-022)
- **Cross-module**: M4 (grace applied)

---

## C. Templates (Layer 3)

### M1-S-020 · Every registered template version ships every parameter with a default
- **Rules**: M1-R-C1, M1-R-C2
- **Preconditions**: seeded DB
- **Fixture**: `SELECT kind, code, template_version, parameter_schema FROM rule_template`
- **Actions**: for each row, walk `parameter_schema.properties`: assert each is listed in `required` and has a `default` (or admits null with default null — PD-346); assert the 24 kinds of RULES C2 each have ≥ 1 template row; `GET /rule-templates?kind=<k>` for each kind
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: 200 with `parameter_schema` per template; `total_row_count` = rows of that kind
- **Expected DB**: no template with a required parameter lacking a default
- **Oracle**: none — req §9.4 guardrail 1 L447 (the −59.62 disease is the T1 motivation, case G4)
- **Variants**: a template registered by fixture with a default-less parameter → the seed/CI assertion fails (negative control)
- **Cross-module**: every money module reads these schemas

### M1-S-021 · A template version change leaves an activated snapshot resolving unchanged
- **Rules**: M1-R-C3, M1-R-F2
- **Preconditions**: FX-RS-V1 active; FX-GOLDEN resolves `576.9230` through v1's `pay_model.monthly`
- **Fixture**: FX-TPL-V2 registered (new row, `template_version = 2`, `supersedes_template_id = v1`)
- **Actions**: register v2; re-run the golden dry run on the active set; fork a draft and re-point its monthly rule at v2; attempt `DELETE`/retire of v1 while the active set references it
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: golden still `576.9230` on the active set after v2 exists
- **Expected API**: draft may adopt v2 (`201`); the fork's rule row still points at v1 until edited
- **Expected DB**: `rule_template` has both rows; removing v1 is refused while any non-draft set's `rule.template_id = v1` (the migration gate / CI test)
- **Oracle**: none — PRD §3.2.8 L805–815; AD-2
- **Variants**: v2 **removes** a parameter v1 had → a v1-pointing draft still validates against v1's schema; PD-358: every v1 key keeps name/type/default in v2 (assert on the seeded v2s: `classification_source`, `queue_sla`)
- **Cross-module**: M6 (evaluator per template version)

### M1-S-022 · Parameter validation is per field, schema-aware, and null-aware
- **Rules**: M1-R-C4; PD-346
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: draft `D`; `POST /rule-sets/{D}/rules` with `pay_model.shifts` and `parameters: {premium_denominator: 'abc'}`; then `{}` (missing required with default → allowed, default applies); then `classification_source` with `{standard_day_hours: null}` (schema admits null, default null)
- **Actions**: as described under *Expected* — open the screen / call the route named there and observe
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: 1st → `422 ValidationFailed` `details.fields[0].path = 'parameters.premium_denominator'`; 2nd → `201`, stored `parameters` may be `{}` (defaults resolve at read); 3rd → `201` and the completeness check treats `standard_day_hours` as **filled**
- **Expected DB**: rows as above
- **Oracle**: none — P0 spec §4 L311; PD-346
- **Variants**: explicit `null` on a parameter whose schema does **not** admit null → completeness `missing_default` for that cohort (PD-121 rule stands outside PD-346's narrow case)
- **Cross-module**: M5 (`standard_day_hours`, BR-20)

### M1-S-023 · A write against a non-draft set is refused as frozen
- **Rules**: M1-R-C4, M1-R-D2
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: FX-RS-V1 (active); a `superseded` set from S-013; a `retired` set (fixture)
- **Actions**: `POST /rule-sets/{id}/rules` against each
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `409 RuleSetFrozen` for all three; for a `dry_run_ready` draft → `201` (still editable, but the hash moves — S-032)
- **Expected DB**: no row written; no audit event
- **Oracle**: none — INV-15
- **Variants**: A-10 on v1: save disabled, «مقفل» badge, no toast (S-162)
- **Cross-module**: none

### M1-S-024 · Statutory parameters are marked, default to the legal value, and every override of one is a reasoned, reportable record
- **Rules**: M1-R-C6, M1-R-H3
- **Preconditions**: seeded templates; `ss_policy`, `leave_policy`, `income_tax`, `eos` templates; a draft `D`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `GET /rule-templates?kind=ss_policy` — look for a statutory marker on the template or its parameters; (b) save a `ss_policy` rule in `D` with `day_threshold = 12` (below the statutory 16) and a `leave_policy` tier table deviating from 14/14/14; (c) look for the "periodic exceptions report" listing such deviations
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state** (req §9.4 L454): the template/parameter is **marked statutory**; the shipped default equals the legal value (16 distinct days, DD-7; the tiers of §17); the deviating rule save is accepted **but recorded with author and reason** (a sensitive act or an override record) and appears in an exceptions report
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: no marker exists in the kernel; a deviating value saves like any parameter, with only the ordinary `audit_event`; no report lists statutory deviations (RP-3 is phase 8) → QA-101
- **Oracle**: **T1 for the *values*** (SS thresholds observed 16/12/8 inside one file — `verification-scripts/05/README.md` L58 — is exactly what the marker exists to make visible); none for the mechanism
- **Variants**: `income_tax` brackets seeded `unconfirmed` (DD-5) — is `unconfirmed` the marker? record
- **Cross-module**: M7 (SS, tax, leave values)

---

## D. Versions, fork, dry run, activation

### M1-S-030 · INV-15 at the schema — an active set cannot be edited even by SQL as the app role
- **Rules**: M1-R-D2, M1-R-D3
- **Preconditions**: FX-RS-V1 active; connect as `APP_DATABASE_ROLE`
- **Fixture**: `UPDATE rule SET priority = priority + 1 WHERE rule_set_id = <v1>`; `UPDATE rule_set SET name = 'x' WHERE id = <v1>`
- **Actions**: run both; then `POST /rule-sets/{v1}/fork` as `qa.hr`; edit a rule on the fork; compare v1's rules before/after
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: fork → `201` new draft, `version = v1.version + 1`, `forked_from_id = v1`, rule ids **all new**, `template_id`s unchanged
- **Expected DB**: both UPDATEs raise the INV-15 trigger error (SQLSTATE per migration — PD-151 notes `'23001'` is the restrict code used elsewhere; record the actual state); v1's rules byte-identical (`md5(row_to_json)`) after the fork is edited
- **Oracle**: none — req §9.4 guardrail 2 L448 (the customer's fear)
- **Variants**: `activate()`'s own columns (`status`, `superseded_by`, `effective_to`, `activated_*`) remain updatable through the service path only
- **Cross-module**: none

### M1-S-031 · The activation guardrails, in order, and the success is one transaction
- **Rules**: M1-R-D4, M1-R-D8, M1-R-J5, M1-R-H3
- **Preconditions**: draft `D` created by `qa.hr` (fork of FX-RS-V1); ≥ 2 staff accounts exist
- **Fixture**: the sequence below, each step's request `POST /rule-sets/{D}/activate` with `{reason: 'تفعيل اختبار'}` unless stated
- **Actions / Expected API** (each step re-checks that nothing was written):
  1. by `qa.super`, no dry-run report → `409 DryRunRequired`
  2. attach a dry run; introduce a `gap` (FX-RS-GAP shape) and run the check → activate → `409 CompletenessErrors` with the report id in `details`
  3. fix the gap; introduce the flat-OT warning (S-042) → `409 WarningsUnacknowledged`
  4. `qa.hr` acknowledges → `403 PermissionDenied` (`rules.completeness_report.acknowledge` is activator-only); `qa.super` acknowledges → 200
  5. `qa.hr` activates → `403` (role split); `qa.pay` → `403`
  6. `qa.super` activates **its own** draft (a second fixture draft created by `qa.super` — note `super_admin` cannot author, so build it by fixture) → `409 AuthorActivatorSame`
  7. `qa.super` activates `D` **without** `reason` → `422 ReasonRequired`
  8. `qa.super` activates `D` with reason → success
- **Expected UI**: A-9's *activate* button is disabled while any of 1–3 holds and shows the 409 reason text (P0 gate §3 item 2)
- **Expected API**: the eight statuses listed under *Actions / Expected API*
- **Expected DB** after 8: `D.status = active`, `activated_by = qa.super`, `activated_at` set, `effective_from` set; v1 `superseded`, `superseded_by = D`, `effective_to = D.effective_from` — **all in one transaction** (kill the connection between the two UPDATEs in a harness and assert neither landed); `audit_event(action='activate', reason='تفعيل اختبار', actor=qa.super, role='super_admin')`; a whole-population `rule_activation` classification run row opened (D8)
- **Oracle**: none — req §9.4 guardrails 2–3 L448–449; PRD §7.3 L2300 SoD
- **Variants**: activation when only **one** staff account exists → `AuthorActivatorSame` is waived (spec: "when more than one staff account exists")
- **Cross-module**: M5 (D8 run)

### M1-S-032 · Any rule change after the dry run / check stales the version hash
- **Rules**: M1-R-D5
- **Preconditions**: draft `D` with clean check + dry run attached (hash `H1`)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /rule-sets/{D}/rules` (any valid rule); activate
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `409` (`DryRunRequired` or `CompletenessErrors` — whichever the implementation names for a stale hash; the sources say "with a stale version_hash → 409" without naming the code → record it)
- **Expected DB**: `rule_set.version_hash ≠ H1`; the old reports still exist, keyed to `H1`
- **Oracle**: none — P0 gate `activation-guardrails` row
- **Variants**: re-running only the completeness check (not the dry run) → still 409 on the dry-run leg
- **Cross-module**: none

### M1-S-033 · A dry run reports a per-employee money difference and nothing else
- **Rules**: M1-R-D6; PD-30, PD-362, PD-373
- **Preconditions**: FX-RS-V1 active; draft `D` = v1 + one `pay_model.monthly` parameter override for `P-G1` only (a person-scope rule); period `2026-05`; FX-GOLDEN population of N contracts
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /rule-sets/{D}/dry-run {period:'2026-05'}` as `qa.pay`; read the report
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: row for `P-G1`: `before = "576.9230"`, `after = <new figure>`, `delta = after − before` as a 4-dp Money string; every other row `delta = "0.0000"`
- **Expected API**: report `{rows[], total_row_count = N, summary}`; rows carry `trace_before_id`/`trace_after_id`; **synchronous** response at the baseline — the P0 spec says a job id + SSE (QA-84): assert the report content, record the transport
- **Expected DB**: `dry_run_report(rule_set_id = D, version_hash = current, period = '2026-05')`; the two traces per row are `resolution_trace` rows with **no `net_payable` step** (PD-373)
- **Oracle**: **PRD §4.5 golden (T3, document-authored)**; the population figures are seed data, not customer numbers
- **Variants**: dry run on a period with **no closed month** → the sources say "the last closed month" (PRD §4.4) but the route takes any `period` → record which periods are accepted (QA-84); `qa.sup` → `403`
- **Cross-module**: M6 (the registered evaluator)

### M1-S-034 · The diff between two versions is per rule: added / removed / changed
- **Rules**: M1-R-D7
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: v1 and a fork `D` where one rule's `multiplier` changed `1.5 → 1.75`, one rule added, one removed (by fixture — no archive route)
- **Actions**: `GET /rule-sets/{v1}/diff/{D}` as `qa.sitemgr` (`rules.rule_set.read`)
- **Expected UI**: A-9 diff drawer renders the three with before/after in mono LTR
- **Expected API**: exactly three entries: `changed` with `parameters.multiplier {before:'1.5', after:'1.75'}`, `added`, `removed`; unchanged rules absent
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 spec §2.5 L241
- **Variants**: diff of a set with itself → empty; `qa.rep` → 403
- **Cross-module**: none

### M1-S-035 · Editing an existing rule in A-10 updates it in place (spec) — predicted to duplicate at the baseline
- **Rules**: M1-R-D9, M1-R-E2
- **Preconditions**: draft `D` with one `ph_multiplier` site rule `R1` (1.25); session `qa.hr`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open `/admin/rule-editor?set=D&rule=R1`; change the multiplier to `1.5`; save; run the completeness check; open the diff v1↔D
- **Expected UI**: the editor shows `R1`'s id in the header; after save the same rule id shows `1.5`; A-12 reports **no** `ambiguous` row for JPMC
- **Expected API**: per P0 spec §4 L311 the save is `PUT /rule-sets/{D}/rules/{R1}` → 200; the set's `version_hash` moves
- **Expected DB**: **one** `rule` row for that targeting/kind/priority, `parameters.multiplier = '1.5'`
- **Predicted at baseline**: the page sends `POST /rule-sets/{D}/rules` without an id (`A10RuleEditor.tsx` L185–194) and the controller forces `id: ''` (`rule-set.controller.ts` L150) → a **second** rule `R2` (1.5) beside `R1` (1.25) → A-12 reports `ambiguous` for every JPMC cohort → activation blocked; the diff shows `added`, not `changed`. **This is the finding to confirm first** (QA-81)
- **Oracle**: none — spec-derived
- **Variants**: no archive route → a rule can never be removed from a draft through the API; the only path is discarding the draft (is there one? `retired` status exists, no route — record)
- **Cross-module**: none

### M1-S-036 · A-9 shows versions, status, effective range, and refuses activation with the reason
- **Rules**: M1-R-D1, M1-R-D4, M1-R-Q3
- **Preconditions**: seeded DB; login as U-104 (payroll accountant) then as `qa.super`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open `/admin/rule-sets`; fork v1; open the fork; try activate
- **Expected UI**: v1 `active` with a completeness report and a dry-run report attached (seeded); fork creates v2 `draft`; *activate* disabled for U-104 (no `rules.rule_set.activate` — the button is hidden or disabled: the sources say "disabled and says why", P0 gate §3 item 2); as `qa.super` the button is enabled but the request answers `409 DryRunRequired` and the reason text is shown; amounts in the dry-run table are **mono, LTR, 4-dp strings**; the footer states `total_row_count`
- **Expected API**: as S-031 step 1
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 gate §3 items 2 and 5
- **Variants**: A-9 for `qa.sup` → the screen is not in the sidebar; direct URL → DS-59 locked view (S-096)
- **Cross-module**: none

---

## E. Completeness check (INV-11)

### M1-S-040 · A seeded gap and a seeded ambiguity are both reported with the cohort vector, the rule ids and a fix link — and block activation
- **Rules**: M1-R-E1, M1-R-E2, M1-R-E4
- **Preconditions**: draft `D` = FX-RS-GAP + FX-RS-TIE rules; session `qa.pay` (`rules.completeness_check.run`)
- **Fixture**: `POST /rule-sets/{D}/completeness-check {period:'2026-05'}`
- **Actions**: run; read the report; attempt activation as `qa.super`
- **Expected UI**: A-12 lists the rows with Arabic messages; clicking a `fix_link` lands on A-10 with the rule and parameter focused (third meeting §4.3)
- **Expected API**: report rows include (a) `{severity:'error', code:'gap', kind:'rounding', cohort:{site, department, attendance_type, contract_type, job_title, grade, nationality, tag_set, person_id}, rules:[], fix_link:'/admin/rule-editor?set=D…'}` for every cohort in the un-targeted department; (b) `{code:'ambiguous', kind:'ph_multiplier', cohort:{site:'JPMC',…}, rules:[R-A, R-B]}`; `error_count ≥ 2`, `warning_count` as seeded; `version_hash` = the set's current hash; activation → `409 CompletenessErrors`
- **Expected DB**: one `completeness_report` row; `rows jsonb` as above
- **Oracle**: none — PRD §4.6; third meeting §4.3 (the customer approved fix links)
- **Variants**: (a) the cohort count equals `COUNT(DISTINCT vector)` over live contracts for the period — verify by SQL (PD-50); (b) a gap in a kind the population never uses (e.g. `billing_ot` with no billing) is **still** a gap ("every case has exactly one rule of each kind"); (c) `qa.sup` → 403
- **Cross-module**: M2 (the contract population is the cohort source)

### M1-S-041 · A person-scope rule is visible to the check — a missing default is reported for that person's cohort only
- **Rules**: M1-R-E5; third meeting §5.3
- **Preconditions**: draft with site rule `S` (`ph_multiplier`, JPMC) and person rule `P` for `P-W1` whose `parameters` omit `multiplier` **and** whose template version (fixture) has no default for it
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: run the check
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: exactly one `missing_default` row, `cohort.person_id = P-W1`, `rules:[P]`, `parameter:'multiplier'`; JPMC's other cohorts report nothing on this kind
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — third meeting §5.3 L212–218 ("صارت خطأً يدفع مالاً")
- **Variants**: remove `P` → no row (the site rule has its default)
- **Cross-module**: none

### M1-S-042 · Denominator inversion is an error; a flat OT rate below basic is a warning that only an activator may acknowledge
- **Rules**: M1-R-E3, M1-R-E4, M1-R-J5
- **Preconditions**: draft with a `pay_model.shifts` rule for site `GAS` with `premium_denominator > basic_denominator`; a second draft with `pay_model.daily_wage` `(basic ÷ 8) × 14` (basic 1.75/h) and `ot_rule flat_per_hour 1.00`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: run the check on each; acknowledge the warning as `qa.hr`, then as `qa.pm`; activate the second draft
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: draft 1 → `error` `code:'denominator_inversion'` naming the cohort and rule; draft 2 → `warning` (premium hourly 1.00 < basic 1.75) with `error_count = 0`, `warning_count = 1`; `qa.hr` acknowledge → `403`; `qa.pm` → `200`, report shows `acknowledged_by`, `acknowledged_at`; activation of draft 2 → allowed (given dry run)
- **Expected DB**: `completeness_report.rows[i].acknowledged = true` (or equivalent) recorded **on the report**
- **Oracle**: **T1 for the warning's premise**: Shidiya/JPMC/GAS basic `(hours ÷ 8) × 14 = 1.75`/h vs OT flat `1.00`/h (`verification-scripts/05/README.md` L49; PRD §3.3 INV-16 correction L950–952); GAS's drifting PH denominator (1.754 vs 1.859–2.014) is the T1 witness for the *error* (req case D6)
- **Variants**: `premium_denominator == basic_denominator` → no error; warning acknowledged, then a rule changes (hash moves) → acknowledgement no longer applies (re-run required)
- **Cross-module**: M6 (shifts/daily-wage pricing)

### M1-S-043 · The four shipped profiles are complete; cohorts come from contracts, not the seed
- **Rules**: M1-R-E1, M1-R-E6, M1-R-G1; PD-32, PD-50
- **Preconditions**: seeded DB
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: for each of `PHOSPHATE`, `MAINT`, `GOLDEN`, `SHUTDOWN`: `GET /site-profiles` → `POST /rule-sets/{profile.rule_set_id}/completeness-check`; then add a witness contract with a **unique** attribute vector (new job title) and re-run on the system set
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: each profile → `error_count = 0`; `total_row_count` of cohorts increases by exactly 1 after the witness contract
- **Expected DB**: every profile rule has `targeting` containing the literal `$PROFILE` token under `site not_in` and `scope_level = 3`
- **Oracle**: none — P0 gate `profiles-complete`; the *values* are req §9.1 (M3–M7 verify them)
- **Variants**: the P1 gate figure for Phosphate → JPMC (302 cohorts, 0 errors, 0 warnings) reproduced on the seeded population — a **drift detector**, not a truth
- **Cross-module**: M2

### M1-S-044 · The seven additional completeness assertions each fail when seeded to fail
- **Rules**: M1-R-E3
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture** (one draft per variant, seeded so exactly one assertion fails): (1) leave tiers `[1–14 full, 16–28 half]` (gap at 15) within one `condition_kind`; (2) a leave type with no `accrual_window`; (3) a billing title in use with no `price_list_item`; (4) a commercial contract with no `correction_policy` resolution; (5) a `review_queue_item.kind` with no `queue_sla` entry (`by_kind` map missing it — PD-122); (6) a person with two live contracts and an `ss_allocation` that resolves to both/neither; (7) a cohort with `overtime_eligible = true` and no `ot_authorization` rule
- **Actions**: run the check per draft
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: exactly one `error` row per draft, naming the kind/entity concerned; a clean draft → 0
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PRD §4.6 L1175–1186
- **Variants**: at the baseline only (1)/(2)/(5)/(7) may be exercisable without billing data (3)/(4) — those two are **vacuous until phase 7** and the scenario must say so in its result
- **Cross-module**: M7 (leave, SS allocation), M9 (price list, correction policy), M4 (queue SLA, OT authorisation)

### M1-S-045 · A-12: run, rows, fix link navigation, warning acknowledgement, default period
- **Rules**: M1-R-E2, M1-R-E4, M1-R-E7
- **Preconditions**: draft from S-040/S-042; login `qa.super`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open `/admin/completeness`; select the draft; run (no period chosen); click the gap row's fix link; return; tick the warning acknowledgement
- **Expected UI**: rows grouped by severity with Arabic messages; the fix link opens A-10 with `?set=&rule=&param=` and the parameter field focused; the acknowledgement checkbox posts to `POST /completeness-reports/{id}/acknowledge` and the row shows who/when; the run without a period is accepted
- **Expected API**: the bodyless `POST …/completeness-check` uses `period = today().slice(0,7)` (`2026-09`) — visible in the report's `period`
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 gate §3 item 4; STATUS P4-FIX-10
- **Variants**: `qa.hr` sees the checkbox disabled (403 on post)
- **Cross-module**: none

### M1-S-046 · Completeness budget
- **Rules**: M1-R-E8, M1-R-R2, M1-R-R3
- **Preconditions**: seeded population (≈10³ cohorts), **no concurrent vitest or DB load**
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: time `POST /rule-sets/{v1}/completeness-check` three times; record the machine
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: each run < 5 s; response first (200, `error_count = 0`), time second (PD-149)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: P0 gate §4 (T5)
- **Variants**: after the 456-person shutdown mobilization (M2 fixture) the cohort count and time are re-recorded — the budget names the *seed* population only
- **Cross-module**: M2

---

## F. Resolution trace

### M1-S-050 · The monthly golden case reproduces the PRD's numbers and trace shape
- **Rules**: M1-R-F1, M1-R-F2, M1-R-N3
- **Preconditions**: FX-GOLDEN; FX-RS-V1 active
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: dry-run (or run) `P-G1` for `2026-05`; read the trace; repeat with 26 worked days (perfect attendance)
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected calculation**: line `576.9230` (**not** `576.9231`); `formula.expr = '600 ÷ (8 × 31) × (200 + 40 × 25/26 + 0)'` (or an equivalent stating the ratio, not the truncated 38.4615); `rest_entitlement` step `value '38.4615'` with `detail.ratio = '25 ÷ 26 = 0.961538'`, `weeks = [{6,6},{6,6},{6,6},{6,6},{1,2}]`, `gap = 'MAX(0, 8 × 31 − 208) = 40'`; perfect attendance → `600.0000`
- **Expected API**: `GET /traces/{id}` → steps in the order `pay_model, parameter (calendar_days=31, employed_days=31, salary='600.0000'), input (basic_hours '200.0000', rest_entitlement, holiday_allowance '0.0000', authorised_overtime_hours '0.0000'), formula, rounding (line_amount '576.9230'), override {applied:false}`; the `rounding` step carries **no `net_payable`** (PD-373); the `holiday_allowance` `from` states the contract's calendar recognises no PH in the period — "NOT an assertion that May 2026 has none"
- **Expected DB**: `payslip_line.exact_amount = 576.923076923…` (NUMERIC(40,20)), `amount = 576.9230` (CHECK `amount = trunc(exact_amount, 4)`, PD-355)
- **Oracle**: PRD §4.5 L1090–1142 (T3, document-authored; the *248-completion property* is T1 — req §11 L628 invariant 4, `verification-scripts/05/README.md` L43, L55)
- **Variants**: (a) worked 25 with the absence in the 2-day stub week → the weighted ratio is still `25/26` (v1.0's unweighted form would give 570.97 — assert it does **not**); (b) a `min_qualifying_days = 3` profile (Cementra family) with a week of 2 worked days → that week contributes 0 to Σworked (M6 owns the value; M1 asserts the trace names the parameter and its `from`)
- **Cross-module**: M6 (pay model), M3 (roster_hours 208)

### M1-S-051 · Trace retrieval is fast, append-only, and partitioned
- **Rules**: M1-R-F1, M1-R-F3, M1-R-R1, M1-R-R3, M1-R-P1, M1-R-P2
- **Preconditions**: 100k synthetic `resolution_trace` rows across 12 monthly partitions (P0 §6 script); no concurrent load
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /traces/{id}` × 100 random ids; `UPDATE resolution_trace SET steps = '[]'` as the app role; `DELETE` likewise; list partitions
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: p95 < 200 ms; both writes → `insufficient_privilege`; partitions `resolution_trace_YYYY_MM` exist for the current month ± 12
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: PRD §7.1 L2260; §7.4
- **Variants**: an id whose ULID time part falls in a month with no partition → 404 (not 500)
- **Cross-module**: none

### M1-S-052 · Every staff role may read a trace; the client rep may not
- **Rules**: M1-R-F4, M1-R-J4
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /traces/{id}` as each FX-ACC account
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: 200 for the nine staff accounts (`internal_auditor` and `data_entry` included? — matrix L587–593: **`data_entry: D`** → 403 for `qa.entry`); `qa.rep` → 403 `PermissionDenied`
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: matrix (T5/T6 — build-authored, QA-90)
- **Variants**: tenancy: `qa2.super` on an LE-1 trace id → 404
- **Cross-module**: none

---

## G. Site profiles

### M1-S-060 · Applying a profile to a site forks the system set and retargets the profile's rules
- **Rules**: M1-R-G2, M1-R-H3, M1-R-J5
- **Preconditions**: seeded; session `qa.pay` (`rules.site_profile.apply`)
- **Fixture**: `POST /site-profiles/{PHOSPHATE}/apply {site:'JPMC', reason:''}` then with reason «تهيئة JPMC من بروفايل الفوسفات»
- **Actions**: send both; open A-9; run A-12 on the new draft; try to activate as `qa.pay`, then as `qa.super`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: blank reason → `422 ReasonRequired`, nothing written; with reason → `201` successor draft v2 forked from v1 with **24 retargeted rules** at `scope_level 3` targeting `site eq JPMC` beside the **24 inherited** legal-entity rules (P1 gate §3a row 12 figures — a drift detector); A-12 → `302 cohorts, 0 errors, 0 warnings` (same caveat); activation → `403` for `qa.pay`, `409 DryRunRequired` for `qa.super`
- **Expected DB**: `audit_event(action='fork'|'apply', reason=…)` — the sources say "sensitive, audited" without naming the verb → record
- **Oracle**: none — P1 spec §2.7 L309; PD-56
- **Variants**: apply to a site that already has site-scope rules → both sets of site rules coexist → A-12 `ambiguous` on that site (expected — the operator must resolve; the sources do not say the apply should refuse)
- **Cross-module**: M2 (site), M3–M7 (values)

### M1-S-061 · Clone-and-adjust a profile (spec) — no route at the baseline
- **Rules**: M1-R-G3, M1-R-D9
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: A-11: clone Phosphate → edit one parameter → run completeness; `POST /site-profiles/{id}/clone`, `PUT /site-profiles/{id}`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state** (per P0 spec §1.4, §4 L316, gate §3 item 6): a new draft profile rule set with the same rules; the edited clone passes completeness; *apply to site* wired
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: both routes answer 404 (`scratchpad/routes.tsv`); A-11's clone/edit controls have no endpoint → QA-81
- **Oracle**: none
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

---

## H. Audit spine, override, exceptions ledger

### M1-S-070 · Every write is audited with before/after, actor, role, realm and request id — and the log cannot be edited
- **Rules**: M1-R-H1, M1-R-H2, M1-R-P1
- **Preconditions**: draft `D`; session `qa.hr`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /rule-sets/{D}/rules` (valid); read `GET /audit?entity_type=rule&entity_id=<new id>`; as the app role `UPDATE audit_event SET reason='x'` and `DELETE FROM audit_event`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: one event `{action:'create', actor_id:qa.hr, actor_role:'hr', realm:'staff', before:null, after:{…rule…}, request_id:<the response's request id>, legal_entity_id:LE-1}`
- **Expected DB**: both statements → `insufficient_privilege`; the event sits in partition `audit_event_2026_09`
- **Oracle**: none — req §4.9 L265 "full audit (user, reason, time)"; PRD §7.4
- **Variants**: an `action` outside the CHECK vocabulary inserted by the owner → constraint error (H2)
- **Cross-module**: none

### M1-S-071 · A sensitive action without a reason is refused; with one, the event carries it
- **Rules**: M1-R-H3; PD-44
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: each of: `POST /rule-sets/{D}/activate {}`; `PUT /users/{u}/roles {grants:[…]}` without reason; `PUT /users/{u}/scopes` without reason; `PUT /roles/{r}/field-visibility` without reason; `POST /users/{rep}/offboard {}`; `POST /overrides/{id}/approve {}`
- **Actions**: send each as a role that holds the permission; resend with `reason`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `422 ReasonRequired` (never `ValidationFailed`) for each; with reason → success and `audit_event.reason = <reason>`
- **Expected DB**: no partial write on the 422s
- **Oracle**: none — req §4.9 L265; PRD §5.8 L1982
- **Variants**: **`POST /payments/instructions/{id}/release` (hold release)** — PRD §5.8 lists hold release among sensitive operations, `SENSITIVE_PERMISSIONS` does not include `disbursement.instruction.release` → expected per PRD: reason required → **QA-85** (M7 executes; M1 records the gap)
- **Cross-module**: M7

### M1-S-072 · Reads of identifying data are audited — except by the person and by super_admin — one event per list request
- **Rules**: M1-R-H4, M1-R-K5
- **Preconditions**: FX-ORG person `P-X` (with a linked staff account `acct-X`); sessions `qa.sup`, `acct-X`, `qa.super`, `qa.rep` (CL-02, `P-X` in CL-02)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /users` as `qa.hr` (P0: `user_account` read by a non-owner); `GET /persons/{P-X}` as each of the four; `GET /persons?site=JPMC` as `qa.sup`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: `qa.hr` on users → `audit_event(action='read', entity_type='user_account')`; `qa.sup` on `P-X` → one `read` event `entity_type='person'`; `acct-X` on own record → **none**; `qa.super` → **none**; `qa.rep` → one event; the list → **one** event with the id set in `after`
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PRD §7.3 L2302; P1 spec §2.7 L307
- **Variants**: per-row vs per-request is the capacity/security open point (threat model §9) — assert per request as spec'd and record the volume for a 456-row list
- **Cross-module**: M2

### M1-S-073 · Login, logout and failures are audited; the failure event commits before the refusal
- **Rules**: M1-R-H5, M1-R-I1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: one wrong-password login for `qa.pay`; one login with an unknown login; one good login; logout
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: n/a
- **Expected DB**: events `login_failed (actor_id = qa.pay, entity_id = qa.pay, ip)`, `login_failed (actor_id = null, realm='staff')`, `login`, `logout`, in that order; the first two exist although the HTTP answers were 401
- **Oracle**: none — P0 spec §4 L304
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-074 · The override state machine writes the ledger only on apply and void, and the ledger is immutable
- **Rules**: M1-R-H6, M1-R-H8, M1-R-P1
- **Preconditions**: a subject line (any P5 payslip line in an open period — fixture from M6/M7); reason code `RC-OVR` (`requires_note = true`); sessions `qa.pay` (propose, apply), `qa.pm` (approve)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /overrides/preview` → `POST /overrides {subject_ref, applied_value, reason_code_id: RC-OVR, note:'…'}` as `qa.pay` → `POST /overrides/{id}/approve {reason}` as `qa.pm` → `POST /overrides/{id}/apply` as `qa.pay` → `POST /overrides/{id}/void {reason}` as `qa.pay`; separately: `apply` on a `proposed` override; `POST /overrides` without `note`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: preview returns `computed_value` and `money_effect` **before** approval; states `proposed → approved → applied → void`; `apply` on `proposed` → 409 (the sources say "impossible" — record the code); missing note when `requires_note` → 422
- **Expected DB**: exactly **one** `exception_ledger_entry` after `applied` (`delta = applied − computed`), a **second** (reversal, `delta` negated) after `void`, none after propose/approve; `UPDATE exception_ledger_entry` as the app role → `insufficient_privilege`
- **Oracle**: **T4** — the customer's ruling at third meeting §5.2 L195–210 («لا، يرجع على الرواتب» + «على الصلاحية لناس معينة»); the ~200 hand-typed cells of the corpus (req §11 L630) are the T1 motivation, not an oracle for this mechanism
- **Variants**: `reject` (`proposed → rejected`, no ledger row) — **no `/reject` route at the baseline** (routes.tsv); `void` on `proposed` → 409; a `retired_at` reason code → 422 (`ArchivedReference`, PD-40/PD-43)
- **Cross-module**: M7 (money effect, "not after close")

### M1-S-075 · Proposer and approver are different people (and, per the P0 matrix, different roles)
- **Rules**: M1-R-H7
- **Preconditions**: `qa.super` (holds both `payroll.override.propose` and `.approve` at the baseline)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `qa.super` proposes, then approves the same override
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: **per PD-414 ("approved by a second actor")** the approve by the proposer is refused — the sources never name the code (409?) → **QA-86**; per the P0 grid rationale the *roles* should also be disjoint, which the phase-5 grid breaks for `super_admin`
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: unknown — no spec asserts a same-actor refusal on `/overrides/{id}/approve`; test it
- **Oracle**: none
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M7

### M1-S-076 · Reason codes are unique per domain, retirable, and entity-scoped
- **Rules**: M1-R-H8; PD-279
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /reason-codes {domain:'override', code:'QA1', name_ar, requires_note:true}` twice as `qa.super`; use LE-2's reason code id in an LE-1 write (e.g. an overtime authorisation, M4) ; `GET /reason-codes?domain=override`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: second create → 409 (unique) — code not named in the sources, record; foreign-entity code → `422 ValidationFailed` (PD-279); list carries `total_row_count`; `qa.pm` create → 403
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — spec-derived (see the rule rows)
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M4 (the PD-279 route)

### M1-S-077 · The audit explorer endpoint filters and counts; only governance roles may read it
- **Rules**: M1-R-H9, M1-R-O3
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /audit?entity_type=rule_set&from=2026-09-01&to=2026-09-30&page=1` as `qa.pay`, `qa.audit`, `qa.hr`, `qa.sitemgr`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `qa.pay`, `qa.audit` → 200 with `rows` (page) and `total_row_count` over the whole filter; `qa.hr`, `qa.sitemgr` → 403
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: matrix L609–614 (T5/T6, QA-90)
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M10 (RP-4)

### M1-S-078 · Audit events written by an LE-2 actor carry LE-2 — the known attribution limitation
- **Rules**: M1-R-H1, M1-R-K4
- **Preconditions**: FX-LE2; `qa2.super` writes something audited in LE-2 (e.g. creates a tag)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: read the event
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: n/a
- **Expected DB**: `audit_event.legal_entity_id = LE-2`
- **Predicted at baseline**: `createAuditWriter()` defaults `legal_entity_id` (STATUS P4-T05 carried-forward CRITICAL) → LE-1. This is a **known, recorded** defect; the scenario is its falsifier for the day it is fixed
- **Oracle**: none — third meeting §2.4 (the reserved dimension must be honest)
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

---

## I. Authentication and sessions

### M1-S-080 · Login issues a signed HttpOnly cookie backed by a session row, and `/auth/me` is the shell's bootstrap
- **Rules**: M1-R-I3, M1-R-I4, M1-R-I6
- **Preconditions**: FX-ACC; FX-CLOCK `2026-09-17T09:00+03:00`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /api/auth/login {realm:'staff', login:'qa.pay', password}`; inspect `Set-Cookie`; `GET /api/auth/me` with the cookie; `GET /api/auth/me` without it
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: login `200` `{user:{id, login:'qa.pay', display_name}, realm:'staff'}`; `Set-Cookie: tajwal_session=<signed id>; Path=/; Expires=<login + 12 h>; HttpOnly; SameSite=Lax` (+ `Secure` only when `NODE_ENV=production`); `/auth/me` → `{user, realm:'staff', roles:['payroll_accountant'], permissions:[…allowedPermissions('payroll_accountant')…], scopes:[{kind:'legal_entity', ref:LE-1}], field_visibility:{person:{national_id:'masked',…}, employment_contract:{pay_rate:'visible',…}, …}}`; without cookie → `401 SessionInvalid`
- **Expected DB**: `session(id, user_account_id=qa.pay, realm='staff', expires_at = now + 12h, ip, user_agent, revoked_at NULL)`; `user_account.last_login_at` set; `failed_login_count = 0`
- **Oracle**: none — PD-3; P0 spec §2.8 L273
- **Variants**: `SESSION_TTL_HOURS=1` → `Expires` one hour out; the `SameSite` value is **contradicted** by the threat model (`Strict`, §6.2) → QA-87: assert the spec's `Lax`, record
- **Cross-module**: none

### M1-S-081 · Wrong password, unknown login and wrong realm are indistinguishable 401s
- **Rules**: M1-R-I1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: login with (a) `qa.pay` + wrong password; (b) `nobody` + any; (c) `qa.rep` at `realm:'staff'`; (d) `qa.pay` at `realm:'external'`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: all four → `401 InvalidCredentials` with **identical** `message_ar`/`message_en`; no `Set-Cookie`
- **Expected DB**: (a) `failed_login_count = 1`; (b)(c)(d) `login_failed` events with `actor_id = null` (no row matched in that realm)
- **Oracle**: none — `iam/index.ts` L386–395 states the design; PRD §3.2.9 realms
- **Variants**: response time of (a) vs (b) — no source sets a timing-oracle requirement; record only
- **Cross-module**: none

### M1-S-082 · Five failures lock the account for fifteen minutes — the correct password included
- **Rules**: M1-R-I2; PD-27
- **Preconditions**: `LOGIN_MAX_FAILURES=5`, `LOGIN_LOCK_MINUTES=15`; FX-CLOCK controllable
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: four wrong logins for `qa.hr` → observe; fifth wrong → observe; sixth with the **correct** password at +1 min → observe; advance the clock +16 min; correct password
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: attempts 1–4 → `401`; **5th → `429 AccountLocked`**, `details.locked_until` = now + 15 min (ISO instant, `Z`); 6th (correct) → `429` with the same `locked_until`; after +16 min → `200`
- **Expected DB**: after the 5th: `failed_login_count = 5`, `locked_until` set; after success: `failed_login_count = 0`, `locked_until NULL`; five `login_failed` events, one `login`
- **Oracle**: none — PD-27 (values are configuration; the *property* is the assertion)
- **Variants**: `LOGIN_MAX_FAILURES=3` → lock on the 3rd; a lock that has **expired but not been cleared** (no login since) → a wrong password after expiry starts counting from the stale `failed_login_count` (the code increments from the stored value — is a reset on expiry expected? the sources do not say → record, QA-97)
- **Cross-module**: none

### M1-S-083 · Only `active` accounts may log in
- **Rules**: M1-R-I1, M1-R-M1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: accounts in `invited`, `suspended`, `deactivated`
- **Actions**: login with the correct password for each; then a wrong one for the suspended account
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `401 InvalidCredentials` for all three; the wrong-password attempt on `suspended` still increments `failed_login_count` (the status check comes after the password check)
- **Expected DB**: `login_failed` events with `actor_id` = the account
- **Oracle**: none — P0 spec §1.3 L121 status set; `iam/index.ts` L447–455
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M (lifecycle)

### M1-S-084 · A revoked or expired session row beats a valid signature; logout is immediate
- **Rules**: M1-R-I3
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: login `qa.pay`; (a) `UPDATE session SET revoked_at = now()` (owner) → `GET /auth/me`; (b) fresh login, advance the clock +12 h 1 min → `GET /auth/me`; (c) fresh login, `POST /auth/logout` → `GET /auth/me` with the old cookie; (d) `GET /rule-sets` with a live cookie → check `last_seen_at`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: (a) `401 SessionInvalid`; (b) `401`; (c) logout `200 {ok:true}` + `Set-Cookie` clearing `tajwal_session`; old cookie → `401`; (d) `last_seen_at` advanced
- **Expected DB**: (c) `session.revoked_at` set, `revoked_reason = 'logout'`; one `logout` audit event
- **Oracle**: none — PD-3 "the row is the truth"
- **Variants**: logout with no cookie → `200 {ok:true}` (public, self-service semantics)
- **Cross-module**: none

### M1-S-085 · A forged cookie fails; production refuses to boot on a weak session secret
- **Rules**: M1-R-I3, M1-R-I5, M1-R-P6
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) send `tajwal_session=<a real session id, unsigned>` and `<signed with a different secret>` → `GET /auth/me`; (b) boot the API with `NODE_ENV=production` and `SESSION_SECRET` unset; (c) set to `tajwal-dev-session-secret`; (d) set to a 10-char string; (e) boot with `DATABASE_URL` unset
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) `401` both; (b)(c)(d) the process **exits at boot** with a message naming `SESSION_SECRET` (never serves a request); (e) exits naming `DATABASE_URL`
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — threat model §6.1 (finding) + `session-secret.spec.ts` (fix); the threat model's §12 table is stale (QA-88)
- **Variants**: `NODE_ENV=development` with no secret → boots with the dev secret (allowed)
- **Cross-module**: OPS

### M1-S-086 · Deactivation revokes the account's sessions in the same transaction
- **Rules**: M1-R-I7
- **Preconditions**: `qa.sup` logged in on two devices (two session rows)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /users/{qa.sup}/deactivate {reason:'ترك العمل'}` as `qa.hr`; both old cookies → `GET /auth/me`; login again as `qa.sup`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: deactivate `200`; both cookies → `401`; login → `401`
- **Expected DB**: both `session.revoked_at` set (reason names the deactivation), `user_account.status = 'deactivated'`, `deactivated_by/at/reason`; one `audit_event(action='deactivate', reason)`
- **Oracle**: none — P1 spec §2.5 L284 ("sessions revoked in the same transaction")
- **Variants**: the deactivate fails after the status update (harness fault injection) → **nothing** persisted (one transaction)
- **Cross-module**: none

---

## J. Authorisation

### M1-S-090 · The realm law survives a staff role row inserted directly for an external account
- **Rules**: M1-R-J1, M1-R-K5
- **Preconditions**: `qa.rep` logged in (external, CL-02)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: as owner: `INSERT INTO user_role (user_account_id = qa.rep, role_id = hr, valid_from = '2020-01-01')`; `GET /auth/me`; `GET /users`; `GET /persons?site=JPMC`; `GET /rule-sets`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `/auth/me.roles` does **not** contain `hr` and `permissions` contains no `identity.*`/`iam.*`/`rules.*` code (grants of the other realm are not loaded); `GET /users` → `403`; `GET /rule-sets` → `403`; `GET /persons` → `200` scoped to CL-02 (via `portals.person.read`)
- **Expected DB**: the illegitimate `user_role` row is simply inert (no constraint refuses it — recorded design, DECISIONS L111)
- **Oracle**: none — PRD §7.3 L2297 "never … by configuration error"; threat model §4
- **Variants**: a `portals.*` code granted to a **staff** role → a staff session cannot satisfy it either (`permissionRealm` = external) — assert symmetric
- **Cross-module**: M8 (portals)

### M1-S-091 · Role grants are dated, withdrawable by the minute, and take effect without re-login
- **Rules**: M1-R-J2, M1-R-J7, M1-R-H3
- **Preconditions**: `qa.entry` logged in; FX-CLOCK `2026-09-17 09:00`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: as `qa.super`: `PUT /users/{qa.entry}/roles {grants:[{role:'internal_auditor', valid_from:'2026-10-01', valid_to:'2026-12-31'}], reason:'…'}`; `qa.entry` → `GET /audit`; advance the clock to `2026-10-01 00:30 Asia/Amman` (= `2026-09-30 21:30Z`) → `GET /audit`; advance to `2026-12-31` → `GET /audit`; back to `2026-11-15`: `qa.super` withdraws the grant at `14:07` → `qa.entry` `GET /audit` at `14:08`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: 09-17 → `403`; 10-01 00:30 Amman → `200` (the grant opened at Amman midnight, not UTC); 12-31 → `403` (half-open `[from, to)`); after withdrawal at 14:07 → `403` at 14:08 **the same day** (PD-46 — not at midnight)
- **Expected DB**: `user_role(valid_from='2026-10-01', valid_to='2026-12-31', withdrawn_at='…14:07…')`; two audit events (`grant_role`, withdrawal) with reasons
- **Oracle**: none — PRD §3.2.9 L890–891; PD-46; P1 gate §3a row 10
- **Variants**: `valid_to <= valid_from` → refused by `user_role_valid_range`; the grant with no reason → `422 ReasonRequired`
- **Cross-module**: none

### M1-S-092 · The guard fails closed — and the SSE route is the undeclared handler
- **Rules**: M1-R-J3, M1-R-O5
- **Preconditions**: `qa.super` logged in (holds everything a staff role can)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `GET /api/events` with `Accept: text/event-stream`, wait 35 s; (b) run the route scanner (`scratchpad/routes.tsv` method) over `api/src` — list handlers with no `@RequirePermission`/`@SelfService`/`@Public`; (c) `GET /api/health`, `GET /api/openapi.json` without a cookie
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state** (spec): (a) `200`, `Content-Type: text/event-stream`, at least one `data: {"type":"heartbeat","at":"…Z"}` frame within 30 s; (b) the list is **empty**; (c) `200` both
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: (a) `403 PermissionDenied` with `message_en = 'EventsController.stream declares no permission; add @RequirePermission, @SelfService or @Public'` (`permission.guard.ts` L92–101; `platform/sse.ts` L32–34); (b) exactly one entry: `EventsController.stream` → QA-15 confirmed by execution
- **Oracle**: none — CONVENTIONS §4 L82; P0 spec §4 L323
- **Variants**: no cookie → `401` before the permission check (SessionGuard first)
- **Cross-module**: M4/M6 progress consumers (none exist — PD-292 polling)

### M1-S-093 · The full grid over HTTP: 10 roles × the M1 routes, allowed and denied exactly as the matrix says
- **Rules**: M1-R-J4, M1-R-J6, M1-R-C5, M1-R-D9
- **Preconditions**: FX-ACC (ten sessions)
- **Fixture**: for every M1 route in `routes.tsv` (`/rule-sets*`, `/rule-templates`, `/site-profiles*`, `/tags*`, `/traces/*`, `/completeness-reports/*`, `/dry-run-reports/*`, `/audit`, `/reason-codes`, `/overrides` GET, `/users*`, `/roles*`, `/delegations*`) × ten sessions, with a minimal valid body/params
- **Actions**: call each; classify the status as `allowed` (anything but 401/403) or `denied` (403)
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `allowed` ⇔ the matrix cell for (role, declared code) is `A` (any of the OR-ed codes); every `denied` is `403 PermissionDenied` with `details.required = [declared codes]`, never 401/404
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: `api/test/authz/matrix.ts` (T5/T6 — **build-team authored; no customer sign-off exists → QA-90**)
- **Variants**: the fifteen matrix codes **no route declares** (RULES C5/D9: `rules.rule.update/archive`, `rules.rule_template.create`, `rules.site_profile.clone/update`, `tags.tag.update`, `iam.session.revoke`, `audit.override.propose/approve/reject/apply/void`, `attendance.ot_authorisation.manage` (declared via a constant — verify), `payroll.run.freeze`, `payroll.period.override_blocker`) — list them as **dead permissions** in the result; a permission in `role_permission` that is not in the matrix → the seed is wrong (assert `role_permission` ⊆ matrix allows)
- **Cross-module**: every module's routes get the same treatment in their own module

### M1-S-094 · Segregation of duties is a property of the grid, not only of the guardrail
- **Rules**: M1-R-J5, M1-R-H7
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: compute `rolesAllowed(RULE_AUTHORING_PERMISSIONS) ∩ rolesAllowed(RULE_ACTIVATION_PERMISSIONS)`; likewise `payroll.override.propose` vs `payroll.override.approve`; `disbursement.instruction.hold` vs `.release`; `payroll.period.propose_close` vs `.approve_close`; `payroll.advance.approve` vs `.voucher`; over HTTP: `qa.super` → `POST /rule-sets/{D}/rules` → `403`; `qa.hr` → activate → `403`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: authoring ∩ activation = ∅; close proposal ∩ approval = ∅; hold ∩ release = ∅; advance approval ∩ voucher = ∅ (PRD §7.3 L2300 names these four); override propose ∩ approve — **`{super_admin}` at the baseline** → QA-86
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: PRD §7.3 L2300 (T3) for the four named splits; the override split is build-record only
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M7 (the money-side splits are executed there)

### M1-S-095 · A user cannot grant themselves a role
- **Rules**: M1-R-J7; PD-40
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `qa.super` → `PUT /users/{qa.super}/roles {grants:[…], reason:'…'}`; A-13 as `qa.super` opens own row
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `409 SelfGrant`; A-13 renders the current user's row read-only
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P1 spec §2.5 L287
- **Variants**: `PUT /users/{self}/scopes` → the sources say only roles are self-blocked; record what scopes do (QA-98)
- **Cross-module**: none

### M1-S-096 · The sidebar keeps the matrix's promise; a direct URL to a forbidden screen is a locked view; before the session resolves nothing is denied
- **Rules**: M1-R-J8, M1-R-Q2; PD-31
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: login as U-121 (site supervisor, CEM); read the sidebar; navigate to `#/admin/rule-sets`; login as `qa.super`: confirm A-10 (`rules.rule.update`) is **absent** from the menu; unit-render a page with `permissions = undefined`
- **Expected UI**: U-121's sidebar lists only screens whose `permission` ∈ `me.permissions` (compute from the matrix: e.g. A-6 `lookups.lookup.read` is `A` for site_supervisor, A-9 `rules.rule_set.read` is `D`); `#/admin/rule-sets` → DS-59 locked view (badge «مقفل», no crash, no data); `qa.super` does not see A-10 (deliberate — J5 note); the status bar shows «U-121 · staff»; with `permissions` unresolved the page renders (fail open) and the API answers its own 403
- **Expected API**: n/a
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 spec §5 L331; PD-31
- **Variants**: the 16 P6–P8 screen codes are held by **no role** → those screens are hidden for everyone at the baseline (assert hidden, not a crash) — QA-14
- **Cross-module**: none

### M1-S-097 · The seeded accounts carry the roles the phase-1 spec assigns
- **Rules**: M1-R-J4 (seed ← spec); P1 spec §6 L377
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `SELECT ua.login, r.code FROM user_account ua JOIN user_role ur … JOIN role r …` for the eight seeded accounts
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: n/a
- **Expected DB** (per P1 spec §6 L377): `U-104 payroll_accountant`, `U-112 department_head`, `U-121 site_supervisor`, `U-133 hr`, `U-140 payroll_accountant + client scope CL-01…CL-04`, **`U-152 internal_auditor`**, **`U-160 data_entry`**, `U-171 external_client_rep` (+ someone `super_admin` — the spec names مدير النظام → `super_admin`, who is not among the eight `USERS`)
- **Predicted at baseline**: `api/db/seed/accounts.ts` L18–27 maps `U-140 → project_manager`, **`U-152 → super_admin`**, **`U-160 → site_manager`**; the customer's read-only auditor account holds the top permission (may activate rule sets, approve overrides); no seeded account holds `internal_auditor` or `data_entry` → **QA-99**
- **Oracle**: **T1-adjacent**: the customer's own user list (`packages/seed-data` USERS, role strings «مدقّق داخلي», «مدخلة بيانات», «قراءة فقط — الكل»)
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

---

## K. Data scopes and tenancy

### M1-S-100 · Scopes union within a kind, intersect across kinds; a person is visible through any live contract
- **Rules**: M1-R-K1; PD-45
- **Preconditions**: `qa.sitemgr` with `data_scope` rows to be set by `qa.super` (`PUT /users/{id}/scopes`, reason); person `P-2C` with live contracts at `JPMC` (CL-02) and `GLD` (CL-03)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: scopes `{client CL-02}` → `GET /persons`; add `{client CL-03}` → again; replace with `{client CL-02, site GLD}` → again; `GET /persons/{P-2C}/contracts` under `{client CL-02}`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: (1) CL-02's persons incl. `P-2C`; (2) CL-02 ∪ CL-03 (wider); (3) **CL-02 ∩ GLD** = the persons with a live contract at GLD **and** under CL-02 — `P-2C` visible only if GLD belongs to CL-02 (it belongs to CL-03 → **not** visible; if the fixture's GLD is under CL-02 adjust); (4) only the JPMC contract row; `total_row_count` computed within scope; E-3 shows a «خارج نطاقك» placeholder row count for the hidden GLD contract
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PD-45's reading of the customer's own scope strings («الجولدن + AMCO», «العملاء 1–4»)
- **Variants**: a scope with `valid_to` in the past → ignored; `withdrawn_at` set → ignored immediately
- **Cross-module**: M2 (E-1/E-3)

### M1-S-101 · A repository read without a scope context is a loud failure
- **Rules**: M1-R-K2
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: call a scoped repository method from a unit harness with `ctx = undefined`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: throws `MissingScopeContext` (envelope `500` if reached over HTTP — never an unfiltered result)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — P0 spec §2.8 L275
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-102 · Tenancy probe on every M1 by-id route
- **Rules**: M1-R-K3
- **Preconditions**: FX-LE2 (`qa2.super`); LE-1 ids for: a rule set, a draft's rule, a completeness report, a dry-run report, a trace, a tag (+ member), a user account, a role's field-visibility, a delegation, a reason code
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: as `qa2.super`: `GET /rule-sets/{le1}`, `POST /rule-sets/{le1}/fork`, `GET /rule-sets/{le1}/diff/{le1b}`, `POST /rule-sets/{le1}/completeness-check`, `POST …/rules`, `…/activate`, `…/dry-run`, `GET /completeness-reports/{le1}`, `POST …/acknowledge`, `GET /dry-run-reports/{le1}`, `GET /traces/{le1}`, `GET /tags/{le1}/members`, `POST /tags/{le1}/members`, `PATCH /tags/{le1}/members/{m}`, `POST /users/{le1}/deactivate|reverify|offboard`, `PUT /users/{le1}/roles|scopes`, `GET|PUT /roles/{le1}/field-visibility`, `POST /delegations/{le1}/revoke`, `POST /site-profiles/{le1}/apply`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `404` in the envelope for every one — never 200, never 403 (the caller must not learn the row exists), never 500
- **Expected DB**: nothing written
- **Oracle**: none — CONVENTIONS §5 L91
- **Variants**: `GET /rule-sets` (list) as `qa2.super` → only LE-2 sets, `total_row_count` for LE-2 only; the `roles` table is **global** (not entity-scoped) — `GET /roles/{id}/field-visibility` may legitimately answer 200 for any entity: the sources do not say whether `field_visibility` is per entity → record (QA-100)
- **Cross-module**: every module repeats this for its routes

### M1-S-103 · The company dimension: one default, every scoped table carries it, and the home-entity divergence
- **Rules**: M1-R-K4; PD-248
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `INSERT INTO legal_entity (…, is_default = true)` a second default → constraint; (b) scan `information_schema.columns` for business tables lacking `legal_entity_id` (exclude the allow-list the migration lint uses); (c) PD-248 probe: give `qa.sitemgr` (home LE-1) a `data_scope legal_entity LE-2` row and call `PUT /travel-matrix` (M4 route) — expected per K1: writes under LE-2 (the data scope), not LE-1
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) `legal_entity_one_default` violation; (b) empty list; (c) **per spec** the write lands in LE-2 — **predicted**: it lands in LE-1 (`principal.legalEntityId`, PD-248 recorded divergence)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — third meeting §2.4 L103–117
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M4 (the probe route)

### M1-S-104 · The external rep's world: one client, hidden identifiers, audited reads, no staff endpoint
- **Rules**: M1-R-K5, M1-R-M5, M1-R-L3, M1-R-H4
- **Preconditions**: `qa.rep` (CL-02); HR's `GET /persons` returns N persons (P1 gate: 261 vs the rep's 32 — drift detector)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /persons` as `qa.rep`; `GET /persons/{P-W1}`; `GET /users`; `GET /rule-sets`; `GET /traces/{id}`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: persons → only CL-02's sites, `total_row_count` within scope, every row **without** the `national_id` key (hidden, not `•••`), likewise `passport_no`, `birth_date`, `ss_registered_wage`, `pay_rate`, `billing_rate`, bank fields; one `read` audit event for the list; `/users`, `/rule-sets`, `/traces` → `403`
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PRD §5.8 L1990; P1 gate §3a row 11
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: M2, M8

---

## L. Field-level visibility

### M1-S-110 · The nine sensitive fields × ten roles project exactly as the grid says — masked is «•••» with `_masked`, hidden is absent
- **Rules**: M1-R-L1, M1-R-L2, M1-R-L3
- **Preconditions**: person عتويل (two contracts, May pair `['1.2500','2.2500']` — P1 gate §3a row 2), with `national_id`, `passport_no`, `birth_date`, `ss_registered_wage`, a disbursement profile (iban, wallet_phone), contracts with `pay_rate`, `billing_rate`; FX-ACC ten sessions
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /persons/{عتويل}`, `/persons/{id}/contracts`, `/persons/{id}/disbursement` as each session; compare against `FIELD_GRID`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API** (samples — the full 90-cell table is the assertion): `qa.hr`: `national_id` raw, `pay_rate` raw, `iban` `'•••'` + `_masked.iban = true`; `qa.sup`: `national_id` `'•••'`, `ss_registered_wage` `'•••'` (PD-35), `pay_rate` **key absent**, `billing_rate` absent, `iban` absent; `qa.pay`: `pay_rate` `'1.2500'`/`'2.2500'` raw, `iban` raw, `national_id` `'•••'`; `qa.rep`: **all nine absent**; `qa.audit`: `national_id` `'•••'`, `pay_rate` raw; `qa.entry`: `national_id` raw, `pay_rate` absent; `qa.super`: all raw; a masked value is **never `null`** (PD-26)
- **Expected DB**: `field_visibility` rows = 10 × 9, values = `FIELD_GRID`
- **Oracle**: **T2** for the *fields* (req §4.9 L265: field-level visibility); PRD §7.3 L2298 names the four; the per-role cells are build-authored (QA-90); P1 spec §2.5 L288's blanket sentence disagrees with the matrix for `payroll_accountant` on identity fields (QA-91) — assert the **matrix**, flag the sentence
- **Variants**: the E-2 screen as U-121 shows `•••` and the audit endpoint shows the read (P1 gate §3 item 2)
- **Cross-module**: M2 (E-2/E-3), M7 (payment_instruction.channel_data — phase 5 entity)

### M1-S-111 · A visibility change takes effect on the live session and leaves other roles untouched
- **Rules**: M1-R-L4, M1-R-H3
- **Preconditions**: U-121 (site_supervisor) logged in
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `qa.super`: `PUT /roles/{site_supervisor}/field-visibility {entity:'person', field:'national_id', visibility:'hidden'}` without reason → with reason; U-121 `GET /persons/{P}` (no re-login); `qa.hr` `GET /persons/{P}`; restore to `masked`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: no reason → `422 ReasonRequired`; then `200`; U-121's body has **no** `national_id` key and `_masked` no longer lists it; HR unaffected; after restore U-121 sees `'•••'` again
- **Expected DB**: `field_visibility(role=site_supervisor, person, national_id)` = hidden → masked; two audit events with reasons
- **Oracle**: none — P1 gate §3a row 10
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-112 · A missing visibility row fails open — and the matrix is the only guard; the UI cannot un-mask
- **Rules**: M1-R-L2; PD-25
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) as owner, `DELETE FROM field_visibility WHERE role = site_supervisor AND field = 'national_id'` (owner may delete) → U-121 `GET /persons/{P}`; (b) run `matrix.spec.ts`; (c) grep `app/src` render paths for `national_id`, `iban`, `wallet_phone`, `pay_rate` raw keys
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) `national_id` is **raw** (fail-open, by design) — the scenario documents the exposure window; (b) the suite **fails** on the missing row (the guard); (c) no render path reads a raw sensitive key without going through the `_masked` map
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — PD-25; P0 gate `field-visibility` row
- **Variants**: a **new** sensitive column added by a migration without a matrix row → leaks until the suite runs (the process risk to record in the result)
- **Cross-module**: none

---

## M. External-user lifecycle and delegations

### M1-S-120 · Invitation: realm rules, hashed token, acceptance, replay
- **Rules**: M1-R-M1, M1-R-I8
- **Preconditions**: client CL-03 with contract `CNT-2026-033` (`external_reverify_days = 90`); session `qa.pm` (`iam.external.invite`, `iam.users.invite`); FX-CLOCK `2026-09-17`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /users/invite {realm:'external', login:'rep.cl03', display_name, contact_email, roles:['external_client_rep'], scopes:[{kind:'client', ref:CL-03}]}` **without** `client_id`; again with `client_id: CL-03`; `POST /users/invite {realm:'staff', client_id: CL-03, …}`; `SELECT * FROM user_account WHERE invitation_token_hash = '<raw token>'`; `POST /users/{id}/accept-invitation {token:'wrong', password}`; with the right token; again with the same token; login as `rep.cl03`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: no `client_id` → `422`; with → `201` `status = 'invited'`; staff + `client_id` → `422`; wrong token → `401`; accept → `200`, `status = 'active'`; replay → `401`; login → `200`
- **Expected DB**: raw-token SELECT matches **0 rows** (hashed); `external_user_link(client_id = CL-03, reverify_interval_days = 90, verified_at = 2026-09-17, reverify_due_at = 2026-12-16)`; `invitation_expires_at = invited_at + 72 h`
- **Oracle**: none — P1 spec §2.5 L282; P1 gate §3a row 11
- **Variants**: accept at +73 h → `401` (expired); `external_reverify_days = 120` on the contract → `reverify_due_at = +120 d`
- **Cross-module**: M2 (client, commercial contract)

### M1-S-121 · Re-verification advances the due date; silence suspends — but only if the job runs
- **Rules**: M1-R-M2, M1-R-P2
- **Preconditions**: FX-REP with `reverify_due_at = 2026-12-16`; `rep.cl03` logged in
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `POST /users/{rep}/reverify` as `qa.pm` on `2026-11-01` → read `reverify_due_at`; (b) advance the clock to `2027-02-15` (past the new due date); invoke the `external-reverify-lapse` job function directly (as the P1 spec does); (c) **OPS**: on a deployed instance, do **not** invoke anything, wait past the due date, check the account
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) `reverify_due_at = 2027-01-30` (+90 d from 11-01), `verified_at = 2026-11-01`; (b) `status = 'suspended'`, `audit_event(action='suspend', reason='reverification lapsed')`; the rep's login → `401`; (c) **per PRD §5.8 L1987 "Silence deactivates; it does not extend"** — the account is suspended within a day of the due date
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline for (c)**: nothing happens — no pg-boss instance exists, the schedule is a comment (`external-lifecycle.schedule.ts` L33) → **QA-92** (production control absent)
- **Oracle**: PRD §5.8 L1987 (T3)
- **Variants**: whether the lapse revokes live sessions is unstated → QA-89 (assert the gate's precedent — cookie → 401 — and record)
- **Cross-module**: OPS

### M1-S-122 · Offboarding by Tajwal and by the client's own admin
- **Rules**: M1-R-M3, M1-R-I7, M1-R-J1
- **Preconditions**: FX-REP (`rep.cl03`, `admin.cl03` both external on CL-03); `rep.cl03` logged in
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `POST /users/{rep}/offboard {reason:'انتهت علاقته بالعميل'}` as `qa.pm`; (b) re-seed and repeat as **`admin.cl03`** over HTTP; (c) as `admin.cl03` against a rep of **CL-02**
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state** (PRD §5.8 L1988 "available to both sides"): (a) `200`, `status = 'deactivated'`, `external_user_link.offboarded_at/_reason/_by`, sessions revoked (cookie → 401), audit event with reason; (b) **also `200`** with the same effects; (c) `404` (out of the admin's client) or `403`
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: (b) `403 PermissionDenied` — the route requires `iam.external.offboard` (module `iam` → staff realm); the gate test proves the *service* accepts an external principal but the HTTP door does not → **QA-93**
- **Oracle**: PRD §5.8 L1988 (T3)
- **Variants**: offboard without reason → `422 ReasonRequired`
- **Cross-module**: M8 (a `portals.*` code would be the fix's home)

### M1-S-123 · Commercial-contract expiry cascades to the client's reps — renewals do not
- **Rules**: M1-R-M4, M1-R-I7
- **Preconditions**: CL-03 with **one** live contract `CNT-2026-033` and two active reps logged in
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `PUT /commercial-contracts/{CNT}` setting `valid_to = yesterday` (an edit) — or, if the contract has started, expect `409 DatedRowStarted` and instead close it through the successor/close path the M2 spec provides; (b) before closing, add a **successor** contract (renewal) then end the old one; (c) the daily job path: `valid_to` passes on the clock with no edit
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) both reps `status = 'suspended'` **in the same transaction** as the contract change; `audit_event(action='suspend', reason='انتهاء العقد التجاري CNT-2026-033')`; their cookies → `401`; login → `401`; (b) renewal → **nobody** suspended; (c) per PRD §3.2.9 L916–917 the cascade also happens when the date passes — **predicted**: no job runs (QA-92)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: PRD §3.2.9 L909–917 (T3); P1 gate §3a row 11 (the exact reason string)
- **Variants**: a rep of a client with **two** live contracts, one ending → not suspended ("whose only live contract it was")
- **Cross-module**: M2 (A-1 successor/close)

### M1-S-124 · Delegations are dated, scoped, reasoned records; consulted only in phase 6
- **Rules**: M1-R-M6, M1-R-H1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `POST /delegations {from_user_id: qa.dept, to_user_id: qa.sup, scope_ref: <department>, from_date:'2026-10-01', to_date:'2026-10-14', reason:'إجازة'}` as `qa.pm` (`iam.delegation.create`); `GET /delegations?scope=…`; `POST /delegations/{id}/revoke`; A-18 delegations tab
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `201`; list carries `total_row_count`; revoke → `200` with the row still present (INV-10) and a revocation mark; A-18 lists it read-only with the "phase 6" callout
- **Expected DB**: `delegation` row; audit `create` + revoke event
- **Oracle**: none — PRD §3.2.9 L903–907 (the mechanism for FR-WFL-2); behaviour is M8's
- **Variants**: `to_date < from_date` → 422; `from_user_id = to_user_id` → not stated (record)
- **Cross-module**: M8

---

## N. Money, hours and time primitives

### M1-S-130 · `Money` is exact, string-bound, and has no way out to a float
- **Rules**: M1-R-N1
- **Level**: UNIT (`packages/contracts`)
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: `Money.of("576.9230")`, `Money.of("1.23456")`, `Money.of("1e3")`, `Money.of(0.1)`, `Hours.fromSeconds(3600.5)`, `Hours.fromSeconds(27000)`
- **Actions**: construct; `a.add(b)`, `a.mul(ratio)`, `a.div(Dec(0))`; `JSON.stringify(a)`; `typeof (Money.prototype as any).toNumber`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: `"576.9230"` constructs; `"1.23456"` → `RangeError` (**rejected, not truncated**); `"1e3"` → RangeError (not an exact decimal string); a JS number → `TypeError`; `3600.5 s` → RangeError; `27000 s` → `toDecimalHours() = 7.5` as a `Decimal`; `div` by zero → RangeError; JSON → the string; `toNumber` is `undefined`
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — PRD §3.3 INV-5 L930; P0 spec §2.9 L283–284 (the 6.66-vs-6.67 chaos in the workbooks is the T1 motivation, `qa/SOURCE-MAP.md` DX)
- **Variants**: `Money.of("-0.0001")` allowed; `"0.00000"` (5 zeros) → the sources say "more decimals … rejected" — a trailing-zero string is ambiguous → record
- **Cross-module**: all money modules

### M1-S-131 · `truncate` never rounds — and the bank net is cut to two decimals exactly as seven customer files do
- **Rules**: M1-R-N3
- **Level**: UNIT + CI count
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: `truncate(Dec("0.99999"), 4)`, `truncate(Dec("-0.12345"), 4)`, `truncate(Dec("5.4615"), 2)`, `truncate(Dec("576.923076923"), 4)`, `truncate(Money.of("5.4650"), 2)`
- **Actions**: evaluate; run the call-site counter over `api/src`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: `"0.9999"`, `"-0.1234"`, **`"5.46"`**, `"576.9230"`, `"5.46"` (never 5.47); call sites = exactly the declared list (`money/payroll` 4 dp, `money/disbursement` 2 dp; +2 billing sites when phase 7 lands)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: **T1** — bank net = `TRUNC(net, 2)`: `5.4615 → 5.46` (`analysis/verification-analysis.md` L35) confirmed in 7 workbooks (L62, L92, L193, L211, L297; req §11 L628 invariant 3)
- **Variants**: a third `truncate()` call added anywhere in `api/src` → the CI count fails (negative control); `Math.round` on a Money → `lint:money` fails (S-132)
- **Cross-module**: M6 (`payslip_line.amount`), M7 (`settlement.net_payable`), M9 (billing's two)

### M1-S-132 · `lint:money` refuses every listed pattern and passes the clean fixtures
- **Rules**: M1-R-N2, M1-R-O7
- **Level**: CI
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: the `inv-05` bad fixtures: bare `+` on `Money`; `.toFixed(` on `Hours`; `Math.round(decimal)`; `Number(money)`; `parseFloat(x)` on a Decimal; a migration with `double precision`; a column named `target_hours` outside the projection namespace; a file under `app/src` using `+` on a `Money`
- **Actions**: `pnpm lint:money`
- **Expected UI**: n/a — no screen (unit/CI level)
- **Expected API / backend state**: one failure per bad fixture naming file:line; zero on the ok fixtures; `pnpm gate` includes the lint
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — PRD §3.3 INV-5, INV-2 (3)
- **Variants**: `api/test` is out of scope (PD-78) — a bad pattern there does not fail the lint (assert, so nobody relies on it)
- **Cross-module**: none

### M1-S-133 · Dates are strings, instants are ISO, numerics are strings — on every M1 response
- **Rules**: M1-R-N4, M1-R-N1
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /rule-sets` (`effective_from`, `activated_at`), `GET /users` (`last_login_at`), `GET /audit` (`at`), `GET /tags/{id}/members` (`valid_from`), `GET /dry-run-reports/{id}` (money strings)
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: every DATE field matches `^\d{4}-\d{2}-\d{2}$`; every instant matches `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$` (never `2026-09-07 09:00:00+00`); every money field is a string with ≤ 4 decimals; no JSON number anywhere a money or hours value is carried
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PD-53, PD-241 (defect classes 15–16 in `QA-MASTER.md` §7)
- **Variants**: pin the two regexes in every falsifier (memory `instants-on-the-wire`)
- **Cross-module**: every module's responses

### M1-S-134 · Business "today" is Asia/Amman midnight, not UTC
- **Rules**: M1-R-N5, M1-R-J2
- **Preconditions**: FX-CLOCK settable in UTC
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: set the clock to `2026-05-31T21:30:00Z` (= `2026-06-01 00:30` Amman); call `today()`; run a bodyless completeness check (period default); evaluate a role grant with `valid_from = 2026-06-01`; read `toBusinessDate('2026-05-31T20:59:59Z')`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: `today() = '2026-06-01'`; report `period = '2026-06'`; the grant is **effective**; `toBusinessDate` → `'2026-05-31'` (23:59:59 Amman)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — PRD §3.4 L967; CONVENTIONS §3
- **Variants**: any SQL using `CURRENT_DATE` for a business decision is a defect (PD-79) — grep `api/src` for `CURRENT_DATE` outside partition maintenance; **DST assumption** (none since 2022) → QA-94 (if Jordan reinstated DST the helper must follow the IANA db — assert `Intl` is used, not a fixed +03:00)
- **Cross-module**: M3/M4 (entry-day rule)

### M1-S-135 · Western digits and LTR numerics inside the RTL shell
- **Rules**: M1-R-N6, M1-R-Q3
- **Level**: UI
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open A-9 dry-run table and A-13 in Arabic UI; inspect an amount cell, a job number, a date
- **Expected UI**: digits `0–9` (never `٠–٩`); amounts in `font-mono` with `direction: ltr` inside RTL rows; 4-dp strings shown as delivered (no client-side rounding); negatives red `font-mono`; the page `dir="rtl"` with the sidebar on the right
- **Expected API**: n/a — the UI drives the same routes asserted in the sibling API scenario; no additional API expectation
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PRD §7.5 L2339, DS-51/DS-58
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: every screen

---

## O. API platform conventions

### M1-S-140 · One envelope for every failure — including the ones nobody wrote a handler for
- **Rules**: M1-R-O1, M1-R-O4, M1-R-F5
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: provoke each: `401` (no cookie), `403` (S-093), `404` unknown route `GET /api/nope`, `404` tenancy (S-102), `409` (S-011), `422` (S-001), `429` (S-082), `500` (S-101 via a harness fault)
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: every body has exactly `code, message_ar, message_en, details, trace_id` (details may be `{}`); `trace_id` also appears in the structured log line for the request; the unknown-route `code` is a member of `DOMAIN_ERROR_CODES` or a documented platform code — **not named by any source** → QA-95 (record the value)
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — CONVENTIONS §4 L78
- **Variants**: a Nest-native `ConflictException` leaking (no `message_ar`) is a defect class (PD-251)
- **Cross-module**: all

### M1-S-141 · Idempotency: replay, conflict, concurrency, and the released claim
- **Rules**: M1-R-O2; PD-97
- **Preconditions**: `qa.hr`; draft `D`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) `POST /tags {code:'IDEM1', …}` with `Idempotency-Key: K1` twice; (b) `Idempotency-Key: K1` with `code:'IDEM2'`; (c) two concurrent `POST /rule-sets/{D}/fork` with `K2`; (d) `POST /rule-sets/{D}/rules` with `K3` and an **invalid** body (422), then again with `K3` and a **valid** body; (e) `GET /tags` with `Idempotency-Key: K4`; (f) `qa.pay` sends `K1`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: (a) identical status+body, **one** tag row; (b) `422 IdempotencyKeyConflict`; (c) one fork row, both responses carry the same new id; (d) first → the **real** `422 ValidationFailed` (not a 500 about `idempotency_key`), second → `201` (the claim was released); (e) ignored — a fresh list; (f) `qa.pay`'s `K1` is a **different** claim (keyed by actor) → a new tag or its own conflict, never `qa.hr`'s stored response
- **Expected DB**: `idempotency_key` rows: `(K1, qa.hr, complete)`, `(K2, …, complete)`, `(K3, qa.hr, complete)` after the second call — never a deleted row (INV-10)
- **Oracle**: none — CONVENTIONS §4 L73; PD-97 (defect class 7)
- **Variants**: a replay after the claim `expires` (the interceptor comment mentions expiry — the TTL is not stated in the sources → record)
- **Cross-module**: M4 (offline outbox replay depends on this — PD-178/PD-299)

### M1-S-142 · Every M1 list endpoint states its full-set row count
- **Rules**: M1-R-O3
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: for `GET /rule-sets`, `/tags`, `/tags/{id}/members`, `/audit`, `/users`, `/users/external`, `/reason-codes`, `/overrides`, `/delegations`, `/rule-templates`, `/site-profiles`: request `page=1` with a page size smaller than the set, then `page=2`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API**: `{rows, total_row_count, totals}`; `total_row_count` identical on both pages and equal to the owner-SQL `COUNT(*)` under the same filter and scope; `rows.length ≤ page size`
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: **T1 for the motivation** — case L2 (`42,368 JOD` hidden by a filter; req §7 rule 6 L361); the endpoint shape is CONVENTIONS §4 L77
- **Variants**: a filter that matches nothing → `total_row_count = 0`, `rows = []`
- **Cross-module**: M4 (`inv-09-grid-totals`)

### M1-S-143 · Health and OpenAPI are public and truthful
- **Rules**: M1-R-O6
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `GET /api/health`, `GET /api/openapi.json` without a cookie; compare three M1 request schemas in the OpenAPI document with `packages/contracts` (login, invite, rule create)
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: `200` both; the schemas match the Zod contracts (generated, not hand-written)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — CONVENTIONS §2
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

---

## P. Schema-level invariants and operations

### M1-S-150 · INV-10 at the grant level, table by table
- **Rules**: M1-R-P1, M1-R-P3
- **Level**: DB as `APP_DATABASE_ROLE`
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: for every business table in `information_schema.tables` (public schema, excluding partitions' parents' children duplicates): `DELETE FROM <t> WHERE false`; for `audit_event`, `exception_ledger_entry`, `resolution_trace`: `UPDATE <t> SET … WHERE false`; for `punch_event`: `UPDATE punch_event SET cleaning_state = cleaning_state WHERE false` and `UPDATE punch_event SET raw_badge = raw_badge WHERE false`; search `pg_proc` for `SECURITY DEFINER` functions
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: every DELETE → `insufficient_privilege`; the three UPDATEs → `insufficient_privilege`; `punch_event` column-level: the six granted columns succeed, others fail (PD-107); no `SECURITY DEFINER` function (PD-65); **P3**: every enum-like column is `TEXT` with a `CHECK (col IN (...))` (scan `pg_constraint` for CHECKs on `status`/`kind`/`action`/`realm` columns; no Postgres `ENUM` type exists in the schema); migration files are numbered `0PNN_<slug>.sql` and `git log --follow` shows none edited after its landing commit
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — PRD §3.3 INV-10 L935; req §4.9 (audit as evidence)
- **Variants**: `idempotency_key` is a business table too — DELETE refused (PD-97's root cause)
- **Cross-module**: none

### M1-S-151 · Partitions exist ±12 months, the maintenance job is idempotent — and thirteen months out every audited write dies unless the job runs
- **Rules**: M1-R-P2, M1-R-H1
- **Preconditions**: a migrated DB; note the migration date `M0`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) list partitions of `audit_event`, `resolution_trace`, `punch_event`; (b) call the partition-maintenance function twice for month `M0+13`; (c) **OPS/time-travel**: set the clock to `M0 + 13 months`, perform any audited write (e.g. create a tag) on an instance where **nothing** has created that month's partition
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: (a) `M0−12 … M0+12` present for all three; (b) after the first call `M0+13` exists, the second call is a no-op (no error, no duplicate); (c) **per P0 spec §7 L350** the partition for month `M+1` exists by the 20th of month `M`, so the write succeeds
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline for (c)**: `no partition of relation "audit_event" found for row` — the write, and with it the whole request transaction, fails: **every audited write in the system stops** thirteen months after install (`partition-maintenance.schedule.ts` is a comment; no pg-boss instance) → **QA-92**, severity: outage with a known date
- **Oracle**: PRD §7.4 L2316–2324 (T3)
- **Variants**: the cold-tier move is DD-13-deferred — assert no partition is ever **dropped** by any script (`grep -r "DROP TABLE" ops/ api/db`)
- **Cross-module**: OPS

### M1-S-152 · Seeding is idempotent and never mints catalogue rows at runtime
- **Rules**: M1-R-P4; PD-233
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: `pnpm db:seed` twice → `SELECT count(*)` per table; `pnpm db:seed` with `SEED_DEFAULT_PASSWORD` unset; grep `api/src` for `INSERT INTO role`
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: identical counts; the seed refuses with a message naming `SEED_DEFAULT_PASSWORD`; no production `INSERT INTO role`
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — P0 gate `seed-idempotent`; CONVENTIONS §7
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-153 · Backup and restore round-trip, with the RTO measured
- **Rules**: M1-R-P5
- **Level**: OPS
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: on a seeded instance with ≥ 1 stored object: `ops/backup.sh` (note the target, `BACKUP_OFFSITE_TARGET`); `ops/restore.sh` into `tajwal_restore`; compare `count(*)` for **every** table and the attachments' `sha256` against `stored_object`; time the whole restore from "decision" to "API answering `/api/health` against the restored DB"
- **Expected UI**: n/a — operations level
- **Expected API / backend state**: counts equal for every table; every `stored_object` sha256 matches a restored file; RTO ≤ 4 h (PRD §7.6) — **record the measured figure**; RPO = the backup cadence (threat model §8: **not** ≤ 15 min)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: none — P0 gate §3 item 9; PRD §7.6
- **Variants**: restore with the attachments volume missing → the restore must **fail loudly**, not silently succeed on the DB alone (the sources imply "included in the backup set" — record the actual behaviour)
- **Cross-module**: OPS

### M1-S-154 · The dependency law holds tree-wide, not on one edge
- **Rules**: M1-R-P7
- **Level**: CI / static
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: (a) run `gates/p4/dependency-law.spec.ts`; (b) write a throw-away import from `api/src/money/billing/*` into `api/src/money/payroll/*` (siblings), from `api/src/operations/attendance/*` into `api/src/money/*`, and a deep import bypassing a module's `index.ts`; run `pnpm gate`
- **Expected UI**: n/a — no screen (unit/CI level)
- **Expected API / backend state** (CONVENTIONS §1 L35): every one of (b) fails the gate with a named violation; (a) green
- **Expected DB**: see *Expected API / backend state* above
- **Predicted at baseline**: only the classification → money edge is detected; the three (b) violations pass `pnpm gate` (no dependency-cruiser or equivalent) → QA-102
- **Oracle**: none — CONVENTIONS §1; PRD §2.3
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: all

---

## Q. Shell and login UI

### M1-S-160 · Login page, auth boundary, 401 routing, deep-link preservation
- **Rules**: M1-R-Q1, M1-R-I6
- **Level**: UI
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: logged out, open `#/admin/rule-sets`; observe; log in as U-104; observe the landing route; from any screen, revoke the session server-side, click anything
- **Expected UI**: the login screen (Desktop density, Arabic labels, Western digits) is shown at the deep link; after login the app lands on `#/admin/rule-sets` (P0 gate §3 item 8); a 401 mid-session routes to login without a crash and without losing the current route; the status bar shows «أحمد الرياحي · staff»
- **Expected API**: n/a — the UI drives the same routes asserted in the sibling API scenario; no additional API expectation
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P0 spec §5 L330; P0 gate §3 items 1 and 8
- **Variants**: wrong password → the `message_ar` from the envelope is shown; a locked account → the 429 message with the time
- **Cross-module**: none

### M1-S-161 · A-13: the role matrix, dated grants, scopes, field visibility — every mutation asks for a reason
- **Rules**: M1-R-J2, M1-R-J7, M1-R-L4, M1-R-H3
- **Level**: UI
- **Preconditions**: login `qa.super`
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open `/admin/users`; tabs users · matrix · fields; grant `qa.entry` a dated role without a reason, then with; set a scope; change `person.national_id` for site_supervisor; open own row
- **Expected UI**: each mutation dialog demands a reason (submit disabled without one); the grant shows its `[from, to)` range; own row read-only; the fields tab shows the 10 × 9 grid with `visible/masked/hidden`
- **Expected API**: n/a — the UI drives the same routes asserted in the sibling API scenario; no additional API expectation
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — P1 spec §5 L358; gate §3a row 10
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-162 · DS-59: an activated set is visibly locked in A-10 — no toast, no error
- **Rules**: M1-R-Q2, M1-R-D2
- **Level**: UI
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: open `/admin/rule-editor?set=<v1>`; try to change a field; try to save
- **Expected UI**: «مقفل» badge, disabled fields (DS-33 styling), dark header; save disabled; **no** error toast and **no** request sent
- **Expected API**: n/a — the UI drives the same routes asserted in the sibling API scenario; no additional API expectation
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Oracle**: none — PRD §7.5 DS-59 L2335; P0 gate §3 item 3
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

### M1-S-163 · Accessibility re-check of the audited tokens on the M1 screens, and a keyboard path through A-10
- **Rules**: M1-R-Q5, M1-R-Q4
- **Level**: UI (manual)
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: measure contrast on A-9/A-10/A-12/A-13 for `text-slate-400` on white, disabled fields (DS-33), `text-[9px]` badges, the focus ring on inputs; complete "add a `ph_multiplier` rule for JPMC excluding one person" on A-10 with the keyboard only
- **Expected UI**: n/a — no screen in this path (API/DB level); where a screen renders the same state it is named under *Variants* or in the sibling UI scenario
- **Expected API / backend state**: the P0 audit's figures reproduce (slate-400/white **2.56:1 FAIL**, DS-33 **4.34:1 FAIL**, badges pass, focus ring 3.36:1 vs white pass / 2.48:1 vs the field border **fail**) — these are **open DS findings**, not regressions (QA-96); every action reachable by keyboard; no meaning carried by colour alone (locked/active/draft states also carry text or a badge)
- **Expected DB**: see *Expected API / backend state* above
- **Oracle**: `docs/ops/a11y-tokens.md` §7 (T5)
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: every screen

### M1-S-164 · The Home page no longer claims to show demo data
- **Rules**: M1-R-Q6
- **Level**: UI
- **Preconditions**: seeded DB at `QA-BASELINE-1`; the sessions/fixtures named under *Fixture* and *Actions* (FX-ACC unless stated)
- **Fixture**: no data beyond what *Preconditions* and *Actions* name — the request bodies / inputs listed there are the exact fixture
- **Actions**: as described under *Expected* — open the screen / call the route named there and observe
- **Expected UI**: no «بيانات تجريبية» subtitle once the screens are wired to the API
- **Expected API**: n/a — the UI drives the same routes asserted in the sibling API scenario; no additional API expectation
- **Expected DB**: no state change expected beyond what *Expected API* names (a refused call writes nothing — not even an audit event)
- **Predicted at baseline**: the subtitle is still there (`app/src/pages/Home.tsx`)
- **Oracle**: none — a prototype leftover
- **Variants**: none identified in the sources beyond those stated; a tester finding one records it under QA-80
- **Cross-module**: none

---

## Index

| Section | Scenarios | Rules covered |
|---|---|---|
| A Targeting | S-001…006 | A1–A7 |
| B Resolution | S-010…014 | B1–B7 |
| C Templates | S-020…024 | C1–C6 |
| D Versions/activation | S-030…036 | D1–D10 |
| E Completeness | S-040…046 | E1–E8, R2 |
| F Trace | S-050…052 | F1–F5, R1 |
| G Profiles | S-060…061 | G1–G3 |
| H Audit/override | S-070…078 | H1–H9 |
| I Auth/sessions | S-080…086 | I1–I8 |
| J Authorisation | S-090…097 | J1–J8 |
| K Scopes/tenancy | S-100…104 | K1–K5 |
| L Field visibility | S-110…112 | L1–L4 |
| M External lifecycle | S-120…124 | M1–M6 |
| N Primitives | S-130…135 | N1–N6 |
| O API conventions | S-140…143 | O1–O6 |
| P Schema/ops | S-150…154 | P1–P7 |
| Q Shell/UI | S-160…164 | Q1–Q6 |

**92 scenarios.** Scenarios whose *Predicted at baseline* differs from the expected result (the first ones to run): **S-024, S-035, S-061, S-078, S-092, S-097, S-103(c), S-121(c), S-122(b), S-123(c), S-151(c), S-154, S-164** — plus the unresolved rule questions QA-79…QA-102.
