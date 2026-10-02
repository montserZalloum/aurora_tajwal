# E-4 - Badge mapping

## What is this screen?

case A1 — one man may hold several disjoint identifiers (internal reference, client badge on a device, BioTime id at a site) unique only within `(kind, scope, period)`, plus a queue of badges seen on a device that matched nobody. Stated rule: «الرقم بلا…

## Why would I open it?

Resolve a device badge to the right person.

## What must exist before I use it?

Approved person; registered device or site for manual mapping.

## What do I do here?

Map, dismiss or review unresolved badge.

## What changes after I use it?

Previously unresolved punches can be attributed on import rerun.

## What normally comes before?

[[T-5 - Attendance import]], [[A-15 - Fingerprint devices & enrolment]]

## What normally comes after?

[[T-5 - Attendance import]], [[T-6 - Punch inspector]]

## Common confusion

A badge mapping does not itself create an attendance record.

## Related concepts

[[Attendance Pairing]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § E-4; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/employee/id-mapping` · `app/src/pages/employee/E04IdMapping.tsx` · group «الهوية والربط» · desktop · P1 (`screens.ts:102`)..
