# R-10 - Roster variance

## What is this screen?

heads and seconds only, no `priced` field, no client-side price; the gap is **declared minus employed** (PD-91); a negative gap is a real answer; every total/count is the server's over the whole filtered set (INV-9); a client is always chosen because a…

## Why would I open it?

Compare the client's plan with Tajwal's internal roster.

## What must exist before I use it?

Client and period; declaration for meaningful comparison.

## What do I do here?

Inspect differences.

## What changes after I use it?

No roster assignment is changed here.

## What normally comes before?

[[R-9 - Client roster declaration]], [[R-5 - Assignment timeline]]

## What normally comes after?

[[T-13 - Roster mismatch]]

## Common confusion

Variance is a comparison, not an assignment editor.

## Related concepts

[[Roster Assignment]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-10; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/variance` · `app/src/pages/roster/R10Variance.tsx` · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:120`)..
