# G-93 paid-leave, correction, and freeze/close retest — GDP QA lane A

**Date:** 18 Oct 2026 · **Lane:** qaa · **Branch:** `qa/gdp-verify-a` · **Build:** `f2170502` · **Verdict:** checkpoint only; 0 of 5 business cases verified.

## Result

All five requested business cases remain `BLOCKED`. No product behavior was confirmed and no product defect is filed. The run established the second HR approver and partial correction-action visibility, then stopped before the leave/conflict journeys could be set up. The configured Golden fixture has no unpaid leave type, no currently live positive attendance on the scanned contracts, and the tested T-1 target cells are locked. The final May period also has no payment run, so P-11 cannot propose or approve a close.

The case 1 readbacks disagree: an early D01 query returned two positive rows, while later contract-scoped evidence reports those same dates as reattributed/voided and the roster readback shows zero payable seconds. The T-5 preview rejected the attempted re-import as `device_attendance_exists` and `daily_sheet_immutable`. I did not treat the early result as proof of an active G-93 conflict; the disagreement remains **uncertain** pending a fresh, contract-scoped browser run.

## Environment and setup

- The run cloned `tajwal_qa_gdpa_gold05` from `tajwal_qa_gold05_202605_snap_computed_r2` and created `tajwal_qa_gdpa_gold05_after_setup`. Both are at migration 1299. These are the only lane databases created; both remain in place for the orchestrator.
- HR-2 was invited, assigned the HR role and legal-entity scope, and accepted the invitation through A-13. SQL confirmed the correction permission seeds. No second payroll/project-manager approver was created because the close journey was not reached.
- No DERIVED leave request was submitted. No attendance row, correction, R8 adjustment, payroll recompute, freeze, settlement, filing, or close decision was created.
- The only accounting period in the tested department is May 2026, status `open`. P-2 shows two completed audit runs and no payment run. P-11 shows zero queue blockers, no approval blockers, no chain error, but no final payment version; propose and approve are disabled under §2.17. The page also shows overdue/due-day warning counters; those were not treated as close blockers.
- The T-5 badge audit found no device-scoped badge mapping for the Golden aliases. T-1 lock checks returned locked for D14 on 2–3 May, D07 on 12 May, and D03 on 23 May. The T-5 preview for D14 rejected both rows as client-final. The full readbacks are linked from the journey log.
- The live T-1 probe first timed out waiting for an editor on a locked cell. The shared action now checks the returned lock state and fails before opening the editor or submitting a write.

## Case results

| Case | Expected | Actual | Verdict / class |
|---|---|---|---|
| 1 · annual attendance first | P-5 refuses; message lists only the two attended dates and both correction routes, without screen codes; request remains requested and balance stays unchanged. | P-5 was not reached. The setup script attempted to import two dates that T-5 rejected as duplicate device attendance and immutable. Later contract-scoped SQL marked the historical rows voided by reattribution; an earlier SQL file disagrees. No request or approval was made. | **BLOCKED — uncertain.** The conflicting readbacks prevent a reliable active-attendance fixture verdict; the script also stopped at its T-5 setup gate. |
| 2 · annual leave first, then late attendance | Attendance remains; one T-7 conflict per attended workday and none for a rest day; only the affected employee is held; freeze refusal is Arabic. | No new annual request or late attendance was created. T-1 candidates tested were locked, device import had no mapped badge, and no conflict, T-7 item, P-2 run, or freeze attempt exists. | **BLOCKED — environment.** No editable annual-leave/attendance pair was established. |
| 3 · approved-leave correction | Required reason and permissions; no self-approval; HR-2 approval; superseded original and retained-date replacement; +2-day balance restoration; audited conflict auto-close; stale P-2 and correct recompute; freeze; proposer withdrawal. | HR-1 saw the correction action on an existing approved request; the attendance manager saw no action. HR-2 setup succeeded. No correction was proposed because there was no active worked-day overlap on a DERIVED request. Preview, self-approval, HR-2 decision, balance, queue, stale/recompute, freeze, and withdrawal results are untested. | **BLOCKED — environment.** Permission visibility is partial setup evidence only. |
| 4 · sick R8 through close | Sick conflict and hold; record refusal to close while open; R8 zero-hour reduction auto-closes; recompute once; freeze, P-12, P-10, P-11 proposal and second-user approval. | No DERIVED sick request or late attendance was created, so there was no open conflict or close-refusal attempt. P-11 remained disabled because no final payment run exists. No R8, recompute, freeze, settlement, filing, proposal, or approval was attempted. | **BLOCKED — environment.** The conflict path and its required payment version were not established. |
| 5 · unpaid and closed/proposed controls | A 0% leave day over attendance creates no conflict/hold; correction on a closed/proposed month is refused. | SQL found only annual and sick leave types; there is no unpaid type/tier. No live positive attendance was available for the control. The only period is open May 2026, so there is no closed/proposed month to try. | **BLOCKED — environment.** Both controls lack a usable fixture. |

No actual-versus-expected payroll comparison is claimed for any case because no requested case reached a payroll recompute.

## Independent oracle arithmetic

These are hand calculations from BR-10b, the Golden contract rates, roster hours, and the leave tiers; they are reference values only, not observed payroll results.

- D01 is monthly JOD 500 with an 8-hour workday and a 100% annual tier. The basic hourly value is `500 / 248 = JOD 2.016129`; one paid annual workday is `8 × 500 / 248 × 100% = JOD 16.129032` (JOD 16.13 rounded to cents). If the planned correction case had two worked days and two retained annual days on this contract, the two basic-day values would total JOD 32.258065 and the two retained annual lines another JOD 32.258065, for JOD 64.516129 combined (JOD 64.52 rounded). This comparison was not exercised.
- D06 is also monthly JOD 500 with an 8-hour roster day, a 14-day available sick balance, and a 100% first sick tier. One sick day within that balance is JOD 16.129032 (JOD 16.13). After a successful R8 reduction to zero payable hours, the expected basic attendance amount for that day is zero and the paid sick line remains JOD 16.13; the one-day request has no excess-day 0% tail under PD-760. This comparison was not exercised.
- For case 1, the SQL baseline for D01 recorded opening 8.91, accrued 0.00, taken 0.00, adjusted 0.00, and available 8.91. Since approval was never attempted, there is no after-readback to claim as a tested unchanged balance.

## Evidence and harness notes

- The five-case ledger is [`journey-log.md`](journey-log.md). Fixture, permissions, payroll state, and SQL evidence are under `data/`, `sql/`, and `screenshots/`.
- Two T-1 diagnostic screenshots were removed because they exposed employee names and numbers. Their JSON and SQL readbacks use D aliases only. A scan of the retained JSON/SQL artifacts found no identity-key or UUID fields.
- **Trace requirement not met — harness/evidence block:** there are no full trace archives. The probe scripts used `evidence: 'none'`; the blocked journeys were not recorded as full traces. They must be captured on the continuation run with the trace archive sanitized before retention.
- Actions changed: `t1.createManualEntry` and `t1.adjustHours` now fail fast on a locked cell (or if the lock state is missing); the T-1 catalogue row was updated. No new action was added. `rtk pnpm -C tools/e2e typecheck` passed after this change. No product code changed.
- Lane metrics are in [`data/lane-metrics.json`](data/lane-metrics.json). Relay result metadata is absent, so model and wall time are unavailable there; the brief requested gpt-6-luna/max. The benchmark row is in `qa/QA-PERFORMANCE-BENCHMARK.md`.

## Continuation blocker

The lane stack was stopped and ports 3761/4961 are clear. The lane `.env` was removed during teardown; `qa-env.sh` requires it and `tools/e2e/auth.ts` requires `SEED_DEFAULT_PASSWORD`. I cannot continue the owner-role browser journeys without the qaa credentials. Restore the existing `.env` securely in this worktree (do not paste secrets into chat), and the continuation can resume on the retained clone without reseeding the world.
