# Phase 8 — exit gate

## 1. PRD §9 gate, verbatim

> Reconciliation report matches customer control totals; **EOS returns a figure that a hand calculation confirms** *(v1.1 — "a real figure" passes on a wrong non-zero number)*; bidi suite green on PDF and Excel

## 2. Automated — `pnpm gate:phase 8` (plus `pnpm gate` green)

| Test file | Proves |
|---|---|
| `api/test/gates/p8/reconciliation-control-totals.spec.ts` | a seeded batch of 60 plans and its exact control set reconcile to `match` on every key with `difference = "0.0000"`; then **one advance plan is mistyped by 10.0000** → key `advances_withheld_total` is `mismatch` with `difference = "10.0000"`, `post()` is refused with `ReconciliationIncomplete` naming the key; `explain(key)` with a reason → `explained`, values unchanged, `post()` allowed only with `control_source = customer` (or the `internal_close` sensitive permission); after posting, the live-table recomputation equals the plan-based value for every key |
| `api/test/gates/p8/eos-hand-calculation.spec.ts` | fixture person: `hire_date = 2019-03-01`, `ss_enrolled_on = 2022-01-01`, `as_of = 2026-09-01`, last basic wage `480.0000`. **Hand calculation written in the test**: service = 90 months → `90 ÷ 12 × 480 = 3,600.0000`; pre-enrolment service = 34 months → `34 ÷ 12 × 480 = 1,360.0000`. The phase 5 `eos` template with the shipped defaults returns **`3,600.0000`** for a non-enrolled person and **`1,360.0000`** for the enrolled one; a person with `hire_date` missing cannot exist (NOT NULL) and the coverage report counts unverified hire dates; both parameters are asserted to be tagged `unconfirmed` (DD-6) |
| `api/test/gates/p8/bidi-excel.spec.ts` | the produced `.xlsx` is re-read with ExcelJS: `views[0].rightToLeft === true`; header cells equal the Arabic labels byte-for-byte; money/hours cells are `typeof number` with `numFmt` `#,##0.0000` / `0.00`; `-142.74` is a negative number, not text; a date cell is a date; the mixed cell «عمر السكري — 82308» round-trips; the totals row carries a row-count cell equal to `total_row_count`; a masked `national_id` exports as the mask; the `معلومات` sheet has template key, version, run id, scope summary |
| `api/test/gates/p8/bidi-pdf.spec.ts` | the produced PDF, text-extracted: each cell's text is in logical order (Arabic label then LTR numeric); the day axis of a calendar strip reads day 1 leftmost; the embedded font list includes IBM Plex Sans Arabic and no fallback font; screenshot diff of the statement and the reconciliation report against `api/test/fixtures/p8/bidi-baselines/` within the approved threshold |
| `api/test/gates/p8/inv-09-report-totals.spec.ts` | for every fixed report and one authored template: totals equal a direct SQL `SUM` over the full filtered set; page 1 and page 3 return identical totals and `row_count`s; a filter changes `total_row_count` and the totals together; a `ratio` field in `totals` is rejected at publish and at run |
| `api/test/gates/p8/filter-property.spec.ts` | 1,000 random rows × 200 random filter trees: the compiled SQL and the in-memory predicate agree |
| `api/test/gates/p8/semantic-visibility.spec.ts` · `scope-in-reports.spec.ts` · `export-masked.spec.ts` | a role with `person.national_id = masked` gets the mask in preview rows, in the run rows, in the `.xlsx` and in the PDF text; a `hidden` field is absent from `GET /semantic-fields` and a definition naming it is 422; a site-scoped user's run contains no other site's rows and its totals equal the scoped `SUM`; a run's export re-checks scope at download time |
| `api/test/cases/l/l01-headers-lie.spec.ts` … `l10-unexplained-anchors.spec.ts` | each Group L case as spec §2.9 states it, on the paste path or on the totals; every test cites its `requirements.md` §10 line |
| `api/test/gates/p8/advance-plan-balance-br12.spec.ts` | `=1000/3` with one installment posted before cutover: installments `333.3333 / 333.3333 / 333.3334`; remaining balance `666.6667`; a plan whose installments do not sum to the total is 422; after posting, phase 5's balance function returns `666.6667` and the next payslip's `advance_repayment` line is `333.3333` |
| `api/test/gates/p8/four-eyes.spec.ts` · `opening-balance-post-close.spec.ts` · `posting-transaction.spec.ts` · `sick-balance-rejected.spec.ts` | verify by the enterer → 409; a plan for a person whose department has a closed period at or after the as-of → `OpeningBalanceAfterClose` with the فروقات pointer; a failure in the 40th plan rolls back all 60; a sick-leave opening balance is rejected unless the type carries over |
| `api/test/gates/p8/paste-diff-applies-nothing.spec.ts` | `POST …/paste` creates zero plans and returns the diff; rows with errors are listed and skipped on apply; the sheet's total row is reported and ignored |
| `api/test/gates/p8/override-migration.spec.ts` | the 40-row register → 40 `override(status = applied, source_ref ≠ null)` + 40 `exception_ledger_entry`; the 6 `MIG-UNEXPLAINED` rows appear in `GET /reports/exceptions-ledger?unexplained=true`; voiding one and re-applying with a real reason writes two more ledger entries and edits none; a personal-rate row also produces a person-scope rule draft |
| `api/test/gates/p8/exceptions-ledger-report.spec.ts` | RP-3 rows carry actor, reason, computed, applied, delta, subject and domain; KPI "reasoned %" counts `MIG-UNEXPLAINED` as unreasoned; totals state row counts; the report is read-only (no mutating endpoint under `/reports/exceptions-ledger`) |
| `api/test/gates/p8/audit-explorer.spec.ts` | picker returns the six kinds + `rule_set`; a person's timeline shows the create/update/read events across two partitions in order with `before`/`after`; the server-side diff lists changed fields only; `include_reads=false` hides reads |
| `api/test/gates/p8/report-run-lifecycle.spec.ts` · `schedule-notifications.spec.ts` | queued → running → succeeded with SSE events; `scope_snapshot` stored; a scheduled firing creates a run and one `notification` per recipient; `grep -rE 'nodemailer|smtp' api/src` is empty |
| `api/test/gates/p8/fixed-catalog-complete.spec.ts` | every key in spec §2.4 exists as a `report_template(kind = fixed)` with the stated `review_state`; `payslip_statement` and `monthly_statement` are `awaiting_customer_layout` until a layout is bound |
| `api/test/gates/p8/print-token.spec.ts` | a print token is single-use and expires in 60 s; the print route without a token is 401 |
| `app/test/pages/rp1.spec.tsx` · `rp2.spec.tsx` · `rp3.spec.tsx` · `rp4.spec.tsx` · `e09.spec.tsx` | the wired pages against msw with OpenAPI examples; **`grep -nE '\.reduce\(' app/src/pages/portal/RP1ReportDesigner.tsx app/src/pages/portal/RP2ReportRunner.tsx app/src/pages/portal/RP3Exceptions.tsx app/src/pages/employee/E09OpeningBalances.tsx` returns nothing** (no client-side totals); exports are links, not blobs |

## 3. Manual — in the running app (`pnpm db:up && pnpm db:migrate && pnpm db:seed && pnpm -C app build:print && pnpm dev`)

> **Amended at T18 (A-15, R-2, R-12, R-14, R-16/A-10 — one PD at landing).** Items 3, 4, 5, 6 and 7 below carry the ruled wording; the §2 rows keep their test files, and where a row's prose differs from `P8-RULINGS.md` A-15 (R-9's mistype, R-4's EOS figures 3602.1355 / 1362.7926, embedded fonts ⊆ {IBM Plex Sans Arabic, JetBrains Mono}, `SameActor` 409, two-hands override migration, polled progress, 401 print tokens, in-file fetch stubs) the ruling is the record. The build of the print bundle is part of the preamble (A-15 / R-13).

1. RP-1 as the payroll accountant: pick root «الرواتب», add columns, add a filter group (site = JPMC AND held = yes), group by site, tick `net` in totals; the preview's footer states the row count and the amber callout shows filtered vs unfiltered counts from the server; try to tick «الهامش %» → disabled with the ratio hint; save as draft, publish; the template appears in RP-2's catalog.
2. RP-2: run it with a period; the SSE progress bar completes; page through rows — totals and row count stay identical; export Excel and open it: the sheet is right-to-left, numbers are numbers (select a column, Excel's status bar shows a SUM), the totals row has its row count, the second sheet shows run metadata; export PDF: Arabic renders in Plex, numbers read LTR, negatives red-500 mono.
3. RP-2 as a site-scoped user holding the root's read permission (R-14 — the seed's site-scoped payroll accountant `p8.site-payroll`): the same template returns only that site's rows and totals.
4. RP-2 schedules: create a weekly schedule with two recipients (the picker lists only users the schedule may name — T18-1); trigger it (R-2: set its `next_run_at` to the past with psql; the sweep fires it); both receive an N-1 notification; the run appears in history as `مجدول`.
5. RP-3 (after the fixture register is migrated through `POST /overrides/migrate` by one user and approved by a second — R-16/A-10): filter by `unexplained`; the chase list shows the 6 migrated rows; open one → lands on its subject screen; void and re-apply with a reason → the row leaves the chase list and two new ledger rows appear; nothing in RP-3 is editable.
6. RP-4 (R-12): actor = the payroll accountant, action = read, show reads on → step 2's `report_run` read event is listed; pick «موظف» → a person → the timeline shows create/update events with before/after.
7. E-9: open a batch as-of `2026-09-01`; paste the fixture advance sheet (mapping dialog: job number, total, voucher, posted, scheduled, unit = JOD); the diff shows one L8 date error and one L3 name warning; apply; a second user verifies (the enterer's verify button is disabled); supply the control totals from the fixture sheet with a document; reconcile → all `match`; **re-key ANOTHER advance plan's posted installment +10 and its next scheduled installment −10** (A-15/R-9) → reconcile → both affected keys `mismatch` ±`10.0000`; explain BOTH with a reason → `explained`; post → confirm dialog lists counts per kind → batch locked («مقفل»), E-6 for the `=1000/3` person (no other advance) shows the advance balance `666.6667` and the suspense balance; export the reconciliation report (PDF and Excel).
8. E-9: try to add a plan for a person in a department whose period is closed → the error names the فروقات path.
9. `docs/ops/records/` lists the numbered forms and the migration runbook; the runbook's steps match what step 7 did.

## 4. Performance (PRD §7.1 dataset; `PLAN` budgets from spec §7)

| Target | Dataset | Budget | How |
|---|---|---|---|
| Authored report, first page with totals | 25,000 rows | < 10 s | `api/test/perf/p8/report-run.perf.ts` |
| Excel export | 25,000 rows | < 30 s | `export-xlsx.perf.ts` |
| Payslip statement PDF, one client | 456 slips | < 20 s | `statement-pdf.perf.ts` |
| RP-3 for one period | three-year ledger | < 3 s | `exceptions-ledger.perf.ts` |
| Audit timeline, one person | three years, cold partitions included | < 1 s | `audit-timeline.perf.ts` |
| Reconciliation | 650-person batch, all kinds | < 5 s | `reconcile.perf.ts` |
| Profitability | phase 7's budget | < 60 s | re-run phase 7's perf file |

## 5. Evidence to record in `STATUS.md`

Test counts per file group; the perf lines; the reconciliation output of the manual step 7 (keys, statuses, the explained difference); the EOS numbers and the two `unconfirmed` tags; the bidi baseline hashes; the list of `awaiting_customer_layout` templates; the commit hash of the gate run.

## 6. Customer dependencies and what to do without them

| Dependency (PRD §11.3, §9) | Gates | Without it |
|---|---|---|
| **New report/statement templates** («انسَ القديم») | the `payslip_statement` / `monthly_statement` layouts; success metric "100 % of the new template set" | Build and gate against the fixed reports and a sample layout (R10). Slots stay `awaiting_customer_layout`; each delivered template becomes a `P8-TPL-nn` task. The gate passes without them; the acceptance report states which layouts are pending. Escalate the delivery in `STATUS.md` → Open blockers with the one surviving question from `docs/left-questions.md`. |
| **Control totals** for reconciliation | `reconciled` status of the real batch (P9) | The gate uses the fixture set. For the real batch, the migration team's own control sheet runs with `control_source = internal`; the batch cannot close as reconciled until customer figures replace it or the `internal_close` permission is used with a recorded reason. |
| **June 2026 files** | strengthen phase 5's gate | Not needed here; note in the handoff that cross-month advance/«نقل» continuity is proven only by the synthetic month-boundary cases. |
| **Holiday calendar for the year** (third meeting §9 item 12) | statement layouts showing PH | Seeded 2026 calendar remains; flagged `unconfirmed`. |
