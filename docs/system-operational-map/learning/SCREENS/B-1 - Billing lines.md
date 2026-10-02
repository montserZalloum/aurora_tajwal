# B-1 - Billing lines

## What is this screen?

the `billing_line` register produced by a billing run, priced at sale rates, with the billable flag and cost-charged department; it is also where the run is launched.

## Why would I open it?

Price classified work into billable lines.

## What must exist before I use it?

In-force contract, complete classification, payroll run for payroll-derived parts.

## What do I do here?

Run billing and inspect or mark lines billable with reason.

## What changes after I use it?

Billing lines become invoice source.

## What normally comes before?

[[A-1 - Clients & commercial contracts]], [[A-4 - Price lists]], [[T-4 - Employee month]], [[P-2 - Payroll run]]

## What normally comes after?

[[B-2 - Invoice builder]], [[B-4 - Profitability]]

## Common confusion

No classification override is available for billing.

## Related concepts

[[Billing Line]], [[Classification]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § B-1; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/billing/lines` · `app/src/pages/billing/B01BillingLines.tsx` · billing / «الفوترة» (`screens.ts:156`)..
