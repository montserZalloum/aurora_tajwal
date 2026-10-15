# SHUT-UI stage 0 — scope and environment

Run date: 2026-10-15  
Coverage window: 2026-04-13 through 2026-05-17  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-shut`  
Branch: `qa/coverage-2026-04_05-shutdown`  
HEAD: `3a686c6c3029cb1d7868b987d72d92bcf2965715`

## Isolated stack

- Installed dependencies with `pnpm install --prefer-offline`.
- Created `tajwal_qa_shut0405_202605` from `template0`; ran migrations through version `1282`, then `seedThrough('p0')` only.
- Build steps passed: `pnpm -C packages/contracts build`, `pnpm -C packages/seed-data build`, `pnpm -C api build`, and `pnpm -C app exec vite build`.
- API ran on port `3650`; app ran on port `4823`. Both ports were clear before startup and after shutdown. The API log confirmed `3650`.
- `qa-env.sh` rewrote the copied root `.env` URLs to the selected allowlisted database and re-exported the environment. `.env` was not edited.
- Verified the live API connection through its own pool before UI work: `tajwal_qa_shut0405_202605`, three API sessions. The app and API health checks passed.
- Start command: `bash qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/scripts/start-stack.sh tajwal_qa_shut0405_202605`.
- Stop command: `bash qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/scripts/stop-stack.sh tajwal_qa_shut0405_202605`. The p0 snapshot script invoked this guarded stop; the smoke clone was stopped by `drop-smoke-db.sh`. Final listener check found no process on `3650` or `4823`.
- The initial listener inventory found other reserved/development ports occupied; those processes were left untouched.

Database lifecycle:

| Database | Lifecycle | Result |
| --- | --- | --- |
| `tajwal_qa_shut0405_202605` | Created from `template0` | Retained as the p0 working database |
| `tajwal_qa_shut0405_202605_snap_p0` | Cloned from the working database after p0 seed | Retained; snapshot readback passed at migration `1282` |
| `tajwal_qa_shut0405_202605_snap_smoke_actions` | Cloned from `_snap_p0` for the action smoke | Dropped after the smoke; exact-name inventory confirms it is absent |

The smoke ran only on the disposable clone. The p0 snapshot was made before that run and remained unchanged.

## Sanity results

- Shared-action smoke: `pnpm -C tools/e2e actions:smoke -- --only a1-successor` — **PASS**, `1/1`, 3708 ms, on `tajwal_qa_shut0405_202605_snap_smoke_actions`. The live API database identity was checked again before the browser action.
- E2E typecheck: **FAIL**, classified as **harness**. `tools/e2e/actions/smoke.ts(90,11)` reports TS2339 because the imported `smoke-a7-carry-over-workaround` module has no exported `runA7CarryOverWorkaroundSmoke`. No product or shared-action code was changed to address it.
- Shared action library changes: none. The existing `a1-successor` action was exercised.

## p0 readback

The consolidated, read-only result is in [`system/p0-readback.json`](system/p0-readback.json). It identifies database `tajwal_qa_shut0405_202605`, migration `1282`, and the default legal entity Tajwal (`TAJWAL`).

- No client or site matched `OMCO`, `العطارات`, `shutdown`, or `تشفيت`; the p0 client and site tables are empty.
- Source label `يومي / K` maps to attendance type `يوميات` and pay-rate kind `daily`. The active system `daily_wage` pay-model rule targets `يوميات`, at priority 1: `days_param=27`, `day_divisor=8`, `rate_source=personal_flat_day`, ratio `1:1`, fixed site rate `0`, and `ot_rule_ref=null`. The generic monthly pay model remains the priority-0 fallback.
- Active inherited system rules include `ot_rule` multiplier `1.25` (with `basic_hourly=1` and `premium_flat_hourly=1.75`), rest-day multiplier `1.5`, and public-holiday multiplier `1.5`.
- The inherited `rest_proration` rule corresponding to BR-6a is active: weekly weighting, `nominal_day_hours=8`, `min_qualifying_days=0`, and weighted partial weeks. p0 has no client/site profile to replace or override that system rule.
- No 2026 holiday calendar or holiday rows are seeded for April–May. No income-tax brackets or SS wage-bound rows are seeded, so p0 supplies no statutory amounts for those periods.
- The active generic SS policy is enabled in `by_employment_type` mode, uses `registered_wage`, and has a 16-distinct-day threshold (`gte`, including the first month); employee and employer rates are `7.5%` and `14.25%`. No attendance-type-specific short-term daily rule or wage bounds are present in p0.
- There are no active overtime-authorization reason codes. The A-17 screen also displays a refusal state when its reason-code list is empty.
- The default payroll setting has `close_target_day=5`, `negative_net_policy=halt`, and recovery detection after 2 periods. p0 has no advance reasons, request windows, advance rules, advances, installments, or recoveries.
- Accounting periods are defined as calendar-month closes per department. The schema also supports `pay_cycle` kinds `monthly` and `free_date`; p0 has no accounting-period, cycle, or participation rows. Migration `0501_pay_cycle.sql` describes the shutdown window as a free-date cycle from April 13 to May 17, with accounting closes still split by calendar month.

## Bulk-paths survey

This was a read-only survey; no people, contracts, assignments, badges, advances, or authorizations were entered.

| Area | Screen and usable path | Template / limitation |
| --- | --- | --- |
| People | E-1 (`/employee/list`) is a searchable employee register. New onboarding is E-7 (`تسجيل جديد`) and opens one draft at a time. | No multi-person import path or import template found. See `app/src/pages/employee/E01EmployeeList.tsx` and `E07FieldOnboarding.tsx`. |
| Contracts | E-3 (`إضافة عقد جديد`) creates a contract from a person's record. | One person/contract at a time; no import template found. Earlier Maint May setup loops through the shared `e3.createContract` action (`stage1-contracts.ts`). |
| Assignments | R-5 (`إسناد جديد`) creates an assignment segment for a selected contract/person. | One segment at a time; no import template found. The Maint May roster setup creates and reads back assignments per person in `stage1-calendar-roster.ts`. |
| Badges | E-4 has a “link badge to employee before import” dialog and an unresolved-badge queue. The dialog maps one badge identifier to one employee. | No batch badge upload or template found; the “before import” label refers to mapping an identifier before punch import. The Maint May setup uses `e4.createManualBadgeIdentifier` per identifier (`stage1-badges.ts`). |
| Advances / opening balances | E-9 offers “paste from Excel”; it accepts multiple tab-separated rows, lets the operator map columns, previews a diff, then applies the batch. | No downloadable workbook template found. The accepted field vocabulary includes `job_number`, `amount` (JOD), and `voucher_no`, among other opening-balance fields (`app/src/pages/employee/opening-balances/PasteDialog.tsx`, `vocab.ts`). This is an opening-balance path; normal P-6 advance requests remain per employee (`P06Advances.tsx`). |
| OT authorization | A-17 supports `department_period`, which can authorize a department over a date range in one record; the form requires a supporting file and reason. | No spreadsheet/import template found. This avoids per-person entries only when the intended scope is exactly that department-period; otherwise use narrower scopes. p0 currently has no OT reasons, so the form cannot save an authorization until reasons are configured. See `app/src/pages/admin/A17OtAuthorisations.tsx`. |

Shared-action catalogue references are in `tools/e2e/ACTIONS.md` (E-3, E-4, E-9, R-5, A-17). Earlier Maint May setup scripts corroborate the one-at-a-time people, contract, badge, and advance workflows.

## Run artifacts

Run-owned files are under this directory: adapted stack/guard/seed/readback/snapshot/smoke scripts in `scripts/`, consolidated JSON in `system/`, API database-identity JSON and snapshot metadata/readbacks in `data/` and `snapshots/`, plus build, service, and SQL evidence under `logs/` and `sql/`. No files were written to the parallel SHUT-REF paths. The app was edited only for missing P-9 test IDs; no API or contracts source was edited. No commit or staging operation was made.

## Delta 1a — organization, rules, and free-date cycle

### Environment and ownership

- Started from `tajwal_qa_shut0405_202605_snap_p0`. The working database remains `tajwal_qa_shut0405_202605` (template0 → migrations through 1282 → `seedThrough('p0')` only). API `3650`, app `4823`; the API log reported `3650`, and the API pool repeatedly confirmed `current_database() = tajwal_qa_shut0405_202605` before UI actions. Other listeners were left untouched.
- Start/stop commands: `bash qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/scripts/start-stack.sh tajwal_qa_shut0405_202605` and `bash qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/scripts/stop-stack.sh tajwal_qa_shut0405_202605`. The API/app PIDs are recorded in the run-local `api-3650.pid` and `app-4823.pid`; the stop script only handles these run-owned PIDs.
- Database lifecycle for this lane: `tajwal_qa_shut0405_202605` retained as working DB; `_snap_p0` retained as baseline; `_snap_org` is the final stage-1a snapshot. `_snap_smoke_actions` and `_snap_smoke_p9` were disposable clones from `_snap_p0` and dropped by exact name. No other QA database was used.

### Organization and accounts

- **SITE-INPUT / DEPT-ONE:** U-152 created OMCO client «شركة العطارات للتشغيل والصيانة (OMCO)» under p0's default TAJWAL legal entity, site «العطارات — شت داون 2026», and the single department «Shutdown». Job titles remain in the job-title field; DATA!AR package labels are owner input. This lane is payroll-only: no work package, A-4 commercial contract, or B-1 invoice setup was created.
- The G-29 seed created `QA-SHUT0405-HR` (entity scope), `QA-SHUT0405-PAYROLL` (entity), `QA-SHUT0405-SUPERVISOR` (entity + Shutdown department), `QA-SHUT0405-CLIENT` (external realm, client only), and `QA-SHUT0405-DEPARTMENT-HEAD` (department). U-152 invited the additional `QA-SHUT0405-PM` project manager and granted the default entity scope from 2026-04-13. That scoped PM is used for OT authorization and roster/chain/device ownership. No credentials were written to evidence. Full role/scope readback is in [`system/org.json`](system/org.json).

### Pay rules and P-9

- `QA-SHUT0405-PAYROLL` cloned «الشت داون — دورة مقطوعة» to site profile `Shutdown 13 Apr–17 May 2026 QA-SHUT0405`, edited its daily-wage values, and applied it to the shutdown site. `QA-SHUT0405-PM` completed A-12 completeness (0 errors / 0 warnings / 0 cohort), A-9 dry run, preview, and activation effective 2026-04-13.
- Resolved for attendance `يوميات`, site scope: daily-wage rate source `personal_flat_day`, divisor 12, and explicit OT rule reference; OT remains multiplier-classified at 1.0; rest-day multiplier 1.0; PH multiplier 1.0; BR-6a rest proration disabled; holiday allowance off; allowance proration disabled/n.a.; standard day 12 h; income tax enabled and applies. The flat-cycle rule is separate: participant personal daily rate / 12 × hours, 12 h standard day, no premiums, selected by P-9.
- The site profile's own SS policy remains enabled and uses `registered_wage`, `by_employment_type`, threshold 16 distinct days (`gte`), employee 7.5%, employer 14.25%. Its own daily-wage pay parameters remain personal flat-day / divisor 12. Full rule rows and parameters are in `system/org.json`.
- A-9 activated a new site-targeted successor. Its database `kind` is `system`, as required by the rule-set versioning path; it is forked from p0's original system version and targets this site. The original p0 rule-content digest is unchanged, while its version status became `superseded` on successor activation. No in-place edits to the original rule content were made.
- The A-10 daily-wage editor required `ot_rule_ref` even though the cloned profile had null; the same-profile OT rule ID was supplied and the save passed. A later attempt to resave an unchanged classification-source array was rejected because the shared action serialized `weekday_as_holiday: []` as a string (422). The profile already had `standard_day_hours=12.0000`, so that existing value was preserved. The 422 is classified as harness serialization debt; no product code was changed.
- P-9 cycle opened by `QA-SHUT0405-PAYROLL`: free-date 2026-04-13 through planned editable end 2026-05-17, `flat_cycle`, standard day 12, no advance batch available/selected, and no work packages. The persisted cycle row and every P-9 column are in `system/org.json`. P-9 stores legal-entity scope and optional work-package IDs only; it has no client/site/department scope fields. No scope workaround was created.
- The P-9 participant dialog is one person at a time. For each participant it requires an existing person, active contract covering 2026-04-13, and personal daily rate. Population/participation counts recalculate after those rows exist; half-period payslip and settlement views require participants and payroll inputs/run. Delta 1b owns those steps. No advance batch exists. Free-date cycle accounting still renders April and May calendar-month halves.
- The clone smoke used U-104 rather than a G-29 scoped payroll account; it created and read the cycle in the selected summary and SQL, but the actor's options and GET list were empty. This is recorded as an environment/scope observation, not a product finding. The live scoped payroll account saw the saved cycle in P-9 and GET `/api/pay-cycles` (`data/stage1a-p9-cycle.json`).

### Holidays, tax, SS, roster, chain, and device

- **Holidays:** no 2026 public-holiday calendar or holiday rows were entered for 2026-04-13–2026-05-17. Per owner convention, May 1 Labour Day is not applied.
- **Roster:** `QA-SHUT0405-PM` created site shift `shut-day-12h`, 07:00–19:00, 43,200 seconds, handover null, and cycle `SHUT-12D-CYCLE` (one day, anchored 2026-04-13, one work shift every day) at the site/department scope. Generated `SHUT-12D` for 2026-04-13–2026-05-17 has 35 work days, zero rest/holiday days, 12 h each, and zero assignments. The shift schema has no separate break field. G-29 HR first received 403 `rostering.shift_type.write`; no write happened under HR, and the scoped PM continued as roster owner. Classified as an environment/role boundary.
- **TAX-JO2026:** six Jordan-2026 brackets and the taxable-base definition were applied to the default entity from repository seed constants because the UI has no bracket-entry path. This is a labelled workaround and remains unconfirmed; income tax stays enabled. **SS-NONE:** no worker is enrolled. U-152 entered P-8 bounds effective 2026-01-01: floor null, ceiling 3,733.0000, employee 7.5%, employer 14.25%, source P-8 manual, unconfirmed.
- U-152 added A-21 reason «ساعات شت داون فوق 12» (domain overtime authorization, note required). `QA-SHUT0405-PM` created the A-14 client daily-sheet chain effective 2026-04-13 before any sheet: required preparer/site supervisor, department head, HR, external client rep; three approver stations use 24 h SLA. The service derives both `payroll` and `invoice` gates for every station and A-14 exposes no payroll-only selector. This remains a coverage limitation; no billing contract, work package, A-4, or B-1 row was created.
- `QA-SHUT0405-PM` created site device `SHUT0405-BIO-01` (BioTime, pull) before badges. No badge identifiers were created.

### Verification and final readback

- [`system/org.json`](system/org.json) is the consolidated read-only delta-1a result, with the stop-point counts: 0 people, contracts, client badges, assignments, work packages, commercial contracts, daily sheets, P-9 participants, advance request windows, and holiday rows.
- Added reusable `p9.createFreeDateCycle` and `p9.readFreeDateCycles` in `tools/e2e/actions/p9.ts`; exported and smoke-dispatched them, added `smoke-p9-free-date-cycle.ts`, and catalogued the P-9 actions in `tools/e2e/ACTIONS.md`. Focused smoke passed on `_snap_smoke_p9` (cycle create, selected summary, SQL read-back). Its U-104 list omission is an environment/scope observation; live scoped-account list visibility passed. Existing R-1, R-2, A-14, A-15, A-21, and P-8 action implementations were reused without changes. The app page received only missing P-9 test IDs: `p9-save-cycle`, `p9-cycle-select`, `p9-start`, `p9-end-mode`, `p9-end-mode-planned`, `p9-end-mode-open`, `p9-end`, `p9-day-hours`, `p9-pay-model-rule`, and `p9-advance-batch`.
- `pnpm -C tools/e2e typecheck` still reports only the known A-7 harness debt: `actions/smoke.ts(96,11)` TS2339, missing `runA7CarryOverWorkaroundSmoke`. Targeted strict typechecks passed for the new A-14/roster/readback scripts and edited P-9 smoke file.
- `_snap_org` readback, exact-name DB inventory, final port check, and clean stop are recorded below after the snapshot is created.

### Final stop point

- Created `tajwal_qa_shut0405_202605_snap_org` at `2026-10-15T12:15:08Z` from the guarded working DB after stopping the stack. Read-only verification passed at migration `1282`; counts confirmed the client, site, department, six QA accounts, active site rule set, profile, cycle, shift, roster cycle/pattern (35 work days), six tax brackets, SS bound, OT reason, approval chain, and device. It also confirmed zero holidays, people, contracts, badges, assignments, P-9 participants, daily sheets, work packages, commercial contracts, and advance batches. Full evidence: [`snapshots/tajwal_qa_shut0405_202605_snap_org.readback.json`](snapshots/tajwal_qa_shut0405_202605_snap_org.readback.json) and [`snapshots/tajwal_qa_shut0405_202605_snap_org.json`](snapshots/tajwal_qa_shut0405_202605_snap_org.json).
- Exact-name inventory after the snapshot: retained `tajwal_qa_shut0405_202605`, `_snap_p0`, `_snap_org`; the two disposable smoke clones `_snap_smoke_actions` and `_snap_smoke_p9` are absent. No other QA database was created, used, or dropped by this lane.
- The guarded stop completed; final listener checks reported ports `3650` and `4823` clear. No stack process remains running.
- The requested lane metrics command was run with lane `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-shut/ui/out-d1a`, this run folder, and prefix `stage1a`; output is [`data/stage1a-lane-metrics.json`](data/stage1a-lane-metrics.json).

## Delta 2 — imports, decisions, audit computation, and stopped settlement attempt

### Stack and inputs

- Resumed from `tajwal_qa_shut0405_202605_snap_world`; working DB remained `tajwal_qa_shut0405_202605`. The API and app were started detached on ports 3650 and 4823 using `bash scripts/start-stack-detached.sh tajwal_qa_shut0405_202605`. The guarded API pool was checked against `current_database() = tajwal_qa_shut0405_202605` before UI actions. Run-owned PIDs are in `scripts/api-3650.pid` and `scripts/app-4823.pid`; `bash scripts/stop-stack.sh tajwal_qa_shut0405_202605` and the stage-2 snapshot script stop only those PIDs.
- The 46-row synthetic S027/S002 file was read first: 23 active pairs, all unheld, correct contract, `SHUT-12D-CYCLE`, `shut-day-12h`, work day class, and correct April/May half. The readback reused its already committed batch instead of creating a duplicate. The 1,280-row full file then produced 1,234 new events plus 46 prior events, 640 active pairs, and zero quarantined events. See `data/stage2-shut0405-import-2p.json` and `data/stage2-shut0405-import-full.json`.

### Queue and daily-sheet decisions

- One queue read contained 37 open rows: 31 `unauthorised_overtime` person-dates / 136.5 h, S237's 24 h alert, S325's 29.5 h FR-ATT-9 synthetic hold, and four period-level `roster_mismatch` rows. The expected 15 zero-day shortfalls were not available as individual T-7 rows. No queue item was acknowledged. Per-item classification is in `data/stage2-shut0405-queue-classifications.csv`.
- `QA-SHUT0405-PM` used the A-21 reason «ساعات شت داون فوق 12». A-17's person picker returned no selectable people; no authorization was saved (31 expected, 0 created, 0 hours authorized). The candidate historic-scope finding and its uncertainty are in `findings.md` and `data/stage2-shut0405-historical-scope-readback.json`.
- Of 35 dates with attendance, 23 sheets completed the supervisor → department head → HR → client chain; 12 remain open because of attendance decisions. The normal P-2 payment-version attempt returned HTTP 409 `BlockingItems`, Arabic «لا يمكن إقفال الفترة — 1 بنداً حاجباً مفتوحاً», listing 12 unsigned sheets owned by `payroll_accountant`. No sheet was forced or reopened. Readiness and refusal details are in `data/stage2-shut0405-daily-sheet-readiness.json`, `data/stage2-shut0405-sheet-approvals.json`, and `data/stage2-shut0405-p2-payment-run.json`.

### Cycle run, deductions, and settlement gate

- P-2 readiness readback contained the tax brackets, P-8 ceiling, hire dates, 41 cycle participants, and sheet counts. Audit sequence 1 was completed; six P-7 maker/checker entries totaling JOD 35 were then entered and recompute produced audit sequence 2 for the same cycle. Each sequence contains 73 computed slips across April and May; no payment version was created. The final cycle readback is in `system/payslips.json`; sequence 1 is `system/payslips-seq1.json`.
- Sequence 2 advance bindings were rechecked for G-49: 25 May instalments / JOD 3,180 are bound to sequence 2, none remain posted to sequence 1, and five instalments / JOD 360 remain unposted because no May slip exists. Six P-7 lines have sequence-2 copies; sequence-1 copies are retained as immutable history. No settlement recovery was attempted after the P-2 gate.
- P-12's selected settlement control was disabled under the frozen-payment-version gate. `p12.settlePersonCycle` timed out before issuing a settlement POST; classify this action timeout as harness. The UI showed «التسوية بانتظار تجميد نسخة الدفع». The separately attempted normal P-2 payment version returned the 409 above. Final readbacks show zero P-12 settlements and no payment run. See `data/stage2-shut0405-p12-settlements-ui.json`, `data/stage2-shut0405-p2-payment-run.json`, and `system/settlements.json`.
- One read-only final query wrote `system/attendance.json`, `system/payslips.json`, and `system/settlements.json`. It recorded 640 classified rows / 7,700.5 h, 2 completed unfrozen audit runs, 146 cycle slip rows across the two versions, and zero settlements. S113/S273/S292 have positive cycle basic lines; P-12 contains no transfer line or target monthly payroll. Do not treat those audit rows as final BR-18 outcomes.

### Comparison and evidence classification

- The comparator input was derived from `calc/expected.json` after confirming its 41 subset aliases match `system/world.json`. No values in REF-owned `calc/`, `reference/`, or `punches/` were changed. Billing readback is marked not exercised because this lane has no A-4 or B-1. `pnpm -C tools/e2e typecheck` reported only the known `smoke-a7-carry-over-workaround.ts` TS2339 debt; no errors were reported in the new P-2/P-12 actions or smoke.
- Payroll class comparisons match REF for all 1,435 person-days in regular, OT, and OT-holiday categories. The audit payslip comparison has 99 missing half/category rows and 123 non-comparable cycle categories; P-12 has 246 missing-settlement rows. Basic/gross deltas on the partial audit sequence are classified as input/workflow incomplete, not product defects. Full classification is in `compare/comparison.md` and `findings.md`.
- Findings checked at the stage-2 checkpoint: A-10 `weekday_as_holiday` 422 is harness serialization; the P-9 source-document text key was rejected because it names no stored object and is not required by FR-PAY-16; the P-9 cycle scope remains legal-entity-only; P-9 advance-batch and A-14 payroll-only-chain limitations were candidate features. Delta-3 review verified G-87's historical person-picker cause and distinguished it from successor-participation G-86. The Finish step adds G-86…G-90 globally and links the existing G-28/G-49 findings. See `findings.md` and `needs-register.md`.
- Delta 2 added reusable `p2.runPayCycle` and `p12.settlePersonCycle` in `tools/e2e/actions/p2.ts` and `p12.ts`, wired the local `pay-cycle-actions` smoke in `smoke.ts`, added `smoke-pay-cycle-actions.ts`, and updated `tools/e2e/ACTIONS.md`. The smoke initially timed out waiting for the mocked P-2 POST, then passed on retry; it verifies P-2's `pay_cycle_id` request and P-12's assemble/settle path. The app gained only the missing `p12-cycle` test ID in `P12SettlementAssembly.tsx` and `testids.ts`. Run-local scripts and evidence are under `scripts/`, `data/`, `sql/`, `screenshots/`, and `system/`.

### Delta 2 snapshot and stop

- Snapshot target: `tajwal_qa_shut0405_202605_snap_settled`. The name reflects the requested stop point; P-12 settlement was blocked, so the snapshot is expected to contain zero settlements. Snapshot metadata, stopped-port verification, and exact-name DB inventory are in `snapshots/tajwal_qa_shut0405_202605_snap_settled.json`, `snapshots/tajwal_qa_shut0405_202605_snap_settled.readback.json`, and `sql/stage2-database-inventory-after-settled.txt`.
- Delta-2 created exact-name snapshots `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_computed_r2`, and `_snap_settled`; no DB was dropped in delta 2. The working DB and `_snap_p0`, `_snap_org`, `_snap_world` are retained. Final inventory is recorded in `sql/stage2-database-inventory-after-settled.txt`. No other `tajwal_qa_*` database was used.
- Lane metrics used `--lane /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-shut/ui/out-d2`, `--prefix stage2`, and 20 source case-map rows. The JSON result is `data/stage2-lane-metrics.json`.

## Delta 1b — people, contracts, cycle population, roster, badges, advances

### Stack and ownership

- Started the detached stack from `tajwal_qa_shut0405_202605_snap_org` on the retained working DB `tajwal_qa_shut0405_202605`; API `3650`, app `4823`. The guarded API pool reported `current_database() = tajwal_qa_shut0405_202605` before UI work. Run-owned PIDs remain in `scripts/api-3650.pid` and `scripts/app-4823.pid`; snapshot/stop is the exact-name run script `bash scripts/snapshot-world.sh`, which calls the guarded stop for those PIDs.
- The HR, scoped supervisor, payroll, and entity-scoped project-manager accounts from 1a owned their respective actions. Onboarding drafts were initiated by `QA-SHUT0405-SUPERVISOR` and approved by `QA-SHUT0405-HR`; HR created contracts, dated rate changes, and badge mappings; `QA-SHUT0405-PM` owned roster assignments; `QA-SHUT0405-PAYROLL` populated P-9; HR requested advances, payroll reviewed and disbursed them, and PM approved them.
- No people, contracts, punches, or roster rows were imported. AS deductions were not entered. No source real names were copied to run artifacts; generated employee labels use the 41 coverage aliases.

### People and effective-dated contracts

- E-7 created 41 alias-only people and HR approved all 41. The hire date on each person is the table's contract start. E-3 created one base daily-wage contract per person (41) with unit `day`, attendance type `يوميات`, the table's `rate_system_receives`, effective start, site, `Shutdown` department, and normalized job title. Contract input end `2026-05-17` is stored as exclusive `effective_to=2026-05-18`.
- For the blank-rate inputs, E-3 received S113=17, S273=17, S292=20 JOD/day per RATE-MISSING; S292's blank job title used the documented placeholder `غير محدد`.
- The six twin amendments used E-3's dated-change path (`correctionFromStart=false`): S014 20→40 from 2026-04-29; S027 40→20 from 2026-04-28; S085 20→40 from 2026-04-24; S164 17→35 from 2026-04-28; S260 20→17 from 2026-04-30; S263 17→17 from 2026-04-29. The UI and database readbacks show two versions per twin; the predecessor is `ended` at the change date and the successor is `active` through exclusive 2026-05-18. There are 41 alias-level contracts and 47 persisted version rows. Full rates, dates, status, links, and E-3 UI readbacks are in [`data/stage1b-twin-readback.json`](data/stage1b-twin-readback.json) and [`system/world.json`](system/world.json).

### P-9 participants and expressible routing

- `QA-SHUT0405-PAYROLL` added all 41 predecessor contracts as participants to the existing free-date cycle. P-9 readback contains every `pay_cycle_participation` field for each row: 38 `direct`, 3 `على_راتبه`, the contract's opening daily rate, `legal_entity_id`, null work package, null leave date, and null source-document key. The six successor contracts were added later through a labelled P-9 API workaround (G-86). P-9 `direct` is cycle routing, separate from the per-person E-2 payment channel. The 33 BA علاونة channels were not set to `exchange_house` on E-2 and remain N-E input (G-90); the five cash routes are K-018 COV. P-9 still has no site/client/department selector or field; the cycle remains legal-entity scoped with no work packages.
- The input source-document keys `المباشرات row N` are not stored-object keys. P-9 refused all 41 with HTTP 422, code `ValidationFailed`, path `rate_source_document_key`: Arabic `مستند المصدر المحدد غير موجود`; first English response `rate_source_document_key المباشرات row 2 names no stored_object`. The action then saved participants with a null key; its dedicated readback and refusal payloads are in [`data/stage1b-p9-population.json`](data/stage1b-p9-population.json) and the first refusal screenshot. This was the screen's stored-object validation, not a harness or environment error.
- The cycle row remains free-date `2026-04-13`–`2026-05-17`, `flat_cycle`, standard day 12 h, `work_package_ids=[]`, `advance_batch_id=null`, and open. All row fields are in `system/world.json`.

### Roster, badges, and SS

- `QA-SHUT0405-PM` assigned all 52 table segments through R-5. The selected UI pattern is `SHUT-12D`; R-5 stores the canonical continuous cycle pattern `SHUT-12D-CYCLE`. E-3 rate changes split five roster tails at their effective dates, so the final database has 57 assignment rows for the same 52 input segments. Assignment ends store the first unassigned date, one day after each inclusive source end. The final world query includes the current assignments and pattern days; its current daily-class/hour readback shows S001 work 2026-04-27–05-06, S014 work 2026-04-20–05-11 across its rate-change boundary, and S237 work 2026-05-02–05-11, all at 12 required hours on work days.
- The shared R-5 `splitAssignment`/`closeAssignment` action accepts optional `contractId`, used when the visible row omits a job number. The SHUT0405 exact-contract `closeAssignment` action smoke passed for S001; the catalogue row records it. Earlier empty-picker attempts under supervisor/department-only scopes were classified as scope/date visibility; the entity-scoped PM completed the write.
- HR mapped all 41 manifest values `SHT-<alias>` as site-wide `client_badge` identifiers for the site served by `SHUT0405-BIO-01`. `scope_site_id` is the shutdown site and `scope_device_serial` is null; the device itself is site-bound. The readback is in `data/stage1b-badges.json` and `system/world.json`.
- SS-NONE remains in force: `person.ss_enrolled=false` for all 41 and zero are enrolled. No person-level SS number or enrollment was added. The 1a P-8 bounds and site-profile SS policy remain in `system/org.json`, carried into the final world readback.

### Advances

- P-9's `advance_batch_id` is null, so the configured UI path was P-6. HR opened an all-scope request window for 2026-10-15–17 in Asia/Amman and requested one advance for each of the 30 aliases with AR>0. Payroll reviewed, added synthetic QA voucher labels, and disbursed; the entity-scoped PM approved. Each advance has one installment due `2026-05`, equal to the full input amount. Readback: 30 advances, JOD 3,540 total, 30 full May installments; per-person amount, status, window, voucher marker, and installment UI rows are in [`data/stage1b-advances.json`](data/stage1b-advances.json).
- P-6 has no pay-cycle link for this path (`advance.pay_cycle_id` remains null); its May `due_period` is the payroll key the cycle's May half reads. The advances are disbursed and scheduled, while `posted_payslip_line_id` remains null until the next delta's cycle computation/settlement. No payroll compute or settlement was run in 1b.

### Harness corrections and final readback

- Harness-only readback assumptions corrected during the run: P-9 participation uses a composite `(pay_cycle_id, employment_contract_id)` key and has no `id`; E-3 marks superseded versions `ended`; R-5 persists `SHUT-12D-CYCLE`; P-6's Asia/Amman UTC+03 input is stored as UTC timestamps three hours earlier; and the final pattern-day detail is serialized once per unique pattern to keep the single readback under the harness output limit. These were script/readback issues. No API or product source was edited.
- The single final guarded query wrote [`system/world.json`](system/world.json), combining people, all contract versions and rates, the complete cycle/participant rows, current roster assignments/patterns and three sample day-class/hour arrays, badges, advances/installments, SS state, and the saved 1a organization/rule/account readback. Counts: 41 people; 41 alias-level contracts / 47 version rows; 41 participants (38 direct, 3 on salary); 57 assignments; 41 badges; 30 advances totaling JOD 3,540; 30 full May instalments; zero SS enrollment.
- `pnpm -C tools/e2e typecheck` remains expected to report the existing `smoke-a7-carry-over-workaround.ts` missing-export harness debt; targeted strict typecheck of SHUT0405 additions is recorded after execution. Stage 1b added no app test IDs and edited no API or contracts code.

### Final stop point

- The immutable `tajwal_qa_shut0405_202605_snap_world` snapshot is created from the verified working DB after stopping the owned stack. The snapshot readback expects 41 people, 47 contract-version rows representing 41 alias-level contracts, 41 participants, 57 assignments, 41 client badges, and 30 advances. Exact-name database inventory and ports 3650/4823 are recorded below after snapshot creation.
- 1b used the disposable `_snap_smoke_world` clone for the world-action smoke and dropped it by exact name. The retained databases are the working DB, `_snap_p0`, `_snap_org`, and the new `_snap_world`; earlier 1a `_snap_smoke_actions` and `_snap_smoke_p9` clones were also dropped by exact name.

### Snapshot, inventory, and stop — delta 1b

- `snapshot-world.sh` created `tajwal_qa_shut0405_202605_snap_world` from the verified working database at `2026-10-15T13:44:53.472395Z`. Snapshot schema SHA-256: `ab43d4567d475d2333c2af4fc62d16b647ceae47eb1c321f51449064be680c0a`. Snapshot readback: 41 people, 47 contract versions representing 41 distinct contracts, 41 cycle participants, 57 assignments, 41 badges, and 30 advances.
- Exact post-stop inventory for the `tajwal_qa_shut0405_202605` prefix: `tajwal_qa_shut0405_202605`, `tajwal_qa_shut0405_202605_snap_p0`, `tajwal_qa_shut0405_202605_snap_org`, and `tajwal_qa_shut0405_202605_snap_world`. Delta 1b created `_snap_smoke_world` from `_snap_org` for the world-action smoke and dropped that exact name; its snapshot record is marked `dropped`. It also created and retained `_snap_world`. Earlier `_snap_smoke_actions` and `_snap_smoke_p9` were dropped in the prior accepted setup stage.
- Delta 1b started detached with `bash scripts/start-stack-detached.sh tajwal_qa_shut0405_202605`; `snapshot-world.sh` stopped only the recorded API/app PIDs (93773 and 93774) through `stop-stack.sh`. It confirmed listeners 3650 and 4823 clear; a follow-up process/listener check found neither PID nor listener. The run also retains the foreground `start-stack.sh` and `stop-stack.sh` entry points.
- Full `pnpm -C tools/e2e typecheck` reports the known harness debt in `actions/smoke.ts`: missing `runA7CarryOverWorkaroundSmoke` export from the Maint May `smoke-a7-carry-over-workaround.ts`. Targeted strict typecheck of the 1b scripts and used action modules passed. Lane metrics are saved in [`data/stage1b-lane-metrics.json`](data/stage1b-lane-metrics.json): 344 shell commands, 65 failed attempts, 39 script reruns, 8 run scripts, 19 distinct shared actions used, and 36 evidence files counted.

## Delta 3 — final cycle, OT authorization, settlement, and stop

### Stack and database

- Delta 3 started from tajwal_qa_shut0405_202605_snap_settled (audit sequence 2), using the retained working database tajwal_qa_shut0405_202605. The stack was started detached with: rtk env QA_EXPECTED_DB=tajwal_qa_shut0405_202605 bash qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01/scripts/start-stack-detached.sh tajwal_qa_shut0405_202605. API port 3650 and app port 4823 were checked; the live API identity readback confirmed current_database() = tajwal_qa_shut0405_202605 before UI actions.
- Snapshot script bash .../scripts/stage3-snapshot-shut0405.sh settled_r3 guarded and stopped only this lane's recorded PIDs, verified zero source connections, and cloned the exact working DB to tajwal_qa_shut0405_202605_snap_settled_r3. It verified ports 3650 and 4823 clear. The detached stack is stopped.
- Final snapshot readback: 41 people, 47 contract rows, 47 cycle participants, 1,280 device events, 640 active pairs, 35 sheets / 35 completed / 0 open, 0 open queue items, four cycle runs, 316 payslips across versions, and 41 settlements. Snapshot metadata and counts are in snapshots/tajwal_qa_shut0405_202605_snap_settled_r3.json and its readback.
- Delta 3 retained all earlier snapshots and created _snap_sheets_r3 and _snap_settled_r3. It dropped no database. Exact retained names are recorded in sql/stage3-database-inventory-after-settled_r3.txt; previous smoke clones were exact-name drops and are absent from this inventory.

### Final workflow

- The entity-scoped PM used four disjoint department_period grants after the full date-range request was refused across client-final sheets. Thirty-one of 31 OT person-dates / 136.5 h classify as authorized. Grant ceilings total 136.5 h, while persisted consumed_seconds totals zero; this field mismatch is recorded in the final report and findings.
- The six successor cycle participants were inserted by the labelled P-9 API workaround; all six were accepted and the sequence-3 audit priced both months. All 12 previously unsigned sheets became ready and were signed through their four-role chain. The final audit sequence has 85 slips, no halted slips, and the payment version is frozen.
- P-12 readiness was blocked by the payment freeze gate until the normal payment version was frozen. After freeze, P-12 enabled assembly and settled all 41 people. Settlement amounts, incomplete payment-instruction state, BR-18 readback, and final comparisons are in REPORT.md and compare/comparison.md.

### Actions and final artifacts

- Delta 3 added reusable p12.readCycleReadiness in tools/e2e/actions/p12.ts, catalogue coverage in tools/e2e/ACTIONS.md, and smoke coverage in the shared pay-cycle-actions smoke. The smoke passed when run inside the bash QA environment. p2.runPayCycle and p12.settlePersonCycle from delta 2 were reused.
- No api/ or contracts/ files were edited. No app file was changed in delta 3. Run-owned evidence is prefixed stage3; all stage-2 files were retained. The final payslip, settlement, and attendance readbacks are in system/.
- The complete final verdict table is in coverage-matrix.csv: 20 case-map rows recount to 11 COV, 0 PART, 2 GAP, and 7 N-E. G-86/G-87 are verified product gaps, G-88 is the missing P-9 advance batch, G-89 is a BR-18 product issue to confirm with the owner, and G-90 groups client inputs/rulings. The 33 BA علاونة payment channels were not set on E-2 and are N-E input; K-018 remains COV for the five cash aliases. The Finish step added G-86…G-90 to GAPS.md and updated COVERAGE.md and CASE-CATALOGUE.md.
- Stage-3 lane metrics are saved in data/stage3-lane-metrics.json: 355 shell commands, 47 failed commands, 15 script reruns, 16 run scripts created, 13 shared actions used, 27 screenshots, and 24 data files. The final REPORT, findings, needs register, coverage matrix, journey log, and comparison reflect the frozen payment version and settlements.
