# P-12 - Settlement assembly

## What is this screen?

assemble a person's slips (free-date halves + sibling contracts) into ONE `settlement`, then apply `TRUNC(net,2)` exactly once and mint ONE payment instruction.

## Why would I open it?

Combine computed slips into person settlements.

## What must exist before I use it?

Computed/approved slips.

## What do I do here?

Assemble and settle.

## What changes after I use it?

Net payable can mint one payment instruction.

## What normally comes before?

[[P-2 - Payroll run]], [[P-4 - Payslip]], [[P-7 - Settlements & differences]]

## What normally comes after?

[[P-10 - Disbursement]]

## Common confusion

Payroll calculation and settlement are separate steps.

## Related concepts

[[Settlement]], [[Payment Instruction]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-12; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/settlement-assembly` · `app/src/pages/payroll/P12SettlementAssembly.tsx` · payroll / «الصرف والإقفال» (`screens.ts:152`)..
