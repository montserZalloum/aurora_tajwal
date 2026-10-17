# GD QA lane 2 — G-94 and G-88 browser verification

**Date:** 17 Oct 2026 · **Lane:** qa2, x=2 · **Branch:** `qa/gd-verify-2` · **Build:** `issues/gd-integration` at `42509eea`, built locally. Lane metrics report `gpt-6-luna/high`; current metrics are in `data/lane-metrics.json`.

## Verdicts

| Case | Verdict | Class | Result |
|---|---|---|---|
| G-94 — P-6 reconciliation reads and explicit raise | **VERIFIED** | — | Seven P-6 reads left all eight table counts unchanged. Two authorized POSTs produced one new May item with a non-empty subject reference; the scoped internal auditor saw no button and received 403. P-2 had no nested `<span>` in an `<option>` and no React nesting warning. |
| G-88 — advance instalment ownership | **BLOCKED** | fixture for June carry behavior; other requested substeps PASS or N/A | Cycle ownership, replacement, zero-recovery carry, P-4 partial refusal on an unfrozen version, and P-12 May assembly/settlement passed. T-1 found no June contract row; a mapped T-5 manual-timesheet preview was also refused with `no_effective_contract` and the Arabic reason `لا يوجد عقد ساري لهذا الموظف في هذا التاريخ`. The June P-2 versions had zero payslips. S002’s primary contract ended 18 May, so the JOD 400 remains due for June without a June owner or posted line. No existing override or equal-start eligible pair was present. |

No confirmed product defect was found. G-88’s verified ownership path passes; the blocked substeps are listed so they are not mistaken for product failures.

## G-94 — verified

The browser used the owning payroll actor `QA-SHUT0405-PAYROLL` and a newly created, scoped `internal_auditor` actor. The isolated Shutdown world had a May 2026 reconciliation gap of JOD `-3540.0000`.

| Oracle / assertion | Expected | Actual | Result |
|---|---|---|---|
| P-6 read-only navigation | Reads do not write queue, audit, advance, instalment, allocation-event, run, payslip or payslip-line rows | Seven P-6 loads (initial, refreshes and away/back); all eight counts unchanged: queue 2, audit 768, advances 30, instalments 30, allocation events 0, runs 0, payslips 0, lines 0 | PASS |
| Page-load network | GET only | No POST/PUT/PATCH/DELETE on page loads; `loadMutations=[]` | PASS |
| Explicit reconciliation | Authorized `POST` creates one gap item with a populated subject reference; retry is idempotent | Both POSTs returned 201; exactly one May-scoped item with `{"pay_cycle_id":"2026-05"}`. There were two total gap items because a pre-existing legacy item had an empty subject reference | PASS; existing legacy row retained |
| Read-only role | No reconciliation button; POST denied | Button hidden; POST returned 403 | PASS |
| P-2 option markup | No React span-in-option warning | Nested `<span>` count 0; warning absent | PASS |

The complete browser/network/count record is [g94-browser.json](data/g94-browser.json), with one before/after SQL count snapshot in `sql/`. Outcome screenshots are `screenshots/g94-*`; the explicit POST trace is `traces/g94-explicit-reconcile.zip`.

**Proposed GAPS.md row:** none. This is a verified retest, and the pre-existing unscoped legacy item was not changed.

## G-88 — ownership verified; June carry behavior blocked by fixture

Independent oracle: PD-762 assigns each due instalment to one booking-month run or the earliest-starting eligible overlapping free-date cycle covering the primary contract; a replacement payment may release and reassign a provisional claim, while only the current owning run contributes a posted deduction. PD-394 caps repayment at net after SS and tax and permits whole instalments only, carrying any uncovered instalment forward with an audit trace.

The `snap_sheets_r3` Shutdown clone supplied the signed sheets and the existing S002/S014 records. A DERIVED JOD 20 May instalment was requested and disbursed through P-6 for S002, a primary-contract participant in the Apr 13–May 17 free-date cycle. S014’s JOD 70 May instalment was also in the cycle. S002’s P-4 cycle slip has one consolidated advance-repayment line of JOD 80 (the existing JOD 60 plus the derived JOD 20).

| Subcase | Expected | Actual | Result |
|---|---|---|---|
| Full recovery, cycle vs monthly | The eligible cycle owns the May instalment; monthly May does not deduct it | S002 JOD 20 and S014 JOD 70 were recovered in cycle run sequence 2; S002 monthly advance lines = 0. One eligible primary-contract cycle overlapped May for each person | PASS |
| P-6 / P-4 downstream | P-6 shows recovered amount, cycle/run ownership and payslip line; P-4 shows the deduction | P-6 shows allocation/recovery/release history and current owner. Selecting the exact cycle run in P-4 shows one JOD 80 advance line, with sequence 2 as the current owner | PASS |
| Replacement run / no duplicate deduction | Replacement is current owner; only one active posted deduction remains | Run sequence 1 recovery is retained in history then released; sequence 2 owns the current posted line. One posted line per target; no monthly S002 advance line | PASS |
| Zero recovery and carry | A whole JOD 400 instalment greater than post-SS/tax net is not deducted and is carried | Derived S002 JOD 400 instalment had JOD 398.3333 pre-advance net; no advance-repayment line was posted. The outstanding schedule moved to 2026-06 and P-6 displayed the JOD 400 carry-forward trace | PASS for zero recovery and carry record |
| Next eligible month | Add S002 June attendance through T-1 or T-5, approve the daily sheet, then run the next eligible payroll; the JOD 400 must recover whole if net allows or remain carried if not | T-1 June grid returned HTTP 200 with `groups=[]`, `total_person_count=0`; the primary contract ends 2026-05-18. T-2 showed the June 1 sheet open but empty: `لا توجد عقود مطابقة في هذا القسم لهذا الشهر.` The world has active BioTime CSV, BioTime export and FILO import templates. On a clean pre-run clone, project-manager `QA-GFVC-G88-PM` uploaded a June T-5 manual-timesheet CSV (HTTP 201); preview returned HTTP 200, one rejected row, code `no_effective_contract`, Arabic `لا يوجد عقد ساري لهذا الموظف في هذا التاريخ`. The row had no contract id and was not confirmed; SQL showed zero June attendance and the JOD 400 still due 2026-06. P-2 on the separate June follow-up clone accepted audit, post-audit and payment versions; all froze with 0 payslips. P-6 shows no June owner or posted line, and no eligible June pay-cycle participation for S002’s contract | **BLOCKED — fixture**; T-1 and T-5 both confirm no June-effective contract, so June net-cap behavior remains untested |
| Partial P-4 override | A partial advance deduction is refused with the Arabic message, on a non-frozen recovery version | A new computed, unfrozen cycle payment version was selected in P-4 before freeze. P-4 showed the advance control disabled with `قسط السلفة يُسترد كاملاً أو يُرحّل إلى الشهر التالي`; the authenticated `POST /api/overrides` probe for JOD 10 against the JOD 70 line returned HTTP 422 `ValidationFailed`, `قسط السلفة يُسترد كاملاً أو يُرحّل؛ لا يمكن تعديل اقتطاعه جزئياً`. Override row count remained 0 | PASS |
| Void an existing override | Verify void still works if an override exists | Override table count was 0 | N/A — no existing override |
| Equal cycle start dates | Compare earliest-start then cycle ID if an eligible tie exists | Neither S002 nor S014 had a second eligible primary-contract cycle covering May; no equal-start pair was in the fixture | N/A — API tie rule not exercised |
| P-12 readiness and settlement | Read the readiness text and `/api/payroll/runs?cycle=…`, assemble and settle the frozen cycle slips, then verify the advance line once | The initial action had left the month at 2026-10. UI said `التسوية بانتظار تجميد نسخة الدفع لا توجد قسائم للشخص المختار في هذه الفترة.` while the cycle API returned 200 with the completed May payment run. This was a harness month-selection issue. The shared action now selects 2026-05; P-12 then showed `جاهز للتسوية أحدث نسخة دفع مجمّدة…`, Assemble enabled, and the API included the frozen payment run. Assembly and settlement returned 201; SQL found one owner recovery event and exactly one JOD 70 advance-repayment line in the settled instruction | PASS; initial disabled state classified **harness** and corrected |

The zero-recovery evidence is [g88-zero-recovery.json](data/g88-zero-recovery.json); the June T-1/T-2/P-2/P-6 follow-up and its final SQL readback are [g88-june-carry-followup.json](data/g88-june-carry-followup.json) and [1792232265864-g88-june-carry-final-readback.txt](sql/1792232265864-g88-june-carry-final-readback.txt). The clean-clone T-5 preview result and SQL readback are [g88-june-t5-preview.json](data/g88-june-t5-preview.json) and [1792232815362-g88-june-t5-preview-final-readback.txt](sql/1792232815362-g88-june-t5-preview-final-readback.txt). T-1/T-2/P-2/P-6/T-5 screenshots are `screenshots/g88-june-*`, with full traces `traces/g88-june-*`. The unfrozen P-4/API refusal and corrected P-12 settlement are [g88-followup-p4-p12.json](data/g88-followup-p4-p12.json) and [g88-followup-p12-month.json](data/g88-followup-p12-month.json); the consolidated final readback is [1792232449649-g88-followup-p4-p12-final-readback.txt](sql/1792232449649-g88-followup-p4-p12-final-readback.txt). Screenshots and traces use `g88-followup-*`.

**Proposed GAPS.md row:** none. P-4 and P-12 pass after correcting the action inputs. The remaining June carry blocker is fixture data: S002 has no June-effective contract/eligible run. No product mismatch was observed.

## Harness and fixture notes

- The first G-94 attempt used HR, which had reconciliation permission. The role check was corrected to the dedicated `internal_auditor`; final role evidence is the 403/hidden button above.
- The first G-88 clone had no daily sheets; a computed clone had unsuitable primary-cycle participation. The `snap_sheets_r3` clone supplied the required baseline. Unsigned-sheet approval was skipped after the preflight showed all sheets already signed.
- The first P-12 probe omitted the requested month, left P-12 at its default October period, and showed the disabled readiness reason `التسوية بانتظار تجميد نسخة الدفع لا توجد قسائم للشخص المختار في هذه الفترة.` even though `GET /api/payroll/runs?cycle=…` returned 200 and included the completed May payment run. This was a harness month-selection issue. The shared P-12 actions now accept an optional month and select it before readiness/assembly. With May selected, P-12 showed `جاهز للتسوية أحدث نسخة دفع مجمّدة…`, enabled Assemble, and completed assembly/settlement. SQL confirms one JOD 70 advance line in the settled instruction.
- The June fixture was checked through both attendance routes. T-1 returned an empty June grid and no contract row. The existing open June 1 sheet had zero workers. A T-5 CSV preview was then performed as the scoped project manager in a clean clone; the import template catalog was present, upload returned 201, and preview returned 200 with `no_effective_contract` / `لا يوجد عقد ساري لهذا الموظف في هذا التاريخ`. SQL confirms there was no contract attached to the preview row, no June attendance was created, and the JOD 400 remains due. The primary contract ends 2026-05-18, so T-2 approval and a June S002 payroll recovery are not reachable without changing a second business variable. The June P-2 versions on the dedicated follow-up clone completed with zero payslips.
- A readback SQL initially assumed a `person_id` column on `daily_sheet`; schema inspection corrected it to the department/date fixture query. The payroll run itself succeeded. The separate first post-allocation P-4 attempt timed out on a disabled control; `p4.proposeOverride` now reports the visible disabled reason as a typed `ProductError` instead of waiting for a click timeout.
- G-88 has no existing override rows. No void was attempted or fabricated.

## Actions changed

- `p6.readReconciliation` was added to `tools/e2e/actions/p6.ts`; its smoke covers read GET, explicit POST and selected-period behavior. `tools/e2e/ACTIONS.md` was updated.
- P-4 `readPayslip` now waits for a requested version option, selects it, and returns the visible version options. `proposeOverride` now returns the disabled control’s Arabic reason as a typed visible-error refusal rather than timing out. P-4 exact cycle-version selection was verified live in this run.
- P-6 reconciliation action smoke passed; `pnpm -C tools/e2e typecheck` passed.
- P-12 `settlePersonCycle` and `readCycleReadiness` now accept optional `month` and select it before evaluating a cycle. The pay-cycle action smoke and `tools/e2e/ACTIONS.md` now cover this month selection; this is the only shared action change in this follow-up.
- Added repeatable QA2 scripts for the non-frozen P-4/P-12 probe, corrected P-12 month selection, June T-1/T-2/P-2/P-6 follow-up, and the T-5 June CSV preview.

## Clones and stack

| QA clone | Source | Use |
|---|---|---|
| `tajwal_qa_gdv2_shut` | `tajwal_qa_shut0405_202605_snap_world` | G-94 |
| `tajwal_qa_gdv2_shut_after_g94` | `tajwal_qa_gdv2_shut` | G-94 stage snapshot |
| `tajwal_qa_gdv2_shut_g88` | `tajwal_qa_shut0405_202605_snap_computed` | G-88 fixture exploration only |
| `tajwal_qa_gdv2_shut_g88_r3` | `tajwal_qa_shut0405_202605_snap_sheets_r3` | G-88 browser run |
| `tajwal_qa_gdv2_g88_override_p12` | `tajwal_qa_shut0405_202605_snap_sheets_r3` | Unfrozen P-4 partial refusal, corrected P-12 May settlement |
| `tajwal_qa_gdv2_g88_june_followup` | `tajwal_qa_gdv2_shut_g88_r3` | T-1/T-2 June attendance attempt and June monthly versions; fixture-blocked for S002 |
| `tajwal_qa_gdv2_g88_june_t5` | `tajwal_qa_gdv2_shut_g88_r3` | Clean pre-run T-5 June attendance import preview; fixture refusal on expired contract |

All clones were at migration head 1295; the fresh T-5 clone reported all 211 migrations up to date. The stack used API 3752 and app 4952 and was stopped after the final T-5 probe. Clone record: [database-clones.tsv](snapshots/database-clones.tsv). DBs are left for orchestrator cleanup.

## Verification and metrics

- `pnpm -C tools/e2e typecheck` — exit 0.
- `TAJWAL_E2E_EXPECTED_DB=tajwal_qa_gdv2_shut TAJWAL_E2E_API_PORT=3752 TAJWAL_E2E_APP_PORT=4952 pnpm -C tools/e2e actions:smoke -- --only p6-reconciliation` — exit 0, PASS.
- Browser cases: G-94 explicit reconciliation/read-only behavior PASS; G-88 cycle ownership/replacement and zero recovery/carry trace PASS; unfrozen P-4 partial-refusal PASS; corrected P-12 May settlement PASS with one JOD 70 advance line; June payroll versions PASS with 0 payslips, while S002 June carry behavior remains BLOCKED by fixture contract eligibility.
- Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/qa2 --run qa/coverage/gf-verify/runs/2026-10-17-gd-qa2 --prefix g --cases 2 --json`. Metrics: 160 shell commands, 39 failed/diagnostic commands, 10 script reruns, 20 run scripts, 0 SQL scripts, 33 named shared actions, 103 screenshots, 34 traces, 16 prefixed data files, 80 commands/case; model `gpt-6-luna/high`, wall time 23 minutes. Non-zero commands include setup and harness/fixture probes, not just product failures. Details: [lane-metrics.json](data/lane-metrics.json).
- GitNexus pre-edit impact for P-4 `readPayslip`: MEDIUM, five direct callers / seven total, one process (`runP7AdjustmentSmoke`); no HIGH/CRITICAL risk. P-4 `proposeOverride` returned UNKNOWN on the one-commit-behind index; text search confirmed its smoke caller and the G-88 caller. P-12 `readCycleReadiness` and `settlePersonCycle` impact was UNKNOWN on that index; text search confirmed use in the action smoke, G-88 scripts and action catalogue, and no HIGH/CRITICAL warning was found. Final pre-commit `detect_changes(scope: all)` found two touched catalogue symbols across 64 staged files, zero affected processes, risk LOW; `partial`/`truncated` were not set. No product code was edited.

## Commit

Graph-change review is complete. Committed on `qa/gd-verify-2`; no push or merge.
