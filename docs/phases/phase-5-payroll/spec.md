# Phase 5 — build specification

Types and naming follow `../CONVENTIONS.md` §3–§4. Tables are copied from PRD §3.2.6 (lines 544–737) **with the PRD's comments kept** — they carry the v1.1 corrections and are part of the contract. Everything marked `PLAN:` is an addition, with its reason. Money is `NUMERIC(18,4)` unless stated; durations are integer seconds; every table carries `legal_entity_id` (phase 0 rule).

## 1. Domain model

### 1.1 Cycles, periods, runs

```
pay_cycle(id, kind, legal_entity_id, period_start, period_end,
          end_mode,                    -- planned_editable | open_closed_by_decision (FR-PAY-16)
          status, opened_by, closed_by, work_package_ids[])
    kind ∈ {monthly, free_date}
    -- FR-PAY-16: a free-date cycle is first-class — declared start, editable-or-open end,
    -- its own population, pay model, advance batch, one settlement. NOT scoped to one client.
    -- PLAN: + pay_model_rule_id NULL (the cycle's pay model as a rule reference; NULL = resolve
    --   normally), advance_batch_id NULL, declared_standard_day_hours (BR-20; default 12 for the
    --   shutdown profile), closed_at, close_decided_by NULL (open_closed_by_decision only).
    --   Attendance with entry_date outside [period_start, period_end] for a participant raises
    --   review_queue(cycle_window_breach) — "raises an alert rather than being absorbed silently".

pay_cycle_participation(pay_cycle_id, person_id, employment_contract_id, work_package_id NULL,
                        routing, joined_at, left_at NULL, personal_daily_rate NUMERIC(18,4) NULL,
                        rate_source_document_key NULL, PRIMARY KEY (pay_cycle_id, employment_contract_id))
    routing ∈ {direct, على_راتبه}
    -- PLAN (BR-18): «على راتبه» is a ROUTING ATTRIBUTE on the person's cycle-participation record.
    --   With routing = على_راتبه the cycle's slip for this person is produced, then MOVED into the
    --   person's monthly settlement through an internal_transfer (§2.14) — never by blanking a rate.
    --   personal_daily_rate carries the shutdown's personal (not occupational) rates (J3) with the
    --   memo that backs them (المباشرات); a rate without a document is flagged at assignment time
    --   (§5.8 "missing source documents").

accounting_period(id, department_id, year_month, status, proposed_by, approved_by,
                  closed_at, reopened_count)
    -- BR-19(1): the accounting close is ALWAYS per calendar month, per department.
    -- A free-date cycle's half for that month closes with the month like any other input.
    -- Nothing waits; only disbursement waits for cycle end.
    status ∈ {open, proposed, closed, reopened}
    -- PLAN: + legal_entity_id, target_day_of_month (alert, not lock — §5.5.9), proposed_at,
    --   approved_at, reopen_reason_code_id NULL, reopened_by NULL, reopened_at NULL,
    --   snapshot_run_id NULL (the payment-version run frozen at close),
    --   CHECK (proposed_by IS DISTINCT FROM approved_by)                -- §7.3 segregation
    --   UNIQUE (department_id, year_month)

payroll_run(id, accounting_period_id, pay_cycle_id, version_kind, sequence,
            computed_at, computed_by, rule_snapshot_id, input_snapshot_id, frozen bool)
    version_kind ∈ {audit, post_audit, payment}     -- FR-PAY-9: three saved versions + diff
    -- «أخاف حدا يعدل وما أعرف» — the diff function is the answer to that sentence.
    -- PLAN (runbook 1): + status ∈ {queued, running, halted, completed, failed, frozen},
    --   halt_reasons jsonb (per person: negative_net | continuity | no_rule | ambiguous_rule |
    --   tax_brackets_empty | roster_exceeds_nominal | ss_reservation_pending), progress_done int,
    --   progress_total int, resumed_from_run_id NULL, job_id (pg-boss), legal_entity_id.
    --   Runs are re-entrant: a re-run after a failure INSERTS a new payroll_run row with
    --   resumed_from_run_id set and the same sequence + 1; the failed row is retained as evidence.
    --   rule_snapshot_id = the rule_set active on the period's decision date (§3.4); it is written
    --   at start and never changes. input_snapshot_id → payroll_input_snapshot.
    --   UNIQUE (accounting_period_id, pay_cycle_id, version_kind, sequence)

payroll_input_snapshot(id, payroll_run_id, taken_at, content_hash, storage_key, row_counts jsonb)
    -- PLAN (AD-2): the classification rollups, projections, leave, advances, SS inputs and
    --   overrides the run read, serialised to the object store. Re-running May 2026 in 2027
    --   reads THIS, resolves rules as of the snapshot, and must reproduce the same numbers
    --   "or the difference is itself a reportable event" — the diff endpoint reports it.
```

### 1.2 Payslips and lines

```
payslip(id, payroll_run_id, person_id, employment_contract_id,
        is_person_primary bool,           -- v1.1: carries the person-level deductions
        gross NUMERIC(18,4), deductions NUMERIC(18,4), net NUMERIC(18,4),
        trace_id)
    -- v1.1: net_payable REMOVED from payslip. TRUNC(net,2) is applied ONCE, on the
    -- `settlement` that aggregates this person's slips for the cycle (BR-13, PRD-INV-6).
    -- Truncating per slip and again per settlement is two truncations, and a free-date
    -- cycle's two monthly halves would have taken exactly that path.

    -- v1.1 — PERSON-LEVEL MONEY ON PER-CONTRACT SLIPS. This was undefined in v1.0 and
    -- the default behaviour was a DOUBLE DEDUCTION. Social security is ONE subscription
    -- per person (BR-9c) and the advance ledger is central (BR-12), but `payslip` is
    -- keyed per contract and two contracts in two departments produce two independently
    -- computed, independently closed runs — both of which would read the same
    -- ss_assessment and deduct 7.5 % (75.00 JOD on a 1,000 pot).
    -- THE RULE: person-level deductions (ss_employee, income_tax, advance_repayment,
    -- eos_accrual) post to EXACTLY ONE slip per person per month — the slip of
    -- person.primary_contract_id, or, if that contract is inactive this month, the
    -- earliest-starting active contract (deterministic, recorded in the trace).
    --   * PRD-INV-20 enforces the uniqueness.
    --   * A run whose primary slip is NOT in its own accounting period reserves the
    --     deduction and posts it when the primary period runs; the reservation is
    --     visible, so the deduction can never be silently lost either.
    --   * PRD-INV-12 (negative net) is evaluated on the PERSON's summed net across
    --     sibling slips, not on the primary slip alone — otherwise a man with 900 JOD
    --     on contract B is halted because contract A carries all his deductions.
    --   * FR-PAY-7's single «السلب» is the person-level assembly of sibling slips;
    --     §6.5 P-4 renders it with a per-contract breakdown.
    -- UNIQUE (payroll_run_id, employment_contract_id)
    -- PLAN: + status ∈ {computed, halted, approved, settled, held}, halt_reason NULL,
    --   period_ref (year_month or the cycle half's year_month), legal_entity_id.

payslip_line(id, payslip_id, line_type, leave_type_id NULL, hour_class NULL, quantity, unit_rate,
             amount NUMERIC(18,4), rule_id, rule_version_id, trace_id, is_override,
             override_reason_code_id, override_actor_id)
    -- PD-433 (0519, P5-FIX-21): leave_type_id is set on every leave_pay line and NULL on every
    --   other line_type; a payslip_line_new override of leave_pay must name a type.
    line_type ∈ {basic, rest_entitlement, holiday_allowance, overtime, rest_day_work,
                 holiday_work, allowance_general, allowance_personal, allowance_purpose,
                 bonus, leave_pay, difference_positive, difference_negative,
                 advance_repayment, penalty, ss_employee, ss_employer_display,
                 income_tax, eos_accrual, settlement_component, transfer_in, transfer_out}
    -- v1.1: `settlement` renamed to `settlement_component` here, because `settlement`
    -- is now an ENTITY (below). The A-6 lookup «فئات المخالصة» supplies its categories.
    -- FR-PAY-8: فروقات become TYPED categories, ± signed (−40 clawback observed;
    -- +21.75 = one month's SS refund; +12.083 = one M-day of a 290 salary).
    -- PLAN: quantity is Hours (integer seconds) for hour-class lines and NUMERIC for the
    --   rest; + exact_amount NUMERIC(40,20) — the full-precision value BEFORE the line's
    --   INV-6 truncation, retained for the corpus diff (§6.4) and shown in the trace's
    --   `formula` step; amount = truncate(exact_amount, 4) — ONE of the two truncation sites.
    --   + override_id NULL FK (the override that produced is_override = true; §2.18),
    --   settlement_category_id NULL (for settlement_component), transfer_id NULL.
    --   is_override can be set ONLY by the override apply path (trigger: reject direct UPDATE).

person_month_deduction(person_id, year_month, line_type, payslip_line_id NULL, payroll_run_id,
                       status, reserved_at NULL, posted_at NULL, legal_entity_id,
                       UNIQUE (person_id, year_month, line_type))
    line_type ∈ {ss_employee, income_tax, advance_repayment, eos_accrual}
    status ∈ {reserved, posted}
    -- PLAN — this IS PRD-INV-20: "One social-security deduction per person per month, and one
    --   income-tax line … a person_month_deduction(person_id, year_month, line_type) ledger with a
    --   UNIQUE key, written as the line posts." A `reserved` row is the visible reservation for a
    --   primary slip whose period has not run; it converts to `posted` when it does. A second run
    --   in another department that tries to post the same (person, month, type) hits the UNIQUE
    --   key and reads the reservation instead — the double deduction becomes impossible.
```

### 1.3 Rest entitlement

```
rest_entitlement(payslip_id,
                 employed_days,          -- v1.1: calendar days the CONTRACT was live
                 calendar_days,          -- the month's days, retained for display
                 roster_hours,           -- PH-INCLUSIVE pattern hours over employed_days
                 gap_hours,
                 proration_kind, completion_ratio, entitled_hours,
                 CHECK (gap_hours >= 0),                    -- v1.1
                 CHECK (entitled_hours <= gap_hours))       -- v1.1
    -- BR-6a: gap_hours = MAX(0, 8 × employed_days − roster_hours); entitled = gap × ratio.
    -- The 248 cap becomes STRUCTURALLY UNBREAKABLE because the allowance is derived
    -- from the gap rather than added to it (BR-7).
    --
    -- v1.1 CORRECTS THREE DEFECTS in the v1.0 formula, each of which paid real money:
    --  (1) EMPLOYMENT-PERIOD SCOPING. v1.0 used the month's calendar_days with no
    --      employment bound, so a monthly employee hired on the 20th scored
    --      gap = 248 − 80 = 168 with ratio ≈ 1 ⇒ 600 ÷ 248 × 248 = 600.00 — a full
    --      month's salary for ten days' work. Mirror case for a mid-month leaver.
    --      employed_days = the days the contract was actually live in the month.
    --  (2) NEGATIVE GAP. Golden's 16 h guard runs المطلوب 256 in a 31-day month:
    --      8 × 31 − 256 = −8. v1.0 rejects a negative allowance when arguing against
    --      the person-level reading and then produces one from its own per-contract
    --      formula. MAX(0, ·) + CHECK, and a `negative_rest_gap` queue item so the
    --      configuration is looked at rather than silently clamped.
    --  (3) roster_hours IS PH-INCLUSIVE and is NOT المطلوب. See §5.5.2 and PRD-INV-22.
    -- PLAN: + nominal_day_hours (default 8, §5.5.1 — the explicit parameter), weeks jsonb
    --   ([{worked, available}] for the trace), min_qualifying_days, hours columns are Hours
    --   (integer seconds) except completion_ratio NUMERIC(20,12).
```

### 1.4 Leave

```
leave_type(id, code, name_ar, annual_entitlement_days, accrual_rule,
           carries_over bool, expires_with_contract_year bool,
           balance_cap_days, requires_document bool, direct_grant bool,
           counts_toward_rest_week bool)                    -- FR-FRI-12 default per type
leave_tier(leave_type_id, sequence, from_day, to_day, pay_percentage,
           condition_kind, condition_evidence_required bool)
    condition_kind ∈ {none, hospitalised, medical_committee, <extensible>}
    -- v1.1: tiers 2 and 3 of the statutory sick schedule are CONDITIONAL, not day
    -- ranges ("14 full IF hospitalised / 14 half BY medical committee"). v1.0's
    -- (from_day, to_day, pct) table could not express them, and §4.6's contiguity
    -- assertion then forced days 15–28 to be filled UNCONDITIONALLY at 100 % — paying
    -- a non-hospitalised employee full salary on sick day 20, up to 28 days per case.
    -- Contiguity is now asserted per condition_kind, not across the whole table.
leave_accrual_window(leave_type_id, window_kind)
    window_kind ∈ {per_contract_year, per_request, lifetime}
    -- v1.1: over WHAT does from_day accumulate? Unstated in v1.0, and `per_request`
    -- lets an employee reset to tier 1 indefinitely. Ships as per_contract_year
    -- [D, DD-15 — confirm with counsel].
leave_balance(person_id, leave_type_id, as_of, opening_days, accrued, taken, adjusted, available)
    -- PLAN: days are NUMERIC(8,2); + contract_year_anchor date (the accrual anchor migration
    --   must supply, §5.11), source ∈ {opening, accrual, request, adjustment}, reason_code_id NULL.
leave_request(id, person_id, employment_contract_id, leave_type_id, from_date, to_date,
              days, status, document_key, approved_by, capped_at_balance bool)
    -- BR-10a: balance in DAYS. One leave day = the roster hours of the day actually taken.
    -- BR-10b: pay = roster_hours × basic_hourly_rate × tier_pct. One formula, every site.
    -- PLAN: + tier_applied jsonb (per day: tier sequence, pct, condition evidence key),
    --   status ∈ {requested, approved, rejected, cancelled}, requested_at, decided_at,
    --   counts_toward_rest_week bool (resolved from the (scope × leave type) parameter at approval).
```

### 1.5 Advances

```
advance(id, person_id, requested_amount, approved_amount, voucher_no NOT NULL,
        pay_cycle_id, channel, disbursed_at, installment_plan_id NULL,
        recovery_status, recovery_opened_at)          -- v1.1, FR-PAY-10 / case H2
    recovery_status ∈ {none, in_recovery, written_off, recovered}
    -- PLAN: + status ∈ {requested, under_review, approved, disbursed, completed, rejected,
    --   cancelled}, requested_at, reviewed_by, approved_by, statement_ref (رقم الكشف),
    --   request_window_id NULL, legal_entity_id. INV-17: person_id NOT NULL + FK; voucher_no
    --   NOT NULL AND voucher_no <> '' (CHECK) — "every voucher carries a person key".
advance_installment(advance_id, sequence, due_period, amount, posted_payslip_line_id NULL)
    -- BR-12: balance = total − POSTED repayments, never future-scheduled ones
    -- (Tadamon's 2,650 "remaining" mirage, H6). Every voucher carries the person key (H4).
advance_recovery(id, advance_id, opened_at, opened_by, last_known_contact,
                 stage, next_action_due, actor_id, outcome, written_off_by,
                 write_off_reason_code_id, write_off_approved_by)
    stage ∈ {detected, contacted, deduction_scheduled, escalated, legal, closed}
    -- v1.1 — case H2 (السبايله): an advance holder absent from EVERY pay cycle. v1.0
    -- named "a recovery workflow" twice and gave it no states, no actor, no aging and
    -- no write-off path — for the one case where money has left the company and no
    -- payroll row exists to reclaim it from. Detection is automatic (an open advance
    -- with no payslip for N periods, N configurable); write-off needs top permission,
    -- a reason code and a second approver, and posts to the exceptions ledger.
    -- PLAN: CHECK (written_off_by IS DISTINCT FROM write_off_approved_by); stage history in
    --   advance_recovery_event(recovery_id, at, actor_id, from_stage, to_stage, note).
advance_request_window(id, legal_entity_id, scope_ref, opens_at, closes_at, opened_by)
    -- PLAN: FR-PAY-10 "request window → request" — P-6's window state.
```

### 1.6 Social security, tax, end of service

```
ss_assessment(person_id, year_month, employment_types[],
              aggregated_days,                -- v1.1: COUNT(DISTINCT entry_date)
              contributing_contract_ids[], contributing_statement_ids[],
              covered bool, coverage_basis, pot NUMERIC(18,4),
              employee_share, employer_share,
              posting_payslip_id,             -- v1.1: WHICH slip carries the deduction
              override_id NULL, trace_id)
    -- BR-9b: days aggregated across EVERY site, statement and cycle in the calendar month
    -- BEFORE any threshold. Not configurable off. Resolves G2's "five deducted, six not".
    -- v1.1 CORRECTION: aggregated_days is COUNT(DISTINCT (person_id, entry_date)), NOT a
    -- SUM of per-contract day counts. v1.0's pseudocode summed, so a man on two
    -- concurrent contracts scored 62 days in a 31-day month — and, the case that
    -- actually costs: a man working 8 REAL days on two contracts scored 16 and crossed
    -- the statutory threshold he does not meet. §5.5.9 already claimed the system
    -- "prevents double-counting a day"; v1.1 makes the code agree with the claim.
    -- PD-673 (R9, R10, OD-2): the day count is `ssDayCount(person, year_month)` — a count of
    -- DISTINCT DATES, never of attendance records: effective segments for attendance-based
    -- contracts, day/entitlement state for fixed-pay exempt ones. Pre-cut-over rows keep the
    -- record-count rule above (§2.9 G4).
    -- PLAN: coverage_basis ∈ {monthly_salaried, daily_threshold_met, first_month_below_16,
    --   below_threshold, not_enrolled, enrolled_override}; + pot_warning ∈ {none,
    --   pot_below_actual, pot_above_actual, pot_above_ceiling}, warning_reason_code_id NULL
    --   (a warning REQUIRES a reason — §5.5.6), ceiling_applied NUMERIC(18,4),
    --   PRIMARY KEY (person_id, year_month).
ss_wage_bound(legal_entity_id, valid_from, valid_to NULL, ceiling NUMERIC(18,4), floor NUMERIC(18,4) NULL,
              employee_rate NUMERIC(8,6), employer_rate NUMERIC(8,6), source, confirmed bool)
    -- PLAN (BR-9d): effective-dated statutory bounds; seed 2025 = 3,668 / 2026 = 3,733,
    --   7.5 % / 14.25 %, confirmed = false (requirements §17: secondary sources).

income_tax_bracket(id, legal_entity_id, valid_from, valid_to NULL, sequence, lower NUMERIC(18,4),
                   upper NUMERIC(18,4) NULL, rate NUMERIC(8,6), annual_exemption NUMERIC(18,4),
                   source, confirmed bool)
    -- PLAN (DD-5, FR-PAY-4): "effective-dated bracket + exemption tables, evaluated on the
    --   taxable base defined per legal entity. The brackets are not in the corpus." The income_tax
    --   template reads this table; an EMPTY set for the period → the run halts the tax line into
    --   review_queue(tax_brackets_missing) and never posts an untaxed slip silently.
taxable_base_definition(legal_entity_id, line_types_included TEXT[], valid_from)
    -- PLAN: which line types enter the taxable base (default: every earning line except
    --   ss_employer_display and transfer_out), per legal entity.

eos_accrual(id, person_id, as_of, hire_date, service_days int, service_years NUMERIC(10,6),
            last_basic_wage NUMERIC(18,4), template_code, enrolment_date NULL,
            enrolled_service_share NUMERIC(8,6), accrued NUMERIC(18,4), trace_id, confirmed bool,
            legal_entity_id)
    -- PLAN (FR-PAY-4, FR-MIG-2, DD-6): "a configurable template on years_of_service × last_wage
    --   with a statutory default requiring legal confirmation". Computed from person.hire_date
    --   (NOT NULL) — without it the row cannot exist, which is the requirement. A termination
    --   settlement (E-10) posts an eos line via the person-level deduction/earning path.
```

### 1.7 Settlements, payments, transfers

```
settlement(id, pay_cycle_id, person_id, legal_entity_id, period_ref,
           payslip_ids[],                     -- ALL of this person's slips being paid together:
                                              -- the per-month halves of a free-date cycle AND
                                              -- the sibling slips of concurrent contracts
           gross NUMERIC(18,4), deductions NUMERIC(18,4), net NUMERIC(18,4),
           net_payable NUMERIC(18,2),         -- TRUNC applied ONCE, here and nowhere else
           settled_at, settled_by, work_package_ids[],
           UNIQUE (pay_cycle_id, person_id, period_ref))
    -- v1.1, FR-PAY-16 / BR-19 / FR-EMP-16. "One settlement" was unrepresentable in v1.0:
    -- a free-date cycle closes as per-calendar-month halves (accounting_period is monthly)
    -- producing two payslips, while payment_instruction was 1:1 with a payslip. There
    -- was no key for the single settlement the shutdown actually paid — and TRUNC(net,2)
    -- would have applied twice instead of once.
    -- It aggregates across CONTRACTS as well as across halves, so the multi-contract
    -- person receives ONE payment instruction and PRD-INV-12's "summed net across
    -- sibling slips" has an entity to sum on. A single-contract monthly cycle produces
    -- a settlement holding exactly one payslip, so the path is uniform.
    -- PLAN: net_payable is written ONLY by settle() through truncate(net, 2) — the SECOND and
    --   last truncation site; a trigger rejects any other write. + status ∈ {assembled, settled,
    --   superseded}, superseded_by_settlement_id NULL (reopen/re-run path).

payment_instruction(id, settlement_id, person_id, channel, status,
                    amount NUMERIC(18,2), channel_data jsonb,
                    held_by, held_at, held_reason_code_id,
                    released_by, released_at, suspense_balance_id)
    channel ∈ {bank, cash, exchange_house_علاونة, wallet_محفظة}
    status  ∈ {normal, موقف, موقف_للمخالصة, تمت_المخالصة, transferred_على_راتبه}
    -- FR-PAY-17: channel and status are SEPARATE FIELDS (today one column holds
    -- 12 bank spellings alongside both statuses). A «موقف» net is computed, EXCLUDED
    -- from the payment file, and parked in a visible suspense balance.
    -- Segregation of duties: held_by ≠ released_by, enforced.
    -- v1.1: keyed on settlement, not payslip — see above.
    -- PLAN: CHECK (held_by IS DISTINCT FROM released_by)                     -- INV-14
    --   channel_data validated per channel by Zod (packages/contracts/src/payroll/channels.ts):
    --     bank            ⇒ { bank_id (FK bank — lookup, never text), iban, swift, account_name }
    --     wallet_محفظة    ⇒ { provider ∈ {orange_money, zain_cash, <extensible>}, phone }
    --     exchange_house  ⇒ { exchange_house, recipient_reference }        -- today: nothing, vs 141,220 JOD
    --     cash            ⇒ { voucher_no, cashier_id, signature_key }
    --   + payment_file_id NULL, amount = settlement.net_payable (CHECK via trigger),
    --   UNIQUE (settlement_id).

payment_file(id, legal_entity_id, channel, scope_ref, generated_at, generated_by, storage_key,
             instruction_count, total NUMERIC(18,2), status, recalled_at NULL, recalled_by NULL,
             recall_reason_code_id NULL, transmitted_at NULL)
    status ∈ {generated, transmitted, recalled}
    -- PLAN (INV-13, runbook 4): the file query reads payment_instruction WHERE status = 'normal'
    --   ONLY — a held instruction cannot be in a file by construction, and a test proves that
    --   inserting one is impossible. Recall after transmission marks the file, moves the affected
    --   instructions to موقف with a suspense_balance row, and the money resurfaces as فروقات.

internal_transfer(id, person_id, from_ref, to_ref, kind, hours, amount,
                  source_attendance_record_ids[], target_payslip_id,
                  decided_by, decided_at, reason)
    kind ∈ {نقل_department_hours, على_راتبه_cycle_to_monthly}
    -- v1.1, IR-8 + §7-9 + BR-18. The requirement is explicit that «نقل» must be modelled
    -- as an EXPLICIT TRANSFER TRANSACTION that MOVES rather than copies; v1.0 mentioned
    -- it twice in passing and gave it no entity, while «على راتبه» got a full one.
    -- The transfer is the only way hours or an amount leave one payroll object for
    -- another: the source is marked transferred with a payable of zero and stays
    -- VISIBLE, the target receives a typed line, and PRD-INV-4's duplicate detector
    -- reads this table to distinguish a legitimate move from a double payment.
    -- PLAN: + status ∈ {draft, applied, void}, applied_at, voided_by, voided_at, void_reason;
    --   source_payslip_id NULL; the apply() writes transfer_out on the source slip and
    --   transfer_in on the target slip in ONE transaction, both lines carrying transfer_id.

suspense_balance(person_id, amount, opened_at, reason, cleared_at)
    -- PLAN: + id, legal_entity_id, source ∈ {hold, recall, opening_withheld_unvouchered,
    --   opening_held}, source_ref, cleared_by NULL, cleared_to_ref NULL. Opening rows are
    --   phase 8's «سلم لم توزع» (6,470) and «موقف» (568.33) — the API accepts them now.
bank(id, name_ar, name_en, swift)   -- §7-7: a LOOKUP, never free text     (created in phase 1)
```

### 1.8 Settings and the override path

```
payroll_setting(legal_entity_id PRIMARY KEY, ot_authorization_gate_from date NULL,
                advance_recovery_detect_after_periods int DEFAULT 2, close_target_day int DEFAULT 5,
                negative_net_policy ∈ {halt} DEFAULT 'halt')
    -- PLAN (PD-13, third meeting §5.1): "the authorisation gate applies from go-live; historical
    --   hours are exempt; parallel-run months are evaluated with the gate off." A run whose
    --   period ends before ot_authorization_gate_from prices ALL overtime as authorised and
    --   records `gate: off (historical)` in every OT trace. NULL = gate always on.

override  — phase 0 entity. PLAN for this phase (third meeting §5.2 «لا، يرجع على الرواتب»):
    subject_ref = { payslip_line: id } | { ss_assessment: (person, month) } | { rest_slot: … }
    money_effect         computed by payroll from applied_value BEFORE approval and shown on P-2/P-4
    permission           payroll.override.propose (payroll accountant), payroll.override.approve
                         (finance/HR; ≠ proposer), payroll.override.apply — all is_sensitive
    apply()              writes/updates the payslip_line with is_override = true, override_id,
                         override_reason_code_id, override_actor_id, re-derives the slip's totals and
                         the settlement (superseding the old one if already assembled), and the
                         phase-0 trigger writes exception_ledger_entry. REJECTED with 409
                         PeriodClosed when accounting_period.status ∈ {closed} — after close the
                         path is فروقات (settlement_component in the next period), never an edit.
```

## 2. Behaviour

### 2.1 Run lifecycle (FR-PAY-9, AD-2, runbook 1)

```
start_run(period | cycle, version_kind, actor):
    assert actor has payroll.run.compute; assert period.status ∈ {open, reopened}
    rule_snapshot_id := rule_set active on decision_date(period)             -- §3.4
    inputs := read_inputs(period)  →  payroll_input_snapshot (hash, storage_key)
    run := INSERT payroll_run(status = queued, sequence = max+1, resumed_from_run_id = NULL)
    enqueue job payroll.compute(run.id)                                        -- pg-boss
compute(run):
    for each employment_contract live in the period (batches of 50, progress via SSE):
        try:  slip := evaluate(contract, period, inputs, rule_snapshot)        -- §2.3–§2.12
        catch NoRuleResolves | AmbiguousRuleResolution | RosterExceedsNominal |
              TaxBracketsMissing | ContinuityViolation: halt(person, reason)   -- slip status halted
    person-level pass:                                                         -- §2.8, §2.19
        allocate SS / tax / advance repayment / eos to the primary slip; write person_month_deduction
        evaluate INV-12 on Σ net across sibling slips; halt the PERSON on negative
    run.status := completed (or halted if any halt); totals with row counts (INV-9)
re-run after failure/halt:  a NEW payroll_run row, resumed_from_run_id = old.id, same inputs snapshot
                            unless inputs changed (then a new snapshot and the diff explains why)
freeze(run, reason):  frozen = true; audit the reason; the latest payment version becomes immutable
                     while the accounting period remains open; settlement may now start in P-12
                     → P-10 creates current payment files → P-11 proposes and approves close
```

Idempotency: `start_run` carries `Idempotency-Key`; a replay returns the existing run. Budget: one department of 456 contracts with ~25 lines each in < 30 s; all departments (~1,100) in < 5 min as a background job (§7.1).

**PD-562 (26 Sep 2026) amends the line above and §3.4.** `rule_snapshot_id := rule_set active on decision_date(period)` remains true, but ONLY for PERIOD-attributable kinds (`pay_model`, `ss_policy`, `ss_allocation`, `income_tax`, `eos`, `leave_policy`, `allowance_proration`, `rest_proration`, `fingerprint_exempt_policy`) — the same set §2.2's inputs already treat as one rollup per contract-period. A DATE-attributable kind (`ot_rule`, `rest_day_multiplier`, `ph_multiplier`, `ot_authorization`, `midnight_ph`, `qualifying_day`, `classification_source`, `rounding`, `grace_policy`, `transition_day`) is governed by the rule set effective ON EACH DAY, never by `rule_snapshot_id`. Concretely: `compute(run)`'s classification re-run (`classification/runner.ts`'s `runInTransaction`) resolves every record by its OWN `entry_date` through PD-351's window, exactly like the activation hook; `evaluate()` (§2.4) prices `ot_rule`/`rest_day_multiplier`/`ph_multiplier` per rule-set window when a contract-period's days span more than one (`PayModelEvaluationInput.premiumWindows`), not once at `rule_snapshot_id`. This supersedes PD-542 (3)'s "payroll start re-runs classification … with its rule snapshot" for date-attributable kinds — see PD-562 for the full kind table and root cause (RE-010, rules-engine QA run-01).

### 2.2 Inputs the run reads (and never recomputes)

| Input | Source (phase) | Used by |
|---|---|---|
| `day_classification` rollup per contract-period: `basic_hours`, `authorised_overtime_hours`, `unauthorised_overtime_hours`, `rest_day_hours`, `holiday_hours`, `ph_allowance_hours`, per-day rows for leave and allowance day counts | 4 | pay models, premiums, allowances |
| `person_day_classification` | 4 | compliance display only |
| `required_hours` (المطلوب) and `roster_hours` projections per contract-period, `pattern_day.hours` per date, `transition_day_override` | 2 | shifts denominator, rest entitlement, holiday allowance, leave day value |
| `attendance_record` `payable_seconds`, `entry_date`, `source_flag`, `work_package_id`; `review_queue_item` open kinds | 3 | SS distinct days, close blocking, cycle window breach |
| `employment_contract` rates and dates, `person` SS fields and `hire_date`, `pay_cycle_participation` | 1, 5 | everything |
| approved `leave_request` days with tiers; `advance_installment` due; `ss_wage_bound`; `income_tax_bracket`; applied `override`s | 5 | leave pay, repayments, SS, tax, overrides |

The run never writes any of these. The classification identity (`INV-1`) is trusted from phase 4; a rollup whose buckets do not sum to actual is a **halt** (`ContinuityViolation`), never a repair.

### 2.3 Pay models (PRD §4.3) — `rule_kind = pay_model`

| Template | Parameters | Formula (basic value; premiums in §2.4) | Corpus witness |
|---|---|---|---|
| `monthly` (phase 0) | `nominal_day_hours` = 8 | `salary ÷ (nominal × calendar_days) × (basic + rest_entitlement + holiday_allowance)` — the displayed-basic identity §5.5.1 | `E1` Waleed 600 → 599; §4.5 golden 576.9230 |
| `shifts` | `premium_denominator` (default = basic denominator, `BR-3`) | `basic × (salary ÷ المطلوب)`; premiums on the premium denominator | GAS (156/144), Phosphate (168–204) |
| `daily_wage` | `day_divisor` ∈ {8, 12, 16} · `rate_source` ∈ {fixed_site_rate, ratio, personal_hourly, salary_div_days, rate_div_12, personal_flat_day} · `ot_rule` (ref to the `ot_rule` kind) | `(basic ÷ day_divisor) × rate` + OT per rule | Shidiya/JPMC/GAS `(basic÷8)×14`, OT flat 1 JD/h · Cementra main `hours×18/16` · Cementra Other `hours × personal` · Golden `(basic÷12)×(salary÷27)`, OT on 290 · Shutdown `hours × rate ÷ 12` · Phosphate ≡ shifts |
| `lump_sum` (مقطوع) | `amount` · `year_end_bonus_discretionary` | fixed while service stands; punches are documentation only | `FR-EMP-4` |
| `all_or_prorate` | `threshold_hours` (the ONE stored required-hours number, validated against المطلوب at dry run, §3.2.3) | full salary if `hours ≥ threshold` else `(basic + friday) × salary ÷ المطلوب` | Tadamon (T 260 / TT 310) |
| `flat_cycle` | `daily_rate` (from `pay_cycle_participation.personal_daily_rate`) · `standard_day_hours` (default 12) | `hours × rate ÷ standard_day` — **no premiums**, but classification still ran (`BR-20`) | Shutdown, 456 rows |

`daily_wage.rate_source` resolution: `fixed_site_rate` (14) → parameter; `ratio` (18/16) → parameter; `personal_hourly` → `employment_contract.pay_rate` with `pay_rate_kind = hourly`; `salary_div_days` → `pay_rate ÷ days_param` (27); `rate_div_12` → `pay_rate ÷ 12`; `personal_flat_day` → `pay_rate` with `pay_rate_kind = daily`. `fingerprint_exempt_policy.fixed_salary_no_premiums` short-circuits: basic = salary, no OT, no rest entitlement, allowances allowed, hours documentary.

### 2.4 Premium lines

For every classified bucket the run prices (`BR-2`, multipliers resolved by phase-4 kinds down to the person):

```
overtime      := authorised_overtime_hours × basic_hourly_on(premium_denominator) × ot_rule
                 -- unauthorised_overtime_hours are NEVER priced at a premium; they are listed on the
                 -- slip as a zero-amount informational line and the queue item blocks the close.
                 -- gate off (payroll_setting.ot_authorization_gate_from > period end) ⇒ all OT authorised.
rest_day_work := rest_day_hours × basic_hourly × rest_day_multiplier
holiday_work  := holiday_hours  × basic_hourly × ph_multiplier
ot_rule variants: multiplier (1.25) · flat_per_hour (1.00 JD) · same_rate · manual_amount (a reasoned
                 override, never a free number) · none
```

`basic_hourly_on(d)` = `salary ÷ d` for monthly/shifts, the day rate ÷ divisor for daily-wage. `INV-16` was checked at activation (phase 0); at run time a premium denominator above the basic denominator is a halt.

**PD-562 (26 Sep 2026).** The three formulas above (`overtime`, `rest_day_work`, `holiday_work`) run PER RULE-SET WINDOW when a contract-period's days resolved more than one system rule set (a mid-period activation) — `ot_rule`/`rest_day_multiplier`/`ph_multiplier` are date-attributable, so a rule effective from the 16th prices only the 16th-onward hours at the new rate; the 1st–15th keep the rate that governed them. Each window's hours never priced as a premium (no rule resolves for that window) fold to basic PER WINDOW, not once for the whole period. Each resulting line carries its OWN window's `rule_set_id`/`rule_set_version` (reusing `payslip_line`'s existing columns); a period with no mid-period activation resolves exactly one window and every formula/line is unchanged from before this note.

### 2.5 Rest entitlement (`BR-6a`, `BR-7`, `BR-23`, PRD §5.5.2) — `rule_kind = rest_proration`

```
scope: attendance_type = monthly ONLY (BR-6, BR-23: shifts, daily, lump-sum receive none — 4× live)
       computed PER CONTRACT (عتويل's two 248 h contracts ⇒ 0 each; never person-level)
employed_days   := calendar days the CONTRACT was live in the period               (v1.1 correction 1)
roster_hours    := Σ pattern_day.hours over employed_days, PH days INCLUDED           (INV-22 — NOT المطلوب)
nominal         := nominal_day_hours (default 8)
if roster_hours > nominal × employed_days:  queue roster_exceeds_nominal, HALT the slip
                                            -- "the monthly model is the wrong model for this contract"
gap_hours       := MAX(0, nominal × employed_days − roster_hours)                     (v1.1 correction 2)
                   if the un-clamped gap < 0: queue negative_rest_gap (blocks close by default)
completion_ratio by template:
    weekly   :  Σ_weeks worked_days ÷ Σ_weeks available_days           -- WEIGHTED (v1.1 correction 4)
                week = Sat–Thu (IR-2); available_days = the EMPLOYEE'S OWN pattern work days in that
                week, NOT the calendar; weeks with zero available days enter neither sum;
                a week with worked_days < min_qualifying_days contributes worked = 0
                (Cementra profile: min_qualifying_days = 3 — E5's 6⇒8, 5⇒6.66, 4⇒5.33, 3⇒4, else 0)
                partial_week_handling ∈ {weighted, excluded}
    monthly  :  worked_days ÷ pattern_days                               -- Maint's practice
    none     :  1
worked_days counts: days with basic > 0 (qualifying_day = any_basic_hours, DD-3) PLUS approved leave
                    days whose type counts_toward_rest_week (FR-FRI-12: annual ✓ sick ✓ bereavement ✓
                    unpaid ✗, resolved per (scope × leave type)); a worked Friday stacks (FR-FRI-6);
                    new hire's first week is full (FR-FRI-5) — employed_days scoping already yields it
entitled_hours  := gap_hours × completion_ratio      (CHECK entitled ≤ gap; CHECK gap ≥ 0)
```

**The May 2026 example the golden test asserts** (PRD §4.3, §4.5): May begins on a Friday, so Sat–Thu weeks are `[6, 6, 6, 6, 2]` = 26 available days on an 8 h pattern (208 roster hours); one absence ⇒ `25 ÷ 26 = 0.961538…`; `gap = 8 × 31 − 208 = 40`; `entitled = 38.4615…`; line `600 ÷ 248 × (200 + 40 × 25/26) = 576.9230` truncated. Unweighted would have given 577.42 or 570.97 depending on which week the absence fell in — the test asserts the weighted figure and that the two absences in different weeks give the **same** amount. Perfect attendance: `208 + 40 + 0 = 248 ⇒ 600.0000` (`BR-7`). The mid-month hire: hired 20 May, `employed_days = 12`, `roster_hours ≈ 80` ⇒ `gap = 16` ⇒ `600 ÷ 248 × 96 = 232.2580` (not 600.00). The 12 h monthly employee with المطلوب 168 over 14 pattern days: `available = 14`, not 26; at perfect attendance ratio 1 ⇒ `168 + 80 = 248` ⇒ full salary.

### 2.6 Holiday allowance (`BR-8`, `BR-22`, `FR-FRI-7/8`, PRD §5.5.3) — `rule_kind = holiday_allowance`

```
if attendance_type = monthly
   and attended before the PH block and ≥ 1 day after it            (requires_continuity)
   and attended_days_in_window ≥ denial_cutoff                       (BR-22; default 0; Cementra 3)
then allowance_hours = Σ over PH days in the period of pattern_day(date).hours   -- roster_hours_of_day
     (fixed_hours_per_day retained only for a site with a contract saying so; none = 0)
else 0                                                                -- discontinuity forfeits ALL
line: holiday_allowance at ×1 inside basic; actual PH work stacks on top at ph_multiplier (§2.4)
```

The algebra the gate checks (PRD §5.5.3 table): at full attendance with `R` PH-inclusive roster hours and `A = Σh`, total credited = `MAX(R, N·C)` = exactly the nominal on **every** pattern length; the flat `8n` gave 103.23 % on an 8 h pattern (256 of 248) and 98.4 % on a 12 h pattern. Case witnesses: Hussam `48 + 14 × 1.5` (E2); Hussam II 0 (E3); Awni 0 (E4); Cementra denial at 1–2 attended days (E11) via `denial_cutoff = 3`. **No double-dip** (`FR-FRI-8`): a Friday inside the PH span is inside the gap the allowance already consumed for monthly staff; for daily-wage populations the guard is `INV-4`'s per-record uniqueness (E7, §8.2 row 2 caveat).

### 2.7 Leave (`FR-PAY-2`, `FR-PAY-15`, `BR-10a/b`, PRD §5.5.4) — `rule_kind = leave_policy`

- Balance in **days**; one leave day = the roster hours of the day actually taken (`pattern_day.hours` on that date for that contract; a 6 h transition day is 6 h).
- `leave_pay = roster_hours_of_that_day × basic_hourly_rate × tier_percentage` — one formula: monthly 8 h ⇒ `salary/31`; shifts 12 h at المطلوب 168 ⇒ `salary/14`; Golden 16 h at 256 ⇒ `salary/16`; daily-wage ⇒ `hours × rate`. Golden's "leave plugs the gap" (صابرين 160 + 8 = 168 ⇒ 500) falls out (F4).
- Tiers: statutory sick = `(1, 1–14, 100 %, none)`, `(2, 15–28, 100 %, hospitalised, evidence required)`, `(3, 15–28, 50 %, medical_committee, evidence required)`; contiguity asserted **per `condition_kind`** (phase-0 completeness). Accrual window `per_contract_year` (DD-15). Tadamon's profile carries sick 50 % from day 1 (customer decision: each site keeps operating as today; the shipped default for any new site is full pay per statute, override logged).
- Cap at balance for **all** types symmetrically (`capped_at_balance = true` on the request, F2's asymmetry is not reproduced); annual carries over, **sick lapses with the contract year**; bereavement is `direct_grant` (24 h = 3 days credit observed); documentation per type.
- `counts_toward_rest_week` feeds §2.5 (F-cases E8: عصمت's sick week stepped down under Cementra's then-practice migrates as-is, tagged, never retro-corrected).
- Silent denial (F5 لؤي's 48 h zeroed by hand) is representable only as a reasoned override; F6's mass grant is a migration flag (phase 8), not a rule.

### 2.8 Allowances (`FR-PAY-1`, `BR-11`, PRD §5.5.5) — `rule_kind = allowance_proration`

```
general_allowance  = amount × (days_with_basic > 0 ÷ pattern_days)     -- numerator/denominator per DD-14
                     PH days do not count in the numerator; a worked 6 h transition day counts as a FULL day
personal_allowance = amount                                             -- never prorated (person-scope rule)
purpose_allowance  = per definition (transport …); bonus = per grant (reasoned)
rounding_dp = 2 on the allowance line's quantity ratio, applied through truncate — no `round`
```

DD-14: the live cell is `144.00` where `150 ÷ 26 × 25 = 144.23` and `150 ÷ 25 × 24 = 144`; ships `(pattern_days, worked_days)`, tagged `unconfirmed`; the case test asserting `144` is `xfail` until the owner confirms the pair. DD-4: allowances do not enter the OT base. DD-10: cap 100 % with a reasoned override above.

### 2.9 Social security (`BR-9a`…`BR-9e`, PRD §5.5.6) — `rule_kind = ss_policy`, `ss_allocation`

```
coverage(person, year_month):
    days := ssDayCount(person, year_month)                                 -- BR-9b, NOT configurable off
            -- PD-673: NOT a count of attendance records. One dated function, day state from day-facts:
            --   (a) attendance-based contract: ≥1 EFFECTIVE segment on the date AND
            --       (payable_seconds > 0 OR roster day kind = work);
            --   (b) fixed-pay exempt contract (isFixedPayExempt: exempt flag AND pay_rate_kind = monthly
            --       AND fingerprint_exempt_policy = fixed_salary_no_premiums): every employed day, rest
            --       days and public holidays included, except unpaid leave — evaluated before not_rostered.
            (a free-date cycle's April half counts toward April, its May half toward May — BR-19(3))
    types := attendance_type of every contract live in the month
    if person.ss_enrolled = false and no enrolled_override:  covered := false, basis not_enrolled
    elif any type ∈ {monthly, shifts, lump_sum} (شهري; our reading of شفتات/مقطوع — DD-7):
        covered := true unless first month of employment and days < 16   -- basis monthly_salaried | first_month_below_16
    else (يوميات / hourly / piece):
        covered := days ≥ 16                                              -- basis daily_threshold_met | below_threshold
    pot   := person.ss_registered_wage, validated against ss_wage_bound as of the month
             (ceiling 3,733 JOD for 2026; 3,668 in 2025); pot ≠ actual pay in either direction ⇒
             warning REQUIRING a reason (عمر السكري 300 of 1,280; معتز 1,000 of 900; Hussam 600 of 1,000)
    employee_share := pot × 7.5 %   employer_share := pot × 14.25 %  (display-only line ss_employer_display)
    exactly ONE subscription per person regardless of contract count    -- BR-9c (G6: zero counter-examples)
post(person, year_month):
    target := resolve(ss_allocation, person, month)     -- primary_contract | highest_pot_contract |
                                                        --   earliest_active_contract; default primary,
                                                        --   falling back to earliest_active_contract
    if target's accounting_period has not run:  INSERT person_month_deduction(status = reserved) — visible on P-8
    else: post ss_employee to the target slip ONLY; person_month_deduction(status = posted)      -- INV-20
    ss_assessment.posting_payslip_id := target slip
```

`G4` (`INV-7`): a person with no attendance records has `days = 0` — and after PD-673 (R9, R10, OD-2) the day count is **`ssDayCount`, not a count of attendance records**: an attendance-based contract counts a date with at least one effective segment where `payable_seconds > 0` or the classification says `day_kind = work` (so a day reduced to zero by an adjustment still counts on a work day), while a fixed-pay exempt contract counts its employed days from day/entitlement state with no record at all. Absence is «no record + day state», never a typed zero-hour record, so مجدي صبح's −59.62 cannot recur. `G7`: the 456 shutdown workers are يوميات across April and May halves; coverage is evaluated per calendar month on distinct days, and the harness reports how many crossed 16 in a single month (§8.2 row 7). Six threshold variants (G1) are six **site configurations** of `ss_policy` only where a site genuinely deviates; the statutory `by_employment_type` is the shipped default and the profiles record the deviation as a logged override.

### 2.10 Income tax (`FR-PAY-4`, DD-5) — `rule_kind = income_tax`

Taxable base per `taxable_base_definition`; brackets from `income_tax_bracket` as of the period (annualised base ÷ 12 for a monthly period, per the seed's declared method); posts one `income_tax` line to the primary slip through `person_month_deduction` (`INV-20`). **Empty bracket set for the period → halt the tax line into `review_queue(tax_brackets_missing)`**, the slip stays `halted`, and the run reports it; nothing is paid untaxed by default. The 2026 corpus carries no tax line, so the parallel run asserts the *absence* of a tax line where the profile marks the population exempt (`income_tax.applies = false` on the corpus profiles) — a configuration recorded as `unconfirmed`.

### 2.11 End of service (`FR-PAY-4`, `FR-MIG-2`, DD-6) — `rule_kind = eos`

`accrued = service_years × last_basic_wage × months_per_year_param ÷ 12` with `service_years` from `hire_date` to `as_of` in days ÷ 365.25 (parameter `year_basis`), `enrolled_service_share` applied to service after `enrolment_date` (shipped 0 for enrolled service, `unconfirmed`). E-10 shows the figure with its trace; a termination posts `eos_accrual` as a person-level line on the final settlement. A person without `hire_date` cannot exist (phase 1 `NOT NULL`), so "silently returning zero" is impossible.

### 2.12 Advances (`FR-PAY-10`, `BR-12`, `INV-17`, PRD §5.5.6)

```
window → request → review (amount adjustable, 50→40 observed) → approve → voucher (person key NOT NULL)
→ disburse (channel) → repayment: same-month deduction by default, or installments (=1000/3)
balance      := approved − Σ POSTED installments          -- never future-scheduled (H6, the 2,650 mirage)
repayment    := MIN(installment due, person's summed net before advance) — a negative net is a halt (BR-9e)
reconciliation (P-6): Σ vouchers per cycle vs Σ withheld on slips; the difference is listed with its
                      rows, never a bare constant (H3: 25,750 withheld vs 19,280 vouchered = 6,470 «سلم لم توزع»)
recovery (H2):  detect = open advance with no payslip for N consecutive periods (N = 2 default)
                → recovery_status in_recovery + review_queue(advance_recovery, owner payroll accountant)
                stages detected → contacted → deduction_scheduled → escalated → legal → closed,
                each with actor, date, next_action_due, note; re-entry: the person reappears on any
                payroll ⇒ deduction resumes automatically, recovery closes as recovered;
                write-off: top permission + reason code + SECOND approver ⇒ override → exceptions ledger
```

H5 (formula deleted on vouchered rows) and H7 (one cancelled advance) enter the corpus run as flagged overrides; H4's 16 numberless vouchers cannot be created at all (`INV-17`).

### 2.13 فروقات, mid-cycle changes (`FR-PAY-8`, `FR-PAY-11`, PRD §5.5.7)

- `settlement_component` lines carry a `settlement_category_id` from the A-6 lookup («فئات المخالصة»: فرق ساعات · فرق سعر · خصم إداري · مكافأة · تصحيح شهر سابق · نقل داخلي, extensible), a signed amount, a target period, a reason; free-text amounts are rejected. Recurring patterns: `+21.75` (one month's SS refund), `+12.083` (one M-day of a 290 salary), `−40` clawback.
- Mid-cycle rate/title change: the run splits the contract-period at the effective date; hours before at the old rate, after at the new; **the effective day itself at the OLD rate** (DD-9 shipped, flagged on P-2 when it fires). No twin rows with a `"1"` suffix — the contract's effective-dated rate history is the source.

### 2.14 Free-date cycles and the three closings (`FR-PAY-16`, `BR-19`, PRD §5.5.8)

| | What | When |
|---|---|---|
| 1 | Accounting close | per calendar month, per department; the cycle's half closes with the month |
| 2 | Settlement and disbursement | at cycle end, possibly spanning months |
| 3 | Thresholds and aggregations (SS, advances) | on the calendar month, reading the closed halves |

A cycle 13 Apr–17 May produces an April half (13–30) and a May half (1–17) as two payslips per participant, each in its month's `accounting_period`; the `settlement` assembles both halves (and any concurrent-contract siblings) at cycle end. Once a month is closed the cycle cannot post hours into it without an authorised reopen; late corrections (the 118 April rate memos) flow through فروقات against the closed half. Attendance outside the declared window → `cycle_window_breach` queue item. The shutdown pays `flat_cycle` with `declared_standard_day_hours = 12` so classification still ran (`BR-20`) and the slip shows, for the first time, the overtime hours paid at plain rate.

### 2.15 Internal transfers (`IR-8`, `BR-18`, PRD §5.5.8)

`apply(transfer)` in one transaction: the source slip gets a `transfer_out` line (`−hours`/`−amount`, `transfer_id`) and its affected lines' payable becomes zero while staying visible with status `transferred`; the target slip gets `transfer_in`; `INV-4`'s detector, seeing the same `attendance_record_id`s on two payable lines, consults `internal_transfer` and reports **nothing** for a move and a `cross_statement_duplicate` queue item for anything else. `void` reverses both lines. «على راتبه»: the cycle slip's net moves to the person's monthly settlement (`transferred_على_راتبه` status on the cycle instruction; I2's rate-blanking is not representable).

### 2.16 Disbursement (`FR-PAY-17`, `INV-13`, `INV-14`, PRD §5.5.9)

- Channel and status are separate columns (I5: 12 bank spellings + two statuses in one column cannot be entered). Per-channel required fields validated on write (I4 wallet rows, I6 علاونة with no coordinates against 141,220 JOD ⇒ instruction cannot be `normal` until complete; it is listed as *incomplete*, not silently paid).
- `hold(instruction, reason)` ⇒ status `موقف`, `suspense_balance` row, excluded from every payment file **by the file's own query** (I3: 568.33 sits inside totals today); `release` requires a different actor (`INV-14`, CHECK + permission split).
- `payment_file.generate(scope, channel)` reads `status = normal` only, writes the file to the object store (bank format per lookup; cash voucher list; exchange-house list with recipient references; wallet list with provider + phone), records `instruction_count` and `total` with a row count (`INV-9`). `recall` (runbook 4) after transmission: the file is marked, affected instructions move to `موقف` with suspense rows, the amount resurfaces as فروقات — nothing is edited in place.
- I7 (whole-site channel flip) is a data change on `person` channel coordinates, effective-dated.

### 2.17 Versions, diff, close, reopen (`FR-PAY-9`, `FR-WFL-5`, runbooks 3 and 5)

```
audit → post_audit → payment       (separate payroll_run rows; the final payment version is explicitly frozen)
diff(a, b): per person, per line_type: {before, after, delta, reason}, reason ∈ {rule_set_change (rule ids),
            override (override id), settlement_component, reopened_day (attendance ids), transfer, input_change}
propose_close(period): actor has payroll.period.propose_close; blocking items := open review_queue_item
            with queue_sla.blocks_close for the department × month, listed BY KIND WITH OWNER (A-19);
            unauthorised_overtime and negative_rest_gap block by default (third meeting §1.2; §5.3.8);
            halted slips block; a blocking item may be overridden with a reason (sensitive, audited);
            the latest payment run must be frozen, its positive slips settled in P-12, and its
            instructions covered by current P-10 files before close can be proposed (PD-689…691)
withdraw_close(period): actor has propose_close OR approve_close; proposed → open (reopened when
            reopened_count > 0), proposer cleared; reason code or note mandatory; audit +
            approval_action(decision = withdraw) (E2E-009, PD-547)
approve_close(period): a DIFFERENT actor with payroll.period.approve_close; rechecks settlement,
            current payment files and blockers, snapshots the already-frozen run as snapshot_run_id;
            it does not freeze again; period.status = closed; target day is an ALERT (§5.5.9)
reopen(period, reason): top permission + reason code; reopened_count += 1; audit; downstream: the
            settlement is superseded, a new run sequence starts, phase 7 gets a correction event (INV-19)
wrong parameter after 300 payslips (runbook 3): fork the rule set → dry run → activate → new run → diff →
            فروقات for anything already disbursed — the sequence is a documented path on P-2/P-3, not an edit
```

`FR-WFL-4`: payroll proceeds with client approval outstanding; the close does not wait for it (the invoice does, phase 7).

### 2.18 Override → payroll (third meeting §5.2, `BR-16`)

`propose(subject, applied_value, reason_code, note)` → payroll computes `money_effect` for the subject (the line, the slip totals, the settlement `net_payable` delta) and returns it with the proposal; `approve` by a different actor; `apply` (blocked with 409 `PeriodClosed` after close) writes the line as `is_override = true` and re-derives totals; the phase-0 trigger writes the immutable `exception_ledger_entry`. The customer's three examples: «النظام حسب 208 ساعات والقسم يقول 210» (a `basic` quantity override), «الإضافي 15 ساعة ومدير المشروع بسامحك بعشر دقائق» (an `overtime` quantity override under the phase-3 discretion ceiling), «من بصم قبل الثامنة لا تُحتسب ساعاته السابقة» (an attendance adjustment, phase 3 — not a payroll override). Permission is «على الصلاحية لناس معينة»: the three permissions are sensitive and role-restricted.

### 2.19 Negative net (`INV-12`, `BR-9e`) and zero-vs-blank (`INV-7`)

Evaluated on the **person's summed net across sibling slips** after the person-level pass; a negative sum halts the person into `review_queue(negative_net)` with the three decisions offered (carry forward / employer absorbs / documented suspension), each an override with a reason. A deduction is never partially applied silently. Counts read record existence and `day_kind`, never a numeric zero.

### 2.20 The `INV-4` detector

Per period: any `attendance_record_id` appearing on more than one payable line, or any person-day paid on two records describing the same hours across statements, is checked against `internal_transfer`; unexplained ⇒ `cross_statement_duplicate` queue item (detective, stated as such in the test name — §8.1). Per-record uniqueness (`UNIQUE(attendance_record_id)` on derived payable lines) is the preventive half.

## 3. Rules engine touch points

| Kind | Parameters (defaults) | Implemented here | Completeness assertions (phase 0 check, extended here) |
|---|---|---|---|
| `pay_model` | per template §2.3 | shifts, daily_wage, lump_sum, all_or_prorate, flat_cycle (+ monthly re-hosted) | every cohort resolves one pay model; `all_or_prorate.threshold_hours` vs المطلوب divergence warns at dry run |
| `rest_proration` | `weekly` · `min_qualifying_days = 0` · `partial_week_handling = weighted` · `nominal_day_hours = 8` | ✓ | monthly cohorts resolve one; `nominal_day_hours` ≥ max pattern day hours or `roster_exceeds_nominal` warning |
| `holiday_allowance` | `roster_hours_of_day` · `denial_cutoff = 0` · `requires_continuity = true` | ✓ | monthly cohorts resolve one |
| `allowance_proration` | `pattern_days` denominator · `rounding_dp = 2` · numerator `worked_days` | ✓ (DD-14 `unconfirmed`) | every allowance type in use resolves |
| `ss_policy` | `by_employment_type` (statutory) · `day_threshold = 16` · `first_month_threshold = 16` | ✓ | every cohort resolves; pot bounds row exists for the period |
| `ss_allocation` | `primary_contract` → fallback `earliest_active_contract` | ✓ | resolves to exactly one contract per multi-contract person (already asserted in phase 0) |
| `leave_policy` | statutory tiers · `accrual_window = per_contract_year` | ✓ | tiers contiguous within each `condition_kind` and cover `[1, max_days]`; window set for every type |
| `fingerprint_exempt_policy` | `standard` | ✓ (`fixed_salary_no_premiums`) | exempt cohort (targeting attribute `fingerprint_exempt`) resolves the policy |
| `income_tax` | `applies = true` · base definition · `method = annualised_monthly` | ✓ | a bracket set exists for every period the rule set covers **or** `applies = false` is explicit |
| `eos` | `months_per_year = 1` · `year_basis = 365.25` · `enrolled_service_share = 0` | ✓ (`unconfirmed`) | resolves for every cohort |
| `ot_rule`, `ph_multiplier`, `rest_day_multiplier`, `qualifying_day` | phase 4 | consumed | — |
| `ot_authorization` | phase 3; `payroll_setting.ot_authorization_gate_from` | consumed | every cohort with `overtime_eligible` resolves one (phase 0 assertion) |
| `queue_sla` | phase 3 defaults; `blocks_close` for `unauthorised_overtime`, `negative_rest_gap`, `negative_net`, `tax_brackets_missing`, `roster_exceeds_nominal` = true | consumed | every queue kind this phase adds has an SLA row |

New queue kinds this phase registers: `negative_net`, `tax_brackets_missing`, `roster_exceeds_nominal`, `cycle_window_breach`, `ss_pot_divergence`, `advance_reconciliation_gap`. (`advance_recovery`, `negative_rest_gap`, `cross_statement_duplicate`, `unauthorised_overtime` exist from phases 3–4.)

## 4. API

Envelope, idempotency, `trace_id`, totals with row counts as `CONVENTIONS.md` §4. All under `/api`. Money in responses is a **string**.

| Method & path | Body → response | Notes |
|---|---|---|
| `POST /payroll/runs` | `{accounting_period_id \| pay_cycle_id, version_kind}` → `{run_id, job_id}` | 409 if the period is closed; progress on `/events` |
| `GET /payroll/runs?period=&cycle=` · `GET /payroll/runs/{id}` | → run with status, halts by reason, counts, snapshot ids | |
| `GET /payroll/runs/{id}/payslips?halted=` | → slips with `total_row_count` | |
| `GET /payroll/runs/{a}/diff/{b}` | → per person per line `{before, after, delta, reason}` | |
| `POST /payroll/runs/{id}/freeze` | | payment version only |
| `GET /payslips/{id}` · `GET /payslips/{id}/trace` | → lines with `trace_id`; the full trace per line | trace < 200 ms |
| `GET /persons/{id}/payslip?period=` | → the ASSEMBLED السلب: sibling slips, primary marker, person-level lines, halves | P-4 |
| `GET /payroll/periods?site=&from=&to=` | → department × month matrix with state, blocking counts by kind + owner, target-day alert | P-1 |
| `POST /payroll/periods/{id}/propose-close` · `POST …/approve-close` · `POST …/reopen` | `{reason_code_id, note}` | 409 `BlockingItems` listing them; 409 `SameActor` |
| `POST /payroll/periods/{id}/withdraw-close` (E2E-009, PD-547) | `{reason_code_id?, note?}` — one required | 409 when the period is not `proposed`; 422 with no reason |
| `POST /settlements` | `{pay_cycle_id \| period, person_id}` → settlement with `net_payable` | assembles halves + siblings; `TRUNC` once |
| `GET /settlements/{id}` · `POST /settlements/{id}/settle` | | creates the payment instruction |
| `POST /settlement-components` · `PUT /settlement-components/{id}` | `{payslip_id, settlement_category_id, amount, target_period, reason}` | P-7; amount signed; no free text category |
| `POST /internal-transfers` · `POST /internal-transfers/{id}/apply` · `…/void` | `{kind, from_ref, to_ref, hours \| amount, source_attendance_record_ids, reason}` | MOVES, not copies; preview returns both slips' deltas |
| `POST /advance-windows` · `POST /advances` · `POST /advances/{id}/review` · `…/approve` · `…/voucher` · `…/disburse` | | voucher requires `voucher_no` + person (INV-17) |
| `GET /advances/reconciliation?cycle=` | → vouchers vs withheld, unmatched rows, `total_row_count` | H3 |
| `POST /advances/{id}/recovery` · `POST /advances/{id}/recovery/stage` · `…/write-off` | `{stage, note, next_action_due}` / `{reason_code_id, second_approver_id}` | write-off → override → ledger |
| `GET /ss-assessments?period=&site=&warning=` · `POST /ss-assessments/{person}/{month}/override` · `…/acknowledge-warning` | | P-8; a warning needs a reason |
| `GET /ss-wage-bounds` · `PUT` | | admin, sensitive |
| `GET /tax-brackets?as_of=` · `PUT /tax-brackets` | | admin, sensitive; `confirmed` flag |
| `GET /leave-types` · `POST` · `PUT /leave-types/{id}` (tiers, window) | | A-7; completeness on save |
| `GET /leave-balances?person=&as_of=` · `POST /leave-balances/opening` | | phase 8 fills opening rows |
| `POST /leave-requests` · `POST /leave-requests/{id}/approve` · `…/reject` · `…/cancel` | `{document_key?}` | cap-at-balance flag; tier applied returned |
| `GET /eos/{person_id}?as_of=` · `POST /eos/{person_id}/terminate` | → accrual with trace / final settlement preview | E-10 |
| `POST /pay-cycles` · `PUT /pay-cycles/{id}` · `POST /pay-cycles/{id}/participants` · `POST /pay-cycles/{id}/close-by-decision` · `GET /pay-cycles/{id}/halves` | | P-9; window breaches listed |
| `POST /payments/files` | `{scope, channel}` → file with `instruction_count`, `total` | **excludes موقف by construction** |
| `GET /payments/files/{id}/export` · `POST /payments/files/{id}/transmit` · `POST /payments/files/{id}/recall` | | recall → suspense + فروقات |
| `POST /payments/{id}/hold` · `POST /payments/{id}/release` · `PUT /payments/{id}/channel-data` | `{reason_code_id}` / per-channel schema | 409 `SameActor` on release by the holder |
| `GET /payments/held?scope=` | → held list with suspense balances | P-10 |
| `GET /overrides/preview?subject=&applied_value=` · `POST /overrides` · `POST /overrides/{id}/approve` · `…/apply` · `…/void` | → `money_effect` | 409 `PeriodClosed` |
| `GET /payroll/settings` · `PUT` | `ot_authorization_gate_from` … | admin, sensitive |

## 5. Frontend wiring

- `app/src/api/payroll.ts` (runs, slips, assembly, periods, diff), `settlements.ts`, `advances.ts`, `leave.ts`, `ss.ts`, `payments.ts`, `transfers.ts`, `cycles.ts`, `eos.ts`; `QUEUE_KINDS` gain the payroll kinds; money strings through `<Num kind="money">`.
- **A-7**: leave types table from `/leave-types`; tier editor as rows with `condition_kind`, evidence flag, per-condition contiguity error rendered inline; accrual window select; save posts and shows the completeness result for `leave_policy`.
- **E-10**: person picker → `/eos/{id}?as_of=`; the trace on the accrued figure (`WhyThisNumber`); termination reason → `/terminate` preview → settlement; `unconfirmed` badge on the template parameters.
- **P-1** (Dual): matrix from `/payroll/periods`; blocking counts by kind link to T-7 filtered; target-day alert; the touch layout collapses to a department list.
- **P-2**: start a run (version kind select) → SSE progress bar → results table with `total_row_count`; halted list by reason with the queue link; the `KIND_LEGEND` maps to the halt reasons of §2.1.
- **P-3**: version pair select → `/diff/{a}/{b}`; reason filter; per-employee expand to lines; footer row counts.
- **P-4**: `/persons/{id}/payslip?period=`; tabs per sibling slip + the assembled view; the primary badge; every line's `WhyThisNumber` from `/payslips/{id}/trace` (steps adapted to `TraceStep` layers `مدخل`/`استهداف`/`أولوية`/`قالب`/`ناتج`); both SS shares; remaining advances; the held/negative states from the slip status, not from local demo data (`HELD_JOB_NO`, `NEGATIVE_DEMO` deleted).
- **P-5**: requests and balances from `/leave-*`; cap-at-balance indicator; tier applied per day; document upload through the phase-0 object store.
- **P-6**: window state, request → review → approve → voucher → disburse mutations; installments; reconciliation card from `/advances/reconciliation` (unmatched vouchers, «سلم لم توزع» gap); recovery drawer with stages.
- **P-7**: categories from the A-6 lookup; signed amounts; target period; status; only `settlement_component` lines.
- **P-8**: assessments with distinct days and contributing statements; coverage basis; pot warning requiring a reason on acknowledge; posting slip; reservation state; override drawer; `ScopeChain` on the resolved `ss_policy`.
- **P-9**: cycle form (start, end mode, population from participants, packages/POs, pay model rule, advance batch); halves table; the single settlement; window-breach alerts.
- **P-10**: channel tabs from instructions; per-channel required-field validation from the contracts' schemas; held list with suspense; hold/release with the same-actor error surfaced; payment file generate/export/transmit/recall.
- **P-11**: propose/approve with the blocking list by kind and owner; snapshot; reopen with reason; the timeline from the audit endpoint.
- **P-12**: person's slips → settlement assembly preview → settle; `TRUNC` step shown once; one instruction.
- **P-13**: create/apply/void transfers with the two-slip preview; source shows `transferred` with zero payable.

## 6. Seeds, fixtures, and the corpus harness

### 6.1 Seeds (`api/db/seed/payroll/*`)

- `leave_type` (annual 14 d, carries over; sick 14 d + tiers 2–3 conditional, no carry-over; bereavement direct grant; unpaid, `counts_toward_rest_week = false`), `leave_accrual_window` rows; `settlement_category` from the prototype's six + PRD line types; `ss_wage_bound` 2025/2026 (`confirmed = false`); `income_tax_bracket` seed for Jordan 2026 from the public schedule with `source` named, `confirmed = false`; `taxable_base_definition`; `payroll_setting` per legal entity (`ot_authorization_gate_from = NULL` for TAJWAL; the corpus legal entity sets it to `2026-08-01`); the four profiles completed with every money kind's parameters from `requirements.md` §9.1 and `analysis/verification-analysis.md` §13; `queue_sla` rows for the new kinds.
- Dev demo data from `packages/seed-data/payroll.ts` shapes (cycle matrix, advances, settlements, assessments) regenerated **from real runs** over the seeded attendance, not copied as numbers.

### 6.2 The corpus harness — layout

```
tools/corpus/                         Python (venv: openpyxl, xlrd, pandas)
  setup.sh                            python3 -m venv .venv && pip install openpyxl xlrd pandas
  extract.py --unit 05/maint          → api/test/corpus/units/05-maint/{inputs,expected,exceptions,profile}.json
  units/<unit>.py                     per-unit extractor: reuses the verification script's loaders where
                                      importable, else openpyxl on the same ranges the script documents
api/test/corpus/
  units/<unit>/inputs.json            RAW inputs only: roster patterns (hours per day per pattern), day grids
                                      (hours as integer seconds — grids carry ≤ 2 dp so seconds are exact;
                                      a cell with more is a load error), salaries/rates/allowances per row,
                                      leave ledgers, advance vouchers, SS pots/enrolment, channels, cycle
                                      window and packages (shutdown), work-type column
  units/<unit>/expected.json          the FILE's cached values of every computed cell in the money columns and
                                      the grid classification, keyed (row → person key, column → line map);
                                      money as strings at full precision
  units/<unit>/exceptions.json        bucket (a): every `يدوية` / `محذوفة` / `خاصة` cell from the unit's
                                      `… — تقرير التحقق.txt` exception table (cell, person, column, kind,
                                      file value, rule value, delta) PLUS the declared manual-input regions
                                      (Friday slots F1..F6, Eid lump AV, SS manual constants, فروقات BE,
                                      shutdown AR advances, personal rates) with their file values
  units/<unit>/profile.json           the site profile for this unit: template + parameters per kind,
                                      column → line_type map, person key map (name → seed person id;
                                      ghost rows and twins resolved explicitly — shutdown's 4 ghosts, 6 twins)
  expected-deltas.json                the §8.2 ten rows as data (§6.4)
  harness.ts                          load → seed a corpus legal entity → configure profile → load
                                      exceptions as applied overrides → run → diff → bucket → report
  out/<unit>-<run>.md                 the reconciliation report per unit (committed for the gate run)
```

### 6.3 Extraction rules

1. **Raw inputs only.** A cell is an input if it is not a formula in the workbook (`data_only=False`) and lies in an input region the unit's `تحقق برمجي.md` names. Stale template rows, dead blocks, scratch cells (`Q940=40/12`) and filtered-out rows are **excluded and listed** in the fixture's `dropped` section with the reason — the extractor strips the scripts' bug-compatibility layer.
2. **Expected cells** come from the workbook's cached values (`data_only=True`) of formula cells in money and classification columns; a broken self-check or a `SUBTOTAL` over a filtered range is recorded under `dropped`, not under `expected` (L2: 42,368 hidden by a filter; the harness compares per row, never the file's totals).
3. **Name-keyed rows are mapped once, by hand-reviewed table**, to person ids (`INV-8`: the harness never joins on a name at run time). Ghosts (misspellings) map to `null` with a note; twins (`"1"` suffix) map to one person with a rate-change effective date from المباشرات; the shutdown's `SUMIF` double-fills (26 person-day cells from two source sheets) are recorded as the file's inputs and the system's `over_16h_person_day` queue items are expected.
4. **Money is text.** Any numeric money field in a fixture fails `harness.load`.
5. Mutation for a sabotage-style check of the harness itself (one per month) is done by XML surgery on a copy, never an `openpyxl` save.

### 6.4 The gate procedure (PRD §8.2) as the harness runs it

```
for each of the 12 units (6 × May 2026, 6 × July 2026):
    seed legal_entity CORPUS-<unit>; ot_authorization_gate_from = 2026-08-01 (gate OFF for the corpus months)
    load inputs → persons, contracts (attendance_type, rates), patterns + assignments, holidays (25–30 May
        as PH where the unit marks them), attendance records + phase-4 classification (rerun over the fixture),
        leave, advances, SS pots/enrolment, channels, cycle + participation (shutdown)
    configure the site profile from profile.json  — "match that site's observed parameters", EXCEPT where a
        PRD invariant forbids the observed configuration (GAS premium denominator, INV-16) — row 10 below
    load exceptions.json as override rows: status = applied, reason_code = corpus_manual_cell, actor = harness
    run payroll (version_kind = payment) for the unit's periods; assemble settlements
    diff, per person, per mapped column:
        system value  = payslip_line.exact_amount (full precision, before INV-6) for intermediate cells,
                        settlement.net_payable for the bank-net column
        tolerance     = abs(a − b) ≤ 1e-9 × max(1, |a|, |b|)         -- the verification scripts' own rule
    every difference MUST fall into exactly one bucket:
        (a) an override from exceptions.json → the system reproduced it as a FLAGGED OVERRIDE with a reason,
            and the amount matches (the override applied = the file value)
        (b) one of the ten expected deltas → the delta equals the figure computed from THIS unit's fixture,
            to the cent, on the line it is measured on
        (c) a rounding/rule difference traceable to a configuration choice → documented in profile.json
            (`accepted_differences[]` with a reason) — or the configuration is wrong
        (d) anything else → A DEFECT. Blocks the phase.
    report: per unit, counts per bucket, the (d) list with cells, the input-truth label from §19
```

**The ten expected deltas** (`expected-deltas.json`; `computed_from_fixture` means the harness derives the number per row before asserting — PRD §8.2's caveats on rows 2, 6, 7, 10):

| # | Unit | Measured on | Expected delta (system − file) | Status |
|---|---|---|---|---|
| 1 | 07/jpmc-shadeeh | `overtime`, the 7 monthly rows whose OT link was deleted | **+385.5 h** exactly; JOD = Σ `hours × salary ÷ 248 × 1.25` per row (PRD ≈ +1,185) | asserted |
| 2 | 05/golden | rest/holiday lines, the 8 people paid Friday 29 inside Eid twice | **−8 h each, −64 h total** (≈ −142.74 JOD); population = the rows carrying the 48 h lump **per the fixture's attendance types**; if a row is daily-wage the guard is `INV-4`, not `BR-6a` | computed_from_fixture |
| 3 | 05/cementra-main | `ss_employee` per affected person (the 13 deleted rows, those the statute covers) | **+7.5 % of each pot** (290 ⇒ +21.75 each; Σ 217.50 per §11) and **+14.25 %** on `ss_employer_display` | asserted per row |
| 4 | 05/gas | `ss_employee` (2 rows below threshold) / `advance_repayment` (4 vouchered rows) | **−43.50 JOD** (2 × 21.75) / **+200 JOD** | asserted |
| 5 | 07/tadamon | `gross` | **+ the omitted annual-leave pay** per affected row, from the fixture's leave ledger | computed_from_fixture |
| 6 | 07/phosphate | `leave_pay`, 31-day month | monthly rows: system **3.23 % less** (÷248 vs ÷240); shifts rows: `12 × salary ÷ 168` vs `salary ÷ 30` per row | computed_from_fixture |
| 7 | 05/shutdown | `ss_employee`, the cycle's April and May halves | **no figure was ever computed** — the harness computes coverage per §2.9 across both calendar months (distinct days ≥ 16 in a single month) and reports count + amount; **bucket (c) until the owner confirms**, then (b) | computed_from_fixture, reported |
| 8 | 05/maint, 07/tadamon, 05/golden, 05/cementra-* | none — no money moves | **warnings raised with reasons required**, counted and named (Hussam 600 of 1,000; عمر السكري 300 of 1,280; معتز 1,000 of 900; Golden = full salary; Cementra = 290) | asserted as warnings |
| 9 | 05/shutdown | `basic` (daily rate), r418 نورالدين | reproduced as a **flagged override −313.33** (hand rate 20 vs DATA/المباشرات 40), bucket (a) | asserted |
| 10 | 05/gas | OT / PH / rest-day lines, every shifts row | `premium_hours × salary × (1/المطلوب − 1/248)` per employee (GAS1 156 h, GAS2 144 h) — differs **by design** (`INV-16` forbids the observed inversion) | computed_from_fixture |

Coverage caveats the report states (PRD §8.2, requirements §11, §19): FILO night-split has its verification unit from phase 3; Cementra (both) and JPMC have **no machine attendance evidence**, Tadamon's grid is template-generated — for those units the gate proves *computation*, not *input truth*; Phosphate July is machine-backed at 99.6 %; AMCO is an hours-only sheet whose payroll lines are empty by construction (its money witness belongs to phase 7's `billing_ot`). July units carry no PH, so the holiday machinery is proven by the May units only (three sites, three treatments — the profiles differ, the engine does not).

### 6.5 Unit → profile (from `analysis/verification-analysis.md` §13, §14; `excel-05-analysis.md` §7; `excel-07-analysis.md` §9)

| Unit | `pay_model` per type | rest / holiday | leave | SS as observed (profile) | other |
|---|---|---|---|---|---|
| 05/cementra-other | daily_wage `personal_hourly`, OT `same_rate` | none (daily) | ÷3 identity ⇒ full day | manual list 290 × 7.5 % once/person | KK 31 d/248 h |
| 05/cementra-main | monthly; daily_wage `ratio 18/16`, OT `same_rate` | weekly, `min_qualifying_days = 3`; allowance `roster_hours_of_day`, `denial_cutoff = 3` | full day | `≥16` on 290 | M 21 d/168 h PH 25–30; K 31/248 |
| 05/gas | shifts (`premium_denominator` = basic, row 10); daily_wage `fixed_site_rate 14 / 8`, OT `flat_per_hour 1.00` (warning acknowledged) | none | full day | `>8` on full salary (site config, logged) | GAS1 156 / GAS2 144 |
| 05/golden | monthly; shifts (256/240); daily_wage `salary_div_days 27 / 12`, OT on 290 (`ot_rule.base_override`) | weekly; allowance 48 h via `roster_hours_of_day` | full rate, 8 h units, cap at balance | `≥16/≥12/≥8` per row ⇒ person-scope overrides | Friday-in-Eid row 2 |
| 05/maint | monthly | `monthly` proration (slots = rest days) with manual slot values as overrides; allowance PH 25–30 in all patterns | ÷3 identity | `>15` on full salary; 4 stale overrides | rest cap 248 (E9) |
| 05/shutdown | flat_cycle 12 h, personal rates | none | none | none observed (row 7 computed) | cycle 13 Apr–17 May; 9 packages; channels |
| 07/cementra | daily_wage `personal_hourly` | none | ÷3 | manual 21.75 once/person | KK 26 d/208 h |
| 07/jpmc-shadeeh | monthly (OT `multiplier 1.25` — row 1); daily_wage `fixed_site_rate 14 / 8`, OT `flat_per_hour 1.00` | manual slots as overrides | ÷3 (one row @240 as override) | `>16`, external table ⇒ person-scope | M 26/208, K 31/248, M1–M5 |
| 07/phosphate | shifts (168–204); daily ≡ shifts; 1 monthly | monthly only | full rate ÷240 in the file ⇒ row 6 | `≥8` on full salary; zero-vs-blank G4 | A/B patterns, T 324, KK 264 |
| 07/tadamon | all_or_prorate (T 260 / TT 310) | none | sick 50 % tier 1 (site deviation, logged); annual dropped ⇒ row 5 | `≥14` / `≥8`, manual pot | typeless column ⇒ contract attendance types set by the mapping table |
| 07/amco-housekeeping | — (hours only) | — | — | — | phase 7 witness; payroll lines empty |
| 07/transaction-fingerprint | — | — | — | — | input-truth labels only |

## 7. Non-functional

- Budgets (§7.1): one department 456 employees × ~25 lines < 30 s (`api/test/perf/payroll-run-456.perf.ts`); all departments ~1,100 < 5 min as a pg-boss job with SSE progress; trace retrieval < 200 ms on the three-year table; settlement assembly for the 456-row cycle < 10 s (plan budget).
- Growth: `payslip_line` ~25,000/month × 3 versions; `resolution_trace` ~900k rows/year (already partitioned, phase 0); the input snapshot goes to the object store, not the DB.
- Security (§7.3): `payroll.*` permissions are staff-realm only; hold/release, propose/approve, author/activator, write-off/second-approver are all `≠` at the schema or the guard; every read of a payslip by a non-owning role is audited; payment files are written to the object store with a `sha256` recorded and never regenerated in place.
- Runbooks drafted from this phase's code into `docs/ops/runbooks/`: `payroll-run-dies-at-400.md` (1), `wrong-parameter-after-300-payslips.md` (3), `payment-file-transmitted.md` (4), `reopen-closed-month.md` (5). Runbook 2 (device dark across a month boundary) is phase 3's.

## 8. Deviations from the PRD text

| Where | PRD says | This spec | Why |
|---|---|---|---|
| §9 P5 blocked-by | DD-4…7, 9, 14, 15 answered **before** the phase opens | opens on shipped defaults, parameters tagged `unconfirmed`, corpus-cell test for DD-14 `xfail` | sessions never block (DECISIONS.md rule); each is a configuration, not a rebuild |
| §5.5.6 | tax "cannot be built before [brackets] land" | template + bracket table + halt-into-queue built now; the statutory seed is `unconfirmed` | the *mechanism* is buildable; only the values are the customer's |
| §3.2.6 `payslip_line` | `amount` only | + `exact_amount` full precision | the corpus diff compares at 1e-9 like the scripts; the stored 4-dp line would show a systematic truncation difference on every cell |
| §3.2.8 `override` | one entity | override (action) + `exception_ledger_entry` (record), payroll write path permission-gated and blocked after close | third meeting §5.2 |
| §5.3.8 | unauthorised OT blocks close | + `payroll_setting.ot_authorization_gate_from`; corpus months run with the gate off | third meeting §5.1 — otherwise the gate can never pass |
| §3.2.6 `advance` | `voucher_no NOT NULL` | + `CHECK (voucher_no <> '')`, `person_id NOT NULL` FK — `INV-17` asserted here, not in P1 | PD-14 |
| §5.5.8 «على راتبه» | "a routing attribute on the person's cycle-participation record" (no table) | `pay_cycle_participation.routing` + the transfer that executes it | the PRD names the record and defines no entity |
| §4.3 `income_tax`, `eos` | not rule kinds | registered as kinds with templates | the completeness check iterates kinds (PRD §3.2.8's own argument) |
| §8.2 row 7 | bucket (c) "until then" | computed and reported by the harness every run; promoted to (b) on confirmation | a figure that is never computed never gets confirmed |
