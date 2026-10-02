# T-7 - Review queue

## What is this screen?

twenty-nine queue kinds with due dates, escalation, assignee, per-kind admissible resolutions

## Why would I open it?

Resolve detected exceptions with the permitted action for each kind.

## What must exist before I use it?

Open item, loaded catalogues and unlocked period.

## What do I do here?

Assign, defer, escalate or resolve with admissible resolution.

## What changes after I use it?

Blockers can clear and downstream checks can proceed.

## What normally comes before?

[[T-5 - Attendance import]], [[T-6 - Punch inspector]], [[T-4 - Employee month]]

## What normally comes after?

[[T-6 - Punch inspector]], [[E-4 - Badge mapping]], [[A-17 - Overtime authorisations]], [[P-4 - Payslip]], [[P-11 - Period close]]

## Common confusion

Closing a queue item does not necessarily repair the underlying data.

## Related concepts

[[Review Queue]], [[Month Close]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § T-7; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/attendance/queues` (`screens.ts:131`) · `app/src/pages/attendance/T07ReviewQueues.tsx` · group «البصمة والتنظيف» · device `dual`..
