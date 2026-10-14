# Findings — Cementra Other May 2026, delta 2

## Proposed candidate — G-75: A-17 requester list and G-29 department-head scope do not interoperate

As `QA-CEMO05-DEPARTMENT-HEAD`, A-17 could not select the active `QA-CEMO05-SUPERVISOR` requester. The requester-options query is scoped through `legal_entity_id`; G-29 gives this department-head account a department-only composite scope, while the supervisor account has legal-entity plus department scope. The failure occurred before submit: no POST and no overtime authorization row. No manual A-13 scope was added.

Impact in this run: 51 exact contract-day authorizations / 402 h could not be recorded, so all 31 May daily sheets remained open and blocked. P-2 still ran once in audit mode; the 402 h classified as OT but paid 0. Evidence: [`authorization attempt`](data/stage2-cemo05-overtime-authorizations.json), [`read-only scope read-back`](sql/1791971324537-stage2-cemo05-a17-requester-scope-blocker-readba.txt), [`sheet read-back`](data/stage2-cemo05-daily-sheet-preparation.json), [`payslip comparison`](compare-attempt1/comparison.md).

This is proposed as G-75 for owner review. `qa/coverage/GAPS.md` had no existing A-17 requester-scope item. It is not recorded as a confirmed G-75 product defect.

## Uncertain — T-7 overview counter has no corresponding item row

The one T-7 overview read reported `over_16h_person_day.open_count=1`, but its per-kind UI list returned `count=0`, and the aggregate 73-item database read-back contains no such item. No alias, contract, date, or item text is available; the run did not resolve a guessed item. This remains uncertain, with evidence in [`queue-read.json`](data/stage2-cemo05-queue-read.json) and [`queue SQL`](sql/1791970264088-stage2-cemo05-t7-open-queue-readback.txt). No G-id is proposed.

## Observations and existing gaps

- **G-63 reproduced.** The A-9 dry-run screen offered a period choice and May 2026 was selected. The report nevertheless used `effective_from=2026-10-14`, marked the May period `period_before_effective`, skipped all 12 subjects, and could not price `pay_model.daily_wage` from the contract rate. The separate activation preview accepted 1 May. The dry-run screen does not offer a separate effective-date override; cite existing G-63, do not add a new gap. Evidence: [`site-rule read-back`](data/cemo05-site-rules-readback.json), [`A-9 screenshot`](screenshots/stage1-a9-cemo05-dry-run.png).
- **G-64 not observed.** No p0 national calendar or site/client holiday recognition applied to this site; all 62 May KK pattern rows were ordinary work, and attendance has zero PH hours.
- **G-48 not reproduced.** O02/O04/O06 each used registered wage 290 JOD for the pot, raised `pot_below_actual`, and received one 21.75 JOD employee SS line.
- **G-49 not tested.** P-2 ran once by instruction; there was no recompute.
- The P-2 audit run completed with no halt while 31 daily sheets were open and zero approvals had completed. The readiness screen showed start enabled and no blockers. This is recorded as an observation; no approval-gate requirement was established in the run.
- There is no confirmed payroll product defect in the read-back. Payslip differences are attributed to the authorization block, the labelled tax workaround, person-level advance allocation, source-vs-rule allowance exceptions, and the existing four-decimal storage behavior. See [`money-line classifications`](data/stage2-cemo05-money-line-classifications.csv).

## No GAPS edit

Existing IDs cited: G-23, G-28, G-29, G-48, G-49, G-50, G-58, G-59, G-62, G-63, G-64. G-75 is a proposed candidate only. `COVERAGE.md`, `GAPS.md`, and `CASE-CATALOGUE.md` were not edited.
