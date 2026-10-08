# R04-E-005 — successor cannot resolve its inherited predecessor-owned price list

- Class: **product defect**.
- Current status: **fixed and verified on Delta 7 / r04e**.
- Severity: **P1 / high** — every priced B-1 line for all four cohort employees remained held, so billing produced no billable lines and invoice preview could not proceed.
- Roles: U-152/admin saved the A-4 tariff cells; U-133/hr saved the E-3 contract successors; U-104/billing_owner ran B-1 and reached B-2.
- Expected: the active commercial successor selected by E-3 can use its inherited, active predecessor-owned A-4 price list. The list contains a valid all-grades fallback for the NULL-grade contracts and should resolve exact hourly regular/overtime prices.
- Actual: the successor points at that active list, but the list's `commercial_contract_id` is the predecessor ID. The resolver accepts a pointer only when the price list's owner ID equals the current successor contract ID. It therefore finds zero candidate cells and holds all lines as `no_rate`.

## Clean reproduction

On build `fb6c37b0` (merge commit `ee754db5`) in fresh `tajwal_qa_e2e_r04d`:

1. As U-152/admin, create/activate `QA-PHX-R04D-PL-01` for billing title `QA-PHX-R03-T1`; add the PD-677 all-grades cells for regular at 1.0000 and overtime at 1.5000 JOD/hour. These are explicitly synthetic QA rates because the retained Phosphate packet contains no tariff.
2. As U-133/hr, save the Phosphate July work-package successor for QA-E01–QA-E04 through E-3 and leave grade blank/NULL.
3. After approval routing, as U-104/billing_owner run B-1 for July. Run `01M4443W9TB19HBZH3ACTN6DXM` completes with 104 attendance lines and 2,663,100 seconds; all 104 are held `no_rate`, with null rate, amount and `price_list_item_id`. Independent readback finds zero resolver candidate cells.

The oracle was saved before opening the B-1 result. Its 104 line quantities match exactly, but the expected QA-rate amount total is JOD 768.7500 (regular JOD 681.7500 + overtime JOD 87.0000); actual billable total is null because every line is held. All 104 expected price-list-item IDs are absent from actual lines.

## Evidence and source

- Setup/rate cell and successor readback: `data/r04d-billing-config.json`; `data/r04d-billing-pricing-context.json:1-50`; `screenshots/r04d-a4-all-grades-rate-matrix.png`; `screenshots/r04d-e3-successor-grade-and-package-picker.png`.
- Oracle and per-employee/hour-class comparison: `data/r04d-billing-oracle.md:1-21`; `data/r04d-billing-actual-comparison.md:1-24`; line-level details in `data/r04d-billing-actual-comparison.json`.
- Run/readback: `data/r04d-billing-actual-comparison.json`; `data/r04d-billing-pricing-context.json:52-150`; `sql/1791141229850-r04d-billing-actual-lines-readback.txt`.
- Product rule path: A-1 states that a successor chooses among predecessor lists (`app/src/pages/admin/A01Clients.tsx:163-170`); successor creation inherits `predecessor.price_list_id` (`api/src/kernel/org/commercial-contract.service.ts:182-185`); resolver lineage requires the selected list's commercial contract ID to equal the current contract ID (`api/src/money/billing/pricing/rate-resolver.ts:154-173`), and the item lookup also joins the list to that current ID (`rate-resolver.ts:330-355`).

This is separate from R04-E-004: PD-677 now creates the all-grades cells successfully, but the successor's allowed inherited pointer cannot resolve them. No product code was changed during the QA run.

## Delta 6 retest status — upstream approval blocker (historical)

Owner fix `35a05855` is present in the merged `abc1962c` build, but the r04e end-to-end retest could not reach B-1: the required T-2 approval route does not render (R04-E-006), and the distinct A-17 authorization cannot be created because its owning-role pickers have no cohort employee and the requester list is denied (R04-E-007). The independent billing oracle deliberately refuses to treat unapproved rows as a valid comparison. No B-1 run was created/read on r04e, so the inherited-list pricing fix is **not verified here** and this issue remains product, fixed-pending-retest.

Evidence for the upstream stop: `data/r04e-t2-approval-diagnostic.json`, `data/r04e-a17-picker-diagnostic.json`, and `data/r04e-t7-owner-queue-postread.json`. There is no r04e oracle, B-1 actual comparison, B-2 preview, invoice number or invoice total.

## Delta 7 retest status — fixed and verified

As U-104, B-1 on the completed r04e approval chain resolved the successor's inherited predecessor-owned price list. The independent oracle was written before the B-1 run read. All 63 expected packaged record/class lines selected the expected A-4 all-grades `price_list_item_id` and matched the expected unit rate; `no_rate` count is 0. The 41 additional lines use the valid overtime cell as well, but are separately classified under R04-E-008 because they are held/non-billable for unauthorised overtime. Thus **R04-E-005 passes its retest**; it is no longer fixed-pending-retest, while the overall B-1 amount gate fails on R04-E-008.

Evidence: `data/r04e-billing-oracle.md`; `data/r04e-billing-actual-comparison.md`; `data/r04e-billing-actual-comparison.json`; B-1 run `01M45EHCAVN2T3V80S684VNQYW` in `data/r04e-billing-run-after-approval.json`. The A-4 regular/overtime IDs and amounts appear in the line-level comparison. No product source was changed in this QA run.
