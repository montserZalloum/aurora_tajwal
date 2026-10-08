# Run 04 scope and environment

- Original baseline build: 6dba02f0 in detached worktree /Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04. Latest Delta 7 retest: main abc1962c merged as d9217596; guarded database tajwal_qa_e2e_r04e; app http://localhost:4573; API port 3400. DB-changing commands run through scripts/qa-run.sh, guarded to accept only the current R04 QA database.
- Cohort: pseudonymised Phosphate, July 2026, aliases QA-E01–QA-E04. The source-derived oracle is data/oracle-expected.md and data/oracle-expected.json.
- Actor roles used: U-104 payroll_accountant/billing_owner; U-112 department_head; U-133 hr; U-140 project_manager; U-152 admin owner; U-171 external_client_rep. No super-admin actor was used.
- The seed closed TAD-D03 for 2026-07. It was reopened through P-11 by U-140 after U-104's distinct owner review before July backdating; evidence is in sql/1791049102276-r04-seed-reopen-before.txt and sql/1791049106793-r04-seed-reopen-after.txt.
- Snapshots were taken at the major setup, attendance, approval, payroll and closed-period stages. The closed snapshot predates the PD-565 import.
- The PD-565 post-close punch file is synthetic QA-only data stored under /Users/montaser/projects/corex-customers/tajwal-qa-work/private-r04/; it is excluded from the oracle. No new private-source workbook was added to the run folder.
- The July legal-entity calendar has no public holiday and the cohort has no fixed-pay exempt contract. The retained source workbook does not include an OT authorization; private-r03 supplies one synthetic QA-only QA-E03 2026-07-25 authorization. R04D's initial setup lacked the reason code; U-152 created the code on A-21 in R04E and U-140 saved the authorization. See data/r04e-a17-e03-jul25-authorization-u140.json, data/r04e-t7-a17-auto-reconcile-readback.json and issues/R04-H-006-a17-reason-code-prerequisite.md.

The complete UI action sequence is in journey-log.md; run scripts and guarded SQL are under scripts/ and sql/. Evidence is limited to major transitions, final business outcomes, expected refusals and the blocked billing scope.

## Delta 3 retest environment

- Retest build: detached wt-r04 at 314f2517; PD-675 E-3 feature landed at main 500a7bed.
- Fresh database: `tajwal_qa_e2e_r04b`, cloned from `tajwal_qa_e2e_r04_snap_setup`; migration `DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04b pnpm -C api db:migrate` reported current through version 1156 (174 migrations). `scripts/qa-run.sh` / `scripts/guard-db.sh` accept only r04b.
- API 3400 and app 4573 were restarted from wt-r04 with r04b. Only the recorded API/app PIDs under tajwal-qa-work/harness were stopped.
- The billing retest replayed import, attendance, approval completion and the pending-day resolution. Settlement, close and post-close late evidence were not repeated.

## Delta 4 priced billing rerun environment

- Rerun build: `ed80c0d1` merged into `issues/r04-actions-2` by merge commit `ad3de9d7`; the worktree remains uncommitted after that merge for the A-4 shared action/smoke, catalogue note and T-1 type-narrowing adjustment.
- Dependencies and contracts were refreshed; app typecheck and tools/e2e typecheck passed. API 3400 and app 4573 were restarted from wt-r04 and point only at `tajwal_qa_e2e_r04c`. API PID 84751 and app PID 94009 are recorded under `tajwal-qa-work/harness/`; `scripts/qa-run.sh` / `scripts/guard-db.sh` accept only r04c.
- Commands: `pnpm install --prefer-offline` PASS; `pnpm -C packages/contracts build` PASS; `pnpm -C app typecheck` PASS; `pnpm -C tools/e2e typecheck` PASS; `pnpm -C app build` PASS with a chunk-size warning. The standalone `pnpm -C api build` attempt failed on TypeScript diagnostics in `api/src/money/billing/run/service.ts` near lines 1940, 2235 and 2264; the API was started with the worktree's SWC dev runner and served the guarded r04c retest. No product behavior patch was made to clear those diagnostics.
- Fresh DB `tajwal_qa_e2e_r04c` was cloned from `tajwal_qa_e2e_r04_snap_setup`. Migration ran with `DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_qa_e2e_r04c pnpm -C api db:migrate`; read-back in `sql/r04c-migration-version.txt` reports 174 applied migrations and maximum version 1156.
- U-152 configured the existing Phosphate July commercial/price-list chain and U-133 assigned the active July package through E-3 to all four cohort successors. `data/r04c-billing-config.json` retains the A-4 cell details; the no-grade UI result is in `data/action-smoke-a4-grade-picker.json`.
- Import, attribution, B-1 pending-day refusal/resolution, approval routing, payable oracle, B-1 and invoice preview were replayed. Payroll, settlement, disbursement, close and PD-565 were not repeated in this retest.

## Delta 5 priced billing environment

- Test build: main `fb6c37b0` merged into `issues/r04-actions-2` by merge commit `ee754db5`. PD-676 (`42f216f3`) and PD-677 are present.
- Fresh database: `tajwal_qa_e2e_r04d`, cloned from `tajwal_qa_e2e_r04_snap_setup`; migration read-back reports 176 versions through 1159, including 1158 and 1159 in `sql/r04d-migration-version.txt`.
- API 3400 and app 4573 were restarted from wt-r04 with the r04d database; the run guard and environment script accept/rewrite only to r04d. The guarded server/app startup and all DB-changing commands used the run's `scripts/qa-run.sh`.
- R04D replayed A-4 pricing setup, E-3 package assignment with grade blank, the attendance import/approval chain and pending-workday refusal/resolution, B-1, overtime review and B-2 invoice preview. Settlement, disbursement, final close, and PD-565 were not repeated.
- No Phosphate rate tariff was present in the retained source packet. U-152 entered labeled QA synthetic rates through A-4: regular 1.0000 and overtime 1.5000 JOD/hour; no overtime-holiday class was earned. The independent oracle and actual billing comparison are in the r04d data files.


## Standing QA app build step

After every merge or dependency install, run pnpm -C app build before starting or restarting the QA app. The app serves the generated app/dist; starting it with a stale bundle can fail strict response-schema parsing in the browser even when the API response is valid. For Delta 7, pnpm -C app build completed after merge d9217596 and before the QA app was restarted on port 4573. The rebuilt T-2 route rendered and the approvals completed; see screenshots/r04e-t2-approval-readback.png and data/r04e-t2-month-approval-routing.json.

## Delta 7 current stack

The active retest used tajwal_qa_e2e_r04e from tajwal_qa_e2e_r04_snap_setup, with migrations through 1159 already applied and the qa-run.sh guard unchanged for r04e. API 3400 and app 4573 served the merged worktree; one approval route screenshot after the rebuild is screenshots/r04e-t2-approval-readback.png. Database and runtime evidence remain under the r04e-prefixed files; no SQL/API write bypassed the UI for business actions.

## Delta 8 environment and standing build step

Delta 8 used merged worktree HEAD 60d5b6d0 (main includes PD-679/PD-678), guarded DB tajwal_qa_e2e_r04e, API port 3400 and app port 4573. After pnpm install --prefer-offline, contracts build and mandatory pnpm -C app build passed; app build ran before app restart. NO_COLOR=1 pnpm -C api typecheck exited 0 with 0 errors. Explicit guarded migrate was up to date; DB read-back remained 177 migrations, max version 1159. The API/app processes launched by the initial wrapper exited with it; ports were checked and services relaunched in persistent sessions, then health-checked. This was harness/server lifecycle recovery. Keep the standing rule above: run pnpm -C app build after every merge or dependency install before starting the QA app.
