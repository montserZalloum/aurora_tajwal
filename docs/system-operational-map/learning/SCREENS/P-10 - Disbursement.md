# P-10 - Disbursement

## What is this screen?

per-channel payment instructions; complete channel coordinates, hold («موقف») / release, generate → export → transmit → recall/void a payment file; the exclusion equation is shown explicitly.

## Why would I open it?

Manage payment instructions and payment files.

## What must exist before I use it?

Settled settlement and payment channel/profile.

## What do I do here?

Review, hold/release, generate or transmit file as allowed.

## What changes after I use it?

Payment instructions and files record disbursement state.

## What normally comes before?

[[P-12 - Settlement assembly]], [[E-2 - Employee file]]

## What normally comes after?

[[P-11 - Period close]]

## Common confusion

A computed payslip is not yet a payment instruction.

## Related concepts

[[Payment Instruction]], [[Settlement]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-10; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/disbursement` · `app/src/pages/payroll/P10Disbursement.tsx` · payroll / «الصرف والإقفال» (`screens.ts:150`)..
