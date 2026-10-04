# E-3 - Employment contracts

## What is this screen?

the FR-EMP-2 reference screen — many concurrent contracts per person side by side with a timeline, the three dated verbs (create / amend = close+successor / close) and recurring allowances. Overlap: same (site, dept, title) overlap is a **409 refusal…

## Why would I open it?

Link a person to a site, role and dated employment terms.

## What must exist before I use it?

Approved person, site and job title; reason for close.

## What do I do here?

Create, amend (close plus successor), close or set primary contract; maintain allowances. Create and successor forms can set the optional work package and an optional grade scoped to the selected job title. An amendment inherits both unless the operator changes them; selecting «بدون حزمة عمل» or «بدون درجة» clears that field. A grade from another job title is rejected by the API. The work package must belong to the contract legal entity, match the selected site's client, be active, and have package and linked commercial-contract validity covering the effective date.

## What changes after I use it?

Contract becomes the assignment and attendance attribution key. Attendance reads the contract's package at capture time; a successor package applies to later attendance records, while earlier records remain attached to the predecessor's scope. The contract row displays its grade; an ungraded contract is priced from the «كل الدرجات» price-list cell.

## What normally comes before?

[[E-7 - Field onboarding]], [[E-8 - Bulk mobilization]], [[A-2 - Sites & departments]], [[A-5 - Job titles & grades]]

## What normally comes after?

[[R-5 - Assignment timeline]], [[T-1 - Monthly attendance grid]]

## Common confusion

Employment contract differs from client commercial contract.

## Related concepts

[[Employment Contract]], [[Roster Assignment]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § E-3; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/employee/contracts` · `app/src/pages/employee/E03ContractLinking.tsx` (+ `E03/`) · group «ملفات الموظفين» · desktop · P1 (`screens.ts:101`)..
