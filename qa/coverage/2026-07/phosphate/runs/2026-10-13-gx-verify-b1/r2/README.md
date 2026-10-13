# GX-QB1 Delta 2 retest

**Released build:** `cc8255e4f818cdf2891aec765e8f67bb8d3d58c6`, including migration 1282/G-63. The clone was migrated and its first July audit completed with 11 slips. The parent run's REPORT.md records the final outcomes; the sequence below is the execution/replay plan, not a claim that every listed step passed. Set `TAJWAL_GX_B1_R2_RELEASE_COMMIT` to the released commit before using the guarded scripts.

## Guarded runtime target

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1`
- Run subdirectory: this `r2/` directory; artifacts use the `gx-b1-r2` prefix.
- Target DB: `tajwal_qa_gx_b1r2` only.
- Immutable clone source: `tajwal_qa_gx_b1_snap_final` only. That snapshot already contains the labelled Phosphate A-10 convention and the prior QA-persona layer. Do not edit it or reseed the source.
- After release: create the target from that snapshot, then migrate the target explicitly to the released worktree head with `DATABASE_URL` naming `tajwal_qa_gx_b1r2`. Record the exact migration head and a preflight snapshot before the first payroll operation.
- API/app ports: 3621/4621. Start/stop only processes whose environment and pid-file prove this worktree, DB and port. Never use `pkill` or stop any unowned process.

`scripts/qa-env-r2.sh` rewrites local PostgreSQL URLs from the private worktree `.env` to the exact R2 DB and exports the existing E2E run/port guards without printing credentials. `scripts/guard-db-r2.sh` validates those values and requires a merge-commit release marker for any clone, migration, start, snapshot, or business-write operation. `scripts/runtime-r2.sh guard` additionally checks the live database, exact listener PIDs, process worktree/DB environment and app-to-API health proxy. These guards passed on the R2 stack.

## Actions and role plan

Reuse `@tajwal/e2e/actions`. The parent REPORT lists any shared action changes and their live smoke verification. Existing coverage is used for the planned UI paths: `a6.readLookup/createLookup`, `p2.selectPeriod/runPayroll/probeDirectConcurrentStarts/freezeRun/readRuns/readBlockers`, `p3` run diff, `p4.readPayslip`, `p7.addComponent/editComponent/approveAdjustment/cancelAdjustment`, `p10` channel-data/file actions, `p11.readReadiness/propose/approve/reopen`, `p12.readRunReadiness/assemblePerson/settlePerson`, `b1.runBilling`, `t2.readDailySheetGridCell`, and `t7.listQueueByKind`.

Use the seeded owning QA personas, after a read-only role/scope check on the R2 clone:

| Activity | Actor |
|---|---|
| P-2 run / P-7 maker / freeze / P-12 / P-10 | `QA-GX-QB1-PAYROLL` (`payroll_accountant`) |
| P-7 independent checker / A-6 category read or setup / P-11 close approval | `QA-GX-QB1-HR` (`hr`) |
| Independent checker for the earning made by QA HR | `U-133` (`hr`), actual permissions and Phosphate scope checked read-only |
| P-11 close proposal | `QA-GX-QB1-PAYROLL` (`payroll_accountant`) |
| Authorized P-11 reopen, after checking matching legal-entity scope | `U-140` (`project_manager`) |
| Forbidden | `U-152` (`super_admin`) — do not use |

The role matrix grants `payroll.override.approve` to HR and project managers; QA seeding provides a scoped HR persona, so use it for maker/checker separation. HR also has `lookups.lookup.create`, unlike `payroll_accountant`; only create an A-6 category if a read confirms that a suitable signed category is absent. Never change grants to make a path pass. Confirm the actual role and Phosphate data scope before acting.

For G-19, C16 is alias E20. Use its A-6 sign −1 deduction for 102.0000 JOD with a clear reason. Proposed positive earning: **+35.0000 JOD on E25**, labeled `DERIVED` in the reason and on the evidence record, after confirming a normal July payslip exists. E25 is a Stage-A fixture-excluded alias, so do not compare it with the workbook. Use an existing category where its sign matches; if a category must be created, use the authorized HR actor and the shared A-6 action.

For G-49, use only the snapshot's existing July due instalment for E40 (400.0000 JOD). The corrected input extraction confirms an existing 485.0000 JOD personal allowance, which funds the first audit's 400.0000 recovery and leaves 85.0000 net despite zero attendance. Do not add a synthetic advance, attendance, allowance, or income. Record the due amount, entitlement, and actual repayment owner/line/pointer on the first and every later run version.

## Ordered case execution after release

1. Verify the R2 clone, migration head, owning QA roles, active ruleset matrix and source approvals read-only. Reconfirm fixture exclusions E04/E05/E20/E25/E37/E39 and owner-open aliases E12/E18/E27. Run the standalone calculator in `scripts/gx-b1-r2-independent-calculator.py` from its pre-P2 source readback; preserve the historical oracle and record R2 corrections with source provenance rather than altering customer inputs.
2. Start the guarded R2 stack. On P-2, run July's first audit. Capture readiness, one compact SQL outcome readback, and the displayed result. Compare all 11 payslips with the independent written-rule oracle and separately capture E12/E18/E27 without a workbook verdict. If G-63 resolves the stale client-final coverage block, preserve existing client-final values; never refresh or rewrite attendance input to manufacture a PASS.
3. On P-7, exercise the E20 pending −102.0000 deduction, maker self-approval refusal, HR checker approval, E25 DERIVED +35.0000 earning, approved edit to a new magnitude, reapproval, and cancellation of one adjustment. Verify net transitions, P-4 lines, and the complete create/edit/approve/cancel audit snapshot with one readback per outcome.
4. Recompute the product's later July kinds in order (`post_audit`, `payment`) and perform one same-kind recompute. After each, verify each still-active adjustment occurs once in the latest slip, old versions and own lines remain readable, and the P-3 adjustment delta is zero. Do not synthesize a halted version.
5. At every July recompute, inspect E40's existing advance posting owner and latest-slip recovery state. Source allowance 485.0000 funds recovery of the existing due 400.0000; expected net is 85.0000 with exactly one recovery on each version's slip. Verify the current posting pointer and retained historical lines without duplicating an instalment allocation.
6. Verify pending-adjustment freeze refusal, approve/cancel it, then freeze. Assemble P-12 settlement and time the assembly API round trip and complete action separately. Keep source-backed instruction amounts unchanged; label only the cash voucher/signature coordinates `DERIVED-QA`, and never claim client reconciliation. Probe the bank profile route with its missing bank/IBAN inputs; record the refusal and unchanged profile rather than inventing coordinates.
7. Close July through the required distinct payroll proposer and HR approver. Verify each P-7 write and new July P-2 version is refused after close with visible UI state and the API status. Both correction subcases are required, not alternatives: (a) use P-2's virtual August cell/product path to open August if readiness permits, then apply a correction targeted to August; and (b) exercise the authorized July P-11 reopen route with owning actor U-140 (`project_manager`) after confirming its legal-entity scope. If the August readiness gate refuses, preserve the refusal and do not bypass it. Re-read and record the original July closed figures before and after each subcase, and verify disbursements are not duplicated. Do not create accounting periods or alter close records with SQL.
8. Read back July billing bindings after payroll. Delta 2 keeps billing BLOCKED · environment-setup when the cohort has no work-package bindings; do not add commercial data or treat an empty run as proof of the approved-only rule.
9. Recheck G-31…G-35 visibly: exact punch seconds and unresolved source differences; provisional hire-date workaround/SS; E40 source attendance basis without adding 8×31; payment-amount and missing-IBAN handling; and T-7 unpaired-punch state against the Stage-A fixture-disposition history. Keep each unresolved owner/source item `CLIENT-INPUT` and classify non-PASS as `uncertain`.

When post-close P-7 controls are disabled before issuing a request, use the named shared negative API probes with their registered smoke to capture refusal status; keep the disabled UI state as separate evidence. Do not bypass selectors in a run script or call arbitrary endpoints. These probes are negative-path exceptions, not substitutes for positive UI writes.

## Evidence and snapshots

Keep one `journey-log.md` row per business case. Use only pseudonymous aliases in outputs. Full traces are limited to a newly confirmed product defect and final high-risk verification; all other evidence is compact JSON, one SQL readback per outcome, and masked screenshots at material transitions/refusals. Snapshot the R2 DB before first P-2, after first successful July compute, after adjustments/recomputes, and after close/final checks. Every snapshot name ends `_snap_<stage>` and is a read-only template; never modify any snapshot. Do not create a `result.json`.

The r1 oracle, fixture-disposition readback, and owner-open labels are the starting reference. R2 must retain their provenance and record actual system values only after the fixed build produces a run.

## Final recorded state

Delta 2 finishes with 4 PASS / 2 FAIL / 3 BLOCKED (see the parent REPORT and `data/gx-b1-r2-verdicts.json`). July remains closed and its original financial rows/payment file are unchanged. August is open with two naturally halted audit versions and an approved DERIVED +1 correction on eligible E40, carried once. U-140 reopen was attempted but no POST occurred: its seeded reason is missing and reason creation is super-admin-only. The final snapshot is `tajwal_qa_gx_b1r2_snap_final`. The owned stack is stopped. Captured historical runners now abort before writes; do not replay them blindly against the changed state. Raw action logs/identity-bearing pictures/traces remain private and ignored.
