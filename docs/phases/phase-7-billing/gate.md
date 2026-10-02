# Phase 7 — exit gate

## 1. PRD §9 gate, verbatim

> Case group **K** green; one attendance record priced twice with **zero** double entry; **a corrected day after invoice issuance produces a credit note or a next-period adjustment, and `INV-19` is green**; profitability < 60 s on the seeded dataset

## 2. Automated — `pnpm gate:phase 7` (plus `pnpm gate` green)

| Test file | Proves |
|---|---|
| `api/test/cases/k/k1-maint-sale-rate-statement.spec.ts` | requirements.md §10 **K1**: with Maint's May 2026 hours and a price list of flat 2.50 (helper) / 3.125 (technician), the system's billing lines for the 43 workers equal the statement's amounts for every row whose hours match; the reconciliation classifier returns `sale_rate_statement`, lists the **five** `billed_vs_paid_hours` gaps (ايوب ابو شيخه 214.5 vs 222.5, خالد عيد 249.83 vs 236.5, عدي هويمل 288.66 vs 258, محمود اسحاق 200.5 vs 232.5, هشام اسماعيل 277.08 vs 251.75), flags **ايهاب البايض** (ref 92806) as `billed_without_contract`, and flags the pasted worker rates 1.0483 / 1.1290 as `worker_rate_in_billing`; creating a `billing_line` without `employment_contract_id` for an attendance-sourced line is rejected by the schema |
| `api/test/cases/k/k2-legacy-wage-scale-recalc.spec.ts` | **K2**: GAS / Cementra Sheet1 rates 1.000 / 1.048 / 1.129 are recognised as `salary ÷ 248` for 248 / 260 / 280 salaries → verdict `payroll_rate_recalc`, "not a billing statement"; the system's own billing for those clients does **not** reproduce them and the test says why |
| `api/test/cases/k/k3-jpmc-department-rates.spec.ts` | **K3**: a `department.price_list_override_id` with 1.129 (الشيديه) and 1.169 (صيانة القشاط) prices every hour class at the department rate (precedence step 3); the classifier flags `ot_double_counted` on the sheet's AG + AH construction; the cosmetic 12 h vs 11 h dailies change nothing in the system's totals |
| `api/test/cases/k/k4-amco-consolidation.spec.ts` | **K4**: from the 31 daily sheets' IN/OUT times through `checkout_threshold` (+ Friday as holiday), `billing_classification` reproduces the xlsx **day by day** for 51 persons × 31 days × 3 rows; totals **OT 2,071 h**, **OT-Holiday 1,759 h**, all Friday hours (3, 10, 17, 24, 31 July) in `overtime_holiday` with Regular and OT empty on those days; the three "6.3" cells parse as **6.5** and the computed total is **12,485.5**, not the signed **12,484.9**; the 0.6 h discrepancy is reported on the consolidation card, and the invoice basis parameter (`unconfirmed`) selects which figure the preview shows |
| `api/test/cases/k/k5-sv-substitution.spec.ts` | **K5**: عبدالعال سالم's five SV days (10, 13, 17, 24, 31 July) price at the SV title via a reasoned `billing_title_override` with the daily sheet as evidence; the other days price at HK; the override appears in the exceptions ledger; the SV rate is tagged `unconfirmed` (س61) |
| `api/test/cases/k/k6-paid-not-billed.spec.ts` | **K6**: the 2 / 7 / 10 / 8-hour «على حساب الشركة» records are paid by payroll, produce `billable = false` lines that never reach an invoice preview, charge cost to the named department, and appear in profitability's `unbilled_cost` with a row count of 4 |
| `api/test/invariants/inv-19.spec.ts` | `UPDATE` and `DELETE` on a `billing_line` whose invoice is `issued` raise from the trigger; on `credited` / `superseded` likewise; an `adjustment` line with `adjusts_billing_line_id` inserts fine; `invoice_line` rows of an issued invoice reject `UPDATE` |
| `api/test/gates/p7/priced-twice-zero-double-entry.spec.ts` | for one approved record: payroll produced its `payslip_line`s (phase 5) and billing produced exactly one original `billing_line` per non-zero hour class; the partial unique index rejects a second original line for the same `(record, class)`; running the billing job again with the same inputs creates **zero** new lines and the payroll tables' row hash is unchanged; the record's two prices are visible side by side on B-1's trace |
| `api/test/gates/p7/run-idempotent.spec.ts` | same scope × period, same input snapshot → the same `run_id`; a changed input (a re-opened day) → a new run that voids draft lines and re-creates them, or routes to corrections when invoiced |
| `api/test/gates/p7/correction-credit-note.spec.ts` | issue an invoice; a flip re-opens two days and their hours change; with `correction_policy = credit_note` the detector posts adjusting lines carrying `adjusts_billing_line_id` and `period_of_work` = the original month, a **draft credit note** appears against that invoice, the originals are byte-identical, and an `exception_ledger_entry` exists per correction |
| `api/test/gates/p7/correction-next-period.spec.ts` | same scenario with `next_period_adjustment`: the adjusting lines land on the next draft invoice for the contract/package labelled with the period of work; the next invoice's `subtotal_adjustments` equals Σ Δ; profitability shows the Δ in the **work's** month |
| `api/test/gates/p7/correction-client-choice.spec.ts` | `client_choice` → `billing_correction.status = awaiting_choice` + a queue item; choosing routes it as one of the two above; no line is created before the choice |
| `api/test/gates/p7/credit-note-second-approver.spec.ts` | `approved_by = prepared_by` is rejected by the `CHECK` and by the API (422 `SecondApproverRequired`); issue without approval → 409 |
| `api/test/gates/p7/supersede-one-transaction.spec.ts` | supersede = full credit note + replacement draft, both or neither; the original reads `superseded` with both links |
| `api/test/gates/p7/invoice-preview-applies-nothing.spec.ts` · `invoice-issue-freezes.spec.ts` · `invoice-aggregation-no-names.spec.ts` | preview writes no rows; issue assigns `INV-YYYY-NNNN` from the sequence inside the transaction, stamps every source line `invoiced`, stores `issued_snapshot`, computes `grand_total` at 3 dp through `truncate`; no `person_id` or name reaches `invoice_line` (schema + string search of the rendered preview) |
| `api/test/gates/p7/source-continuity-property.spec.ts` | 1,000 random `(in, out, weekday, bands)` inputs through `checkout_threshold` and `calendar`: `regular + overtime + overtime_holiday + held = actual` always; OT never exceeds actual; Friday puts all hours in `overtime_holiday` |
| `api/test/gates/p7/checkout-hhmm-parsing.spec.ts` | `"6:30"` → 6.5 h, `"6.3"` is rejected as decimal notation with a named error; partial unit 0.1 quantisation; night bands 20:00→07:00 ⇒ 2 h, →08:00 ⇒ 3 h |
| `api/test/gates/p7/rate-precedence.spec.ts` · `no-rate-fails-loudly.spec.ts` | the five steps of `spec.md` §2.2 in order, each with `rate_source` recorded; a missing rate holds the line with `hold_reason = no_rate` and raises a queue item — never `0.0000` |
| `api/test/gates/p7/special-period-gap-both-faces.spec.ts` | a 10 h pattern with a 0.75 special period: payroll face credits 10 (full day) per phase 5; with `bill_original` the billing face bills 10 and the gap line is `0.0000`; with `bill_reduced` it bills 7.5 and the gap is `−2.5 h × regular sale rate` per record, summed with a row count; continuity holds on both faces |
| `api/test/gates/p7/roster-variance-maint.spec.ts` | the Maint fixture (24 of 39 declared on 12×2; all employed monthly 8 h + 1.25 OT): OT-covered hours, revenue and cost on those hours, and `roster_variance` per `spec.md` §2.9, with a trace per department |
| `api/test/gates/p7/coverage-commitment-maint.spec.ts` | the same fixture: `declared_hours`, `delivered_hours`, `coverage_pct`, `gap_hours`, `gap_value`, `ot_cover_margin` per §2.10; an over-delivered department yields a negative gap |
| `api/test/gates/p7/profitability-decomposition.spec.ts` | `margin = revenue − labour_cost − non_labour_cost` exactly; the explanatory lines carry their own row counts; revenue is attributed to `period_of_work`, not the invoice date; `cost_basis` switches the employer SS share in and out |
| `api/test/gates/p7/quotation-accept-preview.spec.ts` · `quotation-locked-after-send.spec.ts` | accept preview lists every `price_list_item` row (title/grade and person lines) before any write; accept without evidence → 422; a sent quotation rejects edits (409, DS-59 on B-7) |
| `api/test/gates/p7/non-labor-lines.spec.ts` | a usage row → one `non_labor` billing line → a separate invoice line from labour; kinds come from the lookup, adding one needs no code |
| `api/test/gates/p7/dependency-law.spec.ts` | `api/src/money/billing` imports nothing from `api/src/money/payroll` except its `index.ts`; `classification` imports nothing from `billing` (dependency-cruiser) |
| `api/test/authz/matrix*.spec.ts` (phase 7 rows) | issue / credit / accept-quotation only for the commercial owner and super admin; site roles see amounts `masked`; the `external` realm gets 403 on every `/billing/*`, `/invoices/*`, `/quotations/*`, `/profitability*` route |
| `api/test/gates/p7/seed-idempotent.spec.ts` · `profiles-complete-billing.spec.ts` | seeds twice → identical counts; every seeded contract passes the billing completeness assertions; the AMCO-shaped profile resolves `checkout_threshold` with non-empty bands |
| `app/test/pages/b01…b07.spec.tsx` | the seven screens against msw with OpenAPI examples; `grep -r "AMCO\|آمكو" app/src/pages/billing` returns nothing |

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm dev`)

1. Login as the commercial owner; run a billing run for one contract and July 2026 from B-1; lines appear with per-class totals and row counts; open «لماذا هذا الرقم؟» on a line and read the source, the buckets and the rate step.
2. Toggle one line non-billable with a reason; B-4 shows it under unbilled cost.
3. B-2: preview the invoice — the aggregated rows have no names, each states its source-line count; issue it; the number appears; B-1's lines read «مفوترة»; the period is locked on B-2 with the `PRD-INV-19` callout.
4. Re-open a day on that period (a flip preview from R-6 or a rejection); B-6 lists the correction with its cause; with the contract on `next_period_adjustment` the next draft invoice shows the adjusting line labelled with July; switch the contract's policy to `credit_note` and repeat: a draft credit note appears, the second approver picker excludes you.
5. B-5: pick the AMCO-shaped contract — the card shows `checkout_threshold` with its bands and a link to A-10; the sheet has three rows per employee; the Friday columns carry only OT-Holiday; the consolidation card shows the signed-vs-computed difference.
6. B-5: pick a default contract — the card shows `roster_comparison` and the same sheet layout; nothing on the screen names a client.
7. B-3: add a non-labor item of kind سقالات, record a usage against a package; B-2 preview shows it as a separate line.
8. B-4: contract × 12 months renders with the special-period gap and roster variance drill cards; the coverage tab answers the two questions for each department; recompute runs with progress.
9. B-7: create a quotation with a title line and a person line for an existing client; send it; accept it with an evidence file; the preview lists the price-list rows to be created; after confirming, A-4 shows the new dated price list and E-3 shows the person's pending rate proposal.
10. Log in as a site supervisor: amounts and rates are masked on B-1; log in as an external client rep: `/billing/*` is not in the navigation and returns 403.

## 4. Performance (PRD §7.1, §8.5)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Profitability | one commercial contract × 12 months, three years of history in the tables | **< 60 s** | `api/test/perf/profitability.perf.ts` (`@perf`) |
| Billing run | one department × one month, 456 workers | < 60 s | same |
| Invoice preview | 456 × 31 lines | < 3 s | same |

## 5. Evidence to record in `STATUS.md`

Test counts per file group (K1–K6 named individually), the four timing lines from §4, the AMCO golden totals as reproduced, the commit hash of the gate run, the list of `unconfirmed` parameters left in the seed, and confirmation that `client-review.md` was handed over.

## 6. Client-review checklist — this area is not yet reviewed (third meeting §7)

Hand this to the owner with the phase; every item is a parameter or a definition the client has not seen. Nothing on it blocks the build.

| # | Item | Where it lives | Shipped value |
|---|---|---|---|
| 1 | Invoice numbering format, tax rate, currency and document decimals (DD-10) | `legal_entity` / contract parameters | `INV-YYYY-NNNN`, 16 %, JOD, 3 dp — `unconfirmed` |
| 2 | Correction policy per contract (DD-18): credit note, next-period adjustment, or per-occurrence choice | `correction_policy` rule per contract | `next_period_adjustment` |
| 3 | Holiday recognition when a contract is silent (DD-8), and per holiday per client | `billing_recognition` | recognised when in the calendar |
| 4 | Whether monthly contracts bill the rest entitlement and unworked recognised holidays (`FR-BIL-3`) | `bills_rest_pay`, recognition | monthly yes, daily-wage no |
| 5 | Special-period billing face per client: bill the original hours or the reduced hours; and the sign convention of the gap line | `special_month_billing_face` | per contract; both supported |
| 6 | The roster-variance and coverage-commitment definitions (`spec.md` §2.9–§2.10) and which rate prices the gap | snapshot definitions | the plan's; traced |
| 7 | Quotation lifecycle: who prepares, who approves, what counts as acceptance evidence, whether a person-specific rate may differ from the title rate | `quotation` flow | preparer + approver; signed offer required |
| 8 | AMCO invoice basis: signed-paper total or computed total (س61), and the SV substitution rate | contract parameters | computed; SV rate `unconfirmed` |
| 9 | The three parallel-statement families (س48): which are still produced and by whom; whether the reconciliation classifier's verdicts match their meaning | reconciliation tool | verdicts as `spec.md` §2.13 |
| 10 | Non-labor kinds and whether cost rates exist for profitability | `non_labor_kind` lookup, `cost_rate` | the third-meeting list; cost optional |
| 11 | Cost basis for profitability: gross, or gross plus the employer SS share | `cost_basis` | gross plus employer SS |
| 12 | Unauthorised overtime on the invoice: held until resolved (the plan's choice) | `held_overtime_seconds` | held |
| 13 | Client approval before invoice issue where a chain exists, and who may override (`FR-WFL-4`) — **retired by PD-657 (30 Sep 2026)**; full-chain completion gates billing, with no override | `billing.invoice.issue_without_client_approval` (retired by PD-657) | commercial owner |
| 14 | The generic billing sheet (B-5) replacing the AMCO-named screen, and the quotations screen (B-7) — layout acceptance | screens | as wired |
