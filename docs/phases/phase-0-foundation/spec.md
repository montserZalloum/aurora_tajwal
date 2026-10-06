# Phase 0 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Everything marked `PLAN:` is an addition to the PRD text, with its reason.

## 1. Domain model

### 1.1 Platform and company dimension

```
legal_entity(id, code, name_ar, name_en, tax_id, is_default bool, created_at)
    -- PRD §3.2.1 / FR-PAY-17(f): exists from day one, initialised to exactly one row (code 'TAJWAL').
    -- PLAN: third meeting §2.4 — every scoped business table created in ANY phase carries
    --       legal_entity_id NOT NULL DEFAULT (the default row). Enforced by a migration lint
    --       (a test scans information_schema for business tables without the column).

idempotency_key(key TEXT, actor_id, method, path, request_hash, response_status, response_body jsonb,
                created_at, UNIQUE (key, actor_id))
    -- PLAN: CONVENTIONS §4 — every mutating endpoint. A replay with the same key+actor returns
    --       the stored response; a replay with a different request_hash is 422.

session(id, user_account_id, realm, created_at, last_seen_at, expires_at, ip, user_agent, revoked_at)
    -- PLAN: PD-3 — signed cookie carries session.id; the row is the truth.

stored_object(key TEXT PRIMARY KEY, bucket, sha256, size_bytes, content_type, uploaded_by, uploaded_at,
              legal_entity_id)
    -- PLAN: the ObjectStore ledger. Phase 3 uses it for overtime_authorization.document_key
    --       and import files; the local-volume adapter writes under $TAJWAL_OBJECT_ROOT/<bucket>/<key>.
```

### 1.2 Rules and governance (PRD §3.2.8, kept verbatim where quoted)

```
rule_set(id, legal_entity_id, name, status, effective_from, effective_to, version int,
         created_by, created_at, superseded_by NULL, activated_by NULL, activated_at NULL,
         dry_run_report_id NULL, forked_from_id NULL, kind)
    status ∈ {draft, dry_run_ready, active, superseded, retired}
    kind   ∈ {system, site_profile}        -- PLAN: profiles are rule sets (see 1.4)
    -- AD-2 / §9.4 guardrail 2: versioned and effective-dated, NEVER edited in place.
    -- INV-15: a trigger rejects UPDATE on rule_set and rule when status ∉ {draft, dry_run_ready}
    --         except for the columns status/superseded_by/activated_* moved by activate().
    -- Guardrail 3: activate() requires dry_run_report_id NOT NULL and a completeness report
    --              with zero errors for the same version hash.

rule(id, rule_set_id, kind, targeting jsonb, priority int, scope_level int,
     template_id, parameters jsonb, notes, sort_order)
    kind ∈ {pay_model, rest_proration, ph_multiplier, rest_day_multiplier, holiday_allowance,
            ot_rule, ot_authorization, rounding, allowance_proration, ss_policy, ss_allocation,
            leave_policy, qualifying_day, grace_policy, transition_day, midnight_ph,
            billing_recognition, billing_ot, fingerprint_exempt_policy, queue_sla,
            correction_policy, income_tax, eos, classification_source}
    -- Layer 1 targeting (closed attribute set + tags), Layer 2 priority, Layer 3 template.
    -- PLAN: income_tax, eos, classification_source are kinds so the completeness check sees them
    --       (PRD §3.2.8: "a parameter that is not a kind is invisible to it").
    -- scope_level is DECLARED by the author and VALIDATED on save: it must equal the most
    --   specific scope attribute present in targeting (a rule with a person condition is
    --   scope_level = person, never lower). Levels:
    --   system 0 · client 1 · commercial_contract 2 · site 3 · department 4 · period 5 · person 6 · record 7
    -- UNIQUE (rule_set_id, kind, targeting, priority) is NOT enforced — two identical rules are
    --   an ambiguity the completeness check reports, not a constraint error.

rule_template(id, kind, code, template_version int, parameter_schema jsonb, implementation_key,
              supersedes_template_id NULL, compatible_with_snapshots_from date, created_at,
              UNIQUE (kind, code, template_version))
    -- Layer 3 is an ENUMERATED template, never a free formula.
    -- TEMPLATE VERSIONING: templates are versioned and never mutated. A new template version
    --   is a NEW row; activated rule sets keep pointing at the version they were activated
    --   against. Removing a template version requires proving no live snapshot resolves to it —
    --   a migration gate, checked in CI (a test that scans rule.template_id of non-draft sets).
    -- parameter_schema is JSON Schema generated from the Zod schema in packages/contracts
    --   (src/rules/templates/<kind>.ts); every field is required and carries a default
    --   (guardrail 1). The seed asserts this for every registered template.

tag(id, legal_entity_id, code UNIQUE, name_ar, applies_to TEXT[], created_at, retired_at NULL)
    applies_to ⊆ {person, contract, record, department}
    -- PLAN: third meeting §5.4 — contract is a first-class target; attendance type is never a tag.
tag_membership(tag_id, subject_kind, subject_ref, valid_from, valid_to NULL, granted_by, reason)
    -- PLAN: dated membership so a rule that targets a tag resolves as-of a date.

resolution_trace(id, subject_ref jsonb, produced_value jsonb, steps jsonb, rule_set_id,
                 computed_at timestamptz, legal_entity_id)
    PARTITION BY RANGE (computed_at)   -- monthly; PRD §7.4
    -- §4.5. Not logging: a first-class, queryable, retained structure. Append-only grants.

reason_code(id, legal_entity_id, domain, code, name_ar, requires_note bool, requires_approval bool,
            retired_at NULL, UNIQUE (domain, code))

override(id, legal_entity_id, subject_ref jsonb, computed_value jsonb, applied_value jsonb,
         money_effect NUMERIC(18,4) NULL, reason_code_id, note, status,
         proposed_by, proposed_at, approved_by NULL, approved_at NULL, applied_at NULL,
         voided_by NULL, voided_at NULL, rule_id NULL, accounting_period_ref NULL)
    status ∈ {proposed, approved, applied, rejected, void}
    -- BR-16 (the Kayed rule): every deviation is a reasoned, logged decision.
    -- PLAN (third meeting §5.2): the override is the ACTION. It has state, a mandatory reason,
    --   an approver, a money effect computed and shown BEFORE approval, a link to the subject
    --   line, and it cannot be applied after the subject's period is closed (phase 5 enforces).
    --   Permission: override.propose / override.approve are separate and is_sensitive.

exception_ledger_entry(id, override_id, at, actor_id, subject_ref jsonb, computed_value jsonb,
                       applied_value jsonb, delta NUMERIC(18,4) NULL, reason_code_id, note,
                       legal_entity_id)
    -- PLAN (third meeting §5.2): the RECORD. Written by a trigger when override.status becomes
    --   'applied' (and again on 'void', with the reversal). Append-only grants; no UPDATE/DELETE.
    --   RP-3 (phase 8) is a report over this table; "~200 invisible cells" become these rows.

audit_event(id, at timestamptz, actor_id, actor_role, realm, entity_type, entity_id, action,
            before jsonb, after jsonb, reason, ip, station, request_id, legal_entity_id)
    PARTITION BY RANGE (at)            -- monthly; read events go to a shorter cold tier later
    action ∈ {create, update, archive, read, login, logout, activate, fork, approve, reject, …}
    -- Append-only. No UPDATE, no DELETE grant on this table for the application role.
```

### 1.3 IAM (PRD §3.2.9)

```
user_account(id, realm, login UNIQUE per realm, display_name, person_id NULL, client_id NULL,
             status, password_hash NULL, mfa_enrolled bool DEFAULT false, last_login_at,
             created_by, created_at, deactivated_by NULL, deactivated_at NULL, deactivation_reason NULL,
             legal_entity_id)
    realm  ∈ {staff, external}     -- SEPARATE REALMS, §7.3: a staff scope cannot be granted to an
                                   -- external identity by any configuration path; checked on realm.
    status ∈ {invited, active, suspended, deactivated}
    -- person_id / client_id are plain columns in P0 (no FK yet); phase 1 adds the FKs.

role(id, code UNIQUE, name_ar, realm, is_system bool)
    -- the eight base roles (§5.8): super_admin · project_manager · site_manager · site_supervisor ·
    --   department_head · external_client_rep (realm external) · hr · payroll_accountant
permission(id, code UNIQUE, module, action, is_sensitive bool)
    -- code = '<module>.<entity>.<action>', e.g. rules.rule_set.activate (is_sensitive = true)
role_permission(role_id, permission_id, PRIMARY KEY (role_id, permission_id))
user_role(user_account_id, role_id, granted_by, granted_at, valid_from, valid_to NULL)
    -- DATED. A role grant expires; it is not revoked by memory.
data_scope(id, user_account_id, scope_kind, scope_ref, valid_from, valid_to NULL)
    scope_kind ∈ {legal_entity, client, site, department, work_package}
    -- Applied as a MANDATORY predicate on every query in the operations and money modules —
    --   server-side, not a UI filter. In P0 the predicate mechanism exists and is unit-tested
    --   against rules tables scoped by legal_entity; phase 1 adds the client/site/department joins.
field_visibility(role_id, entity, field, visibility, PRIMARY KEY (role_id, entity, field))
    visibility ∈ {visible, masked, hidden}
    -- §7.3: salary, ss_registered_wage, national_id and bank coordinates are each independently
    --   maskable. Enforced by projection filtering server-side. P0 seeds the rows for the
    --   entities phase 1 will create so the matrix is complete before the data exists.
```

`delegation` and `external_user_link` are phase 1.

### 1.4 Site profiles

PRD §4.4 guardrail 4: Phosphate · Maint · Golden · Shutdown ship as four ready-made profiles; a new site is configured by picking the nearest and adjusting.

```
site_profile(id, legal_entity_id, code UNIQUE, name_ar, description, rule_set_id, cloned_from_id NULL,
             created_at)
    -- PLAN: a profile IS a rule_set of kind = site_profile whose rules carry the placeholder
    --   token '$PROFILE' in a site condition. As SHIPPED (PD-32) that condition is
    --   `site not_in ['$PROFILE']`, not `site eq '$PROFILE'`: read as `eq` it matches no cohort
    --   the completeness check enumerates, so every profile would fail its own check with a gap
    --   on every kind — the opposite of what gate.md requires. apply() must therefore find a
    --   profile's rules by the TOKEN, not by an `eq`. clone() copies the rule set (new draft
    --   version, same rules).
    --   apply(profile, site) — phase 1 — copies the rules into the active system rule set's
    --   successor draft with site = <that site>, then the normal fork → dry run → activate path runs.
```

Profile values come from `requirements.md` §9.1 (observed per-site parameters) and PRD §4.3 defaults. Where §9.1 gives a value the profile carries it; otherwise the template default. Every parameter is present (guardrail 1).

## 2. Behaviour

### 2.1 Targeting (Layer 1)

Grammar (`packages/contracts/src/rules/targeting.ts`, Zod):

```
Targeting   := Group
Group       := { all: Node[] } | { any: Node[] } | { not: Node }
Node        := Group | Condition
Condition   := { attr: Attr, op: Op, value: Scalar | Scalar[] | DateRange }
Attr        := legal_entity | client | commercial_contract | site | department | contract_type
             | attendance_type | job_title | grade | nationality | tag | date_range
             | person                       -- PLAN: third meeting §4.2 — include/exclude persons
Op          := eq | in | not_in | between (date_range only) | has (tag) | lacks (tag)
```

- The attribute set is **closed**; a condition on any other attribute is a 422 at save time.
- `person` with `in` = "only these persons"; `person` with `not_in` = "everyone matching the rest, except these". Both make `scope_level = person` (the PRD's "per-person overrides enter as rules at scope_level = person").
- The compiler produces two things from one AST: `matches(subject): boolean` (used by the resolver) and a SQL fragment over the cohort view (used by the completeness check). A property test asserts the two agree on 1,000 random subjects.
- A `TargetingSubject` is the attribute vector `{legal_entity, client, commercial_contract, site, department, contract_type, attendance_type, job_title, grade, nationality, tags: string[], person_id, date}`. In P0 subjects come from `packages/seed-data` (see §6); in phase 1 from `employment_contract`.

### 2.2 Resolution (Layer 2) — PRD §4.2, verbatim in behaviour

```
resolve(kind, subject, date):
    set   := rule_set active on `date` for subject.legal_entity (decision time)
    cands := rules of `kind` in `set` whose targeting matches subject
    order cands by (scope_level DESC, priority DESC)
    if |cands| = 0                                       -> raise NoRuleResolves(kind, subject)
    if cands[0] and cands[1] tie on (scope_level, priority) -> raise AmbiguousRuleResolution(kind, subject, [r0, r1])
                                                             -- HALT. No rule_id tiebreak. Ever.
    emit trace step {kind, matched: [ids], won: r0.id, because: "scope=<level>(<value>) > scope=<…>", template, rule_set_version}
    return (r0, r0.parameters merged over template defaults)
```

`AmbiguousRuleResolution` and `NoRuleResolves` are `409` at the API with both rule ids and the subject in `details`; a payroll run (phase 5) halts on them.

### 2.3 Trace (PRD §4.5)

`resolution_trace.steps` is the JSON array of the PRD's example: step kinds `pay_model | parameter | input | formula | rounding | override`, each with `from` (the scope or source it was inherited from). The `pay_model.monthly` evaluator (§2.6) produces exactly the PRD's example trace for the golden case, and `app/src/ui/Trace.tsx` renders it unchanged. `GET /api/traces/{id}` must return in < 200 ms with 100k seeded rows (index on `id` inside the partition key range; the API requires `computed_at` month in the id or as a query param — use ULIDs whose time part is the partition key).

### 2.4 Completeness check (PRD §4.6, extended by the third meeting §5.3)

```
cohorts := CohortSource.enumerate(period)
    -- DISTINCT attribute vectors over the live population, projected on EVERY targetable
    --   attribute including tag_set and person_id; equivalence-class reduction
    --   (two subjects with the same vector are ONE cohort). Corpus scale ≈ 10^3 classes.
for each rule_kind in registered kinds:
    for each cohort:
        matches := rules of this kind whose targeting matches the cohort
        |matches| = 0                                   -> ERROR gap
        top two tie on (scope_level, priority)          -> ERROR ambiguous     (the SAME condition §2.2 halts on)
        for each parameter of the winner's template:
            no value and no default                     -> ERROR missing_default
    additionally (all reported with the cohort and the rules involved):
        premium_denominator <= basic_denominator for every resolved cohort      (INV-16 / BR-3)  -> ERROR denominator_inversion
        resolved premium hourly rate < basic hourly rate                        -> WARNING requires acknowledgement
        leave tiers contiguous WITHIN each condition_kind and cover [1, max_days] -> ERROR
        leave_accrual_window set for every leave_type                            -> ERROR
        every referenced price_list_item exists for every billing title in use   -> ERROR (phase 1+ data; P0 asserts the check runs and passes vacuously)
        every commercial_contract has a correction_policy                        -> ERROR (phase 1+; vacuous in P0)
        every queue_item kind has a queue_sla                                    -> ERROR
        ss_allocation resolves to exactly one contract per multi-contract person -> ERROR (vacuous in P0)
        every cohort with overtime_eligible = true resolves an ot_authorization  -> ERROR
```

The output is a **report**, persisted (`completeness_report(id, rule_set_id, version_hash, ran_at, error_count, warning_count, rows jsonb)`), each row `{severity, code, kind, cohort, rules: [ids], parameter?, message_ar, fix_link}` where `fix_link` is the A-10 deep link `/admin/rule-editor?set=<id>&rule=<id>&param=<name>` (third meeting §4.3). Activation requires a report with `error_count = 0` for the current `version_hash`; warnings require an acknowledgement recorded on the report.

### 2.5 Versions, fork, activation, dry run (PRD §4.4 guardrails)

- `fork(set)` → a new `draft` row with `version + 1`, `forked_from_id`, all rules copied (new ids), pointing at the **same** template version rows.
- `activate(draft)` (permission `rules.rule_set.activate`, sensitive, audited): requires `dry_run_report_id` and a clean completeness report for the same `version_hash`; sets `status = active`, `effective_from`, marks the previously active set `superseded` with `superseded_by`, all in one transaction. Rules of an active set are frozen by trigger (INV-15). Segregation of duties: `activated_by ≠ created_by` when more than one staff account exists (§7.3 "rule authoring vs rule activation").
  **REVISED by PD-582 (owner decision 28 Sep 2026; the orchestrator records the PD entry).** `activate()` takes an optional backdated `effective_from` (absent = today, unchanged). A past date is accepted exactly when EVERY month from it through today — in the set's legal-entity scope — is open/reopened or has NO `accounting_period` row (open by convention). If any month in that window carries a `proposed` or `closed` row, the activation is refused with a typed 422 (`ValidationFailed`, `details.condition` and `details.blockingMonth`, the FIRST blocking month): closed history stays immutable. There is deliberately NO "earliest open period" bound — PD-572 also refused a date before the entity's earliest tracked `open`/`reopened` month, which contradicted the no-row-is-open convention, so PD-582 drops it; a backdate into a month before that period is allowed when the whole-window scan finds no `proposed`/`closed` month, and `GET /rule-sets/{id}/activation-preview` no longer returns `earliestOpenMonth`. When accepted, EVERY system set whose window intersects `[effective_from, ∞)` is cut at that date — or EMPTIED (`effective_from = effective_to = its own start`, an empty `[x, x)` range that governs no date) when its whole window lay after the date — and the new set governs from the backdate. That replaces PD-572's `before_predecessor` refusal: a backdate may retire a predecessor activated later than it, without deleting any row (the activation audit's `after.superseded_ranges` records the ranges it cut). Ranges stay contiguous and non-overlapping (`rule_set_system_windows_disjoint`, migration 0406). The activation hook reprocesses from the backdated date; because the whole affected window is open, no period can be skipped as closed (`closedPeriodsSkipped = 0` by construction, asserted). `GET /rule-sets/{id}/activation-preview` runs the SAME evaluator, so the dialog and the activation cannot disagree; when refused it names `blockingMonth`.
- `dry_run(draft, period)` → `dry_run_report(id, rule_set_id, version_hash, period, ran_at, rows jsonb, summary)`; rows are per subject `{subject, before: Money, after: Money, delta: Money, trace_before_id, trace_after_id}`. It applies the draft version and the currently active version to the same population and inputs through the `DryRunEvaluator` interface. **P0 ships `MonthlyEvaluator`** (§2.6) over seed-data inputs; phase 5 replaces the evaluator with the real payroll computation over the last closed accounting period. The report shape does not change.

  **SUPERSEDED IN PART by PD-568 (RE-008, 26 Sep 2026 owner decision 2).** The paragraph above describes P0's OWN scope — one evaluator, one template, priced over a seed cohort — and stayed true through phase 5 for every kind except `pay_model.monthly`: 25 of 26 kinds and every non-monthly pay model always reported `skipped`, and the headline changed-count read 0 for almost any real change (rules-engine QA run 01). PD-568 does not replace this row's `MonthlyEvaluator`/`DryRunEvaluator` cohort loop — it stays, byte-identical, and still writes the legacy `rows`/`summary.changed_subjects`/`skipped` fields every P0–P5 gate spec pins. PD-568 ADDS a second pass (`kernel/rules/dry-run/kind-preview.ts`) that hypothetically activates the draft inside a transaction that is ALWAYS rolled back, runs the SAME `ruleSetActivationHooks` reprocessing a real activation runs, and prices the population through the REAL `readPayrollInputs`/payroll evaluator (a new `payrollPreviewRegistry` seam, `dryRunEvaluatorRegistry`'s own PD-362 pattern) — never the seed/cohort form this section describes. The report row gains `kind_outcomes` (one entry per `RuleKind`, always, migration 0728) and new `summary` keys (`evaluated_contracts`/`affected_contracts`/`unaffected_contracts`/`net_payroll_delta`/`reprocessing`/`not_previewable`/`period_before_effective`). See PD-568/PD-569 in `docs/phases/DECISIONS.md` for the full design and the kind-by-kind outcome table, and §2.9 below (unaffected: this row's kind-implementation table is still the ground truth for WHICH phase ships each kind's real evaluator; PD-568 only changed how the DRY RUN previews the ones that already exist).
- `diff(a, b)` → per rule: added / removed / changed (targeting, priority, template version, each parameter with before/after).

### 2.6 `pay_model.monthly` (PRD §4.3, §4.5) — the only template implemented in P0

Formula: `salary ÷ (8 × calendar_days) × (basic + rest_entitlement + holiday_allowance)`, computed at full precision from the ratio, then the line truncated to 4 dp, `net_payable` truncated to 2 dp (INV-6 — two truncations, both stated).

Golden case (PRD §4.5, must be reproduced exactly):

| Input | Value |
|---|---|
| salary | 600.0000 |
| period | 2026-05 (31 calendar days; Sat–Thu weeks [6, 6, 6, 6, 2] = 26 available days) |
| roster_hours | 208 (8 h × 26, PH-inclusive) |
| worked | 25 days → basic_hours 200 |
| gap | MAX(0, 8 × 31 − 208) = 40 |
| rest ratio | Σ worked ÷ Σ available = 25 ÷ 26 = 0.961538… (weighted, `min_qualifying_days = 0`) |
| rest_entitlement | 40 × 25/26 = 38.4615… |
| holiday_allowance | 0 |
| **line amount** | `600 ÷ 248 × (200 + 40 × 25/26)` = **576.9230** (truncated 4 dp, NOT 576.9231) |
| **net_payable** | **576.92** |
| perfect attendance | basic 208 + rest 40 + holiday 0 = 248 ⇒ **600.0000** exactly |

The rest-entitlement inputs (`roster_hours`, weeks, ratio) are computed in phase 5 by `rest_proration`; in P0 the evaluator receives them as inputs from the fixture so the formula and the trace can be proven now. The test asserts the amount **and** the trace steps (kinds, `from` strings, the `formula.expr`, the `rounding` step with both truncations).

### 2.7 Audit, override, ledger

- The repository base (`platform/db/repository.ts`) wraps every write in the request's transaction and inserts `audit_event(before, after, actor, role, realm, reason, station, ip, request_id)`. `reason` is mandatory for actions flagged `is_sensitive` in the permission catalog; the API returns 422 without it.
- Reads of person-identifying entities emit `action = 'read'` events (phase 1 turns it on for `person`; P0 builds the mechanism and tests it on `user_account`).
- `override` state machine: `proposed → approved → applied` (or `rejected`; `applied → void` with a reason). `money_effect` is computed by the module that owns the subject (phase 5) and stored before approval. The trigger `override_to_ledger` inserts `exception_ledger_entry` on `applied` and on `void`.

### 2.8 IAM behaviour

- Login (`POST /api/auth/login {realm, login, password}`) → argon2 verify → `session` row → signed `HttpOnly; Secure; SameSite=Lax` cookie. `GET /api/auth/me` returns `{user, realm, roles[], permissions[], scopes[], field_visibility{}}`. Logout revokes the row.
- `AuthGuard` loads the session; `PermissionGuard('rules.rule_set.activate')` checks the dated `user_role` → `role_permission`. **Realm check precedes role check**: a request whose session realm is `external` can never satisfy a staff permission, whatever its roles.
- `ScopeContext` is built per request from `data_scope` (dated) and injected; `scoped(query, ctx, entityScopeColumns)` appends the predicate; a repository method called without a context throws (`MissingScopeContext`) — tested.
- `project(entity, row, ctx)` applies `field_visibility` (masked → `"•••"` with `masked: true` metadata; hidden → key removed). Applied in the response serializer, never in the UI.
- The authorisation matrix lives in `api/test/authz/matrix.ts` as data: `[{role, permission, expect: allow|deny}]` and `[{role, entity, field, expect: visible|masked|hidden}]`. A generator produces `matrix.spec.ts`; P0 fills the rows for `rules.*`, `iam.*`, `audit.*`, `tags.*`, and the field rows for the phase-1 entities' sensitive fields (`person.national_id`, `employment_contract.pay_rate`, `person.ss_registered_wage`, bank coordinates) so the matrix is complete before the tables exist.

### 2.9 Money and hours (INV-5, INV-6)

`packages/contracts/src/money.ts`:

- `class Money` wrapping `Decimal` (decimal.js, precision 40): `Money.of("576.9230")`, `.add .sub .mul .div .cmp .isNegative .toString()` (4 dp, truncated on construction from a string with more decimals is **rejected**, not truncated — construction must be exact), **no `toNumber()`**. JSON: string.
- `class Hours` from integer seconds: `Hours.fromSeconds(n)`, `.toDecimalHours()` returns a `Decimal` (not a number), `.seconds`. JSON: `{ seconds }`.
- `truncate(value: Decimal | Money, scale: 4 | 2): Money` — **the single truncation function**. Two call sites will exist (phase 5: `payslip_line.amount`, `settlement.net_payable`); P0's evaluator uses it for the golden case and a test counts the call sites in `api/src` (allowed list).
- `lint:money` (`tools/lint-money.ts`, TypeScript compiler API): fails on `+ - * / % **` where either operand's type is `Money`/`Hours`/`Decimal` in `api/src` and `packages`; on `Math.round`, `.toFixed(`, `Number(`, `parseFloat(` applied to those types; on `double precision|real|float4|float8|float` in `api/db/migrations/*.sql`; on the `INV-2` column names outside `api/src/operations/rostering/projections/`.

### 2.10 Effective dating

`platform/time.ts`: `today()` and `toBusinessDate(ts)` in `Asia/Amman`; `asOf(date)` helper producing `valid_from <= d AND (valid_to IS NULL OR d < valid_to)`; migration helper `excludeOverlap(table, keyCol)` emitting `EXCLUDE USING gist (<key> WITH =, daterange(valid_from, valid_to, '[)') WITH &&)`; a doc comment block naming the three time kinds (PRD §3.4).

## 3. Rules engine touch points

Registered kinds and where each is implemented: see `README.md` §"Rule kinds" in the phase index. In P0 every kind has a `rule_template` row (schema + default) and **`pay_model.monthly` has an implementation**; every other `implementation_key` resolves to `NotImplementedTemplate`, which the completeness check treats as *present* (parameters can be validated) and the dry run treats as *skipped* (reported as such, never as zero).

The four profiles seed these kinds with values from `requirements.md` §9.1: `pay_model` (Phosphate = shifts, Maint = daily_wage `hours×18/16`, Golden = daily_wage `(basic÷12)×(salary÷27)`, Shutdown = flat_cycle 12 h), `rest_proration` (weekly weighted; Cementra-family `min_qualifying_days = 3`), `ph_multiplier`, `rest_day_multiplier` per attendance type, `rounding` (`exact_minutes`, `per_day`: no rounding at integer-second precision by OD-6 / PD-697; explicit customer/site/profile choices may select another mode), `grace_policy` (15 min / 1.0 h), `qualifying_day`, `ss_policy`, `ss_allocation`, `ot_authorization` (`required`), `queue_sla` (48 h, department head), `midnight_ph` (`split_at_midnight`, `overtime_first`), `transition_day` (`split_at_handover`), `holiday_allowance` (`roster_hours_of_day`), `allowance_proration`, `leave_policy` (statutory tiers), `correction_policy` (`next_period_adjustment`), `billing_recognition`, `billing_ot` (`from_classification`), `fingerprint_exempt_policy` (`standard`), `classification_source` (`roster_comparison`), `income_tax` (brackets `unconfirmed`), `eos` (`unconfirmed`).

## 4. API

Envelope, idempotency, trace ids, pagination as `CONVENTIONS.md` §4. All under `/api`.

| Method & path | Body → response | Notes |
|---|---|---|
| `POST /auth/login` | `{realm, login, password}` → `{user, …}` + cookie | rate-limited (Postgres counter), audited |
| `POST /auth/logout` | — | revokes session |
| `GET /auth/me` | → `{user, realm, roles, permissions, scopes, field_visibility}` | the shell's bootstrap |
| `GET /rule-sets?status=&kind=` | → list with `total_row_count` | |
| `GET /rule-sets/{id}` | → set + rules + template refs | |
| `POST /rule-sets/{id}/fork` | → new draft | idempotent |
| `GET /rule-sets/{a}/diff/{b}` | → per-rule diff | |
| `POST /rule-sets/{id}/rules` · `PUT /rule-sets/{id}/rules/{ruleId}` · `POST …/archive` | rule payload (targeting, priority, scope_level, template_id, parameters) | 409 if the set is not draft; 422 with per-field errors from the template's schema; scope_level validated against targeting |
| `POST /rule-sets/{id}/completeness-check` | → `completeness_report` | blocking semantics live in activate |
| `POST /rule-sets/{id}/dry-run` | `{period}` → `dry_run_report` | background job (pg-boss) with SSE progress; the response is the job id, the report arrives on `/events` |
| `POST /rule-sets/{id}/activate` | `{reason}` → set | 409 `DryRunRequired` / `CompletenessErrors` / `AuthorActivatorSame` |
| `GET /rule-templates?kind=` | → templates with `parameter_schema` | the editor renders forms from this |
| `GET /site-profiles` · `POST /site-profiles/{id}/clone` · `PUT /site-profiles/{id}` | | apply-to-site: phase 1 |
| `GET /tags` · `POST /tags` · `PUT /tags/{id}` · `GET /tags/{id}/members?as_of=` · `POST /tags/{id}/members` | | membership dated |
| `GET /traces/{id}` | → `{subject, produced_value, steps}` | < 200 ms |
| `GET /reason-codes?domain=` · `POST /reason-codes` | | |
| `GET /overrides?subject=` · `POST /overrides` · `POST /overrides/{id}/approve|reject|apply|void` | | apply is phase 5's job in practice; the state machine and the ledger trigger are tested here |
| `GET /audit?entity_type=&entity_id=&from=&to=` | → events, `total_row_count` | RP-4 (phase 8) is the full explorer |
| `GET /users?realm=` | read-only in P0 | A-13 (phase 1) |
| `GET /events` | SSE: job progress, notifications | |
| `GET /health` · `GET /openapi.json` | | |

## 5. Frontend wiring

- `app/src/api/client.ts`: `fetch` wrapper — base `/api`, credentials include, `Idempotency-Key` (ULID) on every non-GET, `trace_id` passthrough, envelope → typed `ApiError`, 401 → login route.
- `app/src/api/rules.ts` (reference module): `useRuleSets()`, `useRuleSet(id)`, `useRuleTemplates(kind?)`, `useForkRuleSet()`, `useSaveRule()`, `useCompleteness(setId)`, `useDryRun(setId)`, `useActivate(setId)`, `useTraces(id)`; `app/src/api/tags.ts`, `app/src/api/auth.ts`.
- `app/src/main.tsx`: `QueryClientProvider` + an `AuthBoundary` that calls `/auth/me` and renders the login screen (new `app/src/pages/Login.tsx`, Desktop density, Arabic) when unauthenticated.
- `app/src/nav/screens.ts`: add `permission: string` to `ScreenDef` for all 81 rows (the sidebar hides what the user may not open; the route returns a DS-59 locked view).
- Screen changes (keep layout and density; replace data):
  - **A-9**: list from `useRuleSets`; diff drawer from `/diff`; dry-run report table with `total_row_count`; *activate* button disabled without a report, shows the 409 reason.
  - **A-10**: targeting builder bound to the Zod grammar (conditions, AND/OR groups, tag has/lacks, **person include/exclude** with a person picker over seed cohorts); priority; template select → parameter form generated from `parameter_schema` via RHF + Zod; save disabled on non-draft sets with the «مقفل» badge (DS-59).
  - **A-11**: profiles list; clone; parameters editor (same generated form); *apply to site* rendered disabled with a "phase 1" hint.
  - **A-12**: run → report rows; each row's `fix_link` navigates to A-10 with the rule and parameter focused; warnings need an acknowledgement checkbox that posts to the report.
  - **A-16**: catalog CRUD; membership list as-of today; add/remove membership with reason.
- `app/AGENTS.md` rewritten: what may be edited now (`src/api/`, `src/pages/`, `src/nav/screens.ts` permission column, `src/main.tsx` provider), what still may not (`src/ui/`, `src/shell/` except the auth boundary and status-bar user), the wiring rules from `CONVENTIONS.md` §6, and the unchanged design law.

## 6. Seeds and fixtures

- `packages/seed-data`: `app/src/data/*.ts` and `app/src/lib/utils.ts` moved verbatim (PD-7); `app/src/data/index.ts` becomes a re-export from the package so unwired screens keep working. `payroll.ts` imports a type from `app/src/ui/Trace.tsx` — move `TraceStep` to `packages/contracts/src/trace.ts` and import it from both places.
- `api/db/seed/`: `legal_entity` (1) · `role` (8) · `permission` catalog (generated from the modules' permission constants) · `role_permission` from the matrix · `user_account` from seed-data `USERS` (staff realm; passwords from `.env.seed`, never committed) · `tag` from `TAGS` (+ `applies_to` including `contract`) · `reason_code` from `REASON_CODES` · `rule_template` for every kind · the system rule set v1 (**active**, one system-scope rule per kind with template defaults) · the four `site_profile` rule sets (draft) · `field_visibility` rows · `completeness_report` and `dry_run_report` for v1 (so A-9 shows a real report on first login).
- `SeedCohortSource`: builds `TargetingSubject`s from seed-data `EMPLOYEES` (site, department, attendance type, title, grade, nationality, tags, person id, date = period start). Reduces to equivalence classes. Used by the completeness check and the dry run in P0.
- Gate fixtures (`api/test/fixtures/p0/`): the "three scopes + person" rule set; the "tie" rule set; the "gap" and "ambiguity" seeds; the monthly golden inputs; a template v2 for `pay_model.monthly` with an added optional parameter.
- 100k synthetic `resolution_trace` rows for the retrieval timing (generated by a script, not committed).

## 7. Non-functional

- **Partitions** created for the current month ± 12 months by migration; a pg-boss job creates next month's partitions on the 20th; a test asserts the job's idempotency.
- **Capacity note** (`docs/ops/capacity.md`): sizing from PRD §7.1 and §7.4 on the 320 GB HDD, with the attachments volume separate, and the growth rate per table.
- **Backups**: `ops/backup.sh` (pg_dump custom format + the attachments volume) to an off-box target; `ops/restore.sh`; the gate includes one real restore into a scratch database with a row-count comparison.
- **Threat model** (`docs/ops/threat-model.md`): perimeter = the VPS behind nginx; assets = payroll and national-ID data; the external realm; the payment-file path (phase 5); session and cookie policy; secrets in environment, never in tables.
- **Accessibility token audit** (`docs/ops/a11y-tokens.md`): contrast of `text-slate-400` on white, `text-[9px]` badges, focus rings; findings become DS notes, not silent changes.
- Rate limiting on login; request ids on every response; structured logs.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §2.4 | Node 22, Redis, MinIO | Node 24; no Redis; local-volume object store | installed runtime; single-VPS hosting (DD-2, PD-2) |
| §4.6 | cohorts from live `employment_contract` | `CohortSource` interface; seed-backed in P0, contract-backed in phase 1 | no contracts exist yet; the gate still proves the person-scope case |
| §4.4 guardrail 3 | dry run over the last closed month | `DryRunEvaluator` interface; `MonthlyEvaluator` over fixture inputs in P0; real payroll in phase 5 | no payroll yet; the report shape is fixed now |
| §3.2.8 `override` | one entity | `override` + `exception_ledger_entry` | third meeting §5.2 |
| §3.2.8 `tag.applies_to` | person/contract/record/department | same, with `contract` first-class and `tag_membership` dated | third meeting §5.4 |
| §3.2.8 `rule.kind` | list ending in `…` | adds `income_tax`, `eos`, `classification_source` | the completeness check iterates kinds |
| §4.1 targeting attributes | closed set without `person` | `person` with `in`/`not_in` | third meeting §4.2 |
| §4.4 guardrail 4 | profiles as "ready-made" | profiles are rule sets of kind `site_profile`; apply lands in phase 1 | needs `site` |
