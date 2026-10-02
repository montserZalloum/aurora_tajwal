# T-5 - Attendance import

## What is this screen?

batch list, source, declared window, row counts, quarantined, cleaning report, rerun

## Why would I open it?

Turn an external punch file into attendance evidence.

## What must exist before I use it?

Active template, file, registered device for device formats or site for CSV.

## What do I do here?

Preview, confirm import, inspect cleaning, rerun with reason.

## What changes after I use it?

Punches can pair into records and enqueue classification.

## What normally comes before?

[[A-15 - Fingerprint devices & enrolment]], [[E-4 - Badge mapping]]

## What normally comes after?

[[T-6 - Punch inspector]], [[T-7 - Review queue]], [[T-4 - Employee month]]

## Common confusion

Preview is not ingest; FILO names its device while non-FILO serials come from rows.

## Related concepts

[[Attendance Pairing]], [[Attendance Record]], [[Classification]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § T-5; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/attendance/import` (`screens.ts:128`) · `app/src/pages/attendance/T05ImportConsole.tsx` · group «البصمة والتنظيف» · device `desktop`..
