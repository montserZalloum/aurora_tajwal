# B-2 - Invoice builder

## What is this screen?

aggregate a contract/work-package/period's `billing_line` source rows by title/class, preview subtotals/tax/grand total and blockers, create a draft, issue it with a number, and run the supersede request/approve flow.

## Why would I open it?

Turn eligible lines into a draft and issued invoice.

## What must exist before I use it?

In-force computed-basis contract and eligible lines.

## What do I do here?

Preview, draft, issue or request supersede.

## What changes after I use it?

Issued invoice feeds profitability and correction routes.

## What normally comes before?

[[B-1 - Billing lines]]

## What normally comes after?

[[B-4 - Profitability]], [[B-6 - Credit notes]]

## Common confusion

Invoice issue has gates, and supersede has a separate request/approval flow; a draft is not issued.

## Related concepts

[[Billing Line]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § B-2; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/billing/invoice-builder` · `app/src/pages/billing/B02InvoiceBuilder.tsx` · billing / «الفوترة» (`screens.ts:157`)..
