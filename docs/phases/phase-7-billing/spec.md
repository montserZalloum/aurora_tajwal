# Phase 7 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Everything marked `PLAN:` is an addition to the PRD text, with its reason. Money is `NUMERIC(18,4)` in `Money`; hours are integer seconds surfaced as `Hours`; JOD amounts on documents are shown at 3 dp (DD-10).

## 1. Domain model

### 1.1 Billing lines and the billing-side classification (PRD §3.2.7, kept verbatim where quoted)

```
billing_classification(id, attendance_record_id, employment_contract_id, person_id, entry_date,
                       source_code,                 -- roster_comparison | checkout_threshold | calendar
                       face,                        -- 'billing' (the payroll face lives in day_classification)
                       actual_seconds int,
                       regular_seconds int, overtime_seconds int, overtime_holiday_seconds int,
                       held_overtime_seconds int,   -- PLAN: unauthorised OT held out of the invoice (INV-21)
                       rule_version_id, trace_id, computed_at, legal_entity_id,
                       CHECK (regular_seconds + overtime_seconds + overtime_holiday_seconds
                              + held_overtime_seconds = actual_seconds),
                       UNIQUE (attendance_record_id))
    -- PLAN (third meeting §2.2): "billing-line classification reads the OUTPUT of the classification
    --   source defined for the client, not day_classification directly." This table IS that output,
    --   written for EVERY record the billing run touches — including the default source, where it is
    --   a mapping of day_classification's buckets — so the invoice never has a second code path.
    -- The continuity guard is the same CHECK as PRD-INV-1, restated on the billing side: whatever the
    --   source, the classified seconds sum to the actual seconds. This is "the guard that keeps
    --   flexibility from becoming a loophole" (third meeting §2.2).

billing_line(id, legal_entity_id, source_kind,
             attendance_record_id NULL, billing_classification_id NULL,     -- PLAN: the output it read
             person_id NULL, employment_contract_id NULL,                    -- PLAN: for the reconciliation, never on the invoice
             entry_date NULL, period_of_work,                                -- PLAN: year_month the WORK belongs to (§5.7.1a)
             work_package_id, commercial_contract_id, department_id,
             billing_title_id, grade_id NULL, hour_class,
             classification_source,                    -- v1.1 (PRD); PLAN: the source CODE, see below
             quantity NUMERIC(18,4), uom,               -- hours (4 dp from seconds) | month | unit
             unit_rate NUMERIC(18,4), rate_source,      -- PLAN: which step of §2.2 produced the rate
             price_list_item_id NULL,
             amount NUMERIC(18,4), billable bool,
             cost_charged_to_department_id NULL,        -- FR-BIL-4, copied from the record
             billing_title_override_reason NULL,        -- PLAN: K5 — a per-record title (SV for HK) with its evidence
             hold_reason NULL,                          -- PLAN: unauthorised_overtime | no_rate | midnight_choice_pending
             invoice_id NULL,
             adjusts_billing_line_id NULL, credit_note_id NULL,   -- v1.1
             status, trace_id, run_id, created_at)
    source_kind ∈ {attendance, rest_pay, holiday_unworked, lump_sum, non_labor, adjustment,
                    fixed_staff, roster_required}   -- PLAN: PD-673 R13 — the two fixed-pay exempt sources
    hour_class ∈ {regular, overtime, overtime_holiday, rest_pay, holiday_unworked, non_labor}
    classification_source ∈ {roster_comparison, checkout_threshold, calendar, none}
    status ∈ {draft, held, invoiced, credited, superseded, void}
    -- v1.1 — THE ONE DECLARED EXCEPTION TO "ONE RECORD, TWO PRICES". For every client but AMCO,
    --   hour_class is derived from day_classification (BR-15, AD-6) […] For AMCO the hour_class comes
    --   from a billing-side rule set reading punch times directly […]
    -- PLAN: the third meeting REVERSED the "named exception" — there is no AMCO branch. The column
    --   keeps the PRD's purpose (the invoice and profitability know where the hours came from) but
    --   records the resolved source CODE for every line. The PRD's two values map as
    --   day_classification → roster_comparison, billing_rule_set → checkout_threshold | calendar.
    -- UNIQUE INDEX billing_line_one_price
    --   ON (attendance_record_id, hour_class, source_kind)
    --   WHERE attendance_record_id IS NOT NULL AND adjusts_billing_line_id IS NULL AND status <> 'void'
    --   — the billing half of PRD-INV-4: one original line per record per class. Corrections carry
    --   adjusts_billing_line_id and are exempt; a re-run therefore cannot append.
    -- amount = truncate(quantity × unit_rate, 4): the line's NUMERIC(18,4) scale — the same mechanism
    --   as payslip_line (PRD-INV-6) through the single truncate() of phase 0. See §8 (deviation 5).
    -- TRIGGER billing_line_immutable_when_issued: UPDATE or DELETE on a line whose invoice.status =
    --   'issued' (or later) raises — PRD-INV-19. Corrections are NEW rows.

non_labor_item(id, legal_entity_id, commercial_contract_id, code, kind_id, description_ar, description_en,
               uom, unit_rate NUMERIC(18,4), cost_rate NUMERIC(18,4) NULL,
               valid_from, valid_to NULL, retired_at NULL, UNIQUE (commercial_contract_id, code))
    -- FR-BIL-2: materials, consumables, rented tools, crane, dump truck, scaffolding, refractories
    -- PLAN: kind_id → the A-6 lookup `non_labor_kind` (phase 1). Seeded kinds per third meeting §4.6:
    --   asset (سيارات، قلابات، رافعات) · material (حديد، خرسانة) · rented_equipment · consumable · tool ·
    --   scaffolding · refractory. A lookup, not an enum, so a logistics module can add its own later.
    -- PLAN: cost_rate is optional; when present it feeds profitability's non_labour_cost.

non_labor_usage(id, legal_entity_id, non_labor_item_id, work_package_id, commercial_contract_id,
                period, used_on date, quantity NUMERIC(18,4), unit_rate NUMERIC(18,4), amount NUMERIC(18,4),
                note, evidence_key NULL, recorded_by, recorded_at, billing_line_id NULL)
    -- PLAN: the PRD has the catalog and says the items "appear on the invoice"; this is the row that
    --   puts them there. Each usage produces exactly one billing_line(source_kind = non_labor).
```

### 1.2 Invoices, templates, credit notes

```
invoice_template(id, legal_entity_id, code, name_ar, commercial_contract_id NULL,
                 layout jsonb,            -- sections, column set, grouping (by title | by title×class),
                                          -- header fields, footer text, language, number format
                 valid_from, valid_to NULL, created_by, created_at)
    -- PLAN (third meeting §3): "templates and parameters are configuration, not a screen". Phase 1's
    --   commercial_contract.invoice_template_id gets its FK here. Layout is data; phase 8 renders it.

invoice(id, legal_entity_id, client_id, commercial_contract_id, work_package_id NULL, period,
        template_id, status, number NULL, issued_at NULL, issued_by NULL,
        subtotal_labor NUMERIC(18,4), subtotal_non_labor NUMERIC(18,4),
        subtotal_adjustments NUMERIC(18,4),          -- PLAN: next-period corrections carried on this invoice
        total NUMERIC(18,4), tax_rate NUMERIC(6,4), tax NUMERIC(18,4), currency,
        grand_total NUMERIC(18,3),                   -- PLAN: the document figure at the currency scale (JOD 3 dp)
        superseded_by_invoice_id NULL, supersedes_invoice_id NULL,
        issued_snapshot jsonb NULL,                  -- PLAN: the rendered aggregation frozen at issue
        client_approval_ref NULL,                    -- PLAN: the phase-6 approval that released it, if any
        line_row_count int,                          -- INV-9: the number of billing lines aggregated
        created_by, created_at, cancelled_by NULL, cancelled_at NULL, cancel_reason_code_id NULL)
    status ∈ {draft, issued, credited, superseded, cancelled}
    -- number: INV-YYYY-NNNN per legal entity, assigned ONLY at issue from a sequence table
    --   (invoice_number_sequence(legal_entity_id, year, next)) inside the issue transaction — DD-10.
    -- tax_rate default 0.16, currency 'JOD' — DD-10, both `unconfirmed` on the seeded contracts.

invoice_line(id, invoice_id, sort_order, billing_title_id NULL, grade_id NULL, hour_class,
             non_labor_item_id NULL, service_ref NULL,          -- PLAN: service_ref reserved for a logistics module
             description_ar, quantity NUMERIC(18,4), uom, unit_rate NUMERIC(18,4), amount NUMERIC(18,4),
             period_of_work, source_line_count int)             -- INV-9: how many billing lines this row sums
    -- FR-BIL-1: aggregated BY TITLE, no names. A person never appears on an invoice line.

credit_note(id, legal_entity_id, invoice_id, number NULL, status, reason_code_id, note,
            prepared_by, prepared_at, approved_by NULL, approved_at NULL,
            issued_at NULL, issued_by NULL,
            total NUMERIC(18,4), tax NUMERIC(18,4), currency, grand_total NUMERIC(18,3),
            CHECK (approved_by IS NULL OR approved_by <> prepared_by))     -- the second approver (§6.6 B-6)
    status ∈ {draft, pending_second_approval, approved, issued, void}
    -- number: CN-YYYY-NNNN at issue.
credit_note_line(id, credit_note_id, billing_line_id,        -- the ADJUSTING line (adjusts_billing_line_id set)
                 billing_title_id, hour_class, quantity, unit_rate, amount, period_of_work)
    -- v1.1 — THE CORRECTION PATH THAT DID NOT EXIST. […] THE RULE (PRD-INV-19): once invoice.status =
    --   issued, its billing_lines are IMMUTABLE. A later correction never edits them — it posts a NEW
    --   dated billing_line carrying adjusts_billing_line_id, which lands either on a credit note against
    --   the issued invoice or on the next period's invoice, per the commercial contract's
    --   correction_policy. Both paths are visible in profitability against the period the WORK belongs
    --   to, not the period the paperwork moved in.

billing_correction(id, legal_entity_id, commercial_contract_id, work_package_id, period_of_work,
                   original_billing_line_id, adjusting_billing_line_id,
                   cause,                    -- attendance_reopened | day_rejected | classification_changed |
                                             -- rate_corrected | billable_changed | manual
                   source_ref jsonb,         -- the record / override / flip that caused it
                   policy_applied,           -- credit_note | next_period_adjustment | client_choice
                   target_credit_note_id NULL, target_invoice_id NULL,
                   status, decided_by NULL, decided_at NULL, exception_ledger_entry_id)
    status ∈ {detected, awaiting_choice, routed, applied, void}
    -- PLAN: the detector's ledger. One row per correction so B-6 can list "what changed after we
    --   invoiced, and where it went". Every row has its exception_ledger_entry (phase 0) — §5.7.1a:
    --   "Every correction line appears in the exceptions ledger (RP-3) with its source record."
```

### 1.3 Quotations (third meeting §4.4)

```
quotation(id, legal_entity_id, client_id, number, status, title_ar,
          valid_from, valid_to, currency, tax_rate,
          prepared_by, prepared_at, approved_by NULL, sent_at NULL,
          accepted_at NULL, accepted_by NULL, accepted_evidence_key NULL,
          commercial_contract_id NULL,        -- set on acceptance (new contract or amendment)
          supersedes_quotation_id NULL, superseded_by_quotation_id NULL, notes)
    status ∈ {draft, sent, accepted, rejected, expired, superseded}
quotation_line(id, quotation_id, sort_order, kind,          -- labor | non_labor | lump_sum
               billing_title_id NULL, grade_id NULL, person_id NULL,    -- person_id: «قدّمت ماهر كفنيّ بقيمة دينارية»
               hour_class NULL, uom, unit_rate NUMERIC(18,4),
               non_labor_item_ref jsonb NULL, valid_range daterange NULL, note)
    -- PLAN: the chain the third meeting asked for — quotation → commercial contract → billing rate on a
    --   title / grade / PERSON at a specific client. Acceptance (§2.11) writes price_list_item rows
    --   (title/grade lines) and person-specific price_list_item rows (person lines) for the contract's
    --   price list, after a PREVIEW that lists every row it will create. Nothing is silent.
    -- price_list_item gains person_id NULL (PLAN, migration in this phase) with
    --   UNIQUE (price_list_id, billing_title_id, grade_id, hour_class, person_id) — person-specific
    --   items outrank title×grade items in §2.2.
```

### 1.4 Profitability and coverage (PRD §3.2.7 + third meeting §4.5)

```
profitability_snapshot(id, legal_entity_id, scope_kind, scope_ref, period,
                       revenue NUMERIC(18,4), labour_cost NUMERIC(18,4), non_labour_cost NUMERIC(18,4),
                       special_month_gap NUMERIC(18,4), roster_variance NUMERIC(18,4), margin NUMERIC(18,4),
                       coverage_gap NUMERIC(18,4),          -- PLAN: third meeting §4.5
                       unbilled_cost NUMERIC(18,4),         -- PLAN: FR-BIL-4 «على حساب الشركة»
                       corrections_applied NUMERIC(18,4),   -- PLAN: §5.7.1a lines posted against this period
                       cost_basis,                          -- PLAN: gross | gross_plus_employer_ss (parameter)
                       row_counts jsonb,                    -- INV-9: lines, payslip lines, records summed
                       invoice_ids[], credit_note_ids[], payroll_run_ids[],
                       computed_at, trace_id,
                       UNIQUE (scope_kind, scope_ref, period, computed_at))
    scope_kind ∈ {commercial_contract, work_package, client, site, department}
    -- FR-ROS-5a(d): the payroll-face/billing-face gap posts as its OWN line.
    -- BR-24: the client-roster/employee-roster variance is a profitability instrument.
    -- PLAN: margin = revenue − labour_cost − non_labour_cost. The other lines are EXPLANATORY
    --   decompositions with their own row counts and traces; they never add to margin twice.

coverage_commitment_snapshot(id, legal_entity_id, commercial_contract_id, department_id, period,
                             declared_posts int, declared_hours int,          -- from client_roster_declaration × pattern hours
                             employed_heads int, employed_roster_hours int,   -- from pattern assignments (billing face)
                             delivered_hours int,                             -- billed regular + overtime + overtime_holiday seconds
                             ot_covered_hours int,                            -- delivered hours classified overtime that sat on declared posts
                             coverage_pct NUMERIC(8,4),                       -- delivered ÷ declared
                             gap_hours int,                                   -- declared − delivered (negative = over-delivered)
                             gap_value NUMERIC(18,4),                         -- gap_hours × regular sale rate (revenue foregone or earned)
                             ot_cover_margin NUMERIC(18,4),                   -- Σ over OT-covered hours: (sale OT rate − cost OT rate) × hours
                             declaration_ids[], trace_id, computed_at,
                             UNIQUE (commercial_contract_id, department_id, period, computed_at))
    -- PLAN (third meeting §4.5): «هل غطّوا اللي مطلوب في الروستر أو لا» and «أثر الفجوة على الأرباح».
    --   The definitions are the plan's (see §2.10) and are listed for client confirmation in gate.md §6.
```

Grants: `billing_line`, `invoice`, `credit_note`, `billing_correction`, snapshots — no `DELETE`; `billing_classification` and the snapshots are rewritten by their runs through `status`/new rows, never in place. All tables carry `legal_entity_id`.

## 2. Behaviour

### 2.1 The billing run (one record, two prices — `BR-15`, `FR-BIL-1`, `PRD-INV-4`)

```
billing_run(scope, period):                       -- pg-boss job, SSE progress, idempotent
    input_snapshot := hash(approved attendance_records in scope × period, their day_classifications,
                           active rule set, price lists in force, special periods, recognition rows)
    if a run with the same input_snapshot exists and is not void -> return it (no new lines)
    -- PLAN (PD-673 R13, OD-1): a FIXED-PAY EXEMPT contract is excluded from attendance labour lines,
    --   before the approval, overlap and classification gates. Exempt = isFixedPayExempt(contract, date):
    --   the person is flagged exempt AND pay_rate_kind = 'monthly' AND the dated
    --   fingerprint_exempt_policy resolves to 'fixed_salary_no_premiums'. Its stray device segments
    --   therefore can never refuse a run and are never priced. A flagged person whose contract FAILS
    --   the predicate (daily/hourly pay, or a non-fixed policy) is a CONFIGURATION CONFLICT and is
    --   billed from attendance like any attendance-based worker.
    for each attendance_record r in scope × period where r.status = approved
                                                  and (no client station applies, or it has passed):
        src   := resolve(kind = classification_source, subject(r.contract), r.entry_date)   -- phase 4 kind
        bc    := src.classify(r, {face: 'billing'})            -- §2.4; writes billing_classification
        lines := price(bc, r)                                  -- §2.2–§2.3; one line per non-zero class
        held  := bc.held_overtime_seconds > 0 or a midnight_ph_choice item is open for r
                 -> those class lines get status = held, hold_reason, billable = false until resolved
    for each contract in scope with bills_rest_pay:            -- FR-BIL-3
        rest_pay line from phase 5's rest_entitlement.entitled_hours (period) × regular rate
    for each contract in scope whose pay model grants holiday_allowance and whose recognition says recognised:
        holiday_unworked line from the allowance hours × regular rate
    for each price_list_item with uom = 'month' in scope:      -- monthly-lump pricing, FR-BIL-1
        lump_sum line, quantity 1
    for each fixed-pay exempt contract in scope × period:       -- PLAN: PD-673 R13, OD-7 — the commercial
        -- contract's own terms decide, never attendance:      -- contract decides, NEVER attendance
        (1) a monthly price        -> the lump_sum line above, quantity 1
        (2) a person-level monthly price-list item
                                  -> fixed_staff line, quantity 1, one per (contract, item, person, period);
                                     reachable ONLY through an explicit person-level marker on the item,
                                     never inferred from uom = 'month'
        (3) an hourly price        -> roster_required line:
                                       quantity = المطلوب (required_hours, public-holiday-exclusive) from the
                                       rostering projection (face = 'billing', read inside this run's
                                       transaction) over the contract's employed WORK days only, minus leave
                                       days (paid and unpaid) subtracted over the per-day breakdown;
                                       × the commercial hourly rate resolved with a uom = 'hour' filter;
                                       basic hour class, never overtime, never roster_hours
                                     public holidays and rest bill as holiday_unworked / rest_pay lines this
                                     source computes itself, gated by the client's holiday recognition and
                                     bills_rest_pay; every such line stores classification_source =
                                     'roster_required' and quantity_basis = 'roster_required_hours', NEVER
                                     actual_attendance, and the run snapshot keeps the projection hash and
                                     the per-day breakdown ("حسب الساعات المطلوبة في الروستر — ليست حضورًا فعليًا")
    for each non_labor_usage in scope × period without a line: non_labor line
    every line: trace_id (steps: source, buckets, rate precedence, price_list_item, truncation)
    -- A record touched by the run twice (re-run after a change) gets its ORIGINAL lines superseded only
    --   if not yet invoiced (status draft → void + new lines); if invoiced, the change is a CORRECTION (§2.7).
```

Payroll (phase 5) and billing read the same `day_classification` through the classification source; neither writes the other's tables (dependency law, PRD §2.3). The "priced twice, zero double entry" gate proves: after payroll and billing both ran for a record, `payslip_line` has its lines, `billing_line` has its lines, and running either job again changes nothing.

### 2.2 Sale-rate resolution (the precedence chain)

For a line `(contract c, person p, title t, grade g, hour class h, work date d, department dep)`:

| Step | Source | When it applies |
|---|---|---|
| 1 | `price_list_item` with `person_id = p` and `(t, g, h)` in the contract's price list in force on `d` | a person-specific quoted rate (third meeting §4.4) |
| 2 | `employment_contract.billing_rate` (phase 1) for class `regular`; premium classes = that rate × the contract's `billing_class_multipliers` parameter | a hand-set rate on the contract — **set by the commercial side, never by HR** (see the note below) |
| 3 | `price_list_item` of `department.price_list_override_id` (phase 1) for `(t, g, h)` | department-priced clients — **K3** (الشيديه 1.129, صيانة القشاط 1.169) |
| 4 | `price_list_item` of the contract's `price_list` for `(t, g, h)` in force on `d` | the normal case |
| 5 | none | **fail loudly**: line `status = held, hold_reason = no_rate`, queue item `billing_no_rate` (phase 3's queue with `blocks_close = false`), never a zero (PRD §5.8 "silent-zero must be impossible") |

`rate_source` records the step. Price lists are effective-dated: `valid_from ≤ d < next.valid_from`; a rate change mid-month prices each day at its own rate (DD-9's payroll convention is mirrored: the effective day at the old rate).

**Who owns step 2.** `employment_contract.billing_rate` is a COMMERCIAL value that happens to live on the employment-contract row. The owner settled this in the call of 21 September 2026 — «بالعقد نفسه الـ HR ما له دخل يحط قديش بايع البوزيشن» — and E-3, which is HR's screen, no longer offers the field on either the add or the amend dialogue: it posts `billing_rate: null` on create and never names the key in an amendment, so an HR amendment carries whatever the commercial side set onto the successor row untouched. The column keeps its place in this chain, and `field_visibility` already masks it for `hr` (`api/test/authz/matrix.ts`). Anything that writes step 2's value therefore belongs to the contracts and finance side — the commercial contract (A-1), the price list (A-4), or quotation acceptance (§2.11) — and a new writer for it is a decision to take there, not on E-3.

The billing title is the contract's `billing_title_id` (which may differ from the internal title — "Expact Housekeeping"). **K5 exception**: a per-record title override (`billing_title_override_reason`, evidence = the signed daily sheet's JOB column) prices that day at the SV title; it is an `override` in the phase-0 sense (reasoned, approved, ledgered), never a silent swap.

### 2.3 From buckets to hour classes

The default mapping from a `billing_classification` (any source) to lines:

| Bucket | Hour class | Notes |
|---|---|---|
| `regular_seconds` | `regular` | |
| `overtime_seconds` | `overtime` | authorised OT only; `held_overtime_seconds` stays out (INV-21) |
| `overtime_holiday_seconds` | `overtime_holiday` | PH work and rest-day work when recognised; under `calendar`, all hours of the declared weekdays |
| rest entitlement (payroll) | `rest_pay` | only for contracts with `bills_rest_pay = true` (monthly yes, daily-wage no — `FR-BIL-3`) |
| holiday allowance (payroll) | `holiday_unworked` | only when `billing_recognition` says recognised for that holiday and contract (`FR-FRI-11`, DD-8) |

Under `roster_comparison`, PH work whose holiday the contract does **not** recognise is billed as `overtime` (the hours are real; the premium class is not), and unworked PH is not billed. The prototype's seven labels (`HOUR_CLASSES` in seed-data) are display vocabulary only; the API speaks the six classes above.

### 2.4 Classification sources (third meeting §2.2; PRD §5.7.3)

Phase 4 defined `ClassificationSource { code; classify(input, {face}): Buckets }` with the continuity guard `Σ buckets = actual` and shipped `roster_comparison`. This phase adds two implementations and makes the kind resolvable per client through the rules engine (`classification_source` rule kind, resolved at contract scope; default `roster_comparison`).

**`checkout_threshold`** — parameters (PRD §4.3 `billing_ot = by_checkout_time`, kept verbatim):

```
standard_day_hours : 10        regular_hours : 8
checkout_bands     : [ {at: "19:00", ot_hours: 2}, {at: "20:00", ot_hours: 3} ]
night_bands        : [ {from: "20:00", to: "07:00", ot_hours: 2}, {from: "20:00", to: "08:00", ot_hours: 3} ]
weekday_as_holiday : [friday]
partial_hour_unit  : 0.1
time_parsing       : hh:mm            # NOT decimal — the 0.6 h defect (§5.7.3)
```

```
classify(record, punches):
    if weekday(entry_date) ∈ weekday_as_holiday -> overtime_holiday := actual; regular := overtime := 0
    else:
        band := the last checkout_band whose `at` ≤ checkout time (night shifts: the night_band matching in/out)
        ot   := band ? band.ot_hours : 0
        ot   := min(ot, actual)                       # never more OT than hours worked
        regular := actual − ot                        # the residual — continuity by construction
    partials: durations are parsed as hh:mm and quantised to partial_hour_unit (6:30 → 6.5, never 6.3)
    held: if the day's OT lacks an authorisation and the contract's ot_authorization rule requires one,
          ot moves to held_overtime_seconds (the class stays visible, the invoice does not price it)
    CHECK regular + ot + holiday + held = actual
```

Every number above is a contract term (§5.7.3) and lives in the rule's `parameters`; the completeness check (phase 0) asserts non-empty bands and `time_parsing = hh:mm` for any contract resolving this source.

**`calendar`** — parameters `{ base: roster_comparison | flat, holiday_weekdays: [friday], date_overrides: [{date, hour_class}] }`: days matching a weekday or a date override put **all** actual hours in the declared class; other days classify per `base`. This is the source for "any client that does not recognise the PH mark on the pattern" (third meeting §2.2) and for the Friday-is-holiday semantics of AMCO (`verification-analysis.md` line 426).

AMCO's profile resolves `checkout_threshold` with `weekday_as_holiday = [friday]`; no code path names the client. B-5 shows whatever source the selected contract resolves.

**Follow-up, not wired (out of PD-673's scope):** `checkoutBandCrossCheck` (`api/src/money/billing/classification/band-cross-check.ts`) is R-18's read-only comparison — `regular_hours` is the priced quantity and the checkout/night bands only explain a disagreement — and it has **no production caller today** (its only caller is its own spec), so no run performs the cross-check and no card renders it. The `checkout_threshold` source itself is what prices the line.

### 2.5 Billable flag and cost transfer (`FR-BIL-4`, §5.7.2)

`attendance_record.billable` (phase 3; default from `commercial_contract.billable_default`) decides invoice entry. A non-billable record still produces billing lines with `billable = false` — priced, so the foregone revenue is visible — and its **cost** (the same person-day's payroll lines) posts to `cost_charged_to_department_id` (home or benefiting department) in profitability's `unbilled_cost`. The flag can be changed on a draft line with a reason (audited); on an invoiced line it is a correction (§2.7). Case **K6** («على حساب الشركة» entries of 2/7/10/8 h): paid, no invoice line, cost charged, visible in B-4.

### 2.6 Invoice assembly and issuance (`FR-BIL-1`, `FR-BIL-9`, DD-10)

- **Preview** (`POST /invoices/preview`) aggregates draft, billable, non-held lines for `(contract, package?, period)` by `(billing_title, grade?, hour_class)` and non-labor items, applies the template's grouping, states `source_line_count` per row and `line_row_count` overall (INV-9), and **applies nothing**.
- **Draft** persists the aggregation; regenerating a draft voids and rebuilds its `invoice_line`s from current billing lines (billing lines are not frozen by a draft).
- **Issue** (permission `billing.invoice.issue`, sensitive, reason optional, audited): in one transaction — assign `number` from the legal entity's yearly sequence; set `issued_at/by`; stamp `invoice_id` and `status = invoiced` on every aggregated billing line; compute `tax = truncate(total × tax_rate, 4)` and `grand_total = truncate(total + tax, 3)`; store `issued_snapshot`. Blocked (409) when: any source line is `held`; a `midnight_ph_choice` or `unauthorised_overtime` item is open for a source record; the contract's approval chain has a client station that has not passed and the caller lacks `billing.invoice.issue_without_client_approval` (`FR-WFL-4`: delay hits the invoice, never payroll). **Retired by PD-657 (30 Sep 2026):** the named permission and client-only issue override; full-chain completion gates billing-run lines, preview and issue.
- **Cancel** a draft (no number consumed). **Supersede** an issued invoice = issue a full credit note for it and open a replacement draft linked both ways, in one transaction; the original shows `superseded` on its face.
- Numbering, tax rate and currency are per legal entity and contract parameters (DD-10, `unconfirmed`).

### 2.7 Corrections after issuance (`PRD-INV-19`, §5.7.1a, DD-18)

The detector runs inside every billing run and on the events that re-open work: a roster flip re-opening approved days (`FR-ROS-6`), a rejected day, a late punch or adjustment after close, a فروقات override on payroll (`FR-PAY-8`), a rate correction, a `billable` change.

```
for each invoiced billing_line L whose source (billing_classification, rate, billable) now differs:
    Δ := new quantity/amount − L.quantity/amount           # signed; may be zero (then no correction)
    A := new billing_line(source_kind = adjustment, adjusts_billing_line_id = L.id,
                          period_of_work = L.period_of_work, quantity = Δq, unit_rate, amount = Δ)
    policy := resolve(kind = correction_policy, subject(L.contract), L.entry_date)
    credit_note              -> A.credit_note_id := draft credit note for L.invoice (create or append);
                                status pending_second_approval
    next_period_adjustment   -> A lands on the next DRAFT invoice of (contract, package), labelled with
                                period_of_work                                                      [default]
    client_choice            -> billing_correction.status = awaiting_choice; queue item
                                billing_correction_choice for the commercial owner; B-6 lists it
    billing_correction row + exception_ledger_entry (phase 0) with source_ref
```

`L` itself never changes (the trigger enforces it). Profitability posts `A` against `period_of_work`, not against the invoice that carries it (§5.7.1a: "the period the WORK belongs to, not the period the paperwork moved in").

### 2.8 Holiday recognition and the special-period faces

- `billing_recognition` (rule kind, resolved per contract, per holiday): `recognised` → PH work is `overtime_holiday` and unworked PH is billed as `holiday_unworked` when payroll grants the allowance; `not_recognised` → PH work is `overtime`, nothing for unworked PH; `special` → parameters (`work_class`, `bill_unworked bool`, `multiplier_note`). DD-8 default when the contract is silent: recognised for holidays present in the calendar, otherwise not; the seeded value carries `unconfirmed`.
- **Special periods** (phase 2's `special_period_adjustment`, dated window, two faces): the billing run classifies with `face = 'billing'`, so `required_hours(face = billing)` and the pattern hours under the billing face drive `regular`. Per contract, `special_month_billing_face ∈ {bill_reduced, bill_original}` (phase 1 column; the PRD's `FR-ROS-5a(c)`). The **gap line** for profitability: `special_month_gap = Σ_records (billing_face_regular_hours − payroll_face_credited_hours) × regular sale rate`, signed — positive when the client is billed more hours than the employee was credited, negative when less. The record-level components are traced; `bill_original` and `bill_reduced` are both fixtures in the gate, in both signs, and the plan does not adjudicate which the quoted client sentence meant.

### 2.9 Roster variance (`BR-24`, §5.2.5)

Inputs per `(contract, department, period)`: the client's declared posts and hours (phase 2's `client_roster_declaration` translated to pattern hours), the employed pattern hours (assignments, billing face), and the billed lines. The report rows are:

| Column | Definition (PLAN) |
|---|---|
| declared hours | Σ posts × shift hours × days declared |
| employed roster hours | Σ assignment segments' pattern hours in the period |
| OT-covered hours | billed `overtime` hours of persons assigned to declared posts |
| revenue on those hours | Σ billing lines (regular + overtime + overtime_holiday) for the department |
| cost on those hours | Σ payslip lines (`basic`, `overtime`, `rest_day_work`, `holiday_work`) of the same contracts, `cost_basis` applied |
| `roster_variance` | Σ over OT-covered hours of `(sale OT rate − cost OT rate) × hours` — the money made or lost by covering 12-hour posts with 8 h + OT labour |

"It shows where 12-hour posts are being covered with 8h+OT labour, and at which rates that wins or loses." The Maint fixture (24 of 39 declared on 12×2, everyone employed monthly 8 h + 1.25 OT) is the golden case.

### 2.10 Coverage commitment (third meeting §4.5)

Per `(contract, department, period)`: `coverage_pct = delivered_hours ÷ declared_hours`; `gap_hours = declared − delivered`; `gap_value = gap_hours × regular sale rate` (revenue foregone when positive, earned beyond commitment when negative); `ot_cover_margin` as in §2.9. The report answers the client's two questions in order — «هل غطّوا اللي مطلوب في الروستر أو لا» then «أثر الفجوة على الأرباح» — and the snapshot's `coverage_gap` is what profitability shows. Because the definitions are the plan's, every row carries its trace and the gate lists them for confirmation.

### 2.11 Quotations (third meeting §4.4)

`draft → sent → accepted | rejected | expired`; `superseded` when a later quotation for the same client replaces it. Only drafts are editable (locked state otherwise, DS-59). **Accept** requires evidence (`accepted_evidence_key`, the signed offer) and runs as: preview (the `price_list_item` rows that will be created or amended, per title/grade/person/hour class, with the contract and price list they land in) → confirm → write, all audited and sensitive. A quotation that targets a new client creates the commercial contract in `draft` for phase 1's A-1 to complete; one that targets an existing contract adds a new dated price list version. The person lines set `price_list_item.person_id`; nothing touches `employment_contract.billing_rate` silently. That value is the commercial side's (see «Who owns step 2» in §2.2) and E-3 has no field for it, so an acceptance that would change it shows the change in its own preview — the one the contracts user confirms here — and never as a pending change on an HR screen.

### 2.12 Profitability (`FR-BIL-7`, §5.7.4)

For a scope and period: `revenue` = issued invoice lines and credit notes whose `period_of_work` is the period (not the invoice period); `labour_cost` = the same contracts' payslip lines for the period under `cost_basis` (default `gross_plus_employer_ss`, a parameter — the employer share is display-only in payroll but is real cost); `non_labour_cost` = usage quantity × `cost_rate` where present; `unbilled_cost` = cost of non-billable person-days; `special_month_gap`, `roster_variance`, `coverage_gap` as above; `corrections_applied`; `margin = revenue − labour_cost − non_labour_cost`. Computed as a job into `profitability_snapshot`; the read endpoint serves the latest snapshot and can recompute. Budget: < 60 s for one commercial contract × 12 months with three years of history in the tables (§7.1).

### 2.13 Reconciliation classifier for parallel statements (`FR-BIL-8`, س48; K1–K3)

A **tool** under `billing/reconciliation`, not a product feature: given an external statement (rows of person ref × hours × rate × amount), it classifies the statement against the system's own billing and payroll for the same site/period:

| Verdict | Signal | Case |
|---|---|---|
| `sale_rate_statement` | rates match `price_list_item`s (2.50 helper / 3.125 technician), no deductions, same refs | **K1** Maint Sheet1 |
| `payroll_rate_recalc` | rates equal a salary scale ÷ 248 (1.000 / 1.048 / 1.129), nets differ from payroll | **K2** GAS / Cementra Sheet1 |
| `department_rate_snapshot` | one flat rate per department (1.129 / 1.169), OT counted twice | **K3** JPMC Sheet1 |
| `unknown` | none of the above | report for the customer (س48) |

Per row it reports `billed_vs_paid_hours` gaps (K1's five), `billed_without_contract` (ايهاب البايض), `ot_double_counted` (K3's AG + AH), and `worker_rate_in_billing` (K1's 1.0483 / 1.1290 pasted rates). It never writes billing lines.

## 3. Rules engine touch points

| Kind | Templates / parameters (PRD §4.3) | Default | Implemented here |
|---|---|---|---|
| `classification_source` (phase 4 kind) | `roster_comparison` (phase 4) · `checkout_threshold` (§2.4 parameters) · `calendar` (`base`, `holiday_weekdays[]`, `date_overrides[]`) | `roster_comparison` | the two new sources |
| `billing_ot` | `from_classification` · `by_checkout_time` (`standard_day_hours`, `regular_hours`, `checkout_bands[]`, `night_bands[]`, `weekday_as_holiday[]`, `partial_hour_unit`, `time_parsing`) | `from_classification` | yes — `by_checkout_time` is the parameter block `checkout_threshold` reads; the two kinds resolve together and the completeness check rejects `checkout_threshold` without `by_checkout_time` |
| `billing_recognition` | per holiday, per contract: `recognised` / `not_recognised` / `special` (`work_class`, `bill_unworked`) | recognised when in the calendar (DD-8, `unconfirmed`) | yes |
| `correction_policy` | `credit_note` · `next_period_adjustment` · `client_choice` | `next_period_adjustment` (DD-18) | yes |
| contract-scope parameters (not kinds; columns on `commercial_contract` from phase 1, surfaced on A-1) | `bills_rest_pay`, `billing_class_multipliers`, `special_month_billing_face`, `tax_rate`, `currency`, `invoice_template_id`, `billable_default`, `cost_basis` | per §2 | read here |

Completeness assertions added for this phase (phase 0's check iterates kinds): every commercial contract resolves a `correction_policy` and a `classification_source`; every contract resolving `checkout_threshold` has non-empty `checkout_bands` and `time_parsing = hh:mm`; every billing title in use on a live contract has a `price_list_item` for every hour class the contract bills; every holiday in the calendar has a `billing_recognition` resolution for every contract (DD-8 default counts).

## 4. API

Envelope, idempotency, trace ids, pagination with `total_row_count` as `CONVENTIONS.md` §4. All under `/api`. The two API-level laws hold: no write path to a projection; no bulk change without a preview.

| Method & path | Body → response | Notes |
|---|---|---|
| `POST /billing/runs` | `{scope: {commercial_contract_id \| work_package_id \| site_id \| department_id}, period}` → `{job_id, run_id}` | idempotent on the input snapshot; progress on `/events` |
| `GET /billing/runs/{id}` | → run, counts (records, lines by class, held, no-rate) | |
| `GET /billing/lines?contract=&package=&department=&period=&hour_class=&billable=&status=&invoice=&person=` | → `{rows, total_row_count, totals: {by_hour_class, by_cost_department, revenue, unbilled}}` | `person` filter is staff-only and field-visibility masks the name for roles without it |
| `GET /billing/lines/{id}` · `GET /traces/{trace_id}` | line + trace | the "Why this number" popover |
| `PUT /billing/lines/{id}/billable` | `{billable, cost_charged_to_department_id, reason_code_id, note}` | draft lines only; invoiced → 409 `UseCorrection` |
| `PUT /billing/lines/{id}/title-override` | `{billing_title_id, reason_code_id, evidence_key, note}` | K5; creates an `override` (phase 0) |
| `POST /invoices/preview` | `{commercial_contract_id, work_package_id?, period, template_id?}` → `{lines, subtotals, tax, grand_total, line_row_count, blockers[]}` | applies nothing |
| `POST /invoices` | same → draft invoice | |
| `POST /invoices/{id}/regenerate` | → draft rebuilt | draft only |
| `POST /invoices/{id}/issue` | `{reason?}` → invoice with `number` | 409 `HeldLines` / `OpenQueueItems` / `ClientApprovalOutstanding` |
| `POST /invoices/{id}/cancel` | `{reason_code_id}` | draft only |
| `POST /invoices/{id}/supersede` | `{reason_code_id, note}` → `{credit_note, replacement_invoice}` | one transaction |
| `GET /invoices?client=&contract=&package=&period=&status=` · `GET /invoices/{id}` · `GET /invoices/{id}/preview.html` | | PDF/Excel in phase 8 |
| `POST /invoices/{id}/credit-notes` | `{lines: [{adjusting_billing_line_id}] \| {billing_line_id, quantity, unit_rate}, reason_code_id, note}` → draft credit note | `PRD-INV-19` |
| `POST /credit-notes/{id}/approve` · `/issue` · `/void` | `{reason?}` | approver ≠ preparer (CHECK + permission) |
| `GET /billing/corrections?contract=&period=&status=` | → rows with cause, source, policy, target | B-6 |
| `POST /billing/corrections/{id}/choose` | `{policy: credit_note \| next_period_adjustment}` | `client_choice` only |
| `GET /non-labor-items?contract=` · `POST` · `PUT /non-labor-items/{id}` · `POST /non-labor-items/{id}/retire` | | |
| `POST /non-labor-usage` · `GET /non-labor-usage?package=&period=` | `{non_labor_item_id, work_package_id, used_on, quantity, unit_rate?, note, evidence_key?}` | one line per usage |
| `GET /invoice-templates?contract=` · `POST` · `PUT /invoice-templates/{id}` | layout jsonb validated by the contracts schema | configuration, not a screen |
| `GET /quotations?client=&status=` · `POST /quotations` · `PUT /quotations/{id}` (draft) · `POST /quotations/{id}/send` · `/reject` · `/supersede` | | |
| `POST /quotations/{id}/accept/preview` → `{price_list_rows_to_create[], contract_action}` · `POST /quotations/{id}/accept` | `{accepted_evidence_key, accepted_by_contact}` | preview before write |
| `GET /profitability?scope_kind=&scope_ref=&from=&to=` | → `{rows: snapshot per period, lines: {special_month_gap[], roster_variance[], coverage_gap[], unbilled_cost[]}, row_counts}` | latest snapshots |
| `POST /profitability/compute` | `{scope_kind, scope_ref, from, to}` → job | budget-tested |
| `GET /coverage-commitment?contract=&department=&period=` | → snapshot rows + traces | RP-5 data |
| `POST /billing/reconciliation/classify` | multipart statement → verdict + per-row findings | tool; no writes |

Errors: `NoBillingRate` (held, not an error at run level), `AmbiguousRuleResolution` (409, from the engine), `InvoiceImmutable` (409, from the trigger), `SecondApproverRequired` (422), `ClientApprovalOutstanding` (409).

## 5. Frontend wiring

- `app/src/api/billing.ts`: `useBillingLines(filters)`, `useBillingRun()`, `useInvoicePreview()`, `useInvoices()`, `useIssueInvoice()`, `useCreditNotes()`, `useCorrections()`, `useNonLabor()`, `useProfitability()`, `useCoverage()`, `useQuotations()`; money arrives as strings and renders through `<Num kind="money">`; hour classes map from the six API codes to Arabic labels in one table in this module (the prototype's seven-label vocabulary is retired for these screens).
- **B-1** (`B01BillingLines.tsx`): filters → `useBillingLines`; the three cards keep their layout, their footers state `total_row_count`; the `WhyThisNumber` popover reads the line's trace; the billable toggle calls `PUT …/billable` with a reason modal; held lines show the `hold_reason` badge.
- **B-2** (`B02InvoiceBuilder.tsx`): contract / package / period → `POST /invoices/preview` on «احتساب»; the aggregated table with `source_line_count` per row; template preview from `invoice_template.layout`; «إصدار» → confirm modal listing `blockers` (held lines, open queue items, client approval) → `POST /invoices/{id}/issue`; the red locked callout when the period's invoice is issued (`PRD-INV-19`) with a link to B-6.
- **B-3** (`B03NonLabor.tsx`): catalog per contract with the lookup kinds; usage this period from `/non-labor-usage`; price overrides are dated rows, not edits.
- **B-4** (`B04Profitability.tsx`): KPIs and both charts from `/profitability`; the drill cards read `lines.special_month_gap` and `lines.roster_variance` (row counts in footers); **new tab «التزام التغطية»** rendering `/coverage-commitment` with the two questions as two KPI groups; «إعادة الاحتساب» → `POST /profitability/compute` with SSE progress.
- **B-5** → `B05BillingSheet.tsx`, title «كشف الفوترة حسب مصدر التصنيف»: contract picker → the resolved `classification_source` and its parameters (read-only card, deep link to A-10); the 3-row sheet per employee from `billing_classification` for any client; the consolidation card reads phase 3's signed daily sheets (T-9) for the period; the 0.6 h defect callout becomes a generic «الفرق بين المجموع الموقّع والمحسوب» row fed by the signed-sheet totals, shown only when non-zero. No client name in code; the registry summary changes accordingly.
- **B-6** (`B06CreditNotes.tsx`): pending corrections list (cause, source, policy, target); the wizard starts from a correction or from a line on an issued invoice; second approver picker excludes the preparer; resulting-document card shows the credit note or the next-period invoice it landed on; `client_choice` rows get the two buttons.
- **B-7** (new `B07Quotations.tsx`, registry row `{ id: 'B-7', path: '/billing/quotations', phase: 'P7', permission: 'billing.quotation.view' }`): list, editor for drafts (lines by kind; person picker for person lines), send / reject / supersede; **accept** opens the preview modal with the rows to be created before the confirm.
- **A-1** (phase 1) gains the read-only display of the billing parameters this phase reads (`bills_rest_pay`, `billing_class_multipliers`, `special_month_billing_face`, `tax_rate`, `currency`, `cost_basis`) — a small edit in the phase-1 page, listed in `tasks.md`.
- **A-10** already renders any rule kind's parameter form from its schema; the `checkout_threshold` / `by_checkout_time` block renders bands as an editable table (a form widget added in this phase).
- Field visibility: `billing_line.unit_rate`, `amount` and every cost figure are `masked` for site roles and `hidden` for the external realm (the matrix rows are added in wave 0).

## 6. Seeds and fixtures

- **Seeds** (`api/db/seed/billing.ts`): `non_labor_kind` lookup values (phase 1's table, values from third meeting §4.6); `non_labor_item` rows from seed-data `NON_LABOR` (kinds mapped); one `invoice_template` per seeded client (from `CLIENTS[].invoiceTemplate`, layout = the aggregation by title × class); `billing_recognition`, `correction_policy`, `classification_source` rules in the system rule set v1 successor (default values) and an AMCO-shaped profile clause resolving `checkout_threshold` + `by_checkout_time` with the §2.4 parameters; `bills_rest_pay` true for monthly contracts; three sample quotations (draft / sent / accepted-with-person-line) for B-7; the `unconfirmed` tags on tax, currency, DD-8 defaults, the SV rate.
- **Fixtures** (`api/test/fixtures/p7/`, JSON extracted once in wave 0 with the venv + `openpyxl`; the extraction script is committed, the customer files are not):
  - `amco-2026-07.json`: 51 persons × 31 days: IN/OUT per day (from the PDF's daily sheets, transcribed by the verification unit), JOB code per day (HK / SV), the xlsx's Regular / OT / OT-Holiday cells, the per-day totals, the signed-paper totals (12,484.9) and the computed total (12,485.5). Golden: OT 2,071 h; OT-Holiday 1,759 h; the five Fridays 3, 10, 17, 24, 31 July; the three "6.3" cells.
  - `maint-2026-05-sheet1.json`: 43 workers, flat 2.50 / 3.125, the five billed≠paid gaps, ايهاب البايض (ref 92806, 8 h → 20 JD), the pasted worker rates (1.0483, 1.1290); plus `maint-2026-05-client-plan.json` (24 of 39 on 12×2, MHD codes) for §2.9–§2.10.
  - `gas-cementra-2026-05-sheet1.json`: the 1.000 / 1.048 / 1.129 rate rows (K2).
  - `jpmc-2026-07-sheet1.json`: 27 rows, 1.129 / 1.169 by department, AG / AH double count (K3).
  - `paid-not-billed.json`: the 2 / 7 / 10 / 8-hour entries (K6).
  - `special-period.json`: a 10 h pattern, ratio 0.75 window, both faces, both contract settings.
  - `corrections.json`: an issued invoice, then a flip re-opening two days, a rejected day, a فروقات override.
  - A seeded three-year history for the performance test is generated by a script (not committed): ~720k attendance records, three shutdown cycles, 36 issued invoices per contract.

## 7. Non-functional

| Target | Dataset | Budget | How |
|---|---|---|---|
| Profitability | one commercial contract × 12 months, three years of history in `billing_line` / `payslip_line` | **< 60 s** (PRD §7.1, §8.5 P7 gate) | `api/test/perf/profitability.perf.ts` |
| Billing run | one department × one month, 456 workers | < 60 s | same file set |
| Invoice preview | 456 × 31 lines aggregated | < 3 s | same |
| Coverage snapshot | one contract × one month | < 5 s | same |

Security (PRD §7.3): sale rates, amounts and cost figures are field-visibility controlled; the `external` realm has no route into `/billing/*`, `/invoices/*` (issued invoices reach the client portal through phase 6's own read model); issue / credit / supersede / accept-quotation are sensitive actions with reason and full audit; segregation of duties: preparer ≠ approver on credit notes, issuer ≠ the user who changed a line's billable flag in the same period (warning, not block). Evidence (§7.4): `issued_snapshot`, `accepted_evidence_key`, signed daily sheet keys on K5 overrides.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §5.7.1, §3.2.7 | AMCO is "the one declared exception", `classification_source ∈ {day_classification, billing_rule_set}` | no client-named branch; `classification_source` is a resolvable rule kind with three sources and the column records the source code | third meeting §2.2 reversed the PRD's approach (PD-11) |
| §3.2.7 | billing reads `day_classification` | billing reads `billing_classification`, written by the resolved source for every record | third meeting §2.2: "reads the output of the client's defined source, not `day_classification` directly" |
| §3.2 | no quotation entity | `quotation`, `quotation_line`, `price_list_item.person_id`, acceptance with preview | third meeting §4.4 |
| §5.7.4 | two variance lines | a third: `coverage_gap` and the coverage-commitment snapshot / report (RP-5) | third meeting §4.5 |
| §3.3 `INV-6` | two truncation points, both payroll's, "there is no third" | billing declares its own two, through the same `truncate()`: `billing_line.amount` at the line's 4-dp scale, and document `grand_total` at the currency scale (3 dp JOD, DD-10). The money lint's allowed call-site list grows by exactly these two — recorded as **PD-17** in `DECISIONS.md` | the PRD wrote INV-6 for payroll; invoices need a stated scale too, and an unstated one is how rounding creeps back in |
| §6.6 B-5 | "AMCO-style billing sheet" | "Billing sheet by classification source", generic | third meeting §2.2; PD-15 |
| §3.2.7 `non_labor_item` | catalog only | + `non_labor_usage`, `cost_rate NULL`, kinds as a lookup | the invoice needs the usage row; profitability needs a cost when known; a logistics module needs to add kinds |
| §3.2.7 `invoice` | `invoice_template_id` referenced, no table | `invoice_template` created here; phase 1's FK added now | templates are configuration (third meeting §3) |
| §5.7.1a | corrections described | `billing_correction` ledger with cause and target; `client_choice` as a queue item | B-6 needs a list, and the ledger entry needs a source |
| `INV-21` on billing | silent | [Amended by PD-679] An unresolved unauthorised OT item remains held; once resolved `accepted_unauthorised`, those hours are billed at the regular rate and the premium is withheld. | PRD §5.3.8 says authorisation controls the premium, not the existence of the hours; PRD-INV-21 forbids a premium without authorisation |
| §2.4 stack | Node 22 etc. | as phase 0 | — |
