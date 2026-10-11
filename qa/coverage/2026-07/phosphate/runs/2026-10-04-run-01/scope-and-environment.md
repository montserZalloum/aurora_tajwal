# Scope and environment — Phase C

## Scope

- Client period: July 2026; aliases only in run evidence.
- The minimal UI cohort has 11 aliases: E04, E05, E12, E16, E18, E20, E25, E27, E37, E39, and E40.
- Selection follows calc/ui-cohort.json (read only) and covers C01–C26 with the listed cases and workbook rows. C04 uses E20 for A crew and E18 for B crew; C21 uses the F, T, and KK examples; C22 uses E40 MM; C19 uses E25's July 15 sheet-hours/no-punch mismatch.
- Cases absent from the July source, public-holiday work and the site allowance sheet, were not invented. The separate C27/C28 advances were not needed by the selected 26-case cohort.
- Phase D comparison against calc/expected.json is owned by the orchestrator.

## Stack

| Item | Value |
|---|---|
| Worktree | /Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos |
| Build base | 314f2517; branch issues/phosphate-coverage; local action/testid changes uncommitted |
| Database | tajwal_qa_phosphate |
| API / app | 3500 / 4673 |
| Guard | scripts/qa-env.sh + scripts/guard-db.sh; guard returned OK for tajwal_qa_phosphate before browser work |
| Build under test | API and app served from wt-phos |
| Browser timezone | Asia/Amman |
| Final stack state | API and app stopped; no listener on ports 3500 or 4673. Unrelated personal stack on ports 3200/5273 was left untouched. |

The QA database was created as its own p0/migrated QA database. Migrations were run with the QA DATABASE_URL explicitly set by qa-env.sh; plain pnpm -C api db:migrate was not used. The copied wt-phos .env was never committed.

## Actors and ownership

- U-152: admin actions including A-1, A-6, A-14, and A-18.
- U-133: HR actions including people, contracts, SS, leave, and E-9.
- U-121: daily-sheet preparer.
- U-112: department-head leave/advance review where required.
- U-140: project manager T-1/T-2/T-6/T-7 reviewer and PD-542 override.
- U-104: payroll P-2/P-3/P-4/P-7/P-11/P-12.
- U-171: synthetic external client representative for C-1 approval.
- U-104 proposed P-11; U-140 approved it, preserving the different-role requirement.

## P0 setup gap and labelled workarounds

P0 preflight read back zero data_scope rows. The exact labelled request recorded in data/world-setup.json was: “WORKAROUND: p0 seed has no data_scope rows; grant minimal PHOSPHATE scope for this July coverage run.” A-13 applied the minimum legal_entity/site/department/client scopes through the UI for U-140, U-121, U-112, U-133, U-104, and U-171. This was the only scope workaround; no SQL writes or seed shortcut were used.

Other labelled input decisions:

- **يوميات daily wage conversion:** because the workbook provides monthly salary rather than a daily rate, the run used salary ÷ required_hours × 8 h (the active daily_wage template divisor read as 8). E-3 saved the resulting rates from July 2: E05 41.0526, E12 18.7160, E16 11.1111, E27 19.6296, E37 26.4394, E40 36.4839. July 1 retained the predecessor rate because E-3 rejected a successor effective on the predecessor start date.
- **Social security hire-date WORKAROUND:** the workbook has no hire dates. E2 corrected E18, E20, E25, and E39 to June 30 so the July payroll would apply SS. Client confirmation is required before treating those hire dates as true.
- **C14 advance request-window WORKAROUND:** P-6 request window was opened for 2026-10-04 through 2026-10-05 to enter the source July advance. The UI then verified the 1000.0000 JOD principal and three installments: 333.3333, 333.3333, 333.3334 for July–September; July recovery read 333.3333.
- **E18 classification override:** after the T-7/T-6 route had no repairable pair for July 2, 12, and 29, project manager U-140 used P-2's intended PD-542 ClassificationIncomplete override with reason code RC-P12. No missing-permission workaround was needed.

## Major snapshots

All snapshot manifests are in snapshots/:

| Snapshot | Created UTC | Checkpoint |
|---|---|---|
| tajwal_qa_phosphate_snap_setup | 2026-10-04 14:42:51.964 | Initial UI world setup |
| tajwal_qa_phosphate_snap_setup_done | 2026-10-04 16:21:03.044 | World setup complete |
| tajwal_qa_phosphate_snap_attendance_imported | 2026-10-04 17:08:56.980 | July attendance import |
| tajwal_qa_phosphate_snap_sheets_approved | 2026-10-04 18:43:58.458 | 31 July sheets through four-station approval chain |
| tajwal_qa_phosphate_snap_payroll_computed | 2026-10-05 13:13:30.581 | First computed payroll |
| tajwal_qa_phosphate_snap_payroll_rerun | 2026-10-05 15:50:50.473 | Delta 6 corrected-input rerun checkpoint |
| tajwal_qa_phosphate_snap_payroll_rerun_final | 2026-10-05 16:22:51.637 | Final v4 payslip readback checkpoint |
| tajwal_qa_phosphate_snap_closed | 2026-10-05 16:45:34.497 | P-11 approved close |

The final close snapshot exists, but settlement did not: all P-12 cohort attempts returned 409 before P-11 close and no settlement or payment-instruction rows were produced. July is closed after the attempted settlement path; the P-12/P-11 sequence is recorded as F-07.

## Known environment state

- Income-tax bracket table is absent; the owner ruling says to ignore income tax for this run. No tax line was generated and this did not block payroll.
- One SS wage-bound row exists. P-2's classification-override permission is held by project_manager and super_admin; U-140 exercised it as the owning project-manager role.
- Approved leave requests retain 0.00% tier snapshots. A-7 schedules are now corrected, but P-5 has no cancel/reverse control (F-05).
- P-2 completed successfully after the first transient 40P01 failure; the first-error trace itself was not retained (F-06).
