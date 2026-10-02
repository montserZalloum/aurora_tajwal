# B-6 - Credit notes

## What is this screen?

post-issuance corrections; route a `client_choice` to credit note or next-period adjustment; create a manual credit note from an eligible invoiced line; approve (second user) / issue / void; show the resulting document.

## Why would I open it?

Correct an issued invoice under the approval flow.

## What must exist before I use it?

Issued invoice and invoiced original line.

## What do I do here?

Route correction, create/approve credit note or next-period adjustment.

## What changes after I use it?

Invoice correction affects later billing/profitability views.

## What normally comes before?

[[B-2 - Invoice builder]]

## What normally comes after?

[[B-4 - Profitability]]

## Common confusion

Do not edit an issued invoice in place.

## Related concepts

[[Billing Line]], [[Month Close]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § B-6; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/billing/credit-notes` · `app/src/pages/billing/B06CreditNotes.tsx` · billing / «الفوترة» (`screens.ts:161`)..
