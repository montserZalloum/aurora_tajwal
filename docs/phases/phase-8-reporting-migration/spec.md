# Phase 8 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. This phase has no §3.2 block of its own in the PRD; every table below is `PLAN:` and is written in the PRD's style with the reason beside it. Everything that reads or writes money goes through `Money`/`Hours`; report totals are computed in SQL over `NUMERIC` and returned as strings.

## 1. Domain model

### 1.1 Migration and opening balances (`FR-MIG-1`, `FR-MIG-2`, PRD §5.11)

```
opening_balance_batch(id, legal_entity_id, as_of_date date, label_ar, status,
                      opened_by, opened_at, closed_by NULL, closed_at NULL,
                      customer_control_sheet_key NULL,        -- stored_object of the customer's control figures
                      control_source ∈ {customer, internal},  -- PLAN: gate §6 — an internal sheet keeps the
                                                              --   work moving; only `customer` can close as reconciled
                      notes)
    status ∈ {open, entering, reconciling, reconciled, posted, void}
    -- PLAN: the migration SNAPSHOT. §5.11: "an opening balance is only opening up to the as-of date" —
    --   a plan dated after as_of_date is rejected; it belongs to the live system (E-6 / P-6 / P-5).
    -- One batch per legal_entity may be `open` at a time; a second batch (a later site going live)
    --   gets its own as_of_date.

opening_balance_plan(id, batch_id, legal_entity_id, person_id NOT NULL, employment_contract_id NULL,
                     kind, status,
                     -- kind-specific columns, guarded by CHECK (see below):
                     amount NUMERIC(18,4) NULL,                -- advance total | withheld_unvouchered | suspense | ss wage
                     days NUMERIC(6,2) NULL,                   -- leave_balance
                     leave_type_id NULL, contract_year_anchor date NULL, expires_on date NULL,
                     voucher_no TEXT NULL, voucher_date date NULL, disbursed_channel NULL,
                     installments_total int NULL, installments_posted int NULL,
                     hold_reason_code_id NULL, held_since date NULL,
                     ss_enrolled bool NULL, ss_number TEXT NULL, ss_enrolled_on date NULL,   -- DD-6
                     hire_date date NULL,
                     transfer_from_ref jsonb NULL, transfer_to_ref jsonb NULL, transfer_hours int NULL,
                     review_kind NULL, review_subject_ref jsonb NULL,
                     source_ref TEXT NOT NULL,                 -- L6/L10: "file · sheet · cell" or "memo no." — never blank
                     note,
                     entered_by, entered_at, verified_by NULL, verified_at NULL,
                     posted_at NULL, posted_ref jsonb NULL,    -- {advance_id | leave_balance_id | suspense_balance_id | …}
                     void_reason_code_id NULL, voided_by NULL, voided_at NULL, superseded_by_plan_id NULL)
    kind   ∈ {advance_plan, withheld_unvouchered, suspense, leave_balance, ss_registered_wage,
              hire_date, in_flight_transfer, open_review_item}
    status ∈ {entered, verified, posted, void}
    CHECK (kind <> 'advance_plan'         OR (amount IS NOT NULL AND voucher_no IS NOT NULL AND installments_total >= 1
                                              AND installments_posted BETWEEN 0 AND installments_total))
    CHECK (kind <> 'withheld_unvouchered' OR (amount IS NOT NULL AND amount > 0))
    CHECK (kind <> 'suspense'             OR (amount IS NOT NULL AND hold_reason_code_id IS NOT NULL))
    CHECK (kind <> 'leave_balance'        OR (days IS NOT NULL AND leave_type_id IS NOT NULL AND contract_year_anchor IS NOT NULL))
    CHECK (kind <> 'ss_registered_wage'   OR (amount IS NOT NULL AND ss_enrolled IS NOT NULL))
    CHECK (kind <> 'hire_date'            OR (hire_date IS NOT NULL))
    CHECK (kind <> 'in_flight_transfer'   OR (transfer_from_ref IS NOT NULL AND transfer_to_ref IS NOT NULL))
    CHECK (verified_by IS NULL OR verified_by <> entered_by)     -- four eyes; §7.3 segregation
    UNIQUE (batch_id, person_id, kind, leave_type_id, voucher_no)  -- one plan per (person, kind[, leave type][, voucher])
    -- PRD §5.11(2), verbatim intent: "entered at the level of the PLAN, not of a number". A single
    --   figure cannot represent an =1000/3 plan with one installment posted (BR-12), 6,470 JOD
    --   «سلم لم توزع», a 568.33 «موقف» net, or a leave balance without its contract-year anchor.
    -- person_id is a FK; the person must exist (phase 1). A plan is never keyed on a name (INV-8).
    -- Voiding never deletes (INV-10); a correction is a new plan with superseded_by_plan_id set on the old.

opening_balance_installment(plan_id, sequence int, due_period TEXT /* YYYY-MM */, amount NUMERIC(18,4),
                            state ∈ {posted_before_cutover, scheduled}, posted_reference TEXT NULL,
                            PRIMARY KEY (plan_id, sequence))
    -- BR-12: remaining balance = total − POSTED installments. Scheduled ones are NEVER subtracted
    --   (Tadamon's 2,650 "remaining" mirage, H6). The installment amounts must sum EXACTLY to the
    --   plan's amount: the first n−1 are truncate(total ÷ n, 4), the last carries the remainder
    --   (=1000/3 → 333.3333, 333.3333, 333.3334). Enforced by a deferred CHECK in the service.
    -- On posting, `scheduled` rows become phase 5's advance_installment(due_period, amount);
    --   `posted_before_cutover` rows become advance_installment rows with posted_payslip_line_id NULL
    --   and a `migration_posted = true` flag, so phase 5's balance reads them as posted.

migration_control_total(id, batch_id, legal_entity_id, key, label_ar, unit ∈ {money, days, count},
                        control_value NUMERIC(18,4) NOT NULL, supplied_by TEXT NOT NULL,
                        supplied_at, source_document_key NULL,   -- stored_object; L10: no unexplained anchors
                        system_value NUMERIC(18,4) NULL, difference NUMERIC(18,4) NULL, computed_at NULL,
                        status ∈ {pending, match, mismatch, explained},
                        explained_by NULL, explanation_reason_code_id NULL, explanation_note NULL, explained_at NULL,
                        UNIQUE (batch_id, key))
    key ∈ {advances_outstanding_total, advances_withheld_total, withheld_unvouchered_total,
           suspense_held_total, leave_liability_days:<leave_type_code>, ss_registered_wage_total,
           hire_date_verified_count, persons_in_batch_count, in_flight_transfer_count, <extensible>}
    -- FR-MIG-1. TOLERANCE IS ZERO: difference = system_value − control_value; status = match iff
    --   difference = 0.0000. `explained` records a reasoned acceptance (actor, reason code, note);
    --   it never changes system_value or control_value, and it appears on the reconciliation report
    --   as an explained difference, not as a match. The prototype's ±0.5 is NOT carried over.
    -- system_value is recomputed from the plans on every reconcile() and, after posting, from the
    --   live tables; both computations are stored and must agree (gate).
```

`person` gains `ss_enrolled_on date NULL` (PLAN, DD-6). `override` gains `source_ref TEXT NULL` (PLAN, the migration provenance; §1.4). `advance_installment` gains `migration_posted bool DEFAULT false` and `advance` gains `opening_balance_plan_id NULL` (provenance, PLAN).

### 1.2 Reporting (PRD §5.9)

```
semantic_field(id, root, key, label_ar, label_en, data_type, measure bool, summable bool,
               source_expr TEXT,                -- SQL expression over the root's read-model view
               visibility_entity NULL, visibility_field NULL,   -- the field_visibility row that governs it
               scope_kind NULL,                 -- which data_scope predicate column applies
               enum_source NULL,                -- lookup for enum values
               sort_order, deprecated_at NULL,
               UNIQUE (root, key))
    root      ∈ {person, employment_contract, attendance_day, classified_day, payslip, payslip_line,
                 settlement, billing_line, invoice, ss_assessment, advance, leave_balance,
                 exception_ledger, resolution_trace, review_item, roster_assignment,
                 profitability, coverage_commitment}
    data_type ∈ {text, enum, bool, date, int, hours, money, ratio}
    -- §5.9(1): "curated, named read models with Arabic field labels, so a report author never
    --   writes SQL against physical tables". A field is exposed by inserting a row here; nothing
    --   else is queryable. `summable = false` for ratio/percentage/average fields (RP-2's `ratio`
    --   rule): the designer refuses to total them and the engine rejects it — a total over a
    --   ratio is the same class of lie PRD-INV-9 exists for.
    -- visibility_entity/field: a role with person.national_id = masked sees «•••» in the report,
    --   in the Excel cell and in the PDF — the exporter reads the projected row, never the raw one.

report_template(id, legal_entity_id, key UNIQUE, name_ar, kind ∈ {fixed, authored},
                root, definition jsonb, layout jsonb NULL, version int, status,
                owner_id, created_at, published_at NULL, superseded_by NULL,
                review_state ∈ {reviewed, unreviewed, awaiting_customer_layout})
    status ∈ {draft, published, retired}
    definition := { columns: [field_key], filters: FilterTree, group_by: [field_key],
                    totals: [field_key], sort: [{field_key, dir}], params: [{name, kind, required}] }
    -- §5.9(2). `filters` reuses the Layer-1 targeting grammar (phase 0, packages/contracts
    --   src/rules/targeting.ts) extended with measure operators — see §2.2. `kind = fixed` templates
    --   are shipped code-registered read models with a fixed definition; `authored` ones are saved
    --   from RP-1. `layout` holds a print layout (page, header/footer, per-client statement bands).
    -- A published template is never edited (same doctrine as rule sets): editing forks a draft
    --   with version + 1; runs record the version they used.
    -- review_state: the money-side fixed reports (profitability, invoices, quotations) carry
    --   `unreviewed` until the customer reviews that area (third meeting §7); customer-template
    --   slots carry `awaiting_customer_layout` (§11.3) until the layout lands.

client_template_binding(commercial_contract_id, kind ∈ {payslip_statement, monthly_statement},
                        report_template_id, valid_from, valid_to NULL,
                        PRIMARY KEY (commercial_contract_id, kind, valid_from))
    -- per-client statement layouts (§5.9(2)); invoice layouts stay on invoice.template_id (phase 7).

report_run(id, template_id, template_version int, legal_entity_id, requested_by,
           trigger ∈ {manual, scheduled, preview}, schedule_id NULL,
           params jsonb, scope_snapshot jsonb,     -- the requester's data scopes at run time (evidence)
           queued_at, started_at NULL, finished_at NULL, status,
           row_count int NULL, totals jsonb NULL,  -- {field_key: {value: "…", row_count: n}}
           error TEXT NULL, export_keys jsonb NULL, -- {xlsx: stored_object.key, pdf: …}
           trace_id)
    status ∈ {queued, running, succeeded, failed, partial}
    -- Every total carries the row count it was computed over (PRD-INV-9); totals are computed by the
    --   engine over the FULL filtered set in the same statement as the rows, never from a page.
    -- Exports are stored_objects (evidence, §7.6) and downloaded through the API, never regenerated
    --   from the UI's rows.

report_run_row(run_id, seq int, created_at timestamptz, data jsonb, PRIMARY KEY (run_id, seq, created_at))
    PARTITION BY RANGE (created_at)               -- monthly partitions like resolution_trace (PRD §7.4)
    -- rows are retained so a run is reproducible and pageable; large runs stream to the export only
    --   when row_count > 50,000 (the row table keeps the first 50,000 and the totals).

report_schedule(id, template_id, legal_entity_id, cadence ∈ {daily, weekly, monthly_on_close, monthly_on_day},
                anchor_time time, anchor_day int NULL, params jsonb, recipients uuid[] NOT NULL,
                active bool, next_run_at, last_run_id NULL, created_by, created_at, paused_by NULL)
    -- recipients are notified in-system only (N-1, phase 6). §4.11: there is no email path.
```

`audit_event` gets no new columns; the explorer is a set of read endpoints over it (§2.7).

## 2. Behaviour

### 2.1 Semantic layer

- Read models are SQL views `rm_<root>` in `api/src/surfaces/reporting/read-models/*.sql`, created by migration, one per `semantic_field.root`. Each view exposes the scope columns (`legal_entity_id`, `client_id`, `site_id`, `department_id`, `work_package_id`) so phase 0's `scoped()` applies unchanged, and the person key where a person is involved.
- **Scope**: every report query is built with the requester's `ScopeContext`; a run stores `scope_snapshot`. A scheduled run executes under the *schedule creator's* scope, recorded on the run, and each recipient's notification says whose scope produced it.
- **Visibility**: the engine projects each row through phase 0's `project()` using `semantic_field.visibility_entity/field`; masked values are the mask string with `masked: true` in the row metadata, hidden fields are removed from the column set at query-build time (a hidden column cannot be selected at all).
- **Totals**: `SUM` over `NUMERIC` in SQL, `COUNT(*)` alongside, both over the full filtered set (a CTE shared with the paged `SELECT`); `total_row_count` and per-total `row_count` are returned as strings/ints. The preview additionally returns `unfiltered_row_count` so RP-1's amber callout ("this exact error hid 42,368 JOD") is fed by the server.
- **Reads are audited**: a run over any root that exposes person-identifying fields writes one `audit_event(action='read', entity_type='report_run')` with the template key and row count (§7.3).

### 2.2 The designer's filter idiom

`packages/contracts/src/reporting/definition.ts` (Zod): `FilterTree` is phase 0's targeting `Group`/`Node` with `Condition` extended:

```
Condition := { field: semantic_field.key, op, value }
op        := eq | neq | in | not_in | contains | gt | gte | lt | lte | between | is_true | is_false | is_null
```

The compiler produces the SQL `WHERE` fragment and (for the property test) a predicate over a row; enum values are validated against `enum_source`; a `money`/`hours` comparison value is a `Money`/`Hours` string, never a JS number. A filter on a hidden field is rejected at save time (a role cannot filter on what it cannot see).

### 2.3 The runner

```
preview(definition, params, ctx):      synchronous, ≤ 200 rows, totals over the full set   (RP-1)
run(template, params, ctx, exports):   report_run(queued) → pg-boss job → rows + totals → exports → succeeded
                                       SSE progress {run_id, phase, rows_done}; failure → status failed with error
schedule(template, cadence, …):        pg-boss cron; each firing = run(trigger = scheduled) → notification to
                                       recipients (phase 6 `notification`, kind report_ready) — never email
```

- **Excel** (ExcelJS): one sheet per run; `views[0].rightToLeft = true`; header row = Arabic labels; numeric cells are **numbers** (`Number(money.toString())` is banned — the cell gets the decimal string via ExcelJS's numeric write from a `Decimal` with an explicit `numFmt` `#,##0.0000` for money and `0.00` for hours) so Excel can sum them; dates as ISO date cells; Western digits; totals row at the bottom **with a row-count cell**; a masked field exports the mask string. A second sheet `معلومات` carries template key/version, run id, params, scope snapshot summary, and `total_row_count` (evidence).
- **PDF** (Playwright): `app/src/print/<template-kind>.tsx` routes render the same `DataTable`/`Num`/`Trace` components with `dir="rtl"`, day axes LTR (§6.0(3)), IBM Plex Sans Arabic embedded, numerics inside `unicode-bidi: isolate` spans; the API opens the print route with a one-time token, renders A4 (landscape for wide reports), stores the PDF. The statement per client uses the bound `client_template_binding` layout.
- **Budgets** (`PLAN` — the PRD sets none for reports except profitability): see §7.

### 2.4 Fixed reports (catalog keys)

| Key | Root / source | Owner phase | Notes |
|---|---|---|---|
| `profitability` | `profitability_snapshot` | 7 | `unreviewed` until the customer reviews billing |
| `roster_variance` | phase 2 declarations × phase 7 pricing (`BR-24`) | 7 | |
| `special_period_gap` | phase 2 `special_period_adjustment` faces | 7 | |
| `exceptions_ledger` (**RP-3**) | `exception_ledger_entry` ⋈ `override` ⋈ `reason_code` | 0/5 | every deviation: actor, reason, computed, applied, delta, subject; domains: payroll line, SS pot, advance, billing, attendance adjustment, migration |
| `ss_coverage_exceptions` | `ss_assessment` | 5 | coverage basis, pot vs actual wage warnings, overrides |
| `advances_reconciliation` | `advance` ⋈ installments ⋈ vouchers | 5 | ledger vs withheld must balance (§5.5.6) |
| `opening_balance_reconciliation` | `migration_control_total` ⋈ plans | 8 | the `FR-MIG-1` report; per key: control, system, difference, status, explanation |
| `cleaning_report` | `import_batch` | 3 | per batch |
| `cross_statement_duplicates` | `INV-4` detector queue items | 4/5 | |
| `payroll_version_diff` | `payroll_run` diff | 5 | |
| `coverage_commitment` (**RP-5**) | `coverage_commitment_snapshot` | 7 | third meeting §4.5 |
| `hire_date_coverage` | `person` ⋈ plans | 8 | active persons with/without a verified hire date; the `FR-MIG-2` minimum |
| `eos_accrual` | phase 5 `eos` template per person | 5 | rendered here; the gate's hand calculation runs against it |
| `payslip_statement` | `payslip` ⋈ lines ⋈ trace, per client layout | 5/8 | `awaiting_customer_layout` until the templates arrive |
| `audit_timeline` (**RP-4**) | `audit_event` | 0 | §2.7 |

### 2.5 Opening balances — the batch lifecycle

```
open(as_of_date)                       -> batch(open)
enter(plan) | paste(rows, mapping)     -> plans(entered)          [paste returns a DIFF first; apply is a second call]
verify(plan)                           -> verified               [verified_by ≠ entered_by; sensitive permission]
supply(control_totals[, sheet])        -> control totals(pending)
reconcile()                            -> each key: system_value from plans, difference, match | mismatch
explain(key, reason, note)             -> explained              [never alters values]
post()                                 -> for each verified plan: create the live rows (below); batch(posted)
                                          precondition: every plan verified or void; every control total match | explained;
                                          control_source = customer (or an explicit `internal_close` sensitive permission)
                                          runs in ONE transaction; recomputes system_value from the live tables and
                                          stores it beside the plan-based value — both must agree or the post rolls back
```

Posting by kind: `advance_plan` → `advance` (+ `advance_installment` rows, `migration_posted` on the posted ones, `opening_balance_plan_id`) · `withheld_unvouchered` → `suspense_balance` with reason «سلم لم توزع» **and** a review item `advance_recovery`-family so it is chased, not parked · `suspense` → `suspense_balance` + `payment_instruction` status «موقف» context on the next run (phase 5 reads the balance) · `leave_balance` → `leave_balance(opening_days, as_of, anchor)`; sick-type balances are **rejected** unless the leave type carries over (PRD §5.5.4: sick lapses with the contract year) · `ss_registered_wage` → `person.ss_registered_wage / ss_enrolled / ss_number / ss_enrolled_on` · `hire_date` → `person.hire_date` (the plan row is the evidence of who keyed it and from what) · `in_flight_transfer` → `internal_transfer` with `decided_by` = the migrating user and reason `MIG-INFLIGHT` · `open_review_item` → `review_queue_item`.

**Post-close guard.** A plan whose person belongs to a department with a **closed `accounting_period`** at or after `as_of_date` is rejected with `OpeningBalanceAfterClose` and the message points to the correct path: a phase 5 `settlement_component` (فروقات) with a reason, or an override. Opening balances are for the cutover; corrections after the first close are corrections.

**Effort.** 650 people × ~4 min (PRD §5.11) — the paste path exists to cut that: one sheet per kind, columns mapped explicitly by header (L1), person keyed by job number (never name, `INV-8`, L3), the sheet's own totals ignored — the system computes the batch totals (L2).

### 2.6 Hire dates and end-of-service

- `person.hire_date` is `NOT NULL` since phase 1; migration cannot create a person without it, and the `hire_date` plan kind exists to **verify** it with a source (`source_ref` = the contract or the mobilization memo) and to record `ss_enrolled_on` for DD-6.
- `hire_date_coverage` counts active persons whose hire date is verified in a batch; the control total `hire_date_verified_count` must equal `persons_in_batch_count`.
- **EOS hand confirmation** (gate): phase 5's `eos` template with the shipped defaults (DECISIONS DD-6) computes `service_months ÷ 12 × last_basic_wage`; the gate fixture writes the arithmetic out (gate §2) so the assertion is against a number derived on paper, not against the engine's own output. Both parameters stay `unconfirmed`; the test names them.

### 2.7 Audit explorer (RP-4)

- Picker: `GET /audit/entities?type=&q=` over the six kinds the customer named — `person` («موظف»), `employment_contract` («عقد»), `attendance_record` («يوم دوام»), `payslip` («قسيمة»), `invoice` («فاتورة»), `user_account` («مستخدم») — plus `rule_set` (already audited since phase 0).
- Timeline: `GET /audit?entity_type=&entity_id=&actor=&action=&from=&to=` across partitions (cold tier included, DD-13), newest last, each event with `before`/`after`, `reason`, `actor`, `actor_role`, `realm`, `station`, `ip`, and the linked `override`/`approval_action` when the action is one of those. Read events (`action = 'read'`) are shown, toggleable.
- Diff panel: field-level before/after computed server-side from the two JSONB documents (so a client cannot see a field the projection hides).

### 2.8 Standing-override migration (PRD §5.11 last paragraph, R5)

- Scope: only overrides that **still bind a current person at the as-of date** — personal flat rates, the 1.25-PH category, SS pots deviating by decision, held statuses, exempt lists. Historical cell overrides of closed months never enter (DD-12).
- Mechanism: a register file (`ops/migration/standing-overrides.csv`: person job number, kind, computed value, applied value, reason code, source_ref, note) → `POST /overrides/migrate` (sensitive) → one `override` per row with `status = applied`, `source_ref` set, `proposed_by` = the migrating user, `approved_by` = the second verifier, reason code from the `migration` domain (`MIG-PERSONAL-RATE`, `MIG-SS-POT`, `MIG-HOLD`, `MIG-EXEMPT`, `MIG-UNEXPLAINED`); phase 0's trigger writes the ledger entry. Where the deviation is a rule (a personal rate), the register also produces a **person-scope rule** draft in the active rule set's successor (phase 0 engine) — the override records the decision, the rule makes it resolve.
- `MIG-UNEXPLAINED` rows are the RP-3 chase list; they are cleared by voiding and re-applying with a real reason (a new ledger entry), never by editing.

### 2.9 Group L as negative tests (requirements §10 L1–L10)

The catalog's first purpose (import checks) died with manual migration; the second survives. Each case is a test that attempts the failure on the **paste path** or on the **system's own totals** and asserts it is impossible or visibly flagged:

| Case | What the test does | Expected |
|---|---|---|
| L1 headers lie | paste a sheet whose header says «ساعات الاجازة الرسمية» into a `leave_balance` mapping | mapping is explicit per column and confirmed in the diff; a header string never selects a semantic |
| L2 filtered totals | paste a sheet carrying its own total row (42,368.42 hidden) | the sheet's total is ignored; the batch total is computed by the system over every row; the diff shows both and flags the difference |
| L3 shifted rows | a row whose name matches person A but whose job number is person B | keyed on job number; the name mismatch is a warning on the diff row, never a silent join (`INV-8`) |
| L4 stale blocks | a plan dated before a previous batch's as-of, or a control sheet older than the batch | rejected / flagged as stale |
| L5 off-by-one dates | a day-31 column labelled "2026-05-01"; an as-of on a month boundary | date columns are parsed as dates, not positions; the as-of is inclusive and the boundary case is asserted |
| L6 fully manual rows | a plan with an empty `source_ref` | 422; every plan carries provenance |
| L7 overrides | a value that deviates from the rule (a personal Friday rate) pasted as a balance | not an opening balance: routed to the standing-override register with a reason |
| L8 broken text dates | «19-4--2026», NBSP-polluted codes, compound cells («التعبئه+الشافطة»), a person's name in a type column | parser rejects with the cell reference; nothing is guessed |
| L9 unit ambiguity | a sheet without a unit column for leave (hours? days?) or advances («24») | the mapping requires an explicit unit per column; the diff shows the unit beside every value |
| L10 unexplained anchors | a control total with no `supplied_by` and no document | 422; the reconciliation report shows the source of every control figure |

## 3. Rules engine touch points

**No new rule kinds.** This phase reads phase 0's targeting grammar for report filters and phase 5's `eos` template for the hand-confirmation; it registers nothing in `rule_template`. The migration domain adds **reason codes**, not rules.

## 4. API

Envelope, idempotency, trace ids, pagination as `CONVENTIONS.md` §4. All under `/api`.

| Method & path | Body → response | Notes |
|---|---|---|
| `GET /semantic-fields?root=` | → fields the requester may see (hidden ones absent) | labels, types, `summable`, enum values |
| `GET /report-templates?kind=&status=&review_state=` · `GET /report-templates/{id}` | | |
| `POST /report-templates` · `PUT /report-templates/{id}` | `{name_ar, root, definition, layout?}` | PUT on drafts only; 409 otherwise |
| `POST /report-templates/{id}/publish` · `POST /report-templates/{id}/fork` · `POST …/retire` | | publish validates: no hidden field, no ratio in totals, filters compile |
| `POST /report-templates/preview` | `{definition, params}` → `{rows ≤ 200, totals{field:{value,row_count}}, total_row_count, unfiltered_row_count}` | synchronous, scoped, audited |
| `GET /reports/{key}/run?…params` | → for small fixed reports: the run result; otherwise `{run_id}` | PRD §12.1 |
| `POST /report-runs` | `{template_id \| key, params, exports: ['xlsx','pdf']}` → `{run_id}` | pg-boss; SSE `report_run` events |
| `GET /report-runs/{id}` · `GET /report-runs/{id}/rows?page=&size=` · `GET /report-runs?template=&status=&from=` | | totals repeated on every page with their row counts |
| `GET /report-runs/{id}/export/{format}` | → stored object stream | audited |
| `GET /report-schedules` · `POST /report-schedules` · `PUT /report-schedules/{id}` · `POST …/pause` · `…/resume` | `{template_id, cadence, anchor_time, anchor_day?, params, recipients[]}` | recipients must be active staff or portal users in scope |
| `GET /reports/exceptions-ledger?domain=&reason=&actor=&site=&period=&unexplained=` | → RP-3 rows, KPIs, totals with row counts | a view over the fixed report |
| `GET /audit/entities?type=&q=` · `GET /audit?entity_type=&entity_id=&actor=&action=&from=&to=&include_reads=` · `GET /audit/{event_id}/diff` | | phase 0's endpoint extended |
| `POST /opening-balances/batches` · `GET /opening-balances/batches/{id}` · `POST …/close` | `{as_of_date, label_ar, control_source}` | |
| `POST /opening-balances/batches/{id}/plans` · `PUT /opening-balances/plans/{id}` · `POST /opening-balances/plans/{id}/verify` · `POST …/void` | plan payload per kind | 422 with the CHECK's name; verify enforces four eyes |
| `POST /opening-balances/batches/{id}/paste` | `{kind, mapping{column→field,unit}, rows[][]}` → `{diff_id, rows: [{person, values, warnings[], errors[]}], computed_totals, sheet_totals_ignored}` | **applies nothing** |
| `POST /opening-balances/batches/{id}/paste/{diff_id}/apply` | → plans created | rows with errors are skipped and listed |
| `PUT /opening-balances/batches/{id}/control-totals` | `[{key, control_value, unit, supplied_by, source_document_key?}]` | L10 |
| `POST /opening-balances/batches/{id}/reconcile` | → `migration_control_total[]` with status | zero tolerance |
| `POST /opening-balances/batches/{id}/control-totals/{key}/explain` | `{reason_code_id, note}` | sensitive; audited |
| `POST /opening-balances/batches/{id}/post` | → `{posted: n, refs}` | sensitive; one transaction; guard §2.5 |
| `GET /opening-balances/batches/{id}/reconciliation` | → the fixed report (+ exports through the runner) | |
| `POST /overrides/migrate` | `{rows[]}` from the register → `{created, unexplained}` | sensitive; §2.8 |
| `GET /reports/hire-date-coverage/run` · `GET /reports/eos-accrual/run?person=&as_of=` | | |

## 5. Frontend wiring

- `app/src/api/reporting.ts`: `useSemanticFields`, `useTemplates`, `usePreview` (debounced mutation), `useRun`, `useRunRows`, `useRuns`, `useSchedules`, `useExportUrl`; `app/src/api/audit.ts`; `app/src/api/migration.ts`.
- **RP-1**: keep the three-pane layout; `FIELDS` comes from the API; the filter tree posts to `preview`; the live preview table and the totals tab render the server's `totals` and `row_count`s — **delete every client-side `reduce`** over rows (the gate greps for it); the amber callout shows `unfiltered_row_count` vs `total_row_count`; ratio fields are unticked and disabled in totals; save → draft, publish → new version; a hidden field never appears.
- **RP-2**: catalog from templates (fixed + published), `review_state` badge (`unreviewed` amber, `awaiting_customer_layout` slate); run → SSE progress → paged rows with the totals footer; exports as API links that stream the stored object (no client-side file generation); history from runs; schedules tab with the "no email" callout kept, recipients picked from users in scope.
- **RP-3**: read-only; filters map to the endpoint; KPI "reasoned %" = rows whose reason code is not in the `migration.unexplained` set; the chase list links to the override's subject screen (P-4 line, E-6 account, P-8 assessment) where a void-and-replace is done; the "edit" modal of the prototype is removed.
- **RP-4**: entity kinds = the six + rule set; picker → timeline (Timeline component) → event detail with the server-computed diff; date/actor/action filters; "show reads" toggle; the retention callout stays.
- **E-9**: batch header (as-of, status, control source); one card per kind fed by plans; paste button per card → mapping dialog → diff table (errors red, warnings amber, computed totals vs sheet totals) → apply; verify action per row (disabled for the person who entered it); control-totals card (supply/edit, source document upload through the `ObjectStore`); reconciliation card with zero tolerance, `explain` drawer with reason code + note, statuses; **post** (primary, danger-styled confirm listing counts per kind); export reconciliation report (PDF/Excel via the runner); a locked (DS-59) state once posted.
- Print routes `app/src/print/*.tsx` (statement, generic report, reconciliation) reuse `DataTable`, `Num`, `Trace`; no shell.

## 6. Seeds and fixtures

- `semantic_field` seed: the prototype's 38 fields plus the roots above (about 120 rows), each with `visibility_*` set for `national_id`, `pay_rate`, `ss_registered_wage`, bank fields, `salary`.
- `report_template` seed: the 15 fixed keys (§2.4) with `review_state`; four authored examples from the prototype (`TPL-001…004`) as published templates owned by seed users; two `awaiting_customer_layout` slots (`payslip_statement`, `monthly_statement`).
- `reason_code` seed, domain `migration`: `MIG-PERSONAL-RATE`, `MIG-SS-POT`, `MIG-HOLD`, `MIG-EXEMPT`, `MIG-INFLIGHT`, `MIG-UNEXPLAINED`, `MIG-CONTROL-EXPLAINED`.
- `api/test/fixtures/p8/`: a batch of 60 plans across all kinds from seed-data (`ADVANCES` → advance plans with `=1000/3`-style schedules; `SETTLEMENTS` «نقل داخلي» open → in-flight; held employees → suspense 568.33; a `withheld_unvouchered` 6,470.0000); the matching control-total set (exact); the standing-override register (40 rows, 6 unexplained) extracted from `analysis/verification-analysis.md`; the L-case sheets as small `.xlsx` files generated by a script (not the customer files themselves); the EOS person (§gate); bidi fixtures (Arabic + LTR numerics, negatives, mixed cells).
- **The customer's real templates are awaited** (PRD §11.3, R10). The seed ships the fixed reports and a *sample* statement layout so the print path is exercised; the slots stay `awaiting_customer_layout` and the catalog badge says so.

## 7. Non-functional

- **Bidi suite** (PRD §7.5, §8.5): Excel — sheet `rightToLeft`, Arabic header labels intact, numeric cells typed number with Western digits, negatives as numbers (`-142.74`), dates as dates, mixed cell text («عمر السكري — 82308») round-trips in logical order; PDF — text extraction yields logical order per cell, numerics render LTR inside RTL rows, the day axis is LTR, the Arabic font is embedded (no fallback glyphs), a screenshot diff against approved baselines for the statement and the reconciliation report.
- **Budgets** (`PLAN`; measured in `api/test/perf`, seeded three-year dataset of PRD §7.1): authored report, 25,000 rows with totals, first page < 10 s; Excel export of 25,000 rows < 30 s; per-client payslip statement PDF, 456 slips, < 20 s; RP-3 for one period < 3 s; audit timeline for one person over three years < 1 s; reconciliation of a 650-person batch < 5 s. Profitability keeps phase 7's < 60 s.
- **Retention** (DD-13): the explorer reads cold partitions; a run's rows beyond 50,000 live only in the export; exports and PDFs are in the backup set (§7.6).
- **Security**: exports are audited reads; a run cannot outlive its requester's scope (scope snapshot on the run; a later download re-checks the current scope); print-route tokens are single-use and expire in 60 s.
- **Numbered records** (PRD §5.9): `docs/ops/records/` — numbered forms and instructions for: opening-balance batch (form), control totals (form), migration runbook (instruction), report template request (form), reconciliation sign-off (record).

## 8. Deviations from the PRD text and the prototype

| Where | Says | This spec | Why |
|---|---|---|---|
| E-9 prototype | reconciliation tolerance ±0.5 JOD / ±0.5 day | **zero tolerance**; differences are explained, not tolerated | PRD §9 gate: "matches"; a tolerance is where mistyped balances hide |
| PRD §5.11 | opening balances as a function, no entity named | `opening_balance_batch` + plan + installment + control total | the as-of snapshot, four eyes and posting need state |
| PRD §7.1 bulk entry | grid paste for attendance | paste-from-Excel into E-9 with a confirm-diff | 650 × 4 min; the L validators need a surface to run on |
| RP-4 prototype | six kinds with `rule` and no `user` | the customer's six (incl. `user`) plus `rule_set` | third meeting §1.4 |
| RP-3 prototype | rows editable in place | read-only over the immutable ledger; corrections are new overrides | third meeting §5.2, `INV-10` |
| PRD §3.2.8 `override` | no provenance column | `override.source_ref` | migration evidence (R5) |
| PRD §3.2.2 `person` | no enrolment date | `person.ss_enrolled_on` | DD-6's second answer needs it; costless now |
| PRD §7.1 | no report budgets | the `PLAN` budgets in §7 | a budget nobody states is never measured |
| PRD §5.9 | per-client statement/invoice layouts in the designer | statements bound here; invoice layouts stay on phase 7's `invoice.template_id` | one owner per layout |
