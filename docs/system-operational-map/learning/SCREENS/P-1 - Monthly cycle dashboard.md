# P-1 - Monthly cycle dashboard

## What is this screen?

the department × month matrix with close state, blocking counts by kind+owner, SLA breaches, and the target-day alert (never a lock).

## Why would I open it?

See a department-month's blockers and payroll state.

## What must exist before I use it?

Department/month scope.

## What do I do here?

Inspect matrix and open blocker details.

## What changes after I use it?

Guides month-end review and payroll work.

## What normally comes before?

[[T-4 - Employee month]], [[T-7 - Review queue]]

## What normally comes after?

[[P-2 - Payroll run]], [[P-11 - Period close]]

## Common confusion

A visible month may not have an accounting-period row until first run.

## Related concepts

[[Classification]], [[Month Close]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-1; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/cycle-dashboard` · `app/src/pages/payroll/P01CycleDashboard.tsx` · payroll / «الدورة والاحتساب» (`screens.ts:141`)..
