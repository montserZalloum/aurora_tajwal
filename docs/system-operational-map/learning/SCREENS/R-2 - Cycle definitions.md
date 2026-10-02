# R-2 - Cycle definitions

## What is this screen?

a cycle = length + anchor date + ordered `(shift, days)` segments summing to the length; flipping is two work shifts in one sequence, not a flag

## Why would I open it?

Define repeat length, anchor and ordered shift segments.

## What must exist before I use it?

Site and shift types; optional department scope.

## What do I do here?

Create cycle and generate patterns for a period.

## What changes after I use it?

Generated pattern days become available to inspect and assign.

## What normally comes before?

[[A-2 - Sites & departments]], [[R-1 - Shift types]]

## What normally comes after?

[[R-3 - Pattern register]], [[R-5 - Assignment timeline]]

## Common confusion

Cycle is a repeat rule; generated pattern is dated output.

## Related concepts

[[Cycle]], [[Work Pattern]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-2; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/cycles` · `app/src/pages/roster/R02Cycles.tsx` · group «تعريف الروستر» · desktop · P2 (`screens.ts:112`). (Note `app/src/api/cycles.ts` is a **different** payroll `/pay-cycles` domain — R-2 uses `app/src/api/rostering.ts`, `R02:20-29`.).
