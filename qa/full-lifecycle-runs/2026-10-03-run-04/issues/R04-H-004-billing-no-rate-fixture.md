# R04-H-004 — R04 price fixture grade does not match the cohort

- Class: **harness/setup**, per owner ruling (4 Oct 2026).
- Verdict: the fixture mismatch remains unresolved; R04C did not exercise priced billing amounts.
- Expected setup: an A-4 cell matching the cohort's billing title, actual contract grade, hour class and hour unit. The cohort's actual `grade_id` is NULL; the owner brief expected the list's default/no-grade cell plus regular and overtime cells.
- Actual setup: active list `QA-PHX-R04-PL-01` has one cell, `QA-PHX-R03-T1 / QA-1 / regular / hour @ 1.0000`. All four E-3 successor rows retain `grade_id = NULL`. A-4's current UI cannot add a blank-grade cell; the separate capability gap is filed as R04-E-004.
- R04C outcome: the independent oracle expected no exact rate, and B-1 produced 104 `held/no_rate` attendance lines with null unit rates and amounts. There are 0 billable lines; invoice preview was blocked. Quantities pass under PD-673 R3, but the amount gate fails because the fixture could not be made to match.

Evidence: `data/r04c-billing-config.json` (four NULL grades and retained QA-1 cell); `data/action-smoke-a4-grade-picker.json`; `screenshots/r04c-a4-grade-picker.png`; `data/r04c-billing-oracle.md:3-8`; `data/r04c-billing-actual-comparison.md:1-23`; `data/r04c-invoice-issue.json`.

This issue records the QA setup mismatch. The inability to create the required default/no-grade A-4 cell is tracked separately as product gap R04-E-004. No product code was changed during this run.

## Delta 5 setup correction

PD-677 fixed the A-4 cell capability on main `fb6c37b0`. U-152 saved the regular and overtime all-grades cells for the cohort's NULL-grade contracts at the labeled synthetic QA rates; the fixture mismatch itself is corrected. The all-grades item IDs and rates are read back in `data/r04d-billing-pricing-context.json:24-50`, and the A-4 smoke passes in `data/action-smoke-a4-r04d.log`. The remaining `no_rate` result is not this fixture issue: the successor points to a predecessor-owned list that the resolver does not resolve (R04-E-005).
