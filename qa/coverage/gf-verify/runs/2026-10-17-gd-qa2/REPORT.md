# GD QA lane 2 — G-94 and G-88 browser verification

**Date:** 17 Oct 2026 · **Lane:** qa2, x=2 · **Branch:** `qa/gd-verify-2` · **Build:** `issues/gd-integration` at `42509eea`, built locally. The run used the project’s recommended routine QA configuration, `gpt-6-luna/high`; the primary interactive session has no relay `result.json`, so lane metrics cannot recover model or wall-time telemetry.

## Verdicts

| Case | Verdict | Class | Result |
|---|---|---|---|
| G-94 — P-6 reconciliation reads and explicit raise | **VERIFIED** | — | Seven P-6 reads left all eight table counts unchanged. Two authorized POSTs produced one new May item with a non-empty subject reference; the scoped internal auditor saw no button and received 403. P-2 had no nested `<span>` in an `<option>` and no React nesting warning. |
| G-88 — advance instalment ownership | **BLOCKED** | environment/setup for the incomplete substeps | Full cycle-owned recovery, monthly exclusion, replacement version and zero-recovery carry to June were verified. The June follow-up had no daily-sheet fixture. The partial-override button was disabled because the available recovery run was frozen; no override existed to void. No equal-start eligible cycle pair existed in this clone. The P-12 assembly action was disabled in the fixture. |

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

## G-88 — ownership path verified; remaining steps blocked by fixture

Independent oracle: PD-762 assigns each due instalment to one booking-month run or the earliest-starting eligible overlapping free-date cycle covering the primary contract; a replacement payment may release and reassign a provisional claim, while only the current owning run contributes a posted deduction. PD-394 caps repayment at net after SS and tax and permits whole instalments only, carrying any uncovered instalment forward with an audit trace.

The `snap_sheets_r3` Shutdown clone supplied the signed sheets and the existing S002/S014 records. A DERIVED JOD 20 May instalment was requested and disbursed through P-6 for S002, a primary-contract participant in the Apr 13–May 17 free-date cycle. S014’s JOD 70 May instalment was also in the cycle. S002’s P-4 cycle slip has one consolidated advance-repayment line of JOD 80 (the existing JOD 60 plus the derived JOD 20).

| Subcase | Expected | Actual | Result |
|---|---|---|---|
| Full recovery, cycle vs monthly | The eligible cycle owns the May instalment; monthly May does not deduct it | S002 JOD 20 and S014 JOD 70 were recovered in cycle run sequence 2; S002 monthly advance lines = 0. One eligible primary-contract cycle overlapped May for each person | PASS |
| P-6 / P-4 downstream | P-6 shows recovered amount, cycle/run ownership and payslip line; P-4 shows the deduction | P-6 shows allocation/recovery/release history and current owner. Selecting the exact cycle run in P-4 shows one JOD 80 advance line, with sequence 2 as the current owner | PASS |
| Replacement run / no duplicate deduction | Replacement is current owner; only one active posted deduction remains | Run sequence 1 recovery is retained in history then released; sequence 2 owns the current posted line. One posted line per target; no monthly S002 advance line | PASS |
| Zero recovery and carry | A whole JOD 400 instalment greater than post-SS/tax net is not deducted and is carried | Derived S002 JOD 400 instalment had JOD 398.3333 pre-advance net; no advance-repayment line was posted. The outstanding schedule moved to 2026-06 and P-6 displayed the JOD 400 carry-forward trace | PASS for zero recovery and carry record |
| Next eligible month | June run recovers the carried instalment once, if June fixture exists | No June daily sheets exist in the clone; no June run was available | **BLOCKED — environment/setup** |
| Partial P-4 override | Partial advance deduction is refused with an Arabic message | The active payment slip was frozen, so P-4 disabled the override control and exposed `القسيمة مقفلة — لا تعديل`; no editable recovery version was available to test the advance-specific partial-override refusal through the UI | **BLOCKED — environment/setup** |
| Void an existing override | Verify void still works if an override exists | Override table count was 0 | N/A — no existing override |
| Equal cycle start dates | Compare earliest-start then cycle ID if an eligible tie exists | Neither S002 nor S014 had a second eligible primary-contract cycle covering May; no equal-start pair was in the fixture | N/A — API tie rule not exercised |
| P-12 settlement | Exercise the P-12 cycle action where ready | `settlePersonCycle` reached P-12, but Assemble was disabled; no settlement row was created | **BLOCKED — environment/setup** |

The zero-recovery evidence is [g88-zero-recovery.json](data/g88-zero-recovery.json), with one SQL readback in `sql/` and full P-2/P-6 traces under `traces/g88-zero-recovery-*`. The ownership SQL is [g88-final-allocation-readback.json](data/g88-final-allocation-readback.json); P-6/P-4 browser evidence is in `screenshots/g88-p6-*`, `screenshots/g88-p4-*`, and [g88-p4-version-refusal.json](data/g88-p4-version-refusal.json). The cycle allocation, monthly run and replacement version have full traces in `traces/`.

**Proposed GAPS.md row:** none. Blockers are fixture/readiness limitations; no product mismatch was observed. P-4 refusal was not reported as a pass because the only available recovery slip was frozen.

## Harness and fixture notes

- The first G-94 attempt used HR, which had reconciliation permission. The role check was corrected to the dedicated `internal_auditor`; final role evidence is the 403/hidden button above.
- The first G-88 clone had no daily sheets; a computed clone had unsuitable primary-cycle participation. The `snap_sheets_r3` clone supplied the required baseline. Unsigned-sheet approval was skipped after the preflight showed all sheets already signed.
- P-12 Assemble remained disabled after the payment freeze; this is recorded as fixture/readiness-blocked, not as a product defect.
- A readback SQL initially assumed a `person_id` column on `daily_sheet`; schema inspection corrected it to the department/date fixture query. The payroll run itself succeeded. The separate first post-allocation P-4 attempt timed out on a disabled control; `p4.proposeOverride` now reports the visible disabled reason as a typed `ProductError` instead of waiting for a click timeout.
- G-88 has no existing override rows. No void was attempted or fabricated.

## Actions changed

- `p6.readReconciliation` was added to `tools/e2e/actions/p6.ts`; its smoke covers read GET, explicit POST and selected-period behavior. `tools/e2e/ACTIONS.md` was updated.
- P-4 `readPayslip` now waits for a requested version option, selects it, and returns the visible version options. `proposeOverride` now returns the disabled control’s Arabic reason as a typed visible-error refusal rather than timing out. P-4 exact cycle-version selection was verified live in this run.
- P-6 reconciliation action smoke passed; `pnpm -C tools/e2e typecheck` passed.

## Clones and stack

| QA clone | Source | Use |
|---|---|---|
| `tajwal_qa_gdv2_shut` | `tajwal_qa_shut0405_202605_snap_world` | G-94 |
| `tajwal_qa_gdv2_shut_after_g94` | `tajwal_qa_gdv2_shut` | G-94 stage snapshot |
| `tajwal_qa_gdv2_shut_g88` | `tajwal_qa_shut0405_202605_snap_computed` | G-88 fixture exploration only |
| `tajwal_qa_gdv2_shut_g88_r3` | `tajwal_qa_shut0405_202605_snap_sheets_r3` | G-88 browser run |

All clones were migrated through 1295. The stack used API 3752 and app 4952. Clone record: [database-clones.tsv](snapshots/database-clones.tsv). DBs are left for orchestrator cleanup.

## Verification and metrics

- `pnpm -C tools/e2e typecheck` — exit 0.
- `TAJWAL_E2E_EXPECTED_DB=tajwal_qa_gdv2_shut TAJWAL_E2E_API_PORT=3752 TAJWAL_E2E_APP_PORT=4952 pnpm -C tools/e2e actions:smoke -- --only p6-reconciliation` — exit 0, PASS.
- Browser cases: G-94 explicit reconciliation/read-only behavior PASS; G-88 cycle ownership/replacement and zero recovery/carry trace PASS, June carry-forward recovery blocked; P-4 frozen override and P-12 Assemble blocked as above.
- Metrics command: `node tools/e2e/bench/lane-metrics.mjs --lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-gd/qa2 --run qa/coverage/gf-verify/runs/2026-10-17-gd-qa2 --prefix g --cases 2 --json`. Latest interactive counters: 153 commands, 38 non-zero commands, 14 scripts in the run folder, 0 SQL script files, 29 named shared actions, 61 screenshots, 19 traces, 11 prefixed data files, 77 commands/case; model and wall time unavailable. Non-zero commands include setup and diagnostic/harness attempts, not just case failures. Details: [lane-metrics.json](data/lane-metrics.json).
- GitNexus pre-edit impact for P-4 `readPayslip`: MEDIUM, five direct callers / seven total, one process (`runP7AdjustmentSmoke`); no HIGH/CRITICAL risk. P-4 `proposeOverride` returned UNKNOWN on the one-commit-behind index; text search confirmed its smoke caller and the G-88 caller. Pre-commit `detect_changes(scope: all)` on this worktree found 17 changed symbols across five tracked files, zero affected processes, risk LOW, non-partial and non-truncated. No product files were edited.

## Commit

Graph-change review is complete. Committed on `qa/gd-verify-2`; no push or merge.
