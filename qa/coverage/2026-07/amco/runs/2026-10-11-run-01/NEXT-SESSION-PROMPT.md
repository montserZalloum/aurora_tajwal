# Next session — fix the AMCO run-01 findings before the next coverage test

Paste the block below into a new session. First fill in the four rulings, or leave a ruling as «I don't know yet».
Without a ruling, that item is skipped and stays open.

---

> Fix the findings from the AMCO July 2026 coverage run before the next coverage test.
> Read `qa/coverage/2026-07/amco/runs/2026-10-11-run-01/NEXT-SESSION-PROMPT.md`, the run's `REPORT.md` and `needs-register.md`,
> and `qa/coverage/GAPS.md` (G-28, G-40…G-47). The run is on branch `qa/coverage-2026-07-amco` (4e7008df), not on main yet.
> You orchestrate and review; delegate implementation to Codex (pick the model per lane yourself, per the QA skill).
>
> My rulings:
> - **G-42 / Friday for AMCO payroll:** «___» (choices: (a) Friday work is rest-day work on payroll, so the client's billing
>   classification source must NOT change payroll; (b) Friday is a holiday for AMCO payroll too, so ×1.5 is right; (c) something else)
> - **G-46 / OT for a 9-hour day ending before 19:00:** «___» (choices: 8 + 1 = workbook and current system behaviour, so update spec
>   §2.4; or 9 + 0 = the written check-out bands, so change the system)
> - **G-47 / AMCO invoice basis:** «___» (signed daily sheets 12,484.9 h, or the monthly workbook 12,485.5 h)
> - **G-41 / rule change after client-final approval:** «___» (choices: (a) the activation preview must refuse or warn and name the
>   client-final days, plus a recovery path; (b) it must reclassify client-final days too; (c) something else)
>
> Then:
> 1. Merge the run branch into main: run the fix-retest and oc-s2 smokes first, because GitNexus rated the shared-action changes HIGH.
> 2. Fix G-40, G-43 and G-44 (rulings not needed), G-41/G-42/G-46 per my rulings above, and G-28 in the QA setup.
> 3. Each fix gets a red-then-green spec and a PD entry. Then retest only the affected AMCO cases from the saved snapshots.
>    Update GAPS.md statuses.
> Do not push.

---

## What each fix is (for the orchestrator)

| Gap | Needs ruling? | Fix | Retest from |
|---|---|---|---|
| **G-40** A-10 cannot save scalar-array parameters | no | `app/src/pages/admin/rule-editor/ParamsForm.tsx` — scalar arrays ("keep their text field") need a real list editor, or at least parse `5` / `5, 6` into an integer array per the schema's `items.type`; the 422 field error must point at the field. Check every rule kind whose template has a scalar-array parameter, not just `weekday_as_holiday`. | `tajwal_qa_amco_202607_r2b_snap_final`: set `weekday_as_holiday = [5]` through A-10 only, with no API workaround |
| **G-41** Rule activation over client-final days | **yes** | Per ruling: the A-9 activation preview must at least count and name the client-final days it will NOT reclassify, and refuse or warn. The T-1 manual retry must report "skipped N client-final" rather than success with 0. Add a recovery path if the ruling asks for one. | Attempt-1 DB `tajwal_qa_amco_202607_snap_sheets_approved` (sheets final, rules not yet active) |
| **G-42** `classification_source` also drives payroll | **yes** | If (a): the contract-scope source resolves only for the billing face; payroll `day_classification` stays `roster_comparison`, so Friday on a Sat–Thu pattern = rest-day work. If (b): document it in the spec/PRD and close as ruling. Reconcile phase-7 spec §1.1 (PRD v1.1 comment) with §2.4. | `_r2b_snap_final` → recompute P-2 on a clone; Friday 1,759 h must be `rest_day_work` under (a) |
| **G-43** E-3 first-day correction cannot carry the work package | no | Extend the explicit first-day correction (PD-692–694) to the work package (and grade), or let the package be set from the contract's first day some other audited way. Records already captured must then resolve to the package. | `_r2b_snap_final`: put the package on A01 from 2026-07-01, rerun B-1, expect the 42 July 1 records billed (+336 / +81 h) |
| **G-44** No bulk actions | no (scope choice is the orchestrator's; ask if unsure) | Bulk accept on T-1/T-2 for out-of-roster rest-day work (filter: department + period + weekday); bulk acknowledge on T-7 for roster mismatches (filter: kind + period + department), each with one reason and a per-item audit; check C-1 for a bulk approve per day/department. | Attempt-1 `_snap_imported`: count UI operations before and after |
| **G-46** OT for a short check-out day | **yes** | If 8 + 1 is right: update spec §2.4's pseudo-code (no code change). If 9 + 0: change `checkout_threshold` to use only the bands. | Unit spec + the A25 4 Jul day on a clone |
| **G-47** Invoice basis | **yes** | Record the ruling (PD). If the signed sheets are the basis, the invoice needs the sheet-level hh:mm totals (`time_parsing = hh:mm`, `partial_hour_unit`). | — |
| **G-28** No tax brackets → P-2 halts | the existing R-INCOME-TAX ruling | QA setup only: the coverage setup loads the repo's Jordan-2026 brackets (or turns the income-tax rule off, labelled) before the first P-2. Optional product question: should P-2 halt when income tax is out of scope? | Next coverage run's setup |
| G-45 Client inputs | client | Ask AMCO / Tajwal HR: pay model and rates, SS, hire/leave dates, sale rates (HK/SV × class), A27 SV days, legal name, client contact. | — |

## After the fixes — the next coverage test

> Run the coverage test for **`qa/coverage/<MONTH>/<CLIENT>/`** following `qa/coverage/PROMPT.md`.

`PROMPT.md` now has a "Mistakes from AMCO July 2026 run-01" section with the setup order, which the next run must follow.
