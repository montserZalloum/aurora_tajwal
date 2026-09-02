# Phase 8 — Reporting and migration

## 1. Objective

At the end of this phase the company can author its own reports against configuration instead of code (the Crystal Reports replacement), run and schedule them, and export them to Excel and PDF that are bidi-correct; every deviation the payroll ever applied is a readable ledger row (RP-3) and every entity has a visible audit timeline (RP-4); and the customer can key in the opening balances of ~650 people **at the level of the plan**, reconcile them against their own control totals with zero tolerance, and post them into the live tables so the first real month runs on verified balances. Hire dates are captured for everyone so end-of-service returns a number a hand calculation confirms, not a silent zero.

## 2. PRD mapping

PRD phase **P8** (`docs/PRD.md` §9). Modules (§2.3): `reporting` (semantic layer · templates · Excel/PDF export) and `migration` (opening balances · as-of dates · reconciliation report) in full; `audit` gains its explorer surface. Screens: E-9, RP-1, RP-2, RP-3, RP-4, plus the coverage-commitment report (RP-5, PD-15) registered in the designer from phase 7's data.

## 3. Prerequisites

- **Phase 7 gate green** (re-run it first). Phase 8 reads phase 7's `profitability_snapshot`, `coverage_commitment_snapshot` and invoices for the fixed reports; phase 5's `advance`, `advance_installment`, `leave_balance`, `suspense_balance`, `internal_transfer`, `eos` template; phase 3's `review_queue_item` and cleaning report; phase 0's `exception_ledger_entry`, `override`, `audit_event`, `resolution_trace`, the targeting grammar and the `ObjectStore`.
- **DD-12 (migration depth)** — shipped default: **opening balances only, no history import**. Nothing before the as-of date enters the system except as an opening plan or a standing override.
- **DD-13 (retention)** — shipped default: indefinite retention, cold-tier partitions never dropped; the audit explorer reads across partitions.
- **DD-6 (EOS)** — shipped default: `eos` template = service months ÷ 12 × last basic wage, one month per year; SSC-enrolled employees accrue only pre-enrolment service (both `unconfirmed`). This phase captures the two dates the default needs (`hire_date`, `ss_enrolled_on`) and proves the number by hand.
- **Customer deliverables** (PRD §11.3): the **new report/statement templates** («انسَ القديم») — not delivered; the **control totals** for reconciliation — pending; **June 2026 files** — strengthen phase 5, not needed here. What to do without them is in `gate.md` §6: build and gate against the *fixed* reports and an internal control sheet; when the templates land, each becomes a `report_template` of kind `fixed` with a layout, tracked as `P8-TPL-nn` tasks.
- Local: Playwright's Chromium (`pnpm exec playwright install chromium`) and ExcelJS added in this phase; a fonts package with IBM Plex Sans Arabic for PDF rendering.

## 4. Scope

**In**

- Semantic layer: curated read-model views with Arabic field labels, data scope and field visibility applied server-side, totals with explicit row counts (`PRD-INV-9`).
- Report designer (RP-1): columns, filters in the Layer-1 targeting idiom, grouping, totals; save, publish, version.
- Runner (RP-2): synchronous preview, background runs (pg-boss) with SSE progress, run history, schedules whose recipients are notified in-system only (N-1), Excel (ExcelJS) and PDF (Playwright rendering the same React components RTL) exports stored as evidence.
- Fixed reports catalog: profitability, roster variance, special-period gap, **exceptions & overrides ledger (RP-3)**, SS coverage and override exceptions, advances ledger reconciliation, **opening-balance reconciliation**, cleaning report per import batch, cross-statement duplicate surveillance, payroll version diff, coverage commitment (RP-5), hire-date coverage, per-client payslip statement.
- Audit explorer (RP-4): entity picker across the six entity kinds the customer named (employee, contract, attendance day, payslip, invoice, user) plus rule sets, timeline with before/after and reason, read events included.
- Opening balances (E-9): a migration batch with an as-of date; plan-level entry for advance plans (installments posted/scheduled), withheld-but-unvouchered amounts, suspense balances, leave per type with the contract-year anchor, registered insurance wage (+ enrolment date), hire date, in-flight transfers and open review items; paste-from-Excel with a confirm-diff; four-eyes verification; reconciliation against control totals with **zero tolerance** and reasoned explanations; posting into the live tables; the post-close guard.
- Migration of the **standing** overrides (~200 legacy cells that still bind current people) as flagged overrides with a source reference, never as facts.
- Group L as negative tests on the paste path and on the system's own totals; the bidi regression suite for PDF and Excel; the ISO-style numbered-records deliverable set.

**Out** (owned elsewhere)

- Profitability, roster variance and coverage-commitment *computation* → phase 7 (this phase registers and renders them). The signed daily sheet (T-9) → phase 3. The payslip *computation* and E-10's EOS engine → phase 5. Invoice layouts → phase 7 (`invoice.template_id`); this phase binds per-client statement layouts only.
- Importing legacy months, payslips or attendance → nobody (DD-12, PRD §5.11(4)). Historical overrides of closed months → never enter the system.
- Quarterly reports, the Golden Triangle logistics module, an email channel → out of scope by the PRD.

## 5. Deliverables (checklist)

From PRD §9's P8 row, expanded, plus the third-meeting items the README matrix assigns here:

- [ ] Semantic layer: read-model views, `semantic_field` catalog, scope + visibility enforcement, totals with row counts
- [ ] Report designer with the Layer-1 filter idiom (third meeting §1.4: query building, drag fields, Excel export)
- [ ] Runner: preview, runs, history, schedules → N-1 notifications only
- [ ] Excel export (RTL sheet, numeric cells, Western digits) and PDF export (RTL, same React components) with the **bidi suite**
- [ ] Fixed reports registered and rendered, incl. RP-3 over `exception_ledger_entry` (third meeting §5.2) and RP-5
- [ ] Audit explorer with the six filters and a visible timeline (third meeting §1.4)
- [ ] **Plan-level opening balances** + paste with diff + four-eyes + **reconciliation against control totals** + posting (`FR-MIG-1`)
- [ ] **Hire-date capture** as the migration minimum (`FR-MIG-2`), enrolment date for DD-6, hire-date coverage report, EOS hand-confirmation
- [ ] Standing-override migration with `source_ref`; unexplained legacy deviations visible in RP-3's chase list
- [ ] Group L validators as tests; post-close guard; retention behaviour in the explorer
- [ ] Deliverables documentation as numbered records / instructions / forms (PRD §5.9)

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| RP-1 Report designer | Desktop | `GET /semantic-fields`; `POST /report-templates/preview` (rows, totals, `total_row_count`, filtered vs unfiltered counts); templates CRUD + publish | `app/src/pages/portal/RP1ReportDesigner.tsx` |
| RP-2 Report runner & exports | Desktop | catalog (fixed + published); `POST /report-runs` → job → SSE; run rows paged with totals; export downloads; history; schedules | `app/src/pages/portal/RP2ReportRunner.tsx` |
| RP-3 Exceptions & overrides ledger | Desktop | fixed report `exceptions_ledger` with filters kind/reason/actor/site/period; KPI rows; chase list (legacy unexplained) | `app/src/pages/portal/RP3Exceptions.tsx` |
| RP-4 Audit explorer | Desktop | `GET /audit/entities` picker; `GET /audit` timeline with actor/action/date filters; before/after per event | `app/src/pages/portal/RP4AuditExplorer.tsx` |
| E-9 Opening balances | Desktop | batches; plans per kind; paste → diff → apply; verify; control totals; reconcile; explain; post; reconciliation report export | `app/src/pages/employee/E09OpeningBalances.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> Reconciliation report matches customer control totals; **EOS returns a figure that a hand calculation confirms** *(v1.1 — "a real figure" passes on a wrong non-zero number)*; bidi suite green on PDF and Excel

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff

Phase 8 is the last build phase. It hands to **P8b hardening** (PRD §9): the report and export budgets measured, the numbered-records set, the migration runbook (batch → entry → verify → reconcile → post, with the post-close rule), and the list of `report_template` rows still marked `awaiting_customer_layout`. It hands to **P9 pilot**: the opening-balance batch procedure the customer's payroll team will execute (45–65 person-hours, PRD §5.11) and the reconciliation report they sign.

## 9. Risks

- **The templates arrive late and reshape the designer** (PRD R10). Mitigation: the semantic layer and the designer are gated on the fixed reports; a customer template is a layout over an existing read model, never a new query engine. If a template needs a field the layer lacks, that is one `semantic_field` row, not a rewrite.
- **A mistyped opening balance has nothing to diff against** (PRD R3). Mitigation: zero-tolerance reconciliation, four-eyes verification, paste with a confirm-diff, source reference mandatory on every plan, and the post-close guard so a late correction is a فروقات with a reason, not a silent edit.
- **Exports un-mask what the screen masks.** Mitigation: visibility is applied in the read-model projection the exporter reads; the gate exports a masked field and asserts the file carries the mask.
- **Bidi breaks where nobody looks** (PRD §7.5). Mitigation: the suite parses the produced `.xlsx` and `.pdf`, it does not eyeball them.
