# A-8 - Public-holiday calendar

## What is this screen?

a holiday is data, one row per day; a multi-day block shares a `block_id`. The internal payroll effect is entity-wide; per-client recognition is a **contract option** keyed `(commercial_contract_id, holiday_id)`

## Why would I open it?

Confirm holidays and client-specific recognition affecting classification.

## What must exist before I use it?

Calendar year and relevant commercial contract for recognition.

## What do I do here?

Maintain holidays and recognition.

## What changes after I use it?

Holiday inputs can affect pattern days, classification and billing.

## What normally comes before?

[[A-1 - Clients & commercial contracts]]

## What normally comes after?

[[T-4 - Employee month]], [[P-2 - Payroll run]]

## Common confusion

Calendar holiday and client recognition are separate decisions.

## Related concepts

[[Classification]], [[Commercial Contract]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § A-8; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/admin/holidays` · `app/src/pages/admin/A08Holidays.tsx`.
