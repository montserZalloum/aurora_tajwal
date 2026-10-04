# A-4 - Price lists

## What is this screen?

Price the matrix billing title × grade (or «كل الدرجات») × hour class → rate, per contract, with preview-before-write bulk editor and immutable active versions.

## Why would I open it?

Set contract sale rates by title, grade or all grades, and hour class.

## What must exist before I use it?

Commercial contract and billing titles/grades exist.

## What do I do here?

Create a draft, edit cells, preview, activate or clone. The «كل الدرجات» cell is the fallback for graded contracts without an exact-grade cell and the only price-list match for an ungraded contract; exact-grade cells always win. Only one all-grades cell is allowed per key.

## What changes after I use it?

Active list can price billing after it is assigned to the contract.

## What normally comes before?

[[A-1 - Clients & commercial contracts]], [[A-5 - Job titles & grades]]

## What normally comes after?

[[B-1 - Billing lines]]

## Common confusion

Activating a list does not automatically attach it to the contract.

## Related concepts

[[Commercial Contract]], [[Billing Line]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § A-4; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/admin/price-lists` · `app/src/pages/admin/A04PriceLists.tsx`.
