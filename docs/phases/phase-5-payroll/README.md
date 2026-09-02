# Phase 5 — Payroll engine

## 1. Objective

At the end of this phase the system pays people, and it has been proven against the customer's own files. The six pay-model templates, the derived rest entitlement (`BR-6a`), the holiday allowance, the leave engine, allowances, advances with recovery, social security with cross-statement aggregation and one-slip allocation, income tax as parameters, end-of-service from `hire_date`, settlements that truncate once, `internal_transfer` moves, channels and statuses that actually hold money, three saved versions with a diff, and the department × month close all exist and run as pg-boss jobs behind P-1…P-13. The override → payroll write path lands here with the immutable exceptions ledger behind it. The phase is not done when the tests are green; it is done when **§8.2's corpus parallel-run gate passes on all 12 units with an empty bucket (d)** — every cell of every customer payroll file reproduced, and every difference explained by the override ledger, an expected delta, or a documented configuration choice.

## 2. PRD mapping

PRD phase **P5** (`docs/PRD.md` §9, lines 2452–2528). Modules (§2.3): `payroll` and `disbursement` in full (the *Money* group); the `rules` kernel gains the implementations of every money template (§4.3); `audit` gains the override → `payslip_line` path. `billing` is a sibling reading the same classification and is **phase 7**. `migration` (opening balances) is phase 8, but every table it fills is created here.

## 3. Prerequisites

- **Phase 4 gate green** (re-run it first): `day_classification` with `authorised_overtime_hours`/`unauthorised_overtime_hours`, `midnight_split_source`, `rule_version_id`, `trace_id`; `person_day_classification`; the multiplier kinds (`ph_multiplier`, `rest_day_multiplier`, `ot_rule`, `qualifying_day`) resolving per person. Payroll **reads** classification rollups; it never classifies.
- Phase 2 projections `required_hours` (المطلوب, PH-exclusive) and `roster_hours` (PH-inclusive) as distinct types (`INV-22`); `transition_day_override`; `pattern_day.hours` per date (leave pay reads the day's own roster hours).
- Phase 3 `attendance_record.payable_seconds`, `source_flag`, `review_queue_item` with `due_at`/`blocks_close`, `overtime_authorization`; the `ot_authorization` kind resolved per department (third meeting §1.2).
- Phase 1 `person` (`hire_date NOT NULL`, `ss_registered_wage`, `ss_enrolled`, `primary_contract_id`), `employment_contract` (`pay_rate_kind`, `pay_rate`, `attendance_type`, `overtime_eligible`, `pay_model_override_id`), `work_package`, the A-6 lookups `bank`, `settlement_category` («فئات المخالصة»), `allowance_type`.
- Phase 0 `Money`/`Hours`/`truncate` (the **two** call sites open here), the rules engine with `DryRunEvaluator` (replaced by the real evaluator in this phase), `override` + `exception_ledger_entry`, `resolution_trace`, `reason_code`.
- **Decisions consumed** (`DECISIONS.md`; build with the shipped default, tag `unconfirmed` in the seed, never block): DD-3 `qualifying_day = any_basic_hours` · DD-4 allowances **do not** enter the OT base (`ot_base_includes_allowances = false`, `unconfirmed`) · DD-5 income-tax brackets as parameters, Jordan 2026 statutory seed `unconfirmed`, **empty bracket set halts the tax line into a queue** · DD-6 EOS = service years × last basic wage, one month per year, SSC-enrolled accrue pre-enrolment service only, both `unconfirmed` · DD-7 `ss_policy.by_employment_type` statutory · DD-9 effective day at the **old** rate · DD-10 no cash rounding (TRUNC only), allowance cap 100 % with reasoned override above · DD-14 allowance denominator = pattern days, numerator = worked days, 2 dp, `unconfirmed`, the corpus-cell test `144` is `xfail` until confirmed · DD-15 `leave_accrual_window = per_contract_year` · DD-16 `rounding.applied_at = per_day` (phase 3; consumed here) · DD-17 `midnight_ph.bucket_source = overtime_first` (phase 4; consumed here). Plan decisions PD-8 (override/ledger split), PD-13 (`ot_authorization_gate_from`), PD-14 (`INV-17` asserted here).
- **Customer deliverables**: income-tax brackets (DD-5) — absent: the template ships with the statutory seed and the halt-into-queue path, the gate does not need them because no corpus file carries tax; June 2026 files and the regular Attarat/Phosphate months 5–6 — absent: they would *strengthen* §8.2, they are not required by it; May shutdown rate memos for 118 workers — absent: those rates enter as **flagged overrides**, bucket (a).
- **Environment**: a Python venv with `openpyxl`, `xlrd`, `pandas` for the corpus extractor (no system Python here has them — memory `verification-scripts-need-venv`); the verification scripts under `verification-scripts/05/*` and `07/*`; the 13 customer files in `docs/files-sent-from-them/`. Mutating a workbook for a sabotage-style check is XML surgery on the package, never an `openpyxl` save (memory `sabotage-test-needs-xml-surgery`).

## 4. Scope

**In**

- Every table of PRD §3.2.6 plus `person_month_deduction` (`INV-20`), `income_tax_bracket`, `eos_accrual`, `payment_file`, `pay_cycle_participation`, `payroll_input_snapshot`, `payroll_setting` (`ot_authorization_gate_from`), partitioning of `payslip_line`/`resolution_trace` growth per §7.4.
- The payroll run as a re-entrant pg-boss job: rule snapshot + input snapshot, halts with reasons, a new `payroll_run` row per attempt (runbook 1), SSE progress, budgets of §7.1.
- Templates: `pay_model.shifts`, `pay_model.daily_wage` (all six observed variants through `day_divisor × rate_source × ot_rule`), `pay_model.lump_sum`, `pay_model.all_or_prorate`, `pay_model.flat_cycle`; `rest_proration` (weekly weighted / monthly / none, `min_qualifying_days`, `nominal_day_hours`); `holiday_allowance` (`roster_hours_of_day` / `fixed_hours_per_day` / `none`, `denial_cutoff`, `requires_continuity`); `allowance_proration`; `ss_policy`; `ss_allocation`; `leave_policy` (conditional tiers, accrual window); `fingerprint_exempt_policy`; `income_tax`; `eos`. `pay_model.monthly` exists from phase 0 and is re-hosted on the real evaluator here.
- Rest entitlement with `employed_days` scoping, `MAX(0, ·)` gap floor, weighted weekly proration, `roster_exceeds_nominal` and `negative_rest_gap` queue items; holiday allowance from the day's own pattern hours; leave in **days** with pay = that day's roster hours × basic hourly rate × tier %; allowances (DD-14); SS with `COUNT(DISTINCT entry_date)` across every statement before any threshold, one subscription per person, allocation to exactly one slip with a visible reservation, pot validation against effective-dated bounds (3,733 JOD ceiling for 2026), warnings requiring a reason; tax brackets; EOS from `hire_date`; advances, installments, `BR-12` balance, recovery state machine with second-approver write-off; typed ± فروقات as `settlement_component` lines; mid-cycle rate change at the old rate on the effective day (DD-9); free-date cycles with per-calendar-month halves and one settlement (`BR-19`); `internal_transfer` for «نقل» and «على راتبه»; settlements aggregating halves **and** sibling contracts, `TRUNC(net, 2)` **once**; payment instructions with channel ≠ status, per-channel schemas, «موقف» → suspense (`INV-13`), `held_by ≠ released_by` (`INV-14`), payment files that exclude held amounts by construction, recall (runbook 4); versions `audit → post_audit → payment` with a per-employee per-line diff; close `propose → approve` per department × month with the blocking queue kinds listed by owner, `unauthorised_overtime` and `negative_rest_gap` blocking by default, the authorisation gate honouring `ot_authorization_gate_from` (third meeting §5.1), reopen with reason (runbook 5), wrong-parameter recovery sequence (runbook 3).
- The override → `payslip_line` write path: `override.money_effect` computed and shown before approval, permission-gated (`payroll.override.propose` / `approve` / `apply`, sensitive), blocked after the period's close, trigger to `exception_ledger_entry` (third meeting §5.2).
- Screens A-7, E-10, P-1…P-13 wired; P-4's "Why this number" on every line from `resolution_trace`; the person-level assembly.
- Seeds: leave types with statutory tiers, settlement categories, SS bounds, tax bracket seed, the four profiles' money parameters completed; the **corpus harness** under `api/test/corpus/` with fixtures for all 12 units; case groups E–J; invariants `INV-4/6/11/12/13/14/16/17/20`; the §8.2 gate.

**Out** (owned elsewhere)

- Approval chains, stations, delegations, bulk approve-except-flagged, the two-step close *as a chain with SLAs* → phase 6. This phase ships close as two permissions on two roles (`payroll.period.propose_close` for the payroll accountant, `payroll.period.approve_close` for finance/HR) with `proposed_by ≠ approved_by`; phase 6 replaces the second step with a station.
- Billing lines, sale pricing, profitability, credit notes → phase 7. Payroll never writes `billing_line`.
- E-9 opening balances screen, reconciliation against control totals, override migration → phase 8. The tables (`leave_balance` opening rows, `advance` plans with `advance_installment` posted/unposted, `suspense_balance`) are created here and accept opening rows through the API so phase 8 has something to fill.
- RP-3 exceptions ledger report, RP-4 audit explorer → phase 8. Client-portal visibility of payroll state → phase 6.
- Any classification work: a wrong bucket is a phase-4 defect and is fixed there, with its gate re-run.

## 5. Deliverables (checklist)

PRD §9's P5 row expanded, plus the third-meeting items the README matrix assigns here:

- [ ] All six pay-model templates with their corpus witnesses as golden tests
- [ ] `BR-6a` rest entitlement **with employment scoping, gap floor and weighted proration**; `min_qualifying_days`; `nominal_day_hours`; `roster_exceeds_nominal`
- [ ] Holiday allowance **as a template** (`roster_hours_of_day` default) with `denial_cutoff` and continuity
- [ ] Leave engine **with conditional tiers** and the accrual window; balances in days; cap symmetric; sick does not carry over
- [ ] Allowances (general prorated, personal never, purpose, bonus) — DD-14 `unconfirmed`
- [ ] Advances **+ recovery** (states, aging, re-entry, write-off with second approver → ledger)
- [ ] SS **+ allocation** (`COUNT(DISTINCT)`, `by_employment_type`, one slip, reservation, `person_month_deduction`)
- [ ] Income tax (brackets as parameters; halt when empty) · EOS (from `hire_date`; `unconfirmed`)
- [ ] Settlements **as an entity** (halves + siblings; `net_payable` only here; `TRUNC` once)
- [ ] `internal_transfer` («نقل» / «على راتبه») as moves; `INV-4` detector reads it
- [ ] Channels + statuses + suspense; per-channel schemas; hold/release segregation; payment file excludes held by construction; recall path
- [ ] Versions + diff + close (propose/approve, blocking kinds by owner, reopen with reason, snapshots)
- [ ] Unauthorised OT blocks close; `ot_authorization_gate_from` honoured (third meeting §1.2, §5.1)
- [ ] Override → payslip line write path, permission-gated, closed-period block, ledger trigger (third meeting §5.2)
- [ ] Free-date cycle entity (P-9): start, end mode, population, packages + POs, pay model, advance batch, halves, one settlement; out-of-window attendance alert
- [ ] Runbooks 1, 3, 4, 5 drafted from the code (`docs/ops/runbooks/payroll-*.md`)
- [ ] Screens A-7, E-10, P-1…P-13 on real data
- [ ] Corpus harness + fixtures for 12 units; §8.2 gate green; case groups E–J green; invariants green; budgets met

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| A-7 Leave types | Desktop | `leave_type` CRUD with `leave_tier` rows (`condition_kind`, evidence flag), `leave_accrual_window`, cap, documentation, counts-toward-rest-week, direct grant; completeness result for `leave_policy` | `app/src/pages/admin/A07LeaveTypes.tsx` |
| E-10 End of service | Desktop | `eos_accrual` for a person as of a date with the trace (service years from `hire_date`, last wage, template, enrolled share); termination settlement preview | `app/src/pages/employee/E10EndOfService.tsx` |
| P-1 Cycle dashboard | **Dual** | `accounting_period` matrix (department × month) with state, blocking queue counts by kind and owner, target-day alert, days late | `app/src/pages/payroll/P01CycleDashboard.tsx` |
| P-2 Payroll run | Desktop | start a run (version kind), SSE progress, per-employee results, the halted list (negative net at person level, continuity, missing rule, ambiguous rule, tax brackets empty, `roster_exceeds_nominal`) with links to the queue item | `P02PayrollRun.tsx` |
| P-3 Version diff | Desktop | `GET /payroll/runs/{a}/diff/{b}` per employee per line with reasons (rule change, override, settlement, reopened day) | `P03VersionDiff.tsx` |
| P-4 Payslip (السلب) | Desktop | the person-level assembly for a period: sibling slips, which slip carries person-level deductions, every line with its `trace_id`; both SS shares; remaining advances | `P04Payslip.tsx` |
| P-5 Leave | Desktop | requests, approve/reject with document, balance per type in days with cap indicator, tier applied on the request | `P05Leave.tsx` |
| P-6 Advances | Desktop | request window, request, review (amount adjustable), approve, voucher (person key required), installments, ledger reconciliation (vouchers vs withheld, «سلم لم توزع»), recovery stages | `P06Advances.tsx` |
| P-7 Settlements & فروقات | Desktop | typed categories from the A-6 lookup, ± amounts, target period, status; edits `settlement_component` lines only | `P07Settlements.tsx` |
| P-8 SS assessment | Desktop | per person-month: distinct days across statements with the contributing statements, coverage basis, pot vs actual warning, posting slip, override with reason | `P08SocialSecurity.tsx` |
| P-9 Free-date cycle | Desktop | cycle CRUD (start, end mode, population, packages/POs, pay model, advance batch), the per-month halves, the single settlement, out-of-window alerts | `P09FreeDateCycle.tsx` |
| P-10 Disbursement | Desktop | instructions by channel with per-channel required fields validated; held list with suspense balances; hold/release (different actors); payment file generation and export; recall | `P10Disbursement.tsx` |
| P-11 Close | Desktop | propose → approve per department × month; blocking items by kind with owners; snapshot; reopen with reason and top permission | `P11Close.tsx` |
| P-12 Settlement assembly | Desktop | a person's slips (halves + siblings) → one settlement, `TRUNC` once, one instruction; distinct from P-7 | `P12SettlementAssembly.tsx` |
| P-13 Internal transfers | Desktop | «نقل» / «على راتبه» create/apply/void: source, target, hours or amount, decided by, reason; the source shows `transferred` with payable zero | `P13Transfers.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Case groups **E, F, G, H, I, J** green; `INV-4`, `INV-6`, `INV-11`…`INV-14`, `INV-16`, **`INV-20`** green; **§8.2 parallel-run gate passes on all 12 units with an empty bucket (d)**; the payroll-run performance budget met

Plus, per PD-14, `INV-17` green here. Blocked by: P4; **`DD-4`…`DD-7`, `DD-9`, `DD-14`, `DD-15` answered *before* the phase opens, not during it** — this plan opens the phase on their shipped defaults and tags them; see §3. Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff

- **Phase 6** inherits `accounting_period.propose_close/approve_close` (to become stations), the blocking-kind list and its owners, `payment_instruction` statuses for the employee portal's slip view, `notification` triggers for halts and escalations.
- **Phase 7** inherits `day_classification` untouched (it reads the same rollups), `internal_transfer` (billed-but-transferred hours stay visible), `pay_cycle`/`work_package` for package-keyed statements, `profitability` reads `payslip_line` labour cost by contract.
- **Phase 8** inherits the opening-row APIs on `leave_balance`, `advance` + `advance_installment`, `suspense_balance`, `person.ss_registered_wage`; the exceptions ledger populated by real overrides; `eos_accrual` for the hand-confirmed EOS figure; the corpus harness as the parallel-run tool for P9.

## 9. Risks

- **The authorisation gate makes the corpus gate unpassable** (third meeting §5.1): 2,586 h at Cementra and 385.5 h at JPMC carry no authorisation. `ot_authorization_gate_from` is set after the corpus months for the parallel-run legal entity, and the harness asserts the gate is *off* for those runs; the unit that forgets this fails on every OT cell.
- **Expected deltas that were never computed** (§8.2 rows 2, 6, 7, 10): row 2 depends on Golden's actual attendance types, row 6 on Phosphate's population being `shifts`, row 7 is bucket (c) until the 456 workers' coverage across April and May is computed, row 10 is per employee from the GAS file. The harness computes each from the fixture **before** asserting it and records the figure in `STATUS.md`; a gate that asserts a number nobody derived is the v1.0 failure repeated.
- **Input truth is not computation truth** (requirements §11): Cementra (both) and JPMC have no source evidence; Tadamon's grid is template-generated. The gate proves *computation* there and the acceptance report says so per unit.
- **The verification scripts are bug-for-bug reproductions**, not references: the extractor strips their bug-compatibility layer (broken self-checks, filtered totals, stale template rows) and takes **raw inputs only**; the *file* is the comparison target, the scripts' exception tables are bucket (a).
- **The multi-contract person is where money doubles**: SS, tax, advance repayment on two slips; `INV-20` and the reservation path are gate tests, and P-4 shows which slip carries what.
- **Two truncations, not three**: the line at 4 dp, the settlement at 2 dp. A per-half `net_payable` on a free-date cycle is the third; the schema has no such column and the call-site count test forbids it.
- **A float creeps in through Python**: fixture extraction emits money as **strings** (`"576.9230"`), never JSON numbers; the harness rejects a numeric money field at load.
- **Tax without brackets**: the halt path exists so a run never silently pays untaxed; the parallel run of 2026 files exercises no tax, so the halt is proven by a case test, not the corpus.
