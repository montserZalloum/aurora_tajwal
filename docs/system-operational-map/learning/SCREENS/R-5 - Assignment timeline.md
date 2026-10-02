# R-5 - Assignment timeline

## What is this screen?

one bar-row per **employment contract** (grouped by `row.employment_contract_id`, not by person, `R05:303-316`) across a year calendar strip. A segment is `[valid_from, valid_to)`; `valid_to: null` is open-ended

## Why would I open it?

Place a dated pattern on a worker's employment contract.

## What must exist before I use it?

Live contract, matching site/department pattern and no overlap.

## What do I do here?

Open, split or close assignment segments.

## What changes after I use it?

Roster-derived required hours and comparisons change forward in time.

## What normally comes before?

[[E-3 - Employment contracts]], [[R-3 - Pattern register]]

## What normally comes after?

[[R-7 - Required hours]], [[T-1 - Monthly attendance grid]]

## Common confusion

A pattern definition is not an assignment; rows are per contract.

## Related concepts

[[Roster Assignment]], [[Work Pattern]], [[Required Hours]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § R-5; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/roster/assignments` · `app/src/pages/roster/R05AssignmentTimeline.tsx` · group «التخطيط والإسناد» · desktop · P2 (`screens.ts:115`)..
