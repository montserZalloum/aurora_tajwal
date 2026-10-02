# R-9 - Client roster declaration

## What is this screen?

the client's plan (D/N/OFF, duty strings like `12*2`) and Tajwal's employment roster are two separate objects; this screen is the translation layer — import previews the diff/unmapped codes and writes nothing until confirmed; mapping a code onto a pattern…

## Why would I open it?

Import the client's declared plan for a contract and department.

## What must exist before I use it?

Commercial contract, department and period.

## What do I do here?

Import and map declaration.

## What changes after I use it?

Variance can compare declaration with internal roster.

## What normally comes before?

[[A-1 - Clients & commercial contracts]], [[A-2 - Sites & departments]]

## What normally comes after?

[[R-10 - Roster variance]], [[T-13 - Roster mismatch]]

## Common confusion

Client declaration is not the internal assigned roster.

## Related concepts

[[Roster Assignment]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-9; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/client-declaration` · `app/src/pages/roster/R09ClientDeclaration.tsx` (+ `app/src/pages/roster/R09/`) · group «المطلوب والفروقات» · desktop · P2 (`screens.ts:119`)..
