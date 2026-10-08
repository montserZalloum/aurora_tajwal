# R04-E-004 — A-4 cannot create a default/no-grade price cell

- Class: **product gap**.
- Severity: **P2 / medium-high** — all 104 R04C attendance lines for the four ungraded cohort contracts were held without rates; invoice preview could not produce an invoice.
- Role: U-152/admin (A-4 price-list owner); affected workflow: U-104/billing_owner (B-1/B-2).
- Expected: A-4 can represent the default/no-grade cell needed to price an employment contract whose actual `grade_id` is NULL, including regular and overtime classes (and `overtime_holiday` when earned), without changing the employee's contract grade.
- Actual: the A-4 grade selector offers the placeholder and QA-1 only; the Add row control remains disabled until a non-empty grade is selected. The price-list-item schema requires non-null `grade_id`, while the resolver correctly seeks an exact NULL contract-grade match. There is no supported UI choice or cell key for the required default/no-grade price.

Clean reproduction on `ed80c0d1` / fresh `tajwal_qa_e2e_r04c`: sign in as U-152/admin, open A-4 for the active July list `QA-PHX-R04-PL-01`, choose the Phosphate billing title, and inspect the grade options. The shared `inspectPriceListGradeOptions` action read only QA-1 and the blank placeholder (`noGradeChoiceAvailable=false`, `addRowDisabledWithoutGrade=true`). The existing QA-1 regular/hour cell was retained; no misleading QA-1 overtime cells were added for grade-NULL contracts.

Expected vs actual: the price resolver needs a key `(billing title, grade NULL, hour class, person NULL, uom hour)`; the only available A-4 cell is `(QA-PHX-R03-T1, QA-1, regular, person NULL, hour)`. The 66 packaged payable records created 104 exact-oracle class lines; all 104 are `held/no_rate`, with null `unit_rate` and `amount`, 0 billable lines and total amount NULL. B-2 returned `InvoiceBlocked` with 104 held lines, 42 open `unauthorised_overtime` review items, and `no_lines` because preview had 0 billable rows. The 42 open overtime review items are a separate expected workflow gate, not this A-4 defect.

Evidence: `data/action-smoke-a4-grade-picker.json`; `screenshots/r04c-a4-grade-picker.png`; `data/r04c-billing-config.json`; `data/r04c-billing-oracle.md:1-20`; `data/r04c-billing-actual-comparison.md:1-23`; `data/r04c-invoice-issue.json`; `sql/r04c-invoice-blocker-queues.txt`.

Source evidence: `app/src/pages/admin/A04PriceLists.tsx:172-175,629-648` requires a selected grade; `api/db/migrations/0102_lookups_and_price_lists.sql:183-192` declares `grade_id NOT NULL`; `packages/contracts/src/org.ts:583-589` validates a non-null ID; `api/src/money/billing/pricing/rate-resolver.ts:338-350` matches `grade_id IS NOT DISTINCT FROM` the contract grade.

The UI's inability to create the fixture was not worked around by SQL, by inventing a grade, or by changing contract behavior. No product code was changed during the run.

## Delta 5 resolution — fixed by PD-677

Owner ruling PD-677 (4 Oct 2026; main `fb6c37b0`) allows A-4 to save one «كل الدرجات» row for each list × billing title × hour class × person. The grade selector now offers this option, and U-152 saved the July all-grades regular and overtime cells for `QA-PHX-R03-T1` at the clearly labelled QA fixture rates 1.0000 and 1.5000 JOD/hour. No overtime-holiday hours were earned. The shared `a4` action smoke passed on r04d. This closes E-004; it does not prove those cells resolve through the successor's inherited predecessor-owned list, which is the separate R04-E-005 finding.

Evidence: `data/r04d-billing-config.json` (rate values, option workflow and source note); `screenshots/r04d-a4-all-grades-rate-matrix.png`; `data/action-smoke-a4-r04d.log`; `data/r04d-billing-pricing-context.json:24-50`. The r04d B-1 comparison still returned 104 `no_rate` lines because the list lineage did not match the successor contract; see `issues/R04-E-005-successor-inherited-price-list-unresolved.md`.
