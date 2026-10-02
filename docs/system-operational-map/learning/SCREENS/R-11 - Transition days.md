# R-11 - Transition days

## What is this screen?

read-only rows `transition_day_override` produced by flips; the day's size is read off the two stored halves `outgoing_seconds`/`incoming_seconds`, never off `rule_applied` alone

## Why would I open it?

Audit days created by roster flips.

## What must exist before I use it?

A flip has produced transition rows.

## What do I do here?

Inspect transition-day evidence.

## What changes after I use it?

No pattern is changed here.

## What normally comes before?

[[R-6 - Roster flip]]

## What normally comes after?

[[R-7 - Required hours]]

## Common confusion

Transition rows are audit output, not a second flip.

## Related concepts

[[Roster Flip]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-11; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/transition-days` · `app/src/pages/roster/R11TransitionDays.tsx` · group «التخطيط والإسناد» · desktop · P2 (`screens.ts:121`)..
