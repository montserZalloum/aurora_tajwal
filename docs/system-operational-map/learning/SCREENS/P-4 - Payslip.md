# P-4 - Payslip

## What is this screen?

person-level «السلب» across sibling contracts and free-date halves, each line with «لماذا هذا الرقم؟», print preview, and the override/negative-net decision workflow.

## Why would I open it?

Review a person's computed pay and override ledger.

## What must exist before I use it?

Computed slip for person and period.

## What do I do here?

Inspect lines; propose, approve and apply permitted overrides.

## What changes after I use it?

Applied override changes the pay line and audit ledger.

## What normally comes before?

[[P-2 - Payroll run]]

## What normally comes after?

[[P-12 - Settlement assembly]], [[P-11 - Period close]]

## Common confusion

Viewing a slip is different from approving an override.

## Related concepts

[[Payroll Override]], [[Negative Net]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-4; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/payslip` · `app/src/pages/payroll/P04Payslip.tsx` + `P04/NegativeNetDecision.tsx` + `P04/Overrides.tsx` + `P04/vocab.ts` · payroll / «الدورة والاحتساب» (`screens.ts:144`)..
