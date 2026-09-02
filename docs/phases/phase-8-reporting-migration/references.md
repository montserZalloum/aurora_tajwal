# Phase 8 — references

Line numbers are for `docs/PRD.md` and `docs/requirements.md` at commit `2894954` (PRD v1.1). If a range does not match, grep the heading.

## PRD (`docs/PRD.md`)

| Lines | Section | Why this phase needs it |
|---|---|---|
| 86–101 | §1.6 success metrics | the metrics the reports must evidence: 100 % traced lines, 100 % reasoned deviations, "reports produced against configuration rather than code — 100 % of the new template set" |
| 231–255 | §2.4 stack | PDF via headless Chromium rendering the same React components; Excel via ExcelJS |
| 920–955 | §3.3 invariants | `PRD-INV-9` (filter-proof, range-proof aggregates with row counts), `INV-10`, `INV-17` |
| 788–870 | §3.2.8 | `override`, `exception_ledger_entry` (phase 0), `audit_event`, `resolution_trace` — the ledger and explorer read them |
| 544–737 | §3.2.6 | `advance`, `advance_installment`, `leave_balance`, `suspense_balance`, `internal_transfer` — what opening plans post into |
| 1086–1146 | §4.5 the resolution trace | the trace is part of the exceptions report and of any money report's "Why this number" |
| 1691–1720 | §5.5.4 leave | balance in days, contract-year anchor, sick lapses with the contract year (opening sick balances are not carried like annual ones) |
| 1736–1801 | §5.5.6 deductions, SS, tax, EOS | the EOS formula and DD-6; advances `BR-12` (remaining balance excludes scheduled installments); recovery write-off posts to RP-3 |
| 1994–2012 | **§5.9 reporting** | the three pieces (semantic layer · designer · export), the fixed-report list, the template dependency, the ISO numbered records |
| 2020–2051 | **§5.11 migration & opening balances** | the plan-level minimum set, the reconciliation report, `FR-MIG-2` hire date, overrides migrated as flagged overrides, no pre-go-live history |
| 2098–2113 | §6.2 row E-9 | the screen's content |
| 2201–2218 | §6.7 rows RP-1…RP-4 | the screens' content |
| 2220–2254 | §7.1 scale | dataset sizes for the report budgets; bulk entry first-class |
| 2293–2313 | §7.4 audit, retention | append-only, before/after, reads audited, partitions and the cold tier the explorer reads across |
| 2313–2330 | **§7.5 localization, RTL, bidi** | Western digits everywhere; LTR numerics; the bidi regression suite for PDF and Excel |
| 2330–2342 | §7.6 backup | exports and generated PDFs are evidence and in the backup set |
| 2406–2428 | §8.3 case bank — Group L row | L1–L10 as negative tests, continuous |
| 2436–2452 | §8.5 layer 5 | bidi in exports gated at P8; accessibility audit per phase |
| 2452–2528 | §9 delivery plan | the P8 row and gate; customer dependencies; the 45–65 person-hours of customer effort |
| 2528–2555 | §10 risks | R3 (hand-keying error), R5 (overrides laundered as facts), R10 (templates), R12 (June files) |
| 2569–2592 | §11.2 decisions | DD-6, DD-12, DD-13 |
| 2592–2611 | §11.3–11.4 | deliverables awaited (templates, control totals, June files); the six findings the record must show |
| 2613–2686 | §12.1 API sketch | `GET /api/reports/{key}/run`, `POST /api/report-templates`, `GET /api/profitability` |

## Requirements (`docs/requirements.md`)

| Lines | Section | Why |
|---|---|---|
| 267–279 | §4.10 migration & data-quality tooling | the manual-migration ruling, `FR-MIG-1`, `FR-MIG-2`, the validator catalog read as negative requirements |
| 279–289 | §4.11 reporting, UI, non-functional | generator replaces Crystal Reports; templates are the new forms; ISO numbered records; no email |
| 605–622 | §10 Group L | L1–L10 with their sources |
| 622–636 | §11 verification findings | the ~200-override ledger and the money-at-stake figures RP-3 must be able to show |
| 636–667 | §12–§13 | confirmed items 10–11 (report generator, migration validators, opening balances, hire date) |
| 667–710 | §14 open questions | the one surviving question (statements produced today) and why the migration questions dropped |
| 225 | `FR-PAY-4` | tax, EOS scope; EOS depends on `FR-MIG-2` |
| 259 | `FR-BIL-7` | the profitability report the catalog registers |

## Screens and design

| File | What |
|---|---|
| `docs/screens.md` line 74 (E-9), 153–164 (RP rows), 182 (build order P8) | the rows and device classes |
| `design-guidelines.md` §3 typography, §4 tables, §8 stack | density and numeric rules that the PDF path must reproduce |
| `app/AGENTS.md` (as rewritten in phase 0) | the wiring contract |

## Third meeting (`docs/third-meeting/تحليل الاجتماع الثالث — 1 أيلول 2026.md`)

| Lines | Section | What | Where it lands |
|---|---|---|---|
| 38–48 | §1.4 | report designer approved (query builder, drag fields, Excel export — replaces Crystal Reports); audit log approved with a visible timeline and six filters (employee, contract, attendance day, payslip, invoice, user) | RP-1, RP-4 |
| 170–181 | §4.5 | coverage commitment report and its profitability gap | RP-5 registered here, computed in phase 7 |
| 195–210 | §5.2 | override = action, exceptions ledger = immutable record | RP-3 reads the ledger, never the override alone |
| 269–283 | §7 | contracts, quotations, invoicing, profitability unreviewed | the fixed reports over them are marked *unreviewed* in the catalog |
| 298–320 | §9 | item 5: Excel files become automated tests; item 12: holiday calendar; item 13: June files | gate §6 |

## Left questions (`docs/left-questions.md`)

| Lines | What | Why |
|---|---|---|
| 20–34 | the single open question: statements produced today not in the 13 files | gates the template set; the catalog carries `awaiting_customer_layout` rows until answered |
| 36–49 | the six financial findings table | RP-3 and the SS-exceptions report must be able to show each kind |
| 63–71 | opening balances entered by hand + reconciliation; hire date needed for EOS; no pre-go-live history | E-9's design and the hire-date coverage report |

## Prototype code to reuse or wire

| Path | Use |
|---|---|
| `app/src/pages/portal/RP1ReportDesigner.tsx` | the field list (its `FIELDS` becomes the seed of `semantic_field`), the filter tree UI, the `PRD-INV-9` filtered-total callout — keep the UI, move the evaluation server-side |
| `app/src/pages/portal/RP2ReportRunner.tsx` | catalog, run params, history, schedules, the `ratio` never-summed rule |
| `app/src/pages/portal/RP3Exceptions.tsx` | KPI layout (reasoned %, chase list); its four synthetic kinds map onto ledger `domain`s |
| `app/src/pages/portal/RP4AuditExplorer.tsx` | entity picker, timeline, before/after panel; add `user` to the entity kinds |
| `app/src/pages/employee/E09OpeningBalances.tsx` | the plan-level cards; the reconciliation card (its ±0.5 tolerance is replaced by zero + explanations) |
| `app/src/ui/Trace.tsx`, `app/src/ui/DataTable.tsx` (`total`, footer row count), `app/src/ui/Num.tsx` | rendering; the PDF path renders these same components |
| `packages/seed-data/payroll.ts` (`ADVANCES`, `SETTLEMENTS`, `SS_ASSESSMENTS`), `employees.ts` (`DUPLICATE_CANDIDATES`) | fixtures for the opening-balance and ledger tests |

## Corpus and analysis (evidence)

| Path | Use |
|---|---|
| `analysis/verification-analysis.md` §13–§20 | the per-unit exception ledgers (~200 cells) → the standing-override register fixture and RP-3's expected kinds |
| `verification-scripts/05/*/تحقق برمجي.md`, `verification-scripts/07/*/تحقق برمجي.md` | per-file override enumerations with cell references (`source_ref` values) |
| `docs/files-sent-from-them/*.xlsx` | L-case fixtures: `Golden Salry_5_2026.xlsx` (L5, L6), `Maint_Salary_5_2026.xlsx` (L4, L7, L9, L10), `Shutdown Salray 4_5 2026.xlsx` (L2 42,368.42; السلف المصدر vouchers), `Tadamon_Salary 7 2026.xlsx` (L2, L3, the 2,650 mirage), `JPMC & Shadeeh Salary_7_2026.xlsx` (L1, L2), `GAS_Salary_5_2026.xlsx` (L4, L8) |
| `analysis/scripts/xl.py`, `dump.py` | extracting cell fixtures (needs the venv with `openpyxl`; see the project memory) |
