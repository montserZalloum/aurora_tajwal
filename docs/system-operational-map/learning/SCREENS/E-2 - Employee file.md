# E-2 - Employee file

## What is this screen?

the single file — identity, SS/compliance, disbursement channel, device/badge identifiers, documents — tabs over one file. One audited `GET /persons/{id}` per open

## Why would I open it?

Inspect or maintain one person's details and payment profile.

## What must exist before I use it?

Existing person id; a blank page with no id is not creation.

## What do I do here?

Review file, documents, social-security and disbursement details.

## What changes after I use it?

Person data and payment instructions may use updated details.

## What normally comes before?

[[E-1 - Employee register]]

## What normally comes after?

[[E-3 - Employment contracts]], [[P-10 - Disbursement]]

## Common confusion

Opening a blank file from TopBar does not create a person.

## Related concepts

[[Employment Contract]], [[Payment Instruction]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § E-2; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/employee/file` · `app/src/pages/employee/E02EmployeeFile.tsx` (+ `app/src/pages/employee/E02/`) · `hideFromNav: true` (`screens.ts:36-42,100`) · group «ملفات الموظفين» · desktop · P1..
