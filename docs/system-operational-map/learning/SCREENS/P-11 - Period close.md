# P-11 - Period close

## What is this screen?

two-step close per department × month (propose → approve), workflow readiness for the already-frozen payment run, settled slips and current disbursement files, blocking items by kind+owner, reopen with reason, override a blocker, and the period's audit timeline.

## Why would I open it?

Close a department-month after P-2 freezes the final run, P-12 settles it, and P-10 prepares the payment files.

## What must exist before I use it?

Accounting period, frozen latest payment run, settled positive slips, current payment files, no open blockers, classification coverage.

## What do I do here?

Propose, withdraw, approve or reopen with required reasons/roles.

## What changes after I use it?

Approved close locks the month and snapshots its already-frozen run.

## What normally comes before?

[[P-2 - Payroll run]], [[P-12 - Settlement assembly]], [[P-10 - Disbursement]], [[T-7 - Review queue]]

## What normally comes after?

[[B-1 - Billing lines]]

## Common confusion

Proposer and approver differ; closed-month edits use sanctioned correction paths.

## Related concepts

[[Month Close]], [[Payroll Run]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-11; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/close` · `app/src/pages/payroll/P11Close.tsx` · payroll / «الصرف والإقفال» (`screens.ts:151`)..
