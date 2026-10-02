# A-21 - Reason codes

## What is this screen?

the single catalogue of reason codes across every domain the product's `useReasonCodes('<domain>')` call sites read — attendance correction, settlement, deduction, closure, billing, identity merge, payroll, workflow, close, overtime authorisation; **view +…

## Why would I open it?

Provide auditable reasons for corrections and decisions.

## What must exist before I use it?

No prior entity required.

## What do I do here?

Create domain-specific reason codes.

## What changes after I use it?

Later adjustment, close and correction actions can record reasons.

## What normally comes before?

—

## What normally comes after?

[[T-8 - Attendance adjustments]], [[P-11 - Period close]]

## Common confusion

A reason code records why; it is not the correction itself.

## Related concepts

[[Review Queue]], [[Month Close]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § A-21; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/admin/reason-codes` · `app/src/pages/admin/A21ReasonCodes.tsx`.
