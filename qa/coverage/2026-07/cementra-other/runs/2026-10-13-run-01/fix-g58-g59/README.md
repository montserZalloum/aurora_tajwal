# G-58 / G-59 follow-up: Cementra Other July 2026 run-01

13 Oct 2026. Branch `issues/cemo-g58-g59` (worktree `tajwal-qa-work/wt-cemo-fix`), based on `qa/coverage-2026-07-cementra-other` @39f65505. Not merged, not pushed. This work came from the owner's three decisions of 13 Oct (fix G-58; advances are the person's; never invent contract end dates).

## 1. G-58: monetary precision. Confirmed product defect, FIXED on the branch

**Where the precision is lost.** INV-6 cuts every `payslip_line` to 4 dp (`templates/line-builder.ts`, `amount = trunc(exact_amount, 4)`). PD-594 (`allowances/calculator.ts`) prices an allowance window that a mid-month amendment split as segments of **one** figure. Each segment is its own line on its own contract-version slip, so the one figure was cut **once per segment**:

| C01 general allowance 25 JOD, 26 KK pattern days | exact | stored |
|---|---|---|
| Jul 1 predecessor: 25 × 1/26 | 0.961538… | 0.9615 |
| Jul 2–31 successor: 25 × 25/26 | 24.038461… | 24.0384 |
| sum | 25 | **24.9999** |

C01 has two concurrent contracts (P and S), and both were amended on 2 Jul (WC-API), so 2 × 0.0001 was lost. Net 486.2498 → `TRUNC(net, 2)` = 486.24, against the workbook's 182.25 + 304.00 = **486.25** (SALARY rows 28/29). The settlement rule was not at fault: it truncates once, at the person level (`settlement.service.ts` `netPayableOf`). The loss came earlier, from the extra per-segment line cuts.

**Fix** (`api/src/money/payroll/allowances/calculator.ts`, `splitCarry`). The truncation sites are unchanged: every line still goes through the line builder, settlement still does `TRUNC(net, 2)` once, and nothing is rounded. Earlier segments price exactly as before. For the **last** segment of a split (by window start), the exact amount is:

- the whole split figure, computed with **one division**: Σ amount × min(worked, cap × pattern) ÷ pattern for general; Σ amount × days ÷ days for flat scopes. This is the BR-7 rule the monthly pricer already follows. A sum of per-part quotients, each cut toward zero at 40 digits, lands just under 25 and would cut to 24.9999 again;
- **less** the amounts the earlier segments' lines store.

The parts then sum to the figure cut once, which is what an unsplit month stores. The line trace carries a `split_truncation_carry` step. Two concurrent contracts never pool: each keeps its own chain. A general part on a fixed-pay exempt contract keeps the old per-part cut, because its entitled days depend on that contract's unpaid leave, which this calculator cannot see.

**Before / after / workbook**: [comparison-g58.md](comparison-g58.md), produced by [compare-g58.py](compare-g58.py) (exit 0).

- **Before:** `_snap_computed_wc`, the run's own P-2.
- **After:** [rerun-p2-on-clone.ts](rerun-p2-on-clone.ts) repeated the same single July audit P-2 (department الراجحي-اقسام, U-104) with the fixed code on an exact-name clone of `_snap_sheets_approved_wc`, the state the original P-2 started from. Database: `tajwal_qa_cemo_202607_g58_verify`. Output: [rerun-p2-after-fix.json](rerun-p2-after-fix.json).

| Person | Workbook | Before net | Before TRUNC 2 | After net | After TRUNC 2 |
|---|---:|---:|---:|---:|---:|
| C01 | 486.25 | 486.2498 | 486.24 | 486.2500 | **486.25** |
| C06 | 346.00 | 345.9999 | 345.99 | 346.0000 | **346.00** |
| C07 (+ workaround tax 8.40) | 496.25 | 487.8499 + 8.3999 | 496.24 | 487.8500 + 8.4000 | **496.25** |
| C03 | 350.88 | 350.8844 | 350.88 | 350.8846 | 350.88 |
| other 10 | = | unchanged | = | unchanged | = |

Every one of the 14 people now matches the workbook at 2 dp. 8 lines changed: 7 allowance lines (last segments: 24.0384 → 24.0385, and C03:S 1.9230 → 1.9231) and C07's workaround `income_tax` (8.3999 → 8.4000), whose person-level taxable base contains those allowances (917.9998 → 918.0000). No other line changed. The workbook was read only.

**Confirmed sibling, NOT fixed here: G-60.** The pay-model lines have the same per-version cut. A witness (`it.fails` in the G-58 spec) shows a 500 JOD monthly salary amended on 2 Jul with its rate unchanged stores 16.1290 + 483.8709 = 499.9999, against 500.0000 for the unamended twin, so the employee is paid 499.99. Per-hour OT and rest lines priced from a monthly-derived hourly rate behave the same way. Fixing this needs a person-level chain carry in `run/compute.ts`, which is HIGH-risk shared code; gx-adj and gx-queue are editing `compute.ts` right now. It is filed as G-60 for a follow-up lane. This cohort is hourly, so its money is not affected.

## 2. G-59: advance ownership. Already correct, no product change

Ruling (owner, 13 Oct): **an advance belongs to the person**. The code already does this:

- `advance` / `advance_installment` have only `person_id` and no contract column (0507:48-115). The create schema is strict and rejects a contract id (`packages/contracts/src/payroll/advance.ts:50`).
- Recovery runs once per person-month in `runPersonLevelPass` and is selected by `a.person_id` (`advances/service.ts:778`). The line goes on the person's primary slip (`choosePrimarySlip`: the declared primary, otherwise the earliest contract live in the month). Each instalment posts once (`posted_payslip_line_id IS NULL`). The settlement sums all of the person's slips, so the deduction is in the combined net once.
- Amendment moves the primary flag to the successor (`contract.service.ts:957`). Closing the primary contract clears the declared primary, and the fallback picks a live contract (`:1043`). An instalment with no slip stays due (`due_period <= month`).
- **Provenance:** the workbook's contract-row association can be kept in the advance's existing `statement_ref` (رقم الكشف). It does not affect ownership. The QA reference (`reference/employees.json` source cells) is the primary reconciliation record.

New witnesses in `api/test/cases/h/g59-advance-belongs-to-person.spec.ts` (5/5 green on the unchanged product):

- two concurrent contracts: one deduction on the primary slip even with `statement_ref` naming the S row; settlement 234 + 234 − 50 = 418;
- `setPrimary` to S moves the line, still once;
- amendment of P: the line goes on the successor, once;
- P closed 16 Jul: July is deducted once; the August instalment is deducted from S;
- recomputed payment version: the instalment is re-owned by the new version, there is one line, and the frozen-version settlement takes it once.

**Correction to the run's F-06 / comparison:** the workbook places **all** of C07's 400 JOD (current 300 + old 100) on the P row (SALARY r35 `سلف`=300, `سلف قديمة`=100; r36 has none). Only **C06's current 50** is on the S row (r41). The system's placement on the primary slip therefore equals the workbook for C01 and C07 and differs only for C06's 50, where the person totals are equal. Under the ruling this difference is provenance, not money.

**Out of scope here:** G-49 (an instalment lost when an AUDIT/post-audit or halted version precedes the payment version) is a separate defect. Its fix is in flight on `issues/gx-adj` (7e84109c, unmerged). The Cementra run used one audit P-2, so its instalments are bound to that audit run; a later payment version needs G-49's fix.

## 3. G-59: the 19 September `roster_mismatch` items. Investigated, one defect FIXED

There are 38 open September items, in two different groups (snapshot read-back):

| group | raised | contract | count | classification |
|---|---|---|---|---|
| successor contracts (live, open-ended) | 10:54 | `effective_to` NULL | 19 | **valid operational warning** caused by incomplete source data |
| predecessor contracts | 07:38 | ended 2026-07-02 | 19 | **product defect** (orphaned) |

- **Detector** (PD-546, `roster-mismatch-trigger.ts`). The boot and hourly sweep evaluates `previousPeriod(today)`, which is **September** on 13 Oct (real clock, no time override). A contract is measured when it is live in the month. Roster comes from `rostering_day`, which clips to the contract window. The band is `grace_policy.roster_mismatch_tolerance_hours` = 24 h.
- **Successors.** The contracts and their R-5 assignments are open-ended, because the workbook gives no end date and none is invented. The cycle patterns run on, so September is rostered at 208 h with no September punches imported. The warning is correct. It closes when the client supplies an end date or September attendance arrives. It stays open, and no dates were fabricated.
- **Predecessors.** These were raised at 07:38, while the contracts were still open-ended. At 10:51 the WC-API amendment ended them on 2 Jul, which took the contract-month out of the measured population. By rule, the detector and the re-check never close an unmeasured item, so these would have stayed open forever, quoting 208 h of roster that the contracts can no longer have. **Fix** (`roster-mismatch-detector.job.ts` `orphanedRosterMismatches`, wired into the detector and the shared re-check): an open item whose contract is not employed on **any** day of the item's month **and** has no attendance record in that month is measured empty and closed as `condition_cleared`. The closing note names the contract's window. A contract that still has records in the month, an open-ended contract, and a frozen (proposed/closed) month or migrated finding are never touched. Witness: `api/test/gates/p3/roster-mismatch-orphaned-contract.spec.ts` (red on the old code, 3/3 green).
- **Observation (no change):** August is never evaluated. The sweep only takes the previous month, and imports were July only. PD-546 has no ruling on months that never had an import, so this is listed for the owner and nothing was changed.
- The run's queue-classification note («19 logical contracts as predecessor + successor versions») is corrected by this table.

## Tests

- `api/test/cases/a/g58-split-allowance-cut-once.spec.ts`: 4 passed + 1 expected-fail (G-60 witness). On the old calculator, 3 of the 4 fail with exactly the 0.0001 loss; the lone-window control passes on both.
- `api/test/cases/h/g59-advance-belongs-to-person.spec.ts`: 5 passed.
- `api/test/gates/p3/roster-mismatch-orphaned-contract.spec.ts`: 3 passed; on the old code 2 fail (the item stays open) and the control passes.
- Payroll regression (`test/gates/p5 test/cases test/invariants test/corpus test/money`, 290 files): 1972 passed, 1 failed. The failure is `inv-06` "no toFixed in api/src/money", which flags `queue-rechecks/negative-rest-gap.ts:52`. That file is untouched here, and the same failure is on `main` (from 90f865e1, PD-719).
- Attendance-side regression (`test/gates/p3 test/operations test/workflow test/cases/h test/cases/a`, 183 files): 1308 passed, 1 failed. The failure was the G-58 end-to-end test, which hit vitest's 30 s default under 8-worker load. It now has 120 s, matching the other run-based cases.
- Focused re-run after that change, in parallel: the 3 new specs, `roster-mismatch-trigger`, `roster-mismatch-detector`, `e2e-r02-021-amend-carries-allowances`, `allowance-proration`, `personal-allowance-never-prorated`, `run-picks-up-general-allowance` and `exempt-payroll-correctness`. All 10 files passed: 40 passed and 2 expected-fail. One expected-fail is the G-60 witness; the other was already there.
- `pnpm -C api typecheck` and `pnpm -C app typecheck` are clean. Root `tsc -b` reports the 7 errors already present in `tools/e2e/actions` on the QA branch, none in the files changed here.
- Databases: test clones `tajwal_test_cemofix`, `tajwal_test_cemofixb` (to be dropped); verification clone `tajwal_qa_cemo_202607_g58_verify` (kept as evidence). No snapshot was modified.
