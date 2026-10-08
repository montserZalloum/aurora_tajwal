# R04-E-008 — unauthorised overtime remains held after T-7 accepts it

- Class: **product defect** under the Delta 7 owner oracle.
- Severity: **P1 / high** — the 51.75 hours that must remain billable at the regular rate are omitted from billable lines, and the resulting 41 holds prevent invoice issue.
- Roles: U-112/department_head resolved the 41 source-less OT items as unauthorised; U-140/project_manager created the source-backed QA-E03 authorization; U-104/billing_owner ran B-1 and previewed B-2.
- Expected: every overtime hour remains in the billing quantity. Only the 6.25 hours covered by the QA-E03 authorization may receive the 1.5000 JOD/h OT premium; the other 51.75 hours are included at the 1.0000 JOD/h regular rate. The payable-seconds oracle is 739.75 hours and 742.8750 JOD before tax.
- Actual: B-1 emits 41 extra overtime lines with `status=held`, `hold_reason=unauthorised_overtime`, `billable=false`, and `unit_rate=1.5000`. The matched price-list item exists; there are no `no_rate` lines. The 63 billable lines total 688.00 hours (681.75 regular + 6.25 authorized OT), for 691.1250 JOD. B-2 preview refuses with `InvoiceBlocked`, `held_lines` count 41; no invoice is issued.

## Clean reproduction

On `abc1962c` in guarded `tajwal_qa_e2e_r04e`:

1. Configure the active July all-grades A-4 cells at the explicitly labelled QA rates: regular 1.0000 and overtime 1.5000 JOD/hour. As U-133, attach the Phosphate July work package to the four successor contracts with grade blank.
2. Import/classify attendance and complete July approval routing as U-112, U-140, and U-171. Resolve 41 July OT items in T-7 as unauthorised. As U-140, create the source-supported QA-E03 2026-07-25, 6.25-hour authorization with U-112 as distinct requester. Its classification change automatically closes that item as `authorisation_attached`; complete the reopened July 25 approval chain.
3. Write the independent payable-seconds oracle before opening B-1. It reports 63 expected record/class lines, 739.75 packaged hours, and 742.8750 JOD. As U-104, run B-1 for July: run `01M45EHCAVN2T3V80S684VNQYW` completes with 104 lines, 41 held, 0 `no_rate`; all-line quantity sums to 739.75 hours, but 688.00 hours are billable at 691.1250 JOD and held-line amount is 77.6250 JOD.
4. As U-104, open B-2 preview. It returns `InvoiceBlocked` with `held_lines` count 41 and does not issue an invoice.

| Employee | Unauthorised OT | Expected regular amount | Actual line | Actual held amount |
|---|---:|---:|---|---:|
| QA-E01 | 11.25 h | 11.2500 JOD | held at 1.5000; not billable | 16.8750 JOD |
| QA-E02 | 12.25 h | 12.2500 JOD | held at 1.5000; not billable | 18.3750 JOD |
| QA-E03 | 13.50 h | 13.5000 JOD | held at 1.5000; not billable | 20.2500 JOD |
| QA-E04 | 14.75 h | 14.7500 JOD | held at 1.5000; not billable | 22.1250 JOD |
| **Total** | **51.75 h** | **51.7500 JOD** | **held / excluded** | **77.6250 JOD** |

## Written basis and evidence

PRD-INV-21 prohibits an overtime premium without an authorization (`docs/PRD.md:980`). PRD §5.3.8 says both overtime halves remain visible to billing and that authorization controls the premium, not whether the hour exists (`docs/PRD.md:1532-1536`). PD-17 states billing line amounts truncate to four decimal places and JOD invoice totals use three (`docs/phases/DECISIONS.md:54`).

- Oracle written before any B-1 run read: `data/r04e-billing-oracle.md`, `data/r04e-billing-oracle.json`.
- B-1 line-by-line quantity/rate/amount/price-list-item/status comparison, all 41 extra held rows, billable/held sums and run totals: `data/r04e-billing-actual-comparison.md`, `data/r04e-billing-actual-comparison.json`.
- B-1 UI result/screenshot: `data/r04e-billing-run-after-approval.json`, `screenshots/r04e-billing-after-client-approval.png`.
- B-2 refusal body and preview: `data/r04e-invoice-issue.json`, `screenshots/r04e-b2-july-held-billing.png`.
- A-17 source authorization and its T-7 automatic close: `data/r04e-a17-e03-jul25-authorization-u140.json`, `data/r04e-t7-a17-auto-reconcile-readback.json`.

The refusal is a downstream safeguard, not a separate defect: it prevents issue while these wrongly held billing lines remain unresolved. No product code or database rows were changed to work around the result.

## Delta 8 resolution — fixed and verified by PD-679

Owner ruling (5 Oct 2026): PD-679 amends PD-484. A T-7 accepted_unauthorised resolution releases the item’s overtime seconds from the held twin and merges them into the record’s regular billing line at the regular rate. The line remains billable and its trace names the review item. Open items retain the held twin.

Retest: PASS. On merged main 572011e5 (r04e), U-104 reran B-1. All 63 oracle lines matched; run totals had 0 held/0 no-rate, 2,663,100 seconds, and exact billable line sum JOD 742.8750. The 41 accepted items appear on regular-rate lines with trace accepted_unauthorised overtime → regular rate and item ids. B-2 preview is unblocked. Evidence: data/r04e-billing-actual-comparison.md:1-19; sql/r04e-billing-accepted-unauthorised-trace-readback.txt; screenshots/r04e-billing-after-client-approval.png. Authority: docs/phases/DECISIONS.md:947.
