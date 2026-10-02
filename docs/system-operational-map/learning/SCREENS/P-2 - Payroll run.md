# P-2 - Payroll run

## What is this screen?

pick department × month (or a free-date cycle) + version kind, start the run, poll progress, read results and the halt list, and record a negative-net decision.

## Why would I open it?

Compute audit, post-audit and payment versions.

## What must exist before I use it?

Open/reopened period, active rules and complete classification or guarded override.

## What do I do here?

Start run, inspect halts, record supported negative-net decision.

## What changes after I use it?

Payslips and a versioned run are produced or halted.

## What normally comes before?

[[P-1 - Monthly cycle dashboard]], [[T-4 - Employee month]], [[A-9 - Rule-set versions]]

## What normally comes after?

[[P-3 - Version comparison]], [[P-4 - Payslip]], [[P-12 - Settlement assembly]]

## Common confusion

A classification override is permissioned and reasoned; it is not a silent skip.

## Related concepts

[[Payroll Run]], [[Classification]], [[Negative Net]].

## Evidence

[Screen inventory](../../SCREEN-INVENTORY.md) § P-2; [dependencies](../../DEPENDENCIES.md) §1, §6; [operational lifecycle](../../OPERATIONAL-LIFECYCLE.md). Route/component: `/payroll/run` · `app/src/pages/payroll/P02PayrollRun.tsx` · payroll / «الدورة والاحتساب» (`screens.ts:142`)..
