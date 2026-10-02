# QP-1 Lane A — Scope and environment

## Scope and product build

Lane A prepared the isolated environment, source fixtures, scenario matrix, and independent oracle for Lane B. It did not upload/import either punch workbook and did not make T-6 pairing, T-7 queue, or T-8 adjustment decisions. No product source, dependencies, or built assets in `wt-qp1` were changed.

- Product worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1`
- Pinned commit: `e4e84ab0f93a8a1bf36bf3579e887e08615e8a16` (`e4e84ab0`)
- Build: existing installed and built worktree; no rebuild performed.
- Database: `tajwal_qa_att_r01`, created from `template0`, then migrated and seeded with `TAJWAL_SEED_SKIP_WALK=1` using the Run 01 migration/seed approach.
- Migration count/head: `123` / `0751_timesheet_import`.
- Seed snapshot: `tajwal_qa_att_r01_snap_seeded`.
- After-setup snapshot: `tajwal_qa_att_r01_after_setup`; creation succeeded and a guarded read-only query confirmed the database exists.

| Read-only count | Seed snapshot | After setup |
|---|---:|---:|
| Clients / sites | 7 / 8 | 7 / 8 |
| People | 261 | 267 |
| Employment contracts | 286 | 291 |
| Holidays / rule sets | 15 / 6 | 15 / 6 |
| Device-client rows / import batches | 2 / 13 | 2 / 13 |
| Timesheet imports / rows | 0 / 0 | 0 / 0 |
| Attendance records | 5,873 | 5,873 |
| Punch events / pairs | 9,268 / 5,705 | 9,268 / 5,705 |
| Unresolved badge sightings | 5 | 5 |
| Payroll runs | 0 | 0 |

Evidence: `data/QA00-seed-counts-readonly-verification.txt`, `data/QA12-final-readonly-verification.txt`, `data/QA12-snapshot-create.txt`, and `data/QA12-after-setup-snapshot-readback.txt`. Seed records predate this lane; unchanged punch/event counts and zero import rows confirm Lane A did not import the customer punches.

## Stack and isolation

- API: `wt-qp1/api`, port `3700`, PID `45921`.
- App static/proxy server: port `4873`, PID `48890`.
- The app process remained detached. The API's first detached launch was reaped by the shell/session lifecycle; it was restarted through `scripts/qa-run.sh --api-start` in persistent exec session `36729` so it remained available. `scripts/QA12-start-api.sh` records the guarded foreground restart procedure for this environment. Its PID and the app PID are in `data/api.pid` and `data/app.pid`.
- The guarded wrapper and DB guard are `scripts/qa-run.sh`, `scripts/qa-env.sh`, and `scripts/guard-db.sh`. The guard pins `tajwal_qa_att_r01` and the lane ports before stack/DB work.
- Final guarded check passed; direct API health was `200`, proxied app health was `200`, and the proxy identified upstream port `3700`. Evidence: `data/QA12-stack-health.txt`.
- The required UI login returned `201 Created` and reached `/admin/holidays`. The orchestrator has withdrawn QP1-020 and accepts 201; see `issues/QP1-020-login-http-status.md` and `data/QA12-health-login.json`.

## Reused configuration and UI setup

The seeded Phosphate organization was usable, so Lane A reused client `CL-02` / JPMC, site `PHOSPHATE`, department `JPMC-D01`, and cost center `JT-01`. UI business setup was performed with the owning seeded roles:

| Actor | Role | Lane A actions |
|---|---|---|
| U-152 | `super_admin` | A-8 holiday confirmation, A-9/A-10 and A-19 reads, A-15 device, roster setup/generation and assignments, A-21 OT reason code |
| U-133 | `hr` | E-7 onboarding, E-3 contracts, E-2 SS enrollment/wage, E-4 badge mappings |
| U-104 | `payroll_accountant` | A-9/A-10 read and E-2 disbursement profile setup |
| U-140 | `project_manager` | CL-02 scope/permission role verified as the Lane B exception actor; no exception decision was made in Lane A |
| U-121 | `site_supervisor` | Verified as CEM-scoped and therefore not used for Phosphate |

Setup completed through the UI:

- Created device `QP1-PHX-DEV-01` for the reused site, with no credentials.
- Onboarded six aliases, `QP1-E01` through `QP1-E06`, using synthetic placeholder data. Five aliases with payroll matches received monthly-rate shift contracts at source rates with synthetic effective date `2026-01-01`; the same five received E-2 SS enrollment and registered wages. Synthetic bank profile data was used for the bank channel; no real bank identifiers were copied. `QP1-E05` has no matching Phosphate `SALARY`/`الدوام`/`Roster` row, so it intentionally has no contract or roster.
- Reused matching 12-hour day/night shifts, created the needed 6-hour windows and A1/A2/B4 cycles, generated June and July patterns, and assigned the five payroll-backed aliases from June 1 so their cycles cover both months. R-7 readback is June A1/A2 `168`, B4 `174`; July A1/A2 `168`, B4 `204` hours.
- Mapped the five payroll-backed synthetic cohort badges through E-4 and deliberately left E05 unmapped for the real unknown-badge case.
- Confirmed the seeded `2026-06-17` public-holiday row in A-8. The CL-02/JPMC `billing_treatment=as_holiday` recognition row already existed and was only read/verified. The customer files do not establish the customer's holiday-recognition policy; this is a test assumption awaiting owner confirmation.
- Created the UI reason code `QP1_OT_01` for the later A-17 case. No A-17 authorization was requested or granted in Lane A.

UI evidence is referenced in `journey-log.md` and the `data/QA01`–`data/QA10` JSON/screenshots. Setup was not performed by direct business-row SQL.

## Active calculation and queue inputs

Read from A-9/A-10/A-19 UI in the pinned build; these values drive `scenario-matrix.md` and `data/oracle-qp1.json`:

- Per-day nearest quarter-hour, half-up; 15-minute late grace with no payable-time addition.
- Duplicate/noise windows: 3/5 minutes. Pairing and maximum span: 20 hours; oldest plausible IN first.
- Discretion ceiling: 1.0 hour. OT authorization required at a zero-hour threshold.
- OT multiplier: ×1.25; rest and recognized public-holiday multipliers: ×1.50.
- Midnight split at local midnight, `overtime_first`.
- A-19 showed 29 queue kinds and six active close blockers. It showed punch anomalies and `midnight_ph_choice` as non-blocking. The phase-4 spec §2.3 describes undecided midnight choice as blocking close; this config/spec conflict is left for an owner ruling.

The seeded calendar contains May 1, May 25, May 27–30, June 17, and August 26. June 17 is the nearest confirmed CL-02-recognized adjacent-month holiday to July; August 26 is unconfirmed. The product calendar has no July holiday, so the requested midnight/holiday examples are derived against June 17. No holiday was invented.

## Source handling and preparation

The folder inventory is in `data/source-manifest.md`. It lists all 16 direct-child files with SHA-256, byte size, workbook sheet names, and dimensions. `Transaction_July_2026.xlsx`, sheet `20260804`, is the sole event-level BioTime export in the folder. `FILO_20260815-101013.xls` is a daily first/last summary, not another raw event stream. The payroll twin is `Phosphate_Salary_7_2026.xlsx` with `SALARY`, `الدوام`, and `Roster` among its sheets.

QP1-E01–E04 reuse Run 01 source sections. E05 adds a genuine unknown-badge candidate with no payroll match. E06 adds multiple-IN/residual-unpaired behavior and is the source for the minimal >20-hour derivation. Alias crosswalk and employee-level source profile are private under `/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1/`; public artifacts contain aliases and source workbook/sheet/row references only.

- Batch 1: `data/imports/QP1-batch-1-july.xlsx`, 250 punch rows / 259 worksheet rows. It contains the selected July cohort and source row 1426, the Aug 1 06:35 checkout needed to complete the Jul 31 overnight from row 1427; other Aug 1 events are excluded.
- Batch 2: `data/imports/QP1-batch-2-derived-june.xlsx`, 8 punch rows / 14 worksheet rows. It uses real source events with dates changed only, for three June 17 holiday crossings and one >20-hour queue case.
- Both files retain the BioTime column format, use consistent synthetic badges/device data, and were integrity-checked. Neither was uploaded or imported.

## Non-UI setup actions and limits

The following steps are infrastructure or file-preparation operations with no legitimate UI workflow: create/migrate/seed the isolated database and create DB snapshots; start the API/app services; transform the source XLSX into pseudonymized import-ready workbooks; and run guarded read-only SQL for count/calendar/snapshot verification. They were done through the lane scripts, Postgres, or offline workbook transformation. No business configuration was written through SQL. Punch upload/import and all attendance exception decisions are deliberately left to Lane B.

Lane A did not run the product test suite or the attendance exception flows. The only UI transaction outside setup was the required login/health check. Open owner questions and unsourceable cases are listed in `REPORT.md`; detailed per-day and payroll targets are in the oracle.

## Lane B execution state (29 September 2026)

The stack remained pinned to `wt-qp1` build `e4e84ab0`, DB `tajwal_qa_att_r01`, API 3700 and app 4873. The DB guard passed after the decisions snapshot and API restart; `/api/health` returned 200. API PID is in `data/api.pid`; the app listener was left running. Snapshots are `tajwal_qa_att_r01_snap_seeded`, `tajwal_qa_att_r01_after_setup`, `tajwal_qa_att_r01_after_import`, and `tajwal_qa_att_r01_after_decisions`. The after-import snapshot was taken after both UI imports; the after-decisions snapshot was taken after the queue/holiday/manual/adjustment/A-17 decisions and permission probes. No business data was changed by SQL.

Shared attendance actions were added only in `wt-e2elib/tools/e2e/actions/{t5,t6,t7,t8,t1,t4,e4,a17}.ts`; scenario scripts in `RUN/scripts/qb-*.ts` call them from `wt-e2elib/tools/e2e`. TypeScript `tsc --noEmit` passed. `t1.ts` also exposes the T-2 out-of-roster acceptance UI path because that is the positive control shipped for this day workflow. No product build or product code was edited or rebuilt.

The July and June P-2 audits ran, but broader seeded scope rows halt the runs (missing SS wage and negative net); P-4 nevertheless displayed cohort lines. July P-11 remained open with `unauthorised_overtime:department_head` count 55. The UI baseline July P-2 audit was not captured immediately after import and is UNVERIFIED. No month was proposed or closed. The June pre-midnight-choice P-11 scope lookup also failed, so close readiness before the choice is UNVERIFIED; A-19's configured `blocks_close=false` remains the reference.

The customer holiday-recognition policy remains open; testing used the already configured CL-02 recognition confirmed in QA05. The rest-day × PH label priority and PRD close wording observations are in `improvements/`. Detailed results and oracle reconciliation are in `data/QB-results.json`, `data/QB30-P4-comparison.json`, and `data/QB-oracle-rederivation.md`.

At final check the guarded listeners were API PID 78783 and app PID 65104. The after-decisions database snapshot was created successfully with the API stopped, then the API restarted and `/api/health` returned 200. The source-pattern mismatch was traced to R-5 assignment of long cycle patterns (`data/QB41-pattern-diagnostic.json`) while the frozen oracle used generated monthly patterns. This is a setup limitation for the July E02/E04 payroll comparisons.

## Lane B delta 2 (QB50+)

Read-only assigned pattern-day input for E02/E04 was taken from the main guarded QA DB. The independent July oracle was recalculated from source-derived rounded payable days, the actually assigned R-5 pattern days, written daily bucket rules and phase-5 four-decimal money truncation (`data/QB50-assigned-roster-oracle.json`). Both P-4 comparisons pass; the original monthly-pattern versus assignment divergence remains a setup lesson.

For the before-correction comparison, `tajwal_qa_att_r01_after_import` was cloned to temporary `tajwal_qa_att_r01_b_baseline` while the snapshot had zero connections. A guarded second API/app ran on 3701/4874 from the pinned `wt-qp1` build. U-104 ran June/July P-2 audits and read July P-4 E01–E04 slips there. The temporary listeners were stopped and the clone was dropped after readback; `data/QB56-baseline-vs-after.json` retains the sanitized comparison. The main DB and its snapshots were not restored or modified by this clone.

P-11's UI queried only July–September and could not select the open June accounting period. A separately labelled authenticated read-only close-blockers GET for the June period returned no `midnight_ph_choice` blocker while the one actual midnight item remained open with `blocks_close=false`, consistent with A-19. This is API evidence, not June P-11 UI coverage. See `data/QB60-undecided-readiness.md`.

The T-6 search covered all imported cohort aliases: the only real unused IN/later unused OUT pair is E06 source rows 378/376 across 17–18 July. The T-6 UI separates the two dates and offers no unpair control for the E04 automatic pair; no manual repair was written. See `data/QB54-T6-search-conclusion.md`.

Delta-2 final main listeners: API PID 20220 on 3700 and app PID 65104 on 4873; guarded `--api --app` verification passed. Temporary baseline ports 3701/4874 are stopped and `tajwal_qa_att_r01_b_baseline` was dropped. The previous PID noted above belonged to the prior API session and is no longer active.

The final API was relaunched as detached `launchctl` job `com.corex.tajwal.qp1.api3` with PID 93143; the app remains PID 65104. The guarded `--api --app` check and API health 200 passed. The two unsuccessful launch attempts were removed and did not touch a DB or business state.
