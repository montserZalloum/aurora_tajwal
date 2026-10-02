# Tajwal backend — phase plan

This folder is the build plan for making Tajwal functional: the PostgreSQL 16 schema, the API, the engines, and the wiring of the existing 81-screen React prototype in `app/` to real data.

Each phase is **one implementation session**: an **Opus 5** orchestrator plans, writes the contracts and the failing tests, dispatches implementation to **Codex `gpt-6-luna` / `max` lanes** (ORCHESTRATION §1; Sonnet 5 before phase 7), verifies everything itself, and commits. The gate and its manual walk follow ORCHESTRATION §9. The model policy and the session protocol are in [`ORCHESTRATION.md`](ORCHESTRATION.md). Repo-wide rules every implementer must follow are in [`CONVENTIONS.md`](CONVENTIONS.md). Recorded decisions and shipped defaults are in [`DECISIONS.md`](DECISIONS.md). Progress lives in [`STATUS.md`](STATUS.md).

Phase numbers match the PRD's own phase ids (`docs/PRD.md` §9), so `screens.md`'s *Phase* column and the PRD's exit-gate table map onto these folders one to one.

## How to start a session

Paste this as the first message of the new session (it contains the explicit opt-in for multi-agent workflows):

> Read `docs/phases/README.md`, `docs/phases/ORCHESTRATION.md`, `docs/phases/CONVENTIONS.md`, `docs/phases/DECISIONS.md` and `docs/phases/STATUS.md`. Then open the folder of the first phase whose status is not `done` and read all five of its files. Run the preflight in ORCHESTRATION.md and re-run the previous phase's gate before starting. Execute the phase: tests first, Codex `gpt-6-luna` at `max` effort (no sol models, owner 30 Sep 2026) via codex-delegate for implementation, fix and walk lanes; you, the orchestrator running on Opus 5, verify and commit per task. Before the gate's manual walk, complete the pre-walk checklist in ORCHESTRATION.md §9.1 (gate text final, database strategy, one-time state, parallel lanes, environment, report files, model). You may use a workflow (multi-agent orchestration, up to 15 agents) for the fan-out waves in `tasks.md`. Do not stop until `gate.md` is green or you are blocked on a decision only I can make. Update `STATUS.md` before you finish.

## Phases

| # | Folder | PRD | Delivers (short) | Exit gate (short — full text in each `gate.md`) | Blocked by |
|---|---|---|---|---|---|
| 0 | [`phase-0-foundation/`](phase-0-foundation/) | P0 | Monorepo, CI, Postgres schema baseline incl. partitioning, IAM kernel, audit spine + override/exceptions-ledger entities, effective-dating primitives, **rules engine core** (targeting · resolution · trace · versions · dry run · completeness · template versioning), tags, `Money`/`Hours` types + lint, API conventions, frontend data layer, screens A-9 A-10 A-11 A-12 A-16 on real data | `INV-5` `INV-10` `INV-15` green; rules engine exercised for real: overlapping targeting across ≥3 scope levels incl. a person rule resolves deterministically, a deliberate tie **halts** naming both rules, completeness rejects a seeded gap and a seeded ambiguity with the cohort named (`INV-11`), a dry run reports a per-employee money difference, a template version change leaves an activated snapshot resolving unchanged | — (DD-1 recorded in DECISIONS.md) |
| 1 | [`phase-1-org-identity-access/`](phase-1-org-identity-access/) | P1 | Clients, commercial contracts, sites, dated departments, work packages, titles/grades, price lists, lookups, persons, employment contracts, ID mapping, merge, financial account view, field onboarding, mobilization, external-user lifecycle, users/roles/scopes/field-visibility UI; screens A-1…A-6, A-13, A-18 (invitations), E-1…E-8 | Case group **A** green; `INV-8` green (`INV-17` deferred to phase 5, see matrix); a person with 2 concurrent contracts is representable and queryable; **the authorisation-matrix suite is green** | 0 |
| 2 | [`phase-2-rostering/`](phase-2-rostering/) | P2 | Shift types, cycle generator with handover splits, pattern registry, dated **open-ended, department-level** assignment segments, `transition_day_override`, flips with transition rules + **cut-over preview**, المطلوب **and** `roster_hours` projections, holidays, **special periods as dated windows**, client roster declaration; screens A-8, R-1…R-11 | Group **B** green; Phosphate 403-day plan regenerates A1 = 168/174/186/192/198/204 **exactly**; 58/58 boundary Sundays; `INV-2` `INV-3` `INV-22` green; a single-employee mid-month flip end to end (G4) with the transition day's outgoing hours in المطلوب | 1 |
| 3 | [`phase-3-attendance/`](phase-3-attendance/) | P3 | BioTime importer, FILO importer + night re-pairing + its verification unit, cleaning engine, review queues («إجراءات تحت التحقق») with SLA/escalation schema, suggested fill, **manual from-to entry** incl. the T-1 grid, source flags, adjustments/overrides, attribution chain, overtime authorisation (per-department toggle, document required), geographic implausibility, offline PWA + T-10/T-11, **roster-vs-actual screen (new, T-14)**; screens A-15, A-17, A-20, T-1…T-13 | Group **C** green; pairing ≥99 % against `Transaction_July`; `INV-7` `INV-18` `INV-21` green; a week of offline capture incl. a stale-reference day syncs losslessly; **T-1 performance budget met at 456 × 31** | 2 |
| 4 | [`phase-4-classification/`](phase-4-classification/) | P4 | `BR-1` engine, per-contract **and** per-person-day layers, continuity as a DB `CHECK`, midnight/PH split with `bucket_source` + mandatory choice, multiplier matrix incl. `rest_day_multiplier`, authorised/unauthorised OT split, `BR-20` declared standard day, **classification-source abstraction** (`roster_comparison` implemented); no new screens (feeds T-7 kinds and P-4's trace) | Group **D** green; `INV-1` green; عتويل's 496 h → 0 contract-OT **and** the correct person-day statutory overtime; a PH-crossing night reproduces both `bucket_source` computations and records the choice | 3 |
| 5 | [`phase-5-payroll/`](phase-5-payroll/) | P5 | All six pay-model templates, `BR-6a` rest entitlement (employment scoping, gap floor, weighted proration), holiday allowance template, leave engine with conditional tiers, allowances, advances + recovery, SS + allocation, tax (brackets as parameters), EOS, settlements entity, `internal_transfer`, channels/statuses/suspense, versions + diff + close, **override → payroll write path with the immutable exceptions ledger**; screens A-7, E-10, P-1…P-13 | Groups **E F G H I J** green; `INV-4` `INV-6` `INV-11`…`INV-14` `INV-16` `INV-17` `INV-20` green; **§8.2 corpus parallel-run gate passes on all 12 units with an empty bucket (d)** (10 are payroll units; the AMCO and transaction-fingerprint units are hours-only and pass vacuously — say so in the acceptance report); payroll-run budget met | 4; DD-4…7, 9, 14, 15 (defaults shipped — DECISIONS.md) |
| 6 | [`phase-6-workflow-portals/`](phase-6-workflow-portals/) | P6 | Approval chains with SLA + escalation, bulk approve-except-flagged, client portal, **employee portal as responsive screens of the same app**, delegation + external-user lifecycle completion, notification centre, two-step close, queue-SLA UI; screens A-14, A-19, A-18 (delegations), C-1, C-2, S-1, N-1 | Group **M** green; rejection steps exactly one station; payroll proceeds with client approval outstanding; 14,136 person-days approved in one reasoned batch with per-day audit; authorisation matrix green at portal scope | 4 (parallel with 5) |
| 7 | [`phase-7-billing/`](phase-7-billing/) | P7 | Dual pricing, invoice aggregation + templates, non-labor catalog, billable flag + cost transfer, package/PO dimension, **checkout-time and calendar classification sources** (AMCO absorbed — no client-named screens), credit notes / invoice revision, **quotations (new)**, profitability incl. special-period gap, roster variance and **coverage-commitment gap (new)**; screens B-1…B-6 (B-5 made generic) | Group **K** green; one attendance record priced twice with **zero** double entry; a corrected day after issuance produces a credit note or a next-period adjustment, `INV-19` green; profitability < 60 s on the seeded dataset | 5 · ⚠ this area is **not yet client-reviewed** |
| 8 | [`phase-8-reporting-migration/`](phase-8-reporting-migration/) | P8 | Report generator + semantic layer, fixed reports, plan-level opening balances + reconciliation, hire-date capture, override migration, PDF/Excel bidi suite, exceptions-ledger report, audit explorer; screens E-9, RP-1…RP-4 | Reconciliation report matches customer control totals; EOS returns a figure a hand calculation confirms; bidi suite green on PDF and Excel | 7 · ⚠ new report templates from the customer |

**Not build sessions** (PRD §9, human/operational): P8b hardening, P9 pilot + parallel run + cutover, P10 hypercare. **Out of scope entirely**: the Golden Triangle logistics module (third meeting §6) — a separate module under a separate contract; nothing in these phases may preclude it, nothing builds it.

## Order and parallelism

```
0 → 1 → 2 → 3 → 4 → 5 → 7 → 8
                    └→ 6 (after 4; may run in parallel with 5)
```

Within a phase, `tasks.md` groups tasks into **waves**. Wave 0 is always the orchestrator alone (contracts, schema, failing tests). Later waves fan out to implementers. A phase is never split across sessions by choice; if a session ends early, `STATUS.md` records the last green task and the next session resumes from it.

## Allocation matrix

The PRD is the source; this matrix only says **which phase owns what** so two sessions never build the same thing. Line numbers refer to `docs/PRD.md` at commit `2894954` (v1.1); re-grep the heading if the file has moved.

### Tables (PRD §3.2, lines 295–920)

| Phase | Tables created (behaviour may come later, noted in brackets) |
|---|---|
| 0 | `legal_entity` (one row; the reserved «الشركة» dimension — third meeting §2.4) · `rule_set` `rule` `rule_template` `tag` `resolution_trace` `override` `exception_ledger_entry` (third meeting §5.2: override = *action*, ledger entry = *immutable record*) `reason_code` `audit_event` (partitioned) · `user_account` `role` `permission` `role_permission` `user_role` `data_scope` `field_visibility` · `idempotency_key` · `site_profile` (a named, cloneable `rule_set`) |
| 1 | `client` `commercial_contract` `site` `department` `work_package` `price_list` `price_list_item` · `person` `person_identifier` `employment_contract` `job_title` `grade` `person_merge` · `bank` and the other A-6 lookups (`nationality`, `contract_type`, `allowance_type`, `settlement_category`, `non_labor_kind`) · `delegation` (table only; behaviour in 6) `external_user_link` · **reserve** `commercial_contract.quotation_id NULL` for phase 7 |
| 2 | `shift_type` `cycle_definition` `roster_pattern` `pattern_day` `pattern_assignment` (`valid_to NULL` = open-ended; `department_id` on the segment) `transition_day_override` `flip_event` `special_period_adjustment` (the PRD's `special_month_adjustment`, re-keyed to a dated window per third meeting §3.2) `holiday_calendar` `holiday` `client_holiday_recognition` `client_roster_declaration` · projections `required_hours` and `roster_hours` (**no table, no write path**) |
| 3 | `import_batch` `punch_event` (partitioned) `punch_pair` `attendance_record` (+ `manual_in_at` / `manual_out_at` for from-to manual entry, third meeting §2.1) `overtime_authorization` `attendance_adjustment` `review_queue_item` (with `due_at` / escalation columns; SLA values resolved by the `queue_sla` rule kind, UI in 6) · `device` (A-15) `travel_time_matrix` (A-20) · `sync_outbox_receipt` (offline replay) |
| 4 | `day_classification` `person_day_classification` |
| 5 | `pay_cycle` `accounting_period` `payroll_run` `payslip` `payslip_line` `rest_entitlement` `leave_type` `leave_tier` `leave_accrual_window` `leave_balance` `leave_request` `advance` `advance_installment` `advance_recovery` `ss_assessment` `person_month_deduction` (INV-20) `settlement` `payment_instruction` `internal_transfer` `suspense_balance` `income_tax_bracket` (parameters, DD-5) `eos_accrual` |
| 6 | `approval_chain` `approval_station` `approval_action` `approval_batch` `notification` |
| 7 | `billing_line` `non_labor_item` `invoice` `invoice_line` `credit_note` `credit_note_line` `profitability_snapshot` `quotation` `quotation_line` (third meeting §4.4) `coverage_commitment_snapshot` (third meeting §4.5) |
| 8 | `opening_balance_plan` `opening_balance_installment` `migration_control_total` `report_template` `report_run` `semantic_field` |

### Tables the phase specs add beyond PRD §3.2 (each marked `PLAN:` in its `spec.md` §1, with the reason)

| Phase | Additions |
|---|---|
| 0 | `idempotency_key` `session` `stored_object` `tag_membership` (dated) `site_profile` `completeness_report` `dry_run_report` `exception_ledger_entry` |
| 1 | `person_disbursement_profile` (FR-EMP-9, dated) `person_document` `onboarding_draft` `mobilization_batch` `mobilization_row` `merge_candidate` `unresolved_badge_sighting` (written by phase 3) `job_title_grade_rate` (prefill defaults only — a gate test forbids any money-path read) · the A-6 lookups `nationality` `contract_type` `allowance_type` `settlement_category` `non_labor_kind` `bank` · columns `commercial_contract.quotation_id` `correction_policy` `external_reverify_days` |
| 2 | `rostering_projection` (the refresh-only store behind `GET /required-hours` and `/roster-hours`; no write path, refreshed inside the payroll transaction — the three INV-2 mechanisms still apply) · columns `transition_day_override.outgoing_seconds` / `incoming_seconds`, `flip_event.cutover_moment` / `preview_report` · interfaces `AbsenceSource`, `ApprovalReopenSource` filled by phases 3/5/6 |
| 3 | `cleaning_action` `daily_sheet` `device` `device_pull` `device_alert` `device_alert_rule` `travel_time_matrix` `sync_outbox_receipt` `sync_reference_slice` · three queue kinds `sync_conflict` `ambiguous_badge` `stale_reference_disagreement` · `overtime_authorization.department_id` / `consumed_seconds` · a new verification unit `verification-scripts/08-filo/` for the FILO night re-pairing (PRD §8.2 caveat) |
| 4 | `classification_run` `midnight_ph_decision` · columns `day_classification.classification_source` `standard_day_applied` `qualifies_as_worked_day` `resolved_multipliers` `input_hash`, `person_day_classification.concurrency_check_kind` (bucket columns are `*_seconds`, CONVENTIONS §3) |
| 5 | `person_month_deduction` (INV-20) `income_tax_bracket` `taxable_base_definition` `eos_accrual` `payment_file` `payroll_input_snapshot` `payroll_setting` (`ot_authorization_gate_from`, PD-13) `pay_cycle_participation` (`routing` for «على راتبه») `advance_request_window` `ss_wage_bound` · column `payslip_line.exact_amount` (PD-20) |
| 6 | `notification` (partitioned) `client_approval` (the parallel client gate, PD-18) `close_policy` `station_view_receipt` `invitation_token` · roles `external_client_admin` `employee_self_service` |
| 7 | `billing_classification` (billing reads the client's classification source output, never `day_classification` directly; carries the continuity CHECK) `billing_run` `billing_correction` `invoice_template` `non_labor_usage` `quotation` `quotation_line` `coverage_commitment_snapshot` · column `price_list_item.person_id` · `invoice_line.service_ref` reserved so a later logistics module is not precluded |
| 8 | `opening_balance_batch` `opening_balance_plan` `opening_balance_installment` `migration_control_total` `semantic_field` `report_template` `client_template_binding` `report_run` `report_run_row` `report_schedule` · columns `person.ss_enrolled_on` `override.source_ref` |

### Invariants (PRD §3.3, lines 920–955) → the phase whose gate asserts them

| Phase | Invariants |
|---|---|
| 0 | INV-5 (no floats near money/hours), INV-10 (no hard delete), INV-15 (activated rule set immutable), INV-11 exercised through the completeness check |
| 1 | INV-8 (no name joins; no free-text verdicts) · authorisation matrix (§8.5) · **INV-17 is gated by the PRD in P1 but `advance` is created in phase 5 — this plan asserts it in phase 5 and phase 1 records the deviation** |
| 2 | INV-2, INV-3, INV-22 |
| 3 | INV-7, INV-18, INV-21 · INV-9 asserted on the T-1 totals |
| 4 | INV-1 |
| 5 | INV-4, INV-6, INV-11, INV-12, INV-13, INV-14, INV-16, INV-17, INV-20 |
| 6 | INV-14 re-asserted at portal scope; Group M |
| 7 | INV-19 |
| 8 | INV-9 re-asserted on every report total |

### Case bank (requirements.md §10, lines 458–622; PRD §8.3)

| Phase | Groups |
|---|---|
| 1 | **A** A1–A10 |
| 2 | **B** B1–B9 |
| 3 | **C** C1–C10 · **L** as negative import validators (L1–L10, the ones about headers, filtered totals, dates, units) |
| 4 | **D** D1–D7 |
| 5 | **E** E1–E12 · **F** F1–F6 · **G** G1–G8 · **H** H1–H7 · **I** I1–I7 · **J** J1–J6 |
| 6 | **M** (authored, not corpus-derived — say so in the acceptance report) |
| 7 | **K** K1–K6 |
| 8 | **L** as migration validators |

### Screens (`docs/screens.md` build order)

| Phase | Screens wired to real data |
|---|---|
| 0 | shell auth + navigation on real permissions · A-9 A-10 A-11 A-12 A-16 |
| 1 | A-1 A-2 A-3 A-4 A-5 A-6 A-13 A-18 (invitations/re-verification half) · E-1…E-8 |
| 2 | A-8 · R-1…R-11 |
| 3 | A-15 A-17 A-20 · T-1…T-13 · **T-14 roster-vs-actual (new, third meeting §4.1)** |
| 4 | none new; T-7 gains the classification queue kinds, P-4's trace endpoint exists |
| 5 | A-7 · E-10 · P-1…P-13 |
| 6 | A-14 A-19 A-18 (delegations half) · C-1 C-2 S-1 N-1 |
| 7 | B-1…B-6 (B-5 renamed to a generic "billing sheet by classification source") · **quotations screen (new, third meeting §4.4)** · coverage-commitment report (third meeting §4.5) |
| 8 | E-9 · RP-1…RP-4 |

### Rule kinds and templates (PRD §4.3, lines 1027–1075) → phase that implements the `implementation_key`

Phase 0 registers **every** kind's `parameter_schema` and ships the four site profiles with values for all kinds (parameters are data). Implementations arrive by phase:

| Phase | Kinds implemented |
|---|---|
| 0 | engine + `pay_model.monthly` (needed for the dry-run gate golden case, §4.5) |
| 2 | `transition_day` |
| 3 | `rounding` `grace_policy` `ot_authorization` (incl. per-department enablement, third meeting §1.2) `queue_sla` (defaults) |
| 4 | `ph_multiplier` `rest_day_multiplier` `midnight_ph` `ot_rule` (bucket side) `qualifying_day` |
| 5 | `pay_model.*` (shifts, daily_wage × six variants, lump_sum, all_or_prorate, flat_cycle) `rest_proration` `holiday_allowance` `allowance_proration` `ss_policy` `ss_allocation` `leave_policy` `fingerprint_exempt_policy` `income_tax` `eos` |
| 6 | `queue_sla` (UI, escalation) |
| 7 | `billing_recognition` `billing_ot` `correction_policy` · classification sources `checkout_threshold` and `calendar` (third meeting §2.2) |

### Third-meeting outcomes (1 Sep 2026) → phase

| Item | Phase |
|---|---|
| §1.1 hosting closed: one Hostinger VPS (16 GB, 320 GB HDD, Germany), app + DB on one box | 0 (capacity note, backups off-box, attachments on a separate volume, partitioning at creation) |
| §1.2 OT authorisation: document required; unauthorised blocks close; per-department toggle; recognition eligibility per employee and department | 3 (authorisation + toggle), 5 (close blocking) |
| §1.3 queue SLAs and escalation | 3 (schema), 6 (UI) |
| §2.1 manual entry is **from-to**, same grid as T-1, name search, keyboard, paste, virtualization | 3 |
| §2.2 no client-named screens; classification source is a profile parameter | 4 (abstraction), 7 (checkout/calendar sources, generic B-5) |
| §2.3 employee portal = responsive screens of the same app | 6 |
| §2.4 companies deferred; reserve the dimension | 0 (`legal_entity` on every scoped table) |
| §3.1 department-level, open-ended assignment | 2 |
| §3.2 special treatment is a dated window, المطلوب derived day by day | 2 |
| §3 terminology: review queues are «إجراءات تحت التحقق» in the UI | 3 |
| §4.1 roster-vs-actual screen (department and employee levels) | 3 (T-14) |
| §4.2 person include/exclude in the rule editor | 0 |
| §4.3 fix links from the completeness report | 0 |
| §4.4 quotations → contract → billing rate chain | 7 (entity + screen); 1 reserves the FK |
| §4.5 coverage commitment report + profitability gap | 7 (data from phase 2's `client_roster_declaration`) |
| §4.6 non-labor catalog on the invoice | 7 |
| §5.1 authorisation gate applies from go-live; parallel-run months evaluated with the gate off | 3 (config `ot_authorization_gate_from`), 5 (gate honours it) |
| §5.2 override is an action, the exceptions ledger is immutable | 0 (entities), 5 (payroll write path, permission-gated), 8 (RP-3) |
| §5.3 completeness check sees every targeting attribute incl. person scope | 0 |
| §5.4 tags live on the **contract**; attendance type is a mandatory contract field, never a tag | 0 (`tag.applies_to`), 1 (`employment_contract.tags`) |
| §5.5 server capacity: written estimate, storage split, off-box backup with a tested restore | 0 |
| §5.6 flip cut-over point shown before confirm; س6 still open | 2 |
| §6 Golden Triangle logistics | out of scope |
| §7 contracts, quotations, invoicing, profitability not yet client-reviewed | 7 (flagged) |

## Reading order for a new orchestrator

1. This file, then `ORCHESTRATION.md`, `CONVENTIONS.md`, `DECISIONS.md`, `STATUS.md`.
2. The phase folder: `README.md` → `spec.md` → `tasks.md` → `gate.md` → `references.md`.
3. Only then the PRD sections the phase's `references.md` points at. Do not re-read the whole PRD; it is 2,776 lines and the phase folder already extracted what matters.
