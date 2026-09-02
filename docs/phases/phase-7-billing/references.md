# Phase 7 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 175–231 | §2.3 module map, dependency law | `billing` and `payroll` are siblings of `classification`; `billing` never imports `payroll` internals |
| 297–320 | §3.2.1 `commercial_contract`, `department.price_list_override_id`, `work_package`, `price_list`, `price_list_item` | the price basis, the package/PO dimension, the department override (K3) |
| 320–353 | §3.2.2 `employment_contract.billing_title_id` / `billing_rate` | the contract-level rate in the precedence chain |
| 353–426 | §3.2.3 `special_month_adjustment` (two faces), `client_roster_declaration` (`BR-24`) | the special-period gap and the variance inputs |
| 511–544 | §3.2.5 `day_classification`, `person_day_classification` | what the default classification source reads |
| 544–737 | §3.2.6 `payslip_line`, `rest_entitlement`, `settlement` | the cost side of profitability; the rest-pay hours billed under `FR-BIL-3` |
| **737–788** | **§3.2.7 billing tables** | `billing_line` (with `classification_source`, `adjusts_billing_line_id`), `non_labor_item`, `invoice`, `invoice_line`, `credit_note`, `credit_note_line`, `profitability_snapshot` — copied into `spec.md` §1 with the PRD's comments |
| 920–955 | §3.3 invariants | `INV-4` (one record, two prices, no double entry — and the v1.1 correction note), `INV-6` (truncation points), `INV-9` (row counts), **`INV-19`** |
| 1027–1075 | §4.3 template catalog | rows `billing_recognition`, `billing_ot`, `correction_policy` |
| 1146–1193 | §4.6 completeness check | the billing assertions: every billing title priced, every contract has a `correction_policy` |
| 1355–1385 | §5.2.4 special months (two faces, gap line), §5.2.5 client-roster translation and the variance report (`BR-24`) | the two variance lines |
| 1492–1584 | §5.4 classification engine | the buckets the default source maps to hour classes; `BR-1` continuity that every source must keep |
| **1887–1963** | **§5.7 billing & profitability** | §5.7.1 one record two prices and the (now reversed) AMCO exception; **§5.7.1a corrections after issuance**; §5.7.2 billable / cost transfer; **§5.7.3 non-labor lines and the `billing_ot = by_checkout_time` template**; §5.7.4 profitability and the two variance lines; §5.7.5 work package / PO; §5.7.6 mobilization (phase 1) |
| 2190–2201 | §6.6 billing screens | rows B-1 … B-6 |
| 2220–2254 | §7.1 performance | profitability < 60 s on one contract × 12 months × three years; the seeded dataset |
| 2282–2313 | §7.3–7.4 | sale rates and cost masked by role; external realm never reaches billing; audit of issue/credit |
| 2406–2428 | §8.3 case bank | Group **K**, phase gate 7 |
| 2436–2452 | §8.5 | profitability performance gate at P7 |
| 2452–2528 | §9 delivery plan | the P7 row and gate; "billing can follow a payroll-only go-live" |
| 2528–2555 | §10 risks | R14 (invoice tax / numbering, profitability dimensions untracked) |
| 2569–2592 | §11.2 decisions | DD-8, DD-10, DD-18 |
| 2613–2686 | §12.1 API sketch | `POST /api/invoices`, `POST /api/invoices/{id}/credit-notes`, `GET /api/profitability` and the two API-level laws |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 135–141 | `FR-ROS-5`, `FR-ROS-5a`, `FR-ROS-8` | special-month faces; client-roster translation with an intentional gap |
| 204 | `FR-FRI-11` | two-level holiday definition (payroll binding, billing per client) |
| 246 | `FR-WFL-4` | payroll decoupled from client approval; delay hits the invoice only |
| **249–263** | **§4.8 billing & invoicing** `FR-BIL-1` … `FR-BIL-9` | the requirement text for everything in this phase; `FR-BIL-6` AMCO; `FR-BIL-8` the parallel statements (س48) |
| 318–330 | `BR-15`, `BR-17`, `BR-21`, `BR-24` | payroll/billing separation; special months; OT hours still classified for billing; the coverage-vs-employment gap |
| 414–415 | §9.1 special months and billing parameters | per-client faces, sale rates, billing-title mapping, recognition, billable defaults |
| 425 | §9.3 extensibility | new billing line-item types without code change |
| **594–605** | **§10 Group K K1–K6** | the case bank for this phase (the table also carries J5, the two-price-layer shutdown case) |
| 667–710 | §14 open questions | **س48** (parallel families) and **س61** (AMCO invoice basis, SV rate) |
| 750 | §15 | untracked gaps: invoice tax / numbering, profitability dimensions |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` lines 142–151 | B-1 … B-6 rows; all P7 |
| `docs/screens.md` line 181 | build order row P7 |
| `design-guidelines.md` §4 tables, §8 stack | the dense billing tables; money mono/LTR |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | Where it lands |
|---|---|---|
| 69–91 | §2.2 no client-named screens; classification source as a parameter with three mechanisms; billing reads the source output; continuity holds | `classification_source` values, `billing_classification`, generic B-5 |
| 119–130 | §3 table: invoice templates are configuration, not screens; special treatment is a dated period | `invoice_template`, `special_period_adjustment` |
| 164–170 | §4.4 quotations screen and the quotation → contract → rate chain | `quotation`, `quotation_line`, B-7 |
| 170–181 | §4.5 client roster = coverage commitment; coverage report; gap effect on profit | `coverage_commitment_snapshot`, RP-5, the B-4 tab |
| 181–187 | §4.6 non-labor catalog on the invoice as separate lines | `non_labor_item` kinds, `non_labor_usage` |
| 250–269 | §6 Golden Triangle logistics is a separate module | out of scope; `invoice_line.service_ref` reserved |
| 269–285 | §7 contracts, quotations, invoicing, unbilled-paid, profitability not reviewed | the README warning; `gate.md` §6 |

## Analysis (evidence)

| Path | Lines | Use |
|---|---|---|
| `analysis/excel-05-analysis.md` | 381–400 (§8 the parallel statements, س48); 385–392 (Maint Sheet1 = the client-billing statement: 2.50 / 3.125, five billed≠paid gaps, ايهاب البايض billed-not-on-payroll, OT priced inconsistently); 531–533 | K1, K2 fixtures and the reconciliation classifier |
| `analysis/excel-07-analysis.md` | 149–155 (§2.8 JPMC Sheet1 / Sheet1(2): department rates 1.129 / 1.169, OT double-credited, cosmetic 12h/11h dailies, two reference chains); 274–290 (§6 AMCO xlsx + 31 signed daily sheets, HK/SV, night section, tenth-of-hour partials, the 0.6 h defect); 326 (FILO department strings encode the billing bucket) | K3, K4, K5 fixtures |
| `analysis/verification-analysis.md` | 135–151 (§5 the AMCO unit: 51 × 31 × 3, hours-only, `Z:\Share Data\ATTART INVOICES\…`); 305 (Maint Sheet1 Δ 3,346.22); 332 (shutdown DATA two price layers, Δ 84,500.13, J5); 350 (AMCO row of the pay-rules table); 426–427 ("Holiday" means Friday; signed paper is the arithmetically wrong number); 475, 481 | golden numbers for the K4 test; the س48 framing |
| `analysis/docs-analysis.md` §B.4 | — | the untracked billing gaps (tax, numbering, profitability dimensions) |

## Customer files and verification units (fixture sources)

| Path | Use |
|---|---|
| `docs/files-sent-from-them/AMCO Housekeeping 7-2026.xlsx` | the consolidated 3-row sheet: K4 golden totals (Regular / OT 2,071 / OT Holiday 1,759; total 12,485.5 h) |
| `docs/files-sent-from-them/AMCO Housekeeping 7-2026.pdf` | 31 signed daily sheets: IN/OUT times per person (the `checkout_threshold` input), JOB HK/SV (K5: عبدالعال سالم SV on 10, 13, 17, 24, 31 July), night section, the "6.3" notation |
| `verification-scripts/07/amco-housekeeping/` (`تحقق برمجي.md`, `AMCO Housekeeping 7-2026.py`) | the reproduction of the sheet and the 0.6 h finding; extraction logic for the fixture |
| `docs/files-sent-from-them/Maint_Salary_5_2026.xlsx` — sheet `Sheet1` and `May 2026 MHD Maint. MP (2)` | K1 (sale-rate statement) and the client plan (24 of 39 on 12×2) for the variance and coverage fixtures |
| `docs/files-sent-from-them/GAS_Salary_5_2026.xlsx`, `Cementra Salary_5_2026.xlsx` — `Sheet1` | K2 (legacy wage-scale recalcs — not billing) |
| `docs/files-sent-from-them/JPMC & Shadeeh Salary_7_2026.xlsx` — `Sheet1`, `Sheet1 (2)` | K3 (department-rate snapshots) |
| `docs/files-sent-from-them/Shutdown Salray 4_5 2026.xlsx` — `DATA` columns AO / AZ | J5 (two price layers on identical hours) — cross-cited from phase 5 |
| `verification-scripts/05/maint/`, `verification-scripts/05/gas/` | scripts that already parse those sheets (venv with `openpyxl` required) |

## Prototype code to reuse or move

| Path | Use |
|---|---|
| `packages/seed-data/billing.ts` (moved from `app/src/data/billing.ts` in phase 0): `BILLING_LINES`, `INVOICES`, `NON_LABOR`, `PROFITABILITY`, `WORK_PACKAGES`, `PRICE_LISTS`, `PRICE_ROWS` | `NON_LABOR` seeds the catalog; `INVOICES` shapes the historical drafts; the rest is replaced by computed data |
| `packages/seed-data/core.ts`: `HOUR_CLASSES` (7 prototype labels), `JOB_TITLES` (`saleRate`, `isBillingTitle`), `CLIENTS` (`invoiceTemplate`, `recognisesHolidays`, `billableDefault`, `specialMonthFace`) | label mapping for the wired screens; contract seeds already in phase 1 |
| `packages/seed-data/roster.ts`: `SPECIAL_MONTHS` (payroll/billing faces), `ROSTER_VARIANCE` (declared vs employed) | the shapes B-4 already renders; replaced by the snapshot rows |
| `app/src/pages/billing/B01BillingLines.tsx` … `B06CreditNotes.tsx` | the screens to wire; B-5 renamed |
| `app/src/ui/Trace.tsx` (`WhyThisNumber`) | the billing line trace |
| `app/src/nav/screens.ts` | add B-7 (`/billing/quotations`) and the RP-5 fixed-report id |

## Earlier phases this phase reads

| Folder | What |
|---|---|
| `phase-0-foundation/spec.md` §1.2, §2.7 | `override` / `exception_ledger_entry`, `reason_code`, `resolution_trace`; the audit spine |
| `phase-1-org-identity-access/` | contracts, price lists, packages, department overrides, lookups, `quotation_id` reservation |
| `phase-2-rostering/` | `client_roster_declaration`, the billing face of `required_hours`, `special_period_adjustment` |
| `phase-3-attendance/` | `attendance_record.billable`, `cost_charged_to_department_id`, `work_package_id`, `status`; the signed daily sheet (T-9); punch times for `checkout_threshold` |
| `phase-4-classification/` | the `ClassificationSource` interface and `roster_comparison`; `day_classification` |
| `phase-5-payroll/` | `payslip_line`, `rest_entitlement`, `accounting_period`, the override → payroll write path |
| `phase-6-workflow-portals/` | client approval station (gates the invoice when configured) |
