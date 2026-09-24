# Phase 7 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Sonnet 5 (PD-98; the orchestrator takes the task back per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours (≤ 2 h each). Money code (pricing, truncation, corrections, profitability sums) is reviewed line by line by the orchestrator whoever wrote it.

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P7-T01 | Decisions and schema shape | orchestrator | phase 5 gate green | `DECISIONS.md` (add the billing truncation PD, per `spec.md` §8), migrations `07xx_billing_classification.sql`, `07xx_billing_lines.sql` (partial unique index, INV-19 trigger), `07xx_invoices_templates_credit_notes.sql` (+ phase 1's `invoice_template_id` FK, number sequences), `07xx_corrections.sql`, `07xx_non_labor.sql`, `07xx_quotations.sql` (+ `price_list_item.person_id`), `07xx_profitability_coverage.sql`; grants | migrations apply on a fresh DB and on the phase-5 DB; `pnpm gate` still green |
| P7-T02 | Contracts | orchestrator | T01 | `packages/contracts/src/billing/*.ts` (line, invoice, credit note, correction, quotation, non-labor, snapshot schemas; hour-class enum; template layout schema), `packages/contracts/src/rules/templates/{billing_ot,billing_recognition,correction_policy,classification_source}.ts` (checkout/calendar parameter schemas with defaults) | schemas registered; every parameter has a default; OpenAPI regenerates |
| P7-T03 | Fixtures extraction | orchestrator | — | `tools/fixtures/p7/extract.py` (venv + `openpyxl`, reads `docs/files-sent-from-them/*`), committed JSON under `api/test/fixtures/p7/` per `spec.md` §6 | AMCO golden totals (2,071 / 1,759 / 12,485.5 vs 12,484.9), Maint Sheet1 rows and client plan, GAS/Cementra and JPMC Sheet1 rows, K6 entries present and checksummed |
| P7-T04 | Failing tests | orchestrator | T01–T03 | `api/test/cases/k/k1…k6-*.spec.ts`, `api/test/invariants/inv-19.spec.ts`, `api/test/gates/p7/*.spec.ts` (list in `gate.md` §2), `api/test/authz/matrix.ts` billing rows (+ external-realm denials), `api/test/perf/profitability.perf.ts`, `app/test/pages/b0{1..7}.spec.tsx` skeletons | every new test is red for the right reason; the matrix generator runs |

## Wave 1 — fan out (Sonnet 5 lanes)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P7-T05 | Pricing engine | implementer | T02, T04 | `api/src/money/billing/pricing/*` (precedence chain §2.2, effective-dated lookup, class multipliers, lump sum, rest_pay / holiday_unworked lines, `NoBillingRate` hold, trace steps) | `api/test/gates/p7/rate-precedence.spec.ts`, `no-rate-fails-loudly.spec.ts`, `k3-jpmc-department-rates.spec.ts` (rate part) | never a zero rate; `truncate(quantity × rate, 4)` is the only arithmetic on amounts; `rate_source` recorded |
| P7-T06 | Classification sources `checkout_threshold` + `calendar` + `billing_classification` | implementer | T02, T04 | `api/src/operations/classification/sources/{checkout-threshold,calendar}.ts` (phase 4's interface), `api/src/money/billing/classification/writer.ts` | `api/test/gates/p7/source-continuity-property.spec.ts`, `k4-amco-consolidation.spec.ts`, `checkout-hhmm-parsing.spec.ts` | hh:mm parsing, partial unit 0.1, held OT, Friday all-hours; no client name anywhere in code |
| P7-T07 | Invoice lifecycle + templates + non-labor | implementer | T02, T04 | `api/src/money/billing/invoices/*` (preview, draft, regenerate, issue with sequence + snapshot + blockers, cancel, supersede), `templates/*`, `non-labor/*` (catalog, usage → lines) | `api/test/gates/p7/invoice-preview-applies-nothing.spec.ts`, `invoice-issue-freezes.spec.ts`, `inv-19.spec.ts`, `non-labor-lines.spec.ts`, `invoice-aggregation-no-names.spec.ts` | numbering only at issue inside the transaction; `grand_total` at 3 dp through `truncate`; a person id never reaches `invoice_line` |
| P7-T08 | Quotations | implementer | T02, T04 | `api/src/money/billing/quotations/*` (state machine, accept preview → price list rows, person lines, contract creation as draft) | `api/test/gates/p7/quotation-accept-preview.spec.ts`, `quotation-locked-after-send.spec.ts` | preview lists every row before writing; evidence key required on accept |

## Wave 2 — the run, corrections, profitability (after T05–T07)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P7-T09 | Billing run job | implementer | T05, T06, T07 | `api/src/money/billing/run/*` (pg-boss job, input snapshot, idempotency, held lines, SSE progress, approval-station check) | `api/test/gates/p7/priced-twice-zero-double-entry.spec.ts`, `run-idempotent.spec.ts`, `k6-paid-not-billed.spec.ts`, `k5-sv-substitution.spec.ts` (with the title override) | second run appends nothing; payroll tables untouched (assert by row hash) |
| P7-T10 | Corrections detector + credit notes + supersede | implementer | T07, T09 | `api/src/money/billing/corrections/*` (detector, three policies, `billing_correction` ledger, exception-ledger entries, credit-note approval flow, supersede) | `api/test/gates/p7/correction-credit-note.spec.ts`, `correction-next-period.spec.ts`, `correction-client-choice.spec.ts`, `credit-note-second-approver.spec.ts`, `supersede-one-transaction.spec.ts` | original lines never change; `period_of_work` preserved; every correction has a ledger entry |
| P7-T11 | Profitability + variance + coverage | implementer | T09 | `api/src/money/billing/profitability/*` (revenue by period of work, cost via payroll's public read API, unbilled cost, special-period gap, roster variance §2.9, coverage §2.10, snapshots, compute job) | `api/test/gates/p7/special-period-gap-both-faces.spec.ts`, `roster-variance-maint.spec.ts`, `coverage-commitment-maint.spec.ts`, `profitability-decomposition.spec.ts`, `perf/profitability.perf.ts` | `billing` imports only `payroll`'s public API; margin identity holds; every line has a row count and a trace |
| P7-T12 | Reconciliation classifier (tool) | implementer | T05 | `api/src/money/billing/reconciliation/*` | `k1-maint-sale-rate-statement.spec.ts`, `k2-legacy-wage-scale-recalc.spec.ts`, `k3-jpmc-department-rates.spec.ts` (classifier part) | read-only; verdicts and per-row findings per `spec.md` §2.13 |

## Wave 3 — screens and seeds (after T09–T11)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P7-T13 | Wire B-1 + B-3 | implementer | T09 | `app/src/api/billing.ts`, `B01BillingLines.tsx`, `B03NonLabor.tsx` | `app/test/pages/b01.spec.tsx`, `b03.spec.tsx` | row counts in every footer; held badges; billable reason modal |
| P7-T14 | Wire B-2 + B-6 | implementer | T07, T10 | `B02InvoiceBuilder.tsx`, `B06CreditNotes.tsx` | `b02.spec.tsx`, `b06.spec.tsx` | preview before issue; blockers listed; locked callout; second approver excludes preparer |
| P7-T15 | Wire B-4 (+ coverage tab) | implementer | T11 | `B04Profitability.tsx` | `b04.spec.tsx` | drill cards from `lines.*`; recompute with SSE |
| P7-T16 | B-5 generic + B-7 quotations + A-1 parameters + A-10 bands widget | implementer | T06, T08 | rename `B05AmcoSheet.tsx` → `B05BillingSheet.tsx`, new `B07Quotations.tsx`, `app/src/nav/screens.ts` (B-5 summary, B-7 row, RP-5 fixed-report id), `A01Clients.tsx` (read-only billing parameters card), rule-editor bands table widget | `b05.spec.tsx`, `b07.spec.tsx`, `a01-billing-params.spec.tsx` | grep proves no client name in `app/src/pages/billing`; accept preview modal |
| P7-T17 | Seeds + client-review checklist | implementer | T01–T08 | `api/db/seed/billing.ts` (per `spec.md` §6), `docs/phases/phase-7-billing/client-review.md` (generated from `gate.md` §6 with the seeded values filled in) | `api/test/gates/p7/seed-idempotent.spec.ts`, `profiles-complete-billing.spec.ts` (every seeded contract passes the billing completeness assertions) | `unconfirmed` tags on DD-8, DD-10, DD-18 values and the SV rate |

## Gate

> **Phase 7 DONE 24 Sep 2026** — T01–T18 landed (see STATUS.md's task log; PD-483…PD-541).

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P7-T18 | Run `gate.md`, record, hand off | orchestrator | all | every automated item green incl. K1–K6 and INV-19; the performance line under 60 s; every manual item checked; `client-review.md` handed to the owner; `STATUS.md` updated with the handoff paragraph |

## Notes on sequencing

- T05, T06, T07, T08 are independent once T02 and T04 exist; keep three Sonnet 5 lanes on T05–T07 and T08.
- T09 needs all three of T05–T07 landed; do not start it on a partial pricing engine — the "priced twice" test is meaningless without the real chain.
- T12 can run any time after T05 and is a good filler task while T09 is in review.
- Wave 3 may start B-3 and B-7 (T13's B-3 half, T16's B-7 half) as soon as T07 and T08 land, if lanes are idle.
- Do not let an implementer touch a phase-5 table or `day_classification`; the dependency law is a gate test.
