# R-8 - Special months

## What is this screen?

a special period is a dated **window** `[valid_from, valid_to)`, not a month; payroll face is the row's own `(adjust_kind, adjust_value)`, billing face resolves through the client's contract unless this window overrides it

## Why would I open it?

Declare dated special-period adjustments.

## What must exist before I use it?

Site; pattern optional.

## What do I do here?

Set a special window or adjustment.

## What changes after I use it?

Projection and classification can use the dated adjustment.

## What normally comes before?

[[A-2 - Sites & departments]], [[R-3 - Pattern register]]

## What normally comes after?

[[R-7 - Required hours]], [[T-4 - Employee month]]

## Common confusion

A special-period adjustment is not a new roster assignment.

## Related concepts

[[Required Hours]], [[Work Pattern]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-8; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/special-months` · `app/src/pages/roster/R08SpecialMonths.tsx` (+ `R08SpecialMonths.help.tsx`) · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:118`)..
