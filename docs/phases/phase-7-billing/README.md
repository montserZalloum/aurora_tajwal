# Phase 7 — Billing and profitability

> ⚠ **This is the one area the client has not reviewed.** At the third meeting (1 Sep 2026, §7) the client said in so many words that he had checked everything *except* the invoice, profitability, contracts and quotations. The acceptance so far is acceptance of the cost side. Build this phase to the PRD and the plan below, keep every commercial parameter a setting, and treat `gate.md` §6 (the client-review checklist) as part of the deliverable.

## 1. Objective

At the end of this phase the same approved, classified attendance that phase 5 paid is priced a second time at sale rates and turned into invoices, with **zero double entry**; issued invoices are immutable and corrections flow through credit notes or next-period adjustments; non-labor items, work packages and POs are first-class invoice dimensions; AMCO's check-out-time model is a **parameter of the classification source**, not a client-named screen; quotations exist and feed the contract's price basis; and profitability answers "revenue versus the same workers' cost" per contract, package and period in under a minute, with the special-period gap, the roster variance and the coverage-commitment gap as their own lines.

## 2. PRD mapping

PRD phase **P7** (`docs/PRD.md` §9). Module (§2.3): `billing` in the Money group — a **sibling** of `payroll`, both reading `classification`; `billing` never imports `payroll` except through `payroll`'s public read API for the cost side of profitability. Covers `FR-BIL-1` … `FR-BIL-9`, `BR-15`, `BR-24`, `PRD-INV-19`, the billing half of `PRD-INV-4`, and the third-meeting additions §2.2, §4.4, §4.5, §4.6.

## 3. Prerequisites

- **Phase 5 gate green** (payroll): billing needs `payslip_line`, `rest_entitlement`, the closed `accounting_period`, and phase 4's classification output. Phase 6 (approvals) is not a hard prerequisite: when no approval chain exists for a contract, billing reads `attendance_record.status = approved` from phase 3's manual sign-off; when phase 6 has landed, the chain's client station gates the invoice, never payroll (`FR-WFL-4`).
- Phase 2 data: `client_roster_declaration` and the `required_hours(face)` projection with the billing face; `special_period_adjustment` (dated window, PD-9).
- Phase 1 data: `commercial_contract` (with the reserved `quotation_id`, `invoice_template_id`, `billable_default`, `special_month_billing_face`, `holiday_recognition_policy_id`), `price_list` / `price_list_item` (effective-dated), `work_package`, `department.price_list_override_id`, `job_title.is_billing_title`, `employment_contract.billing_title_id` / `billing_rate`, the A-6 lookup `non_labor_kind`.
- Decisions consumed (`DECISIONS.md`): **DD-8** billing default when a contract is silent on Friday/PH (shipped: PH recognised when in the calendar, otherwise not); **DD-10** invoice numbering `INV-YYYY-NNNN`, tax 16 %, currency JOD — all `unconfirmed`; **DD-18** correction policy per contract (shipped `next_period_adjustment`); **PD-11** classification source as a profile parameter; **PD-15** screen ids B-7 (quotations) and RP-5 (coverage commitment).
- Customer deliverables: none gate the build. The AMCO invoice basis (signed 12,484.9 h vs computed 12,485.5 h, **س61**) and the SV substitution rate are `unconfirmed` parameters; the parallel-statement families (**س48**) are handled as reconciliation classifications, not as features.
- Corpus fixtures need the Python venv with `openpyxl` (see the project memory note): the AMCO, Maint, GAS/Cementra and JPMC sheets are extracted to JSON once, in wave 0.

## 4. Scope

**In**

- Dual pricing: one classified record → one payroll price (phase 5) **and** one billing price (here), with a structural guarantee against double entry.
- Sale-rate resolution: effective-dated price lists by billing title × grade × hour class, department price overrides, person-specific quoted rates, contract-level `billing_rate`, lump-sum pricing; **fail loudly** on a missing rate (a queue item, never a zero).
- The billable flag and cost transfer (`FR-BIL-4`), the work package / PO dimension (`FR-BIL-9`), aggregation by title without names (`FR-BIL-1`), per-contract invoice templates **as configuration** (third meeting §3), non-labor catalog and usage lines (`FR-BIL-2`, third meeting §4.6).
- Invoice lifecycle: preview → draft → issued (numbered, frozen, snapshotted) → credited / superseded / cancelled; `PRD-INV-19` as a trigger; corrections as new dated lines routed by `correction_policy` (§5.7.1a); credit notes with a second approver; every correction in the exceptions ledger.
- Classification sources `checkout_threshold` and `calendar` implementing phase 4's `ClassificationSource` interface with the continuity guard; `billing_classification` as the billing-side output every line reads (third meeting §2.2); `billing_ot`, `billing_recognition` and `correction_policy` rule kinds.
- Special-period billing face vs payroll face and the gap line; roster variance priced (`BR-24`); the **coverage-commitment report** and its profit effect (third meeting §4.5); profitability per contract / package / period with unbilled cost.
- **Quotations** (third meeting §4.4): entity, lifecycle, acceptance into the contract's price basis with a preview.
- Screens B-1 … B-6 wired, **B-5 made generic** ("billing sheet by classification source"), new **B-7 Quotations**, coverage commitment as a tab of B-4 and registered as fixed report RP-5 for phase 8.

**Out** (owned elsewhere)

- PDF/Excel rendering of invoices and statements → phase 8 (this phase renders an HTML preview from the template and stores the issued snapshot the renderer will use).
- The report designer and the fixed-report runner → phase 8 (RP-5's data endpoint lands here; its runner there).
- Client-portal display of invoices and approvals → phase 6.
- Payroll cost computation → phase 5 (read-only here).
- The Golden Triangle logistics module (storage floor per goods class × days, per-event services) → **out of scope entirely** (third meeting §6). Nothing here may preclude it: `invoice_line` therefore carries an optional `service_ref` and `non_labor_kind` is a lookup, not an enum.
- Bulk mobilization (`FR-BIL-5`) → already delivered as E-8 in phase 1.

## 5. Deliverables (checklist)

From PRD §9's P7 row, expanded, plus the third-meeting items the README matrix assigns here:

- [ ] Dual pricing engine with the rate-precedence chain and effective-dated price lists (`FR-BIL-1`, `BR-15`)
- [ ] `billing_classification` + the two new classification sources `checkout_threshold`, `calendar` (third meeting §2.2; PRD §5.7.3 `billing_ot`)
- [ ] `billing_line` generation job per scope × period, idempotent, with `trace_id` on every line
- [ ] Billable flag + cost transfer + unbilled cost in profitability (`FR-BIL-4`)
- [ ] Work package / PO dimension on lines and invoices (`FR-BIL-9`)
- [ ] Invoice aggregation by title, templates as configuration, numbering / tax / currency parameters (DD-10)
- [ ] Non-labor catalog (the third-meeting §4.6 kinds) and usage lines on the invoice (`FR-BIL-2`)
- [ ] `PRD-INV-19` trigger; correction detector; `correction_policy` routing (credit note / next-period / client choice); credit notes with second approver; supersede; exceptions-ledger entries (§5.7.1a)
- [ ] Holiday recognition per contract (`FR-BIL-3`, `FR-FRI-11`, DD-8); rest-pay and unworked-holiday billing per contract
- [ ] Special-period billing face vs payroll face + gap line (`FR-ROS-5a(c)(d)`)
- [ ] Roster variance priced (`BR-24`) + coverage-commitment snapshot and report (third meeting §4.5)
- [ ] Profitability engine and snapshot, < 60 s budget (`FR-BIL-7`, §7.1)
- [ ] Quotation entity, lifecycle, acceptance → price basis with preview (third meeting §4.4)
- [ ] Reconciliation classifier for the parallel-statement families (K1–K3, س48) as a tool, not a feature
- [ ] Screens B-1 … B-7 wired; RP-5 data endpoint; A-10 shows the `classification_source` parameters
- [ ] Seeds: non-labor catalog, invoice templates, an AMCO-shaped profile with `checkout_threshold`, sample quotations
- [ ] `gate.md` §6 client-review checklist written and handed to the owner

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| B-1 Billing lines | Desktop | `GET /billing/lines` with filters, per-class and per-department totals with row counts, `trace_id` → "Why this number"; `PUT /billing/lines/{id}/billable` | `app/src/pages/billing/B01BillingLines.tsx` |
| B-2 Invoice builder | Desktop | `POST /invoices/preview` (applies nothing), `POST /invoices`, `POST /invoices/{id}/issue`, template preview from `invoice_template`; locked state when the period's invoice is issued (`PRD-INV-19`) | `B02InvoiceBuilder.tsx` |
| B-3 Non-labor catalog | Desktop | catalog CRUD per contract, usage this period, price overrides | `B03NonLabor.tsx` |
| B-4 Profitability | Desktop | `GET /profitability` rows + explanatory lines (special-period gap, roster variance, coverage gap, unbilled cost) with row counts; **new tab: coverage commitment** (`GET /coverage-commitment`) | `B04Profitability.tsx` |
| B-5 Billing sheet by classification source *(generic, renamed)* | Desktop | pick a contract → its resolved `classification_source` and parameters (read-only, deep link to A-10), the 3-row sheet per employee built from `billing_classification`, daily-sheet consolidation status from phase 3's T-9 | `B05AmcoSheet.tsx` → rename to `B05BillingSheet.tsx` |
| B-6 Credit notes & invoice revisions | Desktop | pending corrections, `POST /invoices/{id}/credit-notes`, approve (second approver), issue, supersede; resulting document view | `B06CreditNotes.tsx` |
| **B-7 Quotations** *(new, PD-15)* | Desktop | quotations list, editor (draft only), send / accept (with the price-basis preview) / reject / supersede; link to the contract | new `B07Quotations.tsx` + registry row |
| RP-5 Coverage commitment *(data here, runner in phase 8)* | Desktop | `GET /coverage-commitment?contract=&period=` | tab on B-4 in this phase |

## 7. Exit gate (PRD §9, verbatim)

> Case group **K** green; one attendance record priced twice with **zero** double entry; **a corrected day after invoice issuance produces a credit note or a next-period adjustment, and `INV-19` is green**; profitability < 60 s on the seeded dataset

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 8

Phase 8 inherits: `invoice.issued_snapshot` and `invoice_template.layout` (the renderer's input); the fixed-report data endpoints for profitability, roster variance, special-period gap and coverage commitment (RP-5); `exception_ledger_entry` rows for every billing correction (RP-3); the semantic fields billing exposes (`billing_line`, `invoice_line`, `profitability_snapshot`, `coverage_commitment_snapshot`) for the designer; the reconciliation classifier as a migration validator for any parallel statement the customer names after س48 is answered.

## 9. Risks

- **The client has not reviewed this area** (third meeting §7). Mitigation: every commercial number is a parameter (`unconfirmed` tags in the seed), the review checklist in `gate.md` §6 is a deliverable, and nothing here is hard-coded to a client name.
- **Double entry by construction** is easy to break with a second code path (a "quick fix" that prices from `day_classification` directly, or a re-run that appends lines). Mitigation: the partial unique index on `(attendance_record_id, hour_class)` for original lines, the idempotent run keyed on the input snapshot, and the gate's "priced twice" test.
- **Corrections silently editing issued revenue** (PRD §5.7.1a, R14). Mitigation: the `PRD-INV-19` trigger, delta lines only, both policies tested, ledger entries asserted.
- **AMCO's model wired through `day_classification`** (PRD §5.7.1: "`PRD-INV-1` stays green the whole time"). Mitigation: billing reads only `billing_classification`; the K4 test reproduces 51 × 31 × 3 rows from the checkout source, day by day.
- **The variance and coverage formulas are the plan's, not the customer's.** They are stated explicitly in `spec.md` §2.9–§2.10 and listed for confirmation; the numbers are traced so a different definition is a configuration change.
