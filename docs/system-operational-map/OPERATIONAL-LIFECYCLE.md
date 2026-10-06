# OPERATIONAL-LIFECYCLE — the phases of Tajwal operation

Commit `cc909cb0`, 28 Sep 2026. Lifecycle and dependencies **only** — what happens, screens, entities produced, dependencies in each direction, and recurrence. No tutorial, no recommended journey, no fixes. Citations are `path:line` as recorded by the lanes; code wins over docs.

**Recurrence vocabulary:** once (system-level, once per deployment) · per client · per site/period · per worker · daily · per month · ad hoc.

---

## Phase 1 — Initial system setup

- **What happens:** the tenant is made usable. A default `legal_entity` (`default_legal_entity_id()`, `0101_org.sql:33`) anchors everything. The 12 seeded roles and 250 permission codes are seeded from the authz matrix (`matrix.ts:63-76`; `access-control.ts:44-54`). A first active system rule set is installed (seeded), and the baseline catalogues and governance are configured: approval chains/stations, queue SLAs, close policy, site profiles, field visibility.
- **Screens:** A-9/A-10/A-11/A-12 (rule engine), A-5/A-6/A-7/A-8/A-16/A-21 (reference data), A-13/A-14/A-18/A-19 (access & governance). No client is required for any of these.
- **Entities produced:** `rule_set` (kind `system`, status `active`), `rule`/`rule_template`, `site_profile`; `job_title`/`grade`/`job_title_grade_rate`, the nine lookup tables, `leave_type`/`leave_tier`/`leave_accrual_window`, `holiday_calendar`, `tag`, `reason_code`; `user_account`/`role`/`permission`/`user_role`/`data_scope`/`field_visibility`; `approval_chain`/`approval_station`; `close_policy`; `queue_sla` rules.
- **Depends on:** nothing but a deployed schema and the default legal entity.
- **What depends on it:** **everything.** Roster, attendance, classification, payroll and billing all read these catalogues and the active rule set (WF-02, WF-03; L1 §4.1-4.2).
- **Recurrence:** once at deployment, then continuously amended per change (rule sets are versioned, not edited).

---

## Phase 2 — Client onboarding

- **What happens:** a client relationship is registered and its commercial scaffolding built: the effective-dated commercial-contract chain (with price-list pointer and billing parameters), its sites, its dated departments, its price lists, its work packages, and the client-side holiday-recognition and (later) client-roster-declaration keys hang off the contract.
- **Screens:** **A-1** (client + first contract) → **A-2** (sites, departments; optionally apply a site profile **A-11**) → **A-4** (price list) → **A-3** (work packages/POs). **A-14** can enable the client-approval gate per client/department.
- **Entities produced:** `client`; `commercial_contract` (+ successors); `site`; `department` (dated); `price_list`/`price_list_item`; `work_package`; later `client_holiday_recognition`, `client_roster_declaration`.
- **Depends on:** Phase 1 (legal entity, job titles/grades for price cells, lookups, rule sets for the profile apply).
- **What depends on it:** workforce contracts (site required), rostering keys (site+department), attendance keys (site via device, department), classification roster comparison, payroll (contract-period population), billing (`price_list_item`), holiday recognition. Site and contract are the mandatory root of the whole operations chain (DEPENDENCIES §2).
- **Recurrence:** per client; the contract chain grows by dated successors; departments open/close over time.

---

## Phase 3 — Workforce onboarding

- **What happens:** people and their employment contracts enter the system. A person can exist at the entity/API level without a site, but every field path that creates one requires a site (DEPENDENCIES §1 Q1). Contracts require a person (not draft), a site and a job title.
- **Screens:** **E-7** (field onboarding: capture → draft → documents → OCR → HR approve/reject) or **E-8** (bulk mobilization: preview → commit) → **E-3** (contract create/amend/close/set-primary/allowances) → **E-1**/**E-2** (register/file). **E-4** maps device badges; **E-5** resolves duplicates; **E-2** records the disbursement profile, SS wage/enrolment and documents; **E-10** handles exits.
- **Entities produced:** `person` (draft → probation), `internal_reference` identifier, `person_document`, `person_disbursement_profile`, `employment_contract`, `contract_allowance`, `person_identifier`; `eos_accrual` on exit.
- **Depends on:** Phase 2 (site); job titles (A-5); lookups (A-6); reason codes for contract close (A-21).
- **What depends on it:** roster assignment (`pattern_assignment` requires an employment contract), attendance attribution (contract on the entry day), payroll population, billing.
- **Recurrence:** per worker; bulk surges are ad hoc; contract changes are dated and on demand.

---

## Phase 4 — Roster setup

- **What happens:** the site's working time is modelled and permanent workers are assigned to it. A shift is a window + handover moment; a cycle is a length + anchor + ordered shift segments; a generated pattern is the cycle expanded over a period; an assignment is a dated segment on one employment contract.
- **Screens:** **R-1** shift types → **R-2** cycles (`توليد`) → **R-3** patterns (inspect/mark duplicates) → (**R-4** yearly plan → monthly slices) → **R-5** assignment timeline. **R-8** declares special windows; **R-6** re-patterns forward; **R-9** imports the client plan; **R-11** holds flip audit rows.
- **Entities produced:** `shift_type`, `cycle_definition`, `roster_pattern`/`pattern_day` (generated or authored, including the continuous cycle pattern PD-580), `pattern_assignment`, `special_period_adjustment`, `flip_event`, `transition_day_override`, `client_roster_declaration`; derived `rostering_projection` caches.
- **Depends on:** Phase 2 (site, department) and Phase 3 (employment contract; person+site+job title; department matches). A generated pattern needs a cycle with shift segments.
- **What depends on it:** R-7 المطلوب (derived), attendance suggestions and classification's `roster_comparison` field, T-13/T-14 comparisons, R-10 variance, payroll (roster-driven components), billing faces.
- **Recurrence:** per site/period; assignments are dated and split/closed as the roster changes; flips are ad hoc forward-only.

---

## Phase 5 — Daily attendance operations

- **What happens:** attendance is captured or imported, and the raw punches are cleaned, paired, attributed to a contract and turned into `attendance_record` rows with payable seconds; daily sheets are signed and printed.
- **Screens:** **T-5** (fingerprint import: preview → confirm → cleaning report) or **T-1**/**T-2**/**T-3**/**T-10** (manual/offline capture) → **T-6** (punch repair/pairing) → **T-2** sign-off → **T-9** (printed signed sheet). **T-11** syncs offline outboxes; **T-15** manages templates.
- **Entities produced:** `import_batch`, `punch_event`, `punch_pair`, `attendance_record`, `attendance_adjustment`, `daily_sheet`, `sync_outbox_receipt`; `classification_request` enqueued.
- **Depends on:** Phase 1 (import templates, reason codes), Phase 2 (site/department, device), Phase 3 (badge→person identifier, active contract), Phase 4 (assigned pattern for suggestions/comparison).
- **What depends on it:** classification (input records), review queue (detectors), payroll (payable seconds), billing, signed sheet.
- **Recurrence:** daily; imports can be several per day; offline capture is replayed when connectivity returns.

---

## Phase 6 — Exception handling

- **What happens:** detectors raise queue items (unpaired/orphan punches, >20 h, ambiguous attribution, unknown badge, cross-sheet duplicates, unauthorised overtime, geographic implausibility, midnight/PH choice, sync conflict, roster mismatch, and the live classification-coverage gap). Each is assigned/deferred/escalated/resolved on its own screen.
- **Screens:** **T-7** (review queue) → the fixing screen: **T-6** (pairing), **T-1/T-2/T-8** (manual/adjust), **E-4** (badge mapping), **A-17** (retroactive OT authorisation), **P-4** (`negative_net` → payslip), **T-11** (sync-conflict decision). **T-13** raises via «فتح في الطابور».
- **Entities produced:** `review_queue_item` + its resolution; `attendance_adjustment`; `overtime_authorization`; `midnight_ph_decision`; `sync_outbox_receipt` conflict resolution.
- **Depends on:** Phase 1 (`queue_sla` rules, reason codes), Phase 5 (the underlying data to fix), Phase 3/4 (contracts/patterns for attribution).
- **What depends on it:** the close gate (P-11) consumes open `blocks_close` items and the live classification-coverage gap; payroll is blocked by halts; billing by held/no-rate lines.
- **Recurrence:** ad hoc, whenever a detector fires; close-blocking kinds persist until resolved.

---

## Phase 7 — Month-end review

- **What happens:** the department × month is inspected before payroll: the closing matrix shows open periods and blocking counts by kind/owner; attendance coverage and classification are checked; holidays for the month are confirmed and recognised; the queue's close-blocking kinds are cleared.
- **Screens:** **P-1** (cycle dashboard: open + blockers + overdue), **T-7** (close-blocking kinds), **T-1**/**T-4** (coverage callout, classification totals), **A-8** (holiday recognition), **R-7** (المطلوب for the month).
- **Entities produced:** resolved `review_queue_item`s; classification coverage (`classification_run`/`classification_request`); confirmed `holiday` rows and `client_holiday_recognition`; refreshed `rostering_projection`.
- **Depends on:** Phase 5 and Phase 6 complete enough for the month.
- **What depends on it:** Phase 8 payroll (its classification gate and its holiday inputs), Phase 11 billing (its classification gate).
- **Recurrence:** per month, immediately before payroll.

---

## Phase 8 — Payroll

- **What happens:** a payroll run is computed for a department × month (or a free-date cycle) in version kinds (audit → post_audit → payment); payslips are reviewed and overridden under SoD; settlement components are added; a settlement is assembled and a single payment instruction minted; the payment file is generated and disbursed.
- **Screens:** **P-1** → **P-2** (run, resolve halts, overrides, negative-net decisions) → **P-3** (version diff) → **P-4** (payslip review/overrides) → **P-7** (settlement components/فروقات) → **P-12** (assemble + settle) → **P-10** (disbursement). **P-5**/**P-6**/**P-8**/**P-9**/**P-13** feed inputs and corrections.
- **Entities produced:** `accounting_period` (created open on first run, PD-400), `payroll_run`, `payslip`/`payslip_line`, `override`/`exception_ledger_entry`, `payroll_negative_net_*`, `settlement`, `payment_instruction`, `suspense_balance`, `payment_file`.
- **Depends on:** an open/reopened period; an active system rule set; complete classification coverage (or the guarded override); the month's person/contract/attendance/roster/rule population; a completed preceding version for post-audit/payment (DEPENDENCIES §1 Q5).
- **What depends on it:** Phase 9 closing (needs a completed payment run); Phase 11 billing (payroll-derived billing components read completed/frozen runs); Phase 10 corrections.
- **Recurrence:** per month (or per free-date cycle); version kinds are sequential within the month; a failed/halted run is re-run as a new row (`resumed_from_run_id`, PD-374).

---

## Phase 9 — Closing

- **What happens:** P-2 freezes the final payment version while the month remains open; P-12 settles it; P-10 prepares current payment files; then P-11 proposes and approves with different actors, snapshots the same frozen run (`snapshot_run_id`), and sets `accounting_period.status='closed'`. P-11 does not freeze a second time. A proposed month can be withdrawn before approval.
- **Screens:** **P-11** («اقتراح الإقفال» → optional «سحب الاقتراح» → «اعتماد الإقفال»).
- **Entities produced:** `accounting_period.status='closed'`, `snapshot_run_id`, `approval_action(subject_kind='accounting_period')`, audit events, `close_state_change` notifications.
- **Depends on:** no close blockers; the latest payment run frozen; every positive slip settled; current payment files for positive instructions; the close-policy role (or matrix fallback); complete classification coverage.
- **What depends on it:** the entire post-close lock surface (Phase 10): payroll runs, attendance grid edits, queue resolves, contract amend/close into the month, import reruns, OT authorisation, settlement-component writes, holiday blocks on paid months, filed disbursement instructions (L4 §1.4 Q2).
- **Recurrence:** per month.

---

## Phase 10 — Post-close

- **What happens:** a closed month is immutable except through sanctioned paths: later-period فروقات (settlement components) on P-7, or «إعادة الفتح» on P-11 with a reason code (which increments `reopened_count`, supersedes the month's settlements and writes a `phase_7_correction_event`); on the billing side, B-6 credit notes or next-period adjustments, and B-2 supersede. Advance recovery/write-off is not period-keyed. Internal transfers apply is refused under a frozen run.
- **Screens:** **P-7** (settlement components into a later period), **P-11** («إعادة الفتح»), **B-6** (credit notes/next-period adjustment), **B-2** (supersede). **P-6** advance recovery/write-off remains available.
- **Entities produced:** later-period `settlement_component` rows; a reopen event and superseded settlements; `phase_7_correction_event`; billing `credit_note`/correction rows.
- **Depends on:** Phase 9 (a closed month) and a reason.
- **What depends on it:** corrected later payslips (P-4) and invoices (B-2), and the profitability snapshots that read them.
- **Recurrence:** per month, on demand; "After a month closes the path is فروقات, never an edit" (`closed-month-controls.spec.ts:16-17`).

---

## Phase 11 — Billing

- **What happens:** classified attendance is priced at sale rates into `billing_line` rows; invoices are built and issued; non-labor usage is recorded; profitability is computed; post-issue corrections run through B-6.
- **Screens:** **B-1** run/set-billable → **B-2** preview/create/issue (→ **B-3** non-labor catalog/usage) → **B-5** sheet/source view → **B-4** profitability → **B-6** corrections. **B-7** quotations can write a contract price list that B-2 consumes. **C-1**/**C-2** hold the client-approval gate.
- **Entities produced:** `billing_line`, `invoice`, `credit_note`, `profitability_snapshot`, `coverage_commitment_snapshot`; accepted-quotation price lists.
- **Depends on:** Phase 2 (contract in force, `billing_invoice_basis='computed'`, price list), Phase 5/6 (complete classification coverage — no override, PD-543), Phase 8 (a completed/frozen payroll run for payroll-derived components), and the client-approval gate.
- **What depends on it:** profitability (B-4), the client portal, and post-close billing corrections (Phase 10).
- **Recurrence:** per month (or per billing run scope).

---

## Cross-phase dependency summary

```
Phase 1 setup ─▶ Phase 2 client ─▶ Phase 3 workforce ─▶ Phase 4 roster
                     │                   │                  │
                     └───────────────────┴──────────────────┴──▶ Phase 5 daily attendance
                                                                          │
                                                                          ▼
                                                            Phase 6 exception handling
                                                                          │
                                                                          ▼
                                                             Phase 7 month-end review
                                                                          │
                                                                          ▼
                                                                  Phase 8 payroll ──▶ Phase 11 billing
                                                                          │                   ▲
                                                                          ▼                   │
                                                                  Phase 9 closing ────────────┘ (billing may proceed after close)
                                                                          │
                                                                          ▼
                                                                  Phase 10 post-close ──▶ corrected payslips / invoices
```

Every phase depends on Phase 1. Billing (Phase 11) reads Phase 8; payroll (Phase 8) reads Phases 3-6; the close (Phase 9) is the boundary between the mutable month and the sanctioned correction paths (Phase 10).
