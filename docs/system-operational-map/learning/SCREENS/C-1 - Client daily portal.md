# C-1 - Client daily portal

## What is this screen?

an external client rep reviews one department/day, approves rows individually, rejects a row with a reason, and bulk-approves "all except flagged" with the count on the button.

## Why would I open it?

Let a client representative decide a daily approval when enabled.

## What must exist before I use it?

Client approval gate and pending in-scope item.

## What do I do here?

Approve or reject daily item.

## What changes after I use it?

Approval state may gate invoice issue.

## What normally comes before?

[[T-2 - Daily attendance sheet]]

## What normally comes after?

[[B-2 - Invoice builder]]

## Common confusion

Client approval gates billing, not payroll.

## Related concepts

[[Client Approval]], [[Daily Sign-off]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § C-1; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/portal/client-daily` · `app/src/pages/portal/C01ClientDaily.tsx` · portal / «بوابة العميل» (`screens.ts:165`)..
