# Phase 1 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Tables are copied from PRD §3.2 with the PRD's own comments; everything marked `PLAN:` is an addition with its reason. Every table below carries `legal_entity_id NOT NULL DEFAULT <the default row>` (third meeting §2.4) even where not repeated.

## 1. Domain model

### 1.1 Org & commercial (PRD §3.2.1)

```
client(id, legal_entity_id, code UNIQUE, name_ar, name_en, tags[], status, archived_at NULL, created_at)
    status ∈ {active, renewing, ended}                       -- PLAN: the prototype's نشط | قيد التجديد | منتهٍ
commercial_contract(id, client_id, code, valid_from, valid_to,
                    price_list_id, invoice_template_id,
                    holiday_recognition_policy_id,      -- FR-FRI-11, FR-BIL-3   (phase 2 writes it)
                    special_month_billing_face,          -- FR-ROS-5a(c)          ∈ {value, ratio}
                    billable_default,
                    client_approval_enabled bool,        -- PLAN: A-1 shows it; phase 6 reads it
                    supersedes_commercial_contract_id NULL,  -- PLAN: a renewal or an effective-dated
                                                             --   change is a SUCCESSOR ROW (A-1's version
                                                             --   history); rows are never edited in place
                                                             --   once valid_from has passed
                    quotation_id NULL,                   -- PLAN: reserved for phase 7 (third meeting §4.4);
                                                         --   no FK yet, no reads
                    correction_policy NULL,              -- PRD-INV-19; phase 7 rule kind; column reserved
                    invoice_template_id NULL,
                    EXCLUDE USING gist (client_id WITH =, code WITH =, daterange(valid_from, valid_to, '[)') WITH &&))
site(id, client_id, code UNIQUE, name_ar, name_en, geo, timezone='Asia/Amman', profile_id NULL,
     tone, archived_at NULL)
    -- profile_id → site_profile (phase 0). PLAN: geo is a point (lat, lng) + a label; phase 3's
    --   travel-time matrix keys on site pairs, so the coordinates are informational here.
department(id, site_id, code, name_ar, opened_on, closed_on NULL,   -- dated: Cementra التشدير/الشافطة/الغسيل
           outside_base_contract bool, price_list_override_id NULL, cost_centre NULL,
           EXCLUDE USING gist (site_id WITH =, code WITH =, daterange(opened_on, closed_on, '[)') WITH &&))
    -- PLAN: a department that closes and returns is a NEW dated row with the same code.
work_package(id, client_id, commercial_contract_id, po_number, name, valid_range daterange,
             status, budget NUMERIC(18,4) NULL)
    -- FR-BIL-9. The shutdown ran 9 packages with client PO numbers; one settlement
    -- spanned two client entities (OMCO 866 / AMCO 66). Billing keys on the package.
price_list(id, commercial_contract_id, code, valid_from, valid_to NULL, status,
           cloned_from_id NULL)
    status ∈ {draft, active, superseded}
price_list_item(price_list_id, billing_title_id, grade_id, hour_class, unit_rate NUMERIC(18,4), uom,
                PRIMARY KEY (price_list_id, billing_title_id, grade_id, hour_class))
    hour_class ∈ {regular, overtime, overtime_holiday, rest_pay, holiday_unworked, non_labor}
```

### 1.2 Identity (PRD §3.2.2)

```
person(id, legal_entity_id, master_job_number UNIQUE, name_ar, name_en, national_id, passport_no,
       nationality_id, hire_date NOT NULL,          -- FR-MIG-2: EOS is impossible without it
       birth_date, gender, status, archived_at,
       ss_registered_wage NUMERIC(18,4), ss_enrolled bool, ss_number,
       fingerprint_exempt bool,                      -- FR-EMP-11 (targeting attribute; behaviour is a rule)
       primary_contract_id,                          -- fallback target for FR-EMP-15 step 4
       phone, notes,
       merged_into_person_id NULL)                   -- PLAN: the redirect (see person_merge)
    status ∈ {draft, probation, active, suspended, archived}
    -- PLAN: draft = created by field onboarding / mobilization and not yet approved by HR
    --   (FR-EMP-8). A trigger rejects INSERT on employment_contract when the person is draft,
    --   and phase 5 rejects payment instructions for draft persons.
    -- PLAN: national_id is UNIQUE WHERE NOT NULL AND status <> 'archived' — the merge scorer's
    --   strongest signal; a duplicate national id on create is a 409 that OFFERS a merge candidate,
    --   never an auto-merge (INV-8 spirit: no automatic verdict).
    -- tags[] from the PRD moves to the CONTRACT (PD-10, third meeting §5.4); person-level
    --   membership is still allowed for person-only tags (tag.applies_to includes person).

person_identifier(id, person_id, kind, value, scope_device_serial NULL, scope_site_id NULL,
                  valid_from, valid_to NULL, source, created_by, created_at,
                  UNIQUE (kind, value, COALESCE(scope_device_serial, ''), COALESCE(scope_site_id, 0), valid_from))
    kind ∈ {internal_reference, client_badge, biotime_id, statement_serial, national_id}
    -- FR-EMP-1. Hussam = 82308 internally = TB121 on the Attarat device;
    -- BioTime IDs 8–68 are a disjoint space. UNIQUE(kind, value, scope, period).
    -- PLAN: scope_device_serial is a TEXT column until phase 3 creates `device`; phase 3 adds
    --   the FK in its own migration. An EXCLUDE on (kind, value, scope, daterange) prevents two
    --   live owners of the same badge on the same device at once — the ambiguity §3.5 quarantines
    --   is a badge REUSED ACROSS PERIODS whose ranges were entered wrongly, not a constraint gap.

employment_contract(id, legal_entity_id, person_id, site_id, department_id, work_package_id NULL,
                    job_title_id, grade_id, attendance_type,   -- شهري|شفتات|يوميات|مقطوع
                    effective_from, effective_to NULL,
                    pay_rate_kind, pay_rate NUMERIC(18,4),     -- monthly salary | daily | hourly
                    billing_title_id, billing_rate NUMERIC(18,4),  -- FR-BIL-1: billing title ≠ internal title
                    overtime_eligible bool DEFAULT true,        -- BR-21
                    pay_model_override_id NULL, tags[],
                    contract_type_id,                           -- PLAN: A-6 lookup «أنواع العقود»
                    device_work_code NULL,                      -- PLAN: FR-EMP-15 step 1 — the BioTime
                                                                --   Work Code that maps a punch to THIS contract
                    supersedes_contract_id NULL,                -- PLAN: an effective-dated title/rate change
                                                                --   closes this row and opens a successor (A8)
                    status, closed_reason_code_id NULL,
                    EXCLUDE USING gist (person_id WITH =, site_id WITH =, department_id WITH =,
                                        job_title_id WITH =,
                                        daterange(effective_from, effective_to, '[)') WITH &&))
    -- FR-EMP-2: many concurrent contracts per person. Rates live HERE, never on the title
    -- («ممكن ميكانيكي يكون فيه أربعة ريتات»).
    -- PLAN: the EXCLUDE forbids only a SAME (site, department, title) overlap for one person —
    --   that is a data-entry error (A8 "twin rows split cleanly, 0 overlapping days"). Two contracts
    --   at the same site with different titles (A2 عتويل) or different sites (A3 زيد) are legal and
    --   produce E-3's overlap WARNING, not a rejection.
    -- PLAN: attendance_type is NOT NULL and checked against the four values; it is never a tag.
    -- PLAN: exactly one contract per person carries is_primary = true among live contracts
    --   (partial unique index); it is the person.primary_contract_id mirror.

job_title(id, legal_entity_id, code UNIQUE, name_ar, name_en, is_billing_title, archived_at NULL)
grade(id, job_title_id, code, sort_order)          -- LP welder 40/day vs HP 80
job_title_grade_rate(job_title_id, grade_id, valid_from, valid_to NULL,
                     default_pay_rate_kind, default_pay_rate NUMERIC(18,4),
                     default_billing_rate NUMERIC(18,4),
                     EXCLUDE USING gist (job_title_id WITH =, grade_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&))
    -- PLAN: FR-EMP-6 "effective-dated changes" and A-5's rate columns. These are DEFAULTS used to
    --   prefill a new contract. The contract's own pay_rate/billing_rate is authoritative; no
    --   payroll- or billing-facing read ever consults this table (gate test).

person_merge(id, surviving_person_id, merged_person_id, merged_at, actor_id, reason_code_id, note,
             moved jsonb)
    -- FR-EMP-5: history moves, nothing is lost, the merged id keeps resolving.
    -- PLAN: person.merged_into_person_id on the merged row is the REDIRECT: every lookup by id,
    --   master job number or identifier follows it (tested: an old badge still resolves after merge).
    --   `moved` records per registered mover what moved (identifiers, contracts, tag memberships,
    --   documents, audit references now; later phases register attendance, classification,
    --   payslips, advances, leave).

merge_candidate(id, person_a_id, person_b_id, score NUMERIC(5,2), matched_on TEXT[], status,
                detected_at, reviewed_by NULL, reviewed_at NULL, merge_id NULL,
                UNIQUE (LEAST(person_a_id, person_b_id), GREATEST(person_a_id, person_b_id)))
    status ∈ {pending, weak, confirmed, dismissed, merged}
    -- PLAN: E-5. matched_on ⊆ {national_id, passport_no, birth_date+phone, identifier_value};
    --   a NAME is never a member of matched_on and never contributes to score (INV-8, A5).
```

### 1.3 Person-adjacent data the screens need (all `PLAN:`)

```
person_disbursement_profile(id, person_id, channel, bank_id NULL, iban, swift, account_name_en,
                            exchange_house NULL, wallet_provider NULL, wallet_phone NULL,
                            valid_from, valid_to NULL,
                            EXCLUDE USING gist (person_id WITH =, daterange(valid_from, valid_to, '[)') WITH &&))
    channel ∈ {bank, cash, exchange_house, wallet, cheque}
    -- FR-EMP-9: channel, IBAN, Swift, English name, wallet provider + phone. Dated so a channel
    --   change is history, not an edit. Phase 5's payment_instruction reads the profile as-of the
    --   settlement date and validates the channel's required fields (FR-PAY-17).
    -- bank_id → bank (lookup, never free text — §7-7 of the requirements).
person_document(id, person_id, kind, object_key, content_type, uploaded_by, uploaded_at,
                verified_by NULL, verified_at NULL, ocr_fields jsonb NULL, expires_on NULL)
    kind ∈ {id_passport, photo, birth_cert, certificate, contract_scan, other}
    -- FR-EMP-8 / E-2 documents. object_key → stored_object (phase 0 ObjectStore).
onboarding_draft(id, person_id, site_id, submitted_by, submitted_at, status, reviewed_by NULL,
                 reviewed_at NULL, rejection_reason NULL, ocr_suggestions jsonb)
    status ∈ {in_progress, submitted, approved, rejected}
    -- FR-EMP-8: site engineer photographs documents → temporary file → HR approval promotes it
    --   (person.status draft → probation/active). OCR assist is an interface (`OcrAssist`) with a
    --   stub implementation returning the fields the E-7 prototype shows; a real provider is a
    --   later adapter. Civil Status API: feature flag, no implementation.
mobilization_batch(id, site_id, work_package_id NULL, department_id NULL, submitted_by, submitted_at,
                   status, preview jsonb, committed_at NULL, committed_by NULL)
mobilization_row(batch_id, row_no, name_ar, national_id, id_or_passport, job_title_id, grade_id,
                 daily_rate NUMERIC(18,4), start_date, readiness jsonb, notes, outcome,
                 person_id NULL, contract_id NULL, candidate_person_id NULL)
    outcome ∈ {new_person, matched_existing, duplicate_candidate, invalid}
    -- E-8 كشف المباشرات. The batch is PREVIEWED (CONVENTIONS §4: no bulk change without a preview):
    --   commit applies exactly the previewed outcomes. Matching is by national_id / passport;
    --   name similarity only ANNOTATES a duplicate_candidate row, it never decides (A6: 452 true
    --   vs 456 rows; 4 spelling variants).
unresolved_badge_sighting(id, raw_badge, device_serial, site_id, first_seen_at, last_seen_at,
                          punch_count int, status, resolved_person_id NULL, resolved_by NULL, resolved_at NULL)
    status ∈ {open, mapped, foreign_candidate, dismissed}
    -- E-4's "unresolved badges". Phase 3's importer WRITES these from quarantined punches; this
    --   phase creates the table, the endpoint and the mapping action (creates a person_identifier
    --   with the sighting's device scope and the chosen validity), and seeds fixture rows.
```

### 1.4 Lookups (A-6, `FR-EMP-6`) — all `PLAN:` shapes

```
nationality(id, code, name_ar, name_en, archived_at NULL)
contract_type(id, code, name_ar, archived_at NULL)          -- «أنواع العقود»
bank(id, name_ar, name_en, swift, archived_at NULL)         -- §7-7: a LOOKUP, never free text (PRD §3.2.6)
allowance_type(id, code, name_ar, kind, taxable bool, prorated bool, archived_at NULL)
    kind ∈ {allowance, reimbursement, bonus, deduction}      -- phase 5 prices them; the catalog is here
                                                             -- `deduction` added by PD-47/migration 0109: half the
                                                             -- customer's catalogue is «استقطاعات» and this set had
                                                             -- nowhere to put it
settlement_category(id, code, name_ar, sign, archived_at NULL)   -- «فئات المخالصة»; phase 5's
                                                                  --   settlement_component uses it
non_labor_kind(id, code, name_ar, archived_at NULL)          -- phase 7's non_labor_item.kind
```

Departments are `department` rows (dated, per site), not a flat lookup. Reason codes and tags are phase 0's.

### 1.5 IAM completion (PRD §3.2.9)

```
delegation(id, from_user_id, to_user_id, scope_ref, station_id NULL,
           from_date, to_date, reason, created_by)
    -- v1.1 — "rotating and dual approvers" is a stated requirement (FR-WFL-2) and v1.0
    -- gave it no mechanism. A delegation is dated, scoped, logged, and appears on the
    -- approval action so the record shows who acted FOR whom.
    -- PLAN: table + CRUD only in this phase; station_id is a plain column until phase 6 creates
    --   approval_station; the approval path that CONSULTS delegations is phase 6.

external_user_link(user_account_id, client_id, contact_email, verified_at,
                   reverify_due_at, sponsor_contact, offboarded_at, offboarded_reason,
                   invited_by, invited_at, invitation_token_hash NULL, invitation_expires_at NULL,
                   reverify_interval_days int DEFAULT 90)
    -- v1.1 — CLIENT-REP LIFECYCLE. A client rep is an employee of the CLIENT, not of
    -- Tajwal, so nothing in Tajwal's HR events ever deactivates them: an ex-employee of
    -- Phosphate would keep approving sheets indefinitely. Therefore: every external
    -- account carries a re-verification date (default 90 days, configurable per
    -- contract), lapses to `suspended` if not re-verified, and can be offboarded by the
    -- client's own delegated admin as well as by Tajwal. Commercial-contract expiry
    -- cascades to suspension of its external accounts.
    -- PLAN: reverify_interval_days is copied from commercial_contract.external_reverify_days
    --   (new nullable column, default 90) at invitation time.
```

`user_account.person_id` and `client_id` gain their FKs in this phase (phase 0 left them plain).

## 2. Behaviour

### 2.1 Identity resolution (PRD §3.5, behaviour verbatim)

```
resolve(device_serial, raw_badge, punched_at):
    site       := device_registry[device_serial].site         # BioTime exports carry NO site identity
                  # PLAN: until phase 3 creates `device`, the caller passes site_id explicitly and
                  #       resolve() accepts (device_serial, site_id); the signature does not change later.
    entry_date := provisional_entry_date(device_serial, raw_badge, punched_at)
                  # BR-5: the day of the FIRST entry punch of the shift, in Asia/Amman.
                  # For an out-punch this is the pending in-punch's date; if no in-punch
                  # is pending, it is the punch's own local date.
                  # PLAN: "pending in-punch" is a callback the caller supplies (phase 3's pairing
                  #       state); this phase's tests supply it directly.
    candidate  := person_identifier WHERE kind IN (client_badge, biotime_id)
                                      AND value = raw_badge
                                      AND scope matches (device or site)
                                      AND entry_date ∈ [valid_from, valid_to)
    if exactly one  -> resolved  (following person.merged_into_person_id if set)
    if none         -> quarantine(unknown_badge)              # NEVER auto-create (§7-13)
    if many         -> quarantine(ambiguous_badge)            # a badge reused across periods
```

Validity is evaluated on **`entry_date`, not on `punched_at`** — the 06:00 out-punch of a night shift whose badge validity expires at midnight must still resolve, and a badge reassigned at month start must not capture the previous holder's month-crossing shift. Badge numbers are unique only within `(kind, scope, period)` — never globally. A client-department string is **evidence into a queue, never a status** (`INV-8`): the resolver never reads a department string or a name; the `foreign_candidate` marking is phase 3's cleaning step, not this function.

Return type: `{ status: 'resolved', person_id, identifier_id } | { status: 'unknown_badge' } | { status: 'ambiguous_badge', identifier_ids: [...] }`.

### 2.2 Persons, contracts, rates

- **Master job number** is assigned on promotion from draft (or on direct HR creation), never reused, never edited; `person_identifier(kind = internal_reference, value = master_job_number)` is written in the same transaction so the four chains are uniform.
- **Concurrent contracts** (`FR-EMP-2`): `GET /persons/{id}/contracts?as_of=` returns every contract live on the date with its site, department, title, grade, attendance type, rates, OT eligibility, tags. E-3's overlap warning fires when two live contracts share a site (informational) and the exclusion constraint rejects a same-(site, department, title) overlap (error).
- **Effective-dated changes** (`FR-EMP-6`, case A8): a title, grade or rate change with an effective date **closes** the current row at `effective_date` (exclusive) and opens a successor from `effective_date`; the API refuses a change without an effective date (A8's undated memo) and refuses an effective date earlier than the last closed accounting period (phase 5 supplies the period; this phase enforces "not before `effective_from`"). **DD-9** (shipped default *effective day at the OLD rate*): the API takes `effective_from` = the **first day at the new rate**, unambiguous; the E-3 form derives it from the memo date as `memo_date + 1 day` and shows the convention, so a confirmed DD-9 answer changes the form default, not the API. A8 asserts memo 29-4 ⇒ old rate through 04-29, new rate from 04-30, `[from, to)` with 0 overlapping days.
- **Rates on the contract**: `job_title_grade_rate` is read by exactly one code path — the contract form's prefill. A test scans `api/src/money/**` and `api/src/operations/**` for references to `job_title_grade_rate` and fails on any.
- **Primary contract**: `person.primary_contract_id` mirrors the single `is_primary` live contract; changing it is audited; `ss_allocation` (phase 5) falls back to the earliest active contract when the primary is inactive in a month.
- **Fingerprint-exempt** (`FR-EMP-11`) is `person.fingerprint_exempt` as a targeting attribute; the `fingerprint_exempt_policy` rule kind (phase 0 schema, phase 5 behaviour) owns the pay properties. Attendance is still captured for these people (phase 3).
- **No trainee entity** (`FR-EMP-14`): «تدريب التعبئة» is seeded as a `job_title`; a schema test asserts no table or column named `trainee%`.
- **Structured dates** (`FR-EMP-13`): `hire_date NOT NULL`; the person form rejects a `name_ar` that contains a date-like token (`\d{1,2}-\d{1,2}-\d{4}`) with an error pointing at the hire-date field (A10).

### 2.3 Merge (`FR-EMP-5`, §5.1)

```
candidates(): score = Σ weights over matched_on ∈ {national_id 0.6, passport_no 0.5,
             identifier_value-on-same-scope 0.4, birth_date+phone 0.3}; status = pending (≥0.7) |
             weak (<0.7). Name similarity is computed for DISPLAY only and never enters the score.
preview(a, b, survivor): per registered Mover → { entity, count, sample } that would move;
             conflicts (two live identifiers with the same (kind, value, scope) → the merged one is closed
             at merge date, never dropped).
execute(a, b, survivor, reason_code, note): in ONE transaction: every Mover.move(); merged row gets
             status = archived, merged_into_person_id = survivor; person_merge row with `moved`;
             audit_event action = merge (sensitive, reason mandatory); the merged master job number
             stays resolvable (E-1 search for it lands on the survivor with a «مدموج» badge).
```

`Mover` registry (`api/src/kernel/identity/merge/movers.ts`): this phase registers `identifiers`, `contracts`, `tag_memberships`, `documents`, `disbursement_profiles`, `onboarding_drafts`, `user_account.person_id`; later phases register theirs and a test asserts every table with a `person_id` column has a registered mover (so a phase that forgets one fails its own gate).

### 2.4 Field onboarding and bulk mobilization (`FR-EMP-8`, E-7, E-8)

- E-7 flow: create `onboarding_draft` + `person(status = draft)` → upload documents (`ObjectStore`, `person_document`) → `OcrAssist.suggest(document)` returns field suggestions (stub provider mirrors the prototype's fields: name, national id, birth date, nationality) → the engineer edits → submit → HR approves (`POST /onboarding/{id}/approve` assigns the master job number, sets `probation`) or rejects with a reason. **Drafts cannot hold contracts** (trigger) and never appear in E-1 by default (filter `include_drafts`).
- E-8 flow: `POST /mobilization/batches` with rows → **preview** computed server-side: `new_person` (no id match), `matched_existing` (national id or passport matches a live person → a new contract only), `duplicate_candidate` (id matches a draft/archived person, or an identifier collision), `invalid` (missing national id and passport, unknown title, start date before today − 60 d). `POST …/commit` applies exactly the previewed outcomes (the preview hash is part of the request; a changed preview → 409). Commit creates persons (status `probation`), contracts (site, department, work package, title, grade, `daily_rate` as `pay_rate_kind = daily`, `attendance_type` from the batch default), identifiers, and returns per-row results. Readiness (`medical`, `safety`, `equipment`) is stored on the row and on the contract as tags when the tag exists.

### 2.5 External-user lifecycle (§5.8) and user administration

- `POST /users/invite {realm, client_id?, login, display_name, contact_email, roles[], scopes[]}`: `realm = external` requires `client_id`, creates `user_account(status = invited)` + `external_user_link` with a hashed one-time token (72 h) and `reverify_due_at = NULL` until first verification; `realm = staff` never accepts `client_id`. Accepting the invitation sets the password, `status = active`, `verified_at = now`, `reverify_due_at = now + reverify_interval_days`.
- `POST /users/{id}/reverify` (sponsor or Tajwal commercial owner): `verified_at = now`, `reverify_due_at` advanced. A pg-boss job `external-reverify-lapse` runs daily: `reverify_due_at < today AND status = active` → `suspended` with `audit_event(action = suspend, reason = 'reverification lapsed')`. **Silence deactivates; it does not extend.**
- `POST /users/{id}/deactivate {reason}` and `POST /users/{id}/offboard {reason}` (external; allowed to the client's delegated admin role and to Tajwal): `status = deactivated`, sessions revoked in the same transaction.
- **Contract-expiry cascade**: when `commercial_contract.valid_to` passes (daily job) or is set in the past by an edit, every `external_user_link` of that client whose only live contract it was is suspended in the same transaction, with an audit event naming the contract.
- **Realm law**: a request whose session realm is `external` fails any staff permission before roles are consulted (phase 0); this phase adds the scope join so an external rep's `ScopeContext` resolves to `{client: X}` and every `persons`/`contracts` query under it is filtered to X's sites — and audited as a read of person data.
- **User administration (A-13)**: dated `user_role` grants (`valid_from`, `valid_to`), `data_scope` rows, `field_visibility` matrix per role; every change is `is_sensitive` (reason mandatory) and audited; a user cannot edit their own roles (409 `SelfGrant`).
- **Authorisation matrix**: `api/test/authz/matrix.ts` gains rows for `org.*`, `identity.*`, `lookups.*`, `iam.users.*`, `iam.external.*`, `identity.merge.execute` (sensitive), and field rows for `person.national_id`, `person.passport_no`, `person.ss_registered_wage`, `person.birth_date`, `employment_contract.pay_rate`, `employment_contract.billing_rate`, `person_disbursement_profile.iban`, `person_disbursement_profile.wallet_phone` per role (visible for `hr`, `payroll_accountant`, `super_admin`; masked for `site_manager`, `department_head`, `site_supervisor`, `project_manager`; hidden for `external_client_rep`). The generated spec asserts every row.

### 2.6 `ContractCohortSource` (replaces phase 0's seed source)

```
enumerate(period):
    SELECT DISTINCT legal_entity_id, client_id, commercial_contract_id, site_id, department_id,
                    contract_type_id, attendance_type, job_title_id, grade_id, nationality_id,
                    tag_set (contract tags ∪ person tags, sorted), person_id, fingerprint_exempt
    FROM employment_contract JOIN person JOIN site JOIN commercial_contract …
    WHERE contract live ∩ period ≠ ∅ AND person.status ∉ (draft, archived)
    -- equivalence-class reduction by the full vector; person_id stays IN the vector because
    -- person-scope rules exist and outrank all others (PRD §4.6, third meeting §5.3).
```

Registered as the default `CohortSource`; phase 0's `SeedCohortSource` remains for its own tests only. `tag_membership(subject_kind = contract)` is the tag source; `A-16`'s membership view now lists contracts.

### 2.7 Audited reads and scoping (§7.3)

- `GET /persons/{id}`, `/persons/{id}/contracts`, `/persons/{id}/disbursement`, `/persons/{id}/documents` and the E-1 list emit `audit_event(action = read, entity_type = person)` for any actor who is not the person and not `super_admin`; list reads are one event per request with the id set in `after`.
- `scoped()` now resolves `data_scope` rows of kind `client`, `site`, `department`, `work_package` into a predicate over `employment_contract` (a person is visible if any live contract is in scope — for reads, any in-scope contract that has started, ended or not, PD-776; the person's *other* contracts outside scope are not returned — E-3 shows a «خارج نطاقك» placeholder row count instead, so `total_row_count` stays honest).
- `site_profile.apply(profile, site)` (phase 0 deferred): copies the profile's rules into a successor draft of the active system rule set with `targeting = {all: [{attr: site, op: eq, value: <site>}]}`; the normal completeness → dry run → activate path follows. Sensitive, audited.

## 3. Rules engine touch points

No new rule kinds. This phase changes the engine's **subject**: `TargetingSubject` is now built from real contracts (`§2.6`), `tag` membership resolves as-of the subject date over contracts, and `fingerprint_exempt`, `contract_type`, `nationality` resolve from real columns. The completeness check must keep passing on the seeded population after every seed change (gate test `profiles-complete-on-real-population`).

## 4. API

Envelope, idempotency, `total_row_count`, `trace_id` and preview-before-bulk per `CONVENTIONS.md` §4. All under `/api`. Money fields are strings.

| Method & path | Body → response | Notes |
|---|---|---|
| `GET /clients?status=&q=` · `POST /clients` · `PUT /clients/{id}` · `POST /clients/{id}/archive` | `{code, name_ar, name_en, tags[], status}` | archive not delete |
| `GET /clients/{id}/commercial-contracts` · `POST /commercial-contracts` · `POST /commercial-contracts/{id}/successor` | `{client_id, code, valid_from, valid_to, price_list_id, invoice_template_id, special_month_billing_face, billable_default, client_approval_enabled, external_reverify_days}` → contract; `successor` takes the changed fields + `effective_from` | in-place `PUT` only while `valid_from` is in the future |
| `GET /sites?client=` · `POST /sites` · `PUT /sites/{id}` | `{client_id, code, name_ar, name_en, geo, profile_id, tone}` | |
| `GET /sites/{id}/departments?as_of=` · `POST /departments` · `POST /departments/{id}/close {closed_on, reason}` · `PUT /departments/{id}` | `{site_id, code, name_ar, opened_on, outside_base_contract, price_list_override_id, cost_centre}` | close is sensitive |
| `GET /work-packages?client=&contract=&status=` · `POST` · `PUT` | `{client_id, commercial_contract_id, po_number, name, valid_range, budget}` | |
| `GET /price-lists?contract=` · `GET /price-lists/{id}/items` · `POST /price-lists` · `POST /price-lists/{id}/clone {valid_from}` · `PUT /price-lists/{id}/items` (bulk, **returns a diff first** with `?preview=true`) | items `[{billing_title_id, grade_id, hour_class, unit_rate, uom}]` | active lists are immutable; clone to change |
| `GET /job-titles` · `POST` · `PUT` · `GET /job-titles/{id}/grades` · `POST /job-titles/{id}/grades` · `GET /job-titles/{id}/rates?as_of=` · `POST /job-titles/{id}/rates` | rate rows `{grade_id, valid_from, default_pay_rate_kind, default_pay_rate, default_billing_rate}` | headcount per title computed from live contracts |
| `GET|POST|PUT /lookups/{nationalities|contract-types|banks|allowance-types|settlement-categories|non-labor-kinds}[/{id}]` · `POST …/{id}/archive` | per lookup | usage count in the list |
| `GET /persons?scope=&q=&site=&attendance_type=&status=&tag=&include_drafts=&page=` | → rows `{id, master_job_number, name_ar, sites[], attendance_types[], status, tags[]}` + `total_row_count` | `q` matches job number (prefix), national id (exact), name (contains); the join is on ids, the name is a filter only |
| `GET /persons/by-job-number/{n}` | → person (follows the merge redirect, `merged: true` flag) | E-1 F3 |
| `POST /persons` | `{name_ar, name_en, national_id, passport_no, nationality_id, hire_date, birth_date, gender, ss_registered_wage, ss_enrolled, ss_number, fingerprint_exempt, phone}` → person | 409 `DuplicateNationalId` with the candidate id |
| `GET /persons/{id}` · `PUT /persons/{id}` · `POST /persons/{id}/archive` | | reads audited; fields projected by visibility |
| `GET /persons/{id}/contracts?as_of=` · `POST /persons/{id}/contracts` · `POST /contracts/{id}/amend {effective_from, changes, reason, correction_from_start?}` · `POST /contracts/{id}/close {effective_to, reason_code_id}` · `POST /contracts/{id}/set-primary` | contract payload per §1.2 | ordinary `amend` = close + successor in one transaction; `correction_from_start: true` allows only a pay-rate correction on the same row from its original first day while every affected period is open; both modes require a reason and retain `identity.contract.amend`; frozen months refuse and closed months point to the differences workflow; 422 without `effective_from`; 409 on the same-(site, dept, title) overlap; response carries `warnings[]` for cross-site overlaps |
| `POST /persons/{id}/identifiers` · `PUT /identifiers/{id}` (validity only) · `GET /persons/{id}/identifiers` | `{kind, value, scope_device_serial, scope_site_id, valid_from, valid_to, source}` | 409 on a live duplicate in the same scope |
| `POST /identity/resolve {device_serial, site_id, raw_badge, punched_at, pending_in_entry_date?}` | → §2.1 result | used by phase 3; tested here |
| `GET /persons/merge-candidates?status=` · `POST /persons/merge-candidates/scan` · `POST /persons/merge/preview {a, b, survivor}` · `POST /persons/merge {a, b, survivor, reason_code_id, note}` · `POST /persons/merge-candidates/{id}/dismiss` | | merge is sensitive; preview mandatory (its hash is in the merge body) |
| `GET|PUT /persons/{id}/disbursement` (dated: PUT creates a successor from `valid_from`) | §1.3 fields; `bank_id` must exist | required fields per channel validated (bank → iban + swift; wallet → provider + phone; exchange_house → house) |
| `GET /persons/{id}/documents` · `POST /persons/{id}/documents` (multipart) · `POST /documents/{id}/verify` | | ObjectStore |
| `GET /persons/{id}/financial-account` | → `{advances: {rows: [], total_row_count: 0}, suspense: …, leave: …, as_of}` | **real endpoint, empty until phase 5** |
| `POST /onboarding` · `POST /onboarding/{id}/documents` · `POST /onboarding/{id}/ocr` · `PUT /onboarding/{id}` · `POST /onboarding/{id}/submit` · `POST /onboarding/{id}/approve` · `POST /onboarding/{id}/reject {reason}` · `GET /onboarding?status=` | | approve assigns the master job number |
| `POST /mobilization/batches` (rows) → preview · `GET /mobilization/batches/{id}` · `POST /mobilization/batches/{id}/commit {preview_hash}` | §2.4 | 409 `PreviewStale` |
| `GET /identity/unresolved-badges?site=&status=` · `POST /identity/unresolved-badges/{id}/map {person_id, valid_from}` · `POST …/{id}/mark-foreign` · `POST …/{id}/dismiss` | | phase 3 writes the rows |
| `GET /users?realm=&status=` · `POST /users/invite` · `POST /users/{id}/accept-invitation` (public, token) · `POST /users/{id}/deactivate` · `POST /users/{id}/reverify` · `POST /users/{id}/offboard` · `PUT /users/{id}/roles` (dated grants) · `PUT /users/{id}/scopes` · `GET|PUT /roles/{id}/field-visibility` | §2.5 | all sensitive; `SelfGrant` 409 |
| `GET /delegations?scope=` · `POST /delegations` · `POST /delegations/{id}/revoke` | `{from_user_id, to_user_id, scope_ref, from_date, to_date, reason}` | table only; consulted in phase 6 |
| `POST /site-profiles/{id}/apply {site_id}` | → the successor draft rule set id | phase 0's deferred endpoint |
| `GET /tags/{id}/members?as_of=` | now lists contracts and persons | phase 0 endpoint, new subject kinds |

## 5. Frontend wiring

Hooks live in `app/src/api/{org,lookups,identity,onboarding,users}.ts` following phase 0's `rules.ts`. Forms use RHF + the contracts' Zod schemas. Every list shows `total_row_count` in its footer (`DataTable footer` / `RowCount`).

- **A-1**: `useClients()`, `useCommercialContracts(clientId)`; the version timeline renders the successor chain; "amend" opens the successor form with `effective_from`; holiday-recognition and special-period faces are `ReadOnly` with a phase hint.
- **A-2**: `useSites()`, `useDepartments(siteId, asOf)`; headcount = live contracts; close drawer posts `closed_on` + reason; closed departments stay listed with the «مغلق» badge.
- **A-3**: `useWorkPackages(filters)`; budget/consumed KPIs read the `budget` column and zero consumption (phase 7 fills).
- **A-4**: `usePriceLists(contractId)`, `usePriceListItems(listId)`; the matrix editor posts with `?preview=true` first and shows the diff modal before saving; active lists render locked (DS-59) with a *clone* action.
- **A-5**: `useJobTitles()`, `useTitleRates(titleId, asOf)`; the matrix tab shows real `job_title_grade_rate` rows instead of `GRADE_MULT`; headcount from the API.
- **A-6**: one `SideTabs` entry per lookup → `useLookup(kind)`; archive replaces delete; usage counts from the API.
- **A-13**: `useUsers(realm)`, `useRoles()`, `useFieldVisibility(roleId)`; tabs users · matrix · fields; every mutation asks for a reason (sensitive); the current user's own row is read-only.
- **A-18**: reps tab on `useExternalUsers()` (invite modal, re-verify, offboard, days-to-due KPI from `reverify_due_at`); delegations tab lists `useDelegations()` read-only with a "phase 6" callout.
- **E-1**: `usePersons(filters, page)`; F3 focuses the search box (kept); the "held only" filter is removed until phase 5 (a `Callout` explains); row click → E-2 route with the id; a merged job number search lands on the survivor with a badge.
- **E-2**: `usePerson(id)`, `useIdentifiers(id)`, `useDisbursement(id)`, `useDocuments(id)`; masked fields render `•••` exactly as the API sends them (never un-masked client-side); tags are shown per contract; document upload posts multipart to the ObjectStore endpoint; the SS section shows `ss_registered_wage` and the two statutory rates from the contracts package constants.
- **E-3**: `useContracts(personId, asOf)`; add/amend/close through the endpoints; ordinary amendments create a dated successor, while the explicit correction option sends only a reasoned pay-rate correction from the original first day; closed-period refusal points to the differences workflow; `warnings[]` render as the existing amber `Callout`; the 409 overlap renders inline on the dates; primary toggle → `set-primary`.
- **E-4**: `useIdentifiers(personId)` per person and `useUnresolvedBadges(site, status)`; map action opens the person picker (job-number search) and posts validity.
- **E-5**: `useMergeCandidates(status)`, `useMergePreview()`, `useMerge()`; the field-by-field comparison stays; execute needs reason code + note; the result shows `moved` counts.
- **E-6**: `useFinancialAccount(personId)`; every section renders its `EmptyState` with the phase-5 note and `RowCount 0`.
- **E-7** (Touch): four steps kept; documents go to `POST /onboarding/{id}/documents`; OCR suggestions from `/ocr`; submit; an offline banner (`navigator.onLine`) disables submit and explains queueing arrives in phase 3.
- **E-8** (Touch): batch grid → `POST /mobilization/batches` → preview modal listing the four outcomes with counts → commit with the preview hash; per-row outcome badges after commit.
- `app/src/nav/screens.ts`: permissions for the sixteen screens (`org.client.read`, … `identity.person.read`, `iam.users.manage`, `iam.external.manage`).

## 6. Seeds and fixtures

- **Org**: `CLIENTS` → `client` + one `commercial_contract` each (`from`/`to`, `priceList`, `invoiceTemplate` as a code, faces, `clientApproval`, `billableDefault`); `SITES` → `site` (SHD is a site of CL-01) + `department` rows from `site.departments` (opened at the contract's `valid_from`; two Cementra departments seeded **closed** to exercise the dated entity); `WORK_PACKAGES` → `work_package`; `PRICE_LISTS` + `PRICE_ROWS` → `price_list` + items.
- **Lookups**: `JOB_TITLES` → `job_title` + `grade` (`GRADES` per title) + `job_title_grade_rate` (`costRate`/`saleRate` as defaults, hourly); `NATIONALITIES`, `BANKS` (with SWIFT), `DISBURSEMENT_CHANNELS`/`EXCHANGE_HOUSES` (channel enum + exchange houses as free text on the profile), `ALLOWANCE_TYPES`, settlement categories from `SETTLEMENTS` (payroll seed) categories, `NON_LABOR` kinds; contract types `{دائم, موسمي, مؤقت, تدريب}`; the job title «تدريب التعبئة» (A7).
- **Persons**: `EMPLOYEES` (240) → `person` (job number, names, national id — 28 % blank as in the seed, nationality, gender, birth/hire dates, status map: نشط→active, تحت التجربة→probation, موقوف→suspended, مؤرشف→archived; `held` becomes nothing here — phase 5's payment status), `person_identifier` (`internal_reference` = job number; each `badges[]` entry → `client_badge` scoped to `device` serial with its validity; a `biotime_id` for sites with devices), `employment_contract` per `contracts[]` (rates as strings, `attendance_type`, `otEligible`, `primary`; tags → `tag_membership(subject_kind = contract)` from `tags[]` where `applies_to` includes contract, else person), `person_disbursement_profile` from `bank`/`iban`/`channel`.
- **Corpus witness persons** (`api/db/seed/witnesses-a.ts`, ids stable): حسام الزغبي (A1: 82308 / TB121 on `ATR-DEV-01` / BioTime 12 on Maint), عتويل علي سالم (A2: two Cementra Other contracts, rates 1.25 and 2.25 hourly, successor rows for the July swap), زيد المشاقبة (A3: monthly in التعبئة + daily in الشافطة), four «M» persons with a Cementra Other contract and a payroll site elsewhere (A4), سامي العموش ×2 (A5: same name string, distinct national ids), 456-row shutdown batch fixture with 4 spelling variants sharing national ids (A6), سامر / علاء فواز on «تدريب التعبئة» (A7), a shutdown worker with a title change «فني سقايل» effective 2026-04-29 plus one undated memo fixture and one reverting title (A8), نورالدين احمد r418 with contract rate 40 and an `override` row applied 20 (A9), رجب عبد الحميد سليمان with `hire_date = 2026-06-10` and the raw name string kept in a migration-fixture file for A10.
- `DUPLICATE_CANDIDATES` → `merge_candidate` rows (score and `matched_on` mapped; any `matchedOn` that is a name is dropped); `UNRESOLVED_BADGES` → `unresolved_badge_sighting` rows (`open`).
- **Users**: `USERS` → `user_account` with role mapping: محاسب رواتب → `payroll_accountant`; مهندس قسم → `department_head`; مشرف موقع → `site_supervisor`; مدير الموارد البشرية → `hr`; محاسب فوترة → `payroll_accountant` + scope `client ∈ {CL-01…CL-04}`; مدقّق داخلي → **new role** `internal_auditor` (read-only, staff realm; "eight base roles, extensible"); مدخلة بيانات → **new role** `data_entry`; ممثل العميل → `external_client_rep` in the `external` realm with `external_user_link` to CL-02 and `reverify_due_at` 30 days out; مدير النظام → `super_admin`. Scopes from `scope` strings mapped to sites/clients.
- Fixtures for tests live under `api/test/fixtures/p1/` and are loaded per file, not through the global seed.

## 7. Non-functional

- **Audited reads** of person data (§7.3): every person read path emits an event; the gate counts them.
- **Field visibility** is projection filtering server-side; a UI test asserts no render path can display the raw value of a masked field.
- **Scopes** as a mandatory predicate now join client → site → department → contract; a query without a context throws (phase 0).
- **Sensitive operations** (`§5.8`): merge, department close, role/scope/visibility changes, external offboarding, contract amendment → reason mandatory, `audit_event` with actor/role/reason/ip/station.
- **Documents** go through the ObjectStore (local volume separate from the DB disk); `person_document` stores the key, never the bytes; max upload 10 MB, image and PDF only.
- **Rate limits** on `/users/invite`, `/accept-invitation`, `/persons/merge`.
- No PRD §7.1 budget names this phase; sanity: `GET /persons` first page (50 rows) over 1,106 persons < 600 ms locally, recorded but not gating.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §9 P1 gate | `INV-17` green in P1 | asserted in phase 5 | `advance` is created in phase 5 (PD-14); the gate says so |
| §3.2.2 `person.tags[]` | tags on the person | tags on the **contract**, person-only tags still allowed | third meeting §5.4, PD-10 |
| §3.2.2 rates | "rates live HERE, never on the title" | unchanged for pay; `job_title_grade_rate` holds **defaults** for prefill only, with a test forbidding any money-path read | `FR-EMP-6` "effective-dated rates" and A-5's columns need a home |
| §3.2.2 `person_identifier.scope_device_id` | FK to a device | `scope_device_serial TEXT` until phase 3 creates `device` | `device` is a phase-3 table (A-15) |
| §3.2.6 / `FR-EMP-9` | disbursement fields have no entity | `person_disbursement_profile` (dated) | E-2 shows them; phase 5's payment instruction reads them as-of |
| §6.2 E-6 | financial account in P1 | wired to a real endpoint that returns empty ledgers | its data is phase 5's; the screen still runs on the API, not on fake data |
| §6.2 E-4 | unresolved badges | `unresolved_badge_sighting` created and seeded here, written by phase 3 | the screen is P1, the detector is P3 |
| §3.2.9 `delegation` | mechanism for FR-WFL-2 | table + CRUD only; consulted in phase 6 | approval stations are phase 6 |
| §5.8 roles | eight base roles | eight + `internal_auditor` + `data_entry` (staff realm) | the seed users need them; the PRD says "extensible" |
| §3.2.1 `commercial_contract` | one row | successor rows for renewals/effective-dated changes; `quotation_id` and `external_reverify_days` reserved | A-1's version history; third meeting §4.4; §5.8's "per contract" re-verification cadence |
