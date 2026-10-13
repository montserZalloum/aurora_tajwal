# Cementra May 2026 — scope and environment

Date: 2026-10-13 (Asia/Amman)  
Branch: `qa/coverage-2026-05-cementra`  
Revision: `b44f495e05437ee185ac49c1e2460b3418b24086` (lane commit; parent/main `eb0368cad46f55783e772ad18609c680040b1ed1`)  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05`

## Stage 0 scope

This stage built an isolated p0 stack, verified the API's database identity, ran one existing shared-action smoke on a disposable clone of p0, retained a p0 snapshot, dropped the disposable clone, and stopped the stack. No workbook reference work, people/contracts, punches, UI data setup, payroll, or tax workaround was performed.

Worker: current primary Codex session. The task was routine stack setup and one existing read action; no new browser flow or action was needed. The session had no relay `result.json` or populated `events.jsonl`, so model and wall-time telemetry are unavailable.

## Stack and database

- Created `tajwal_qa_cem05_202605` from `template0`. `packages/contracts`, `packages/seed-data`, API, and app builds completed. All migrations applied through `schema_migration.version = 1280`, followed by `seedThrough('p0')` only. The p0 readback records seeded counts and confirms zero clients, people, and data scopes: [`data/stage0-p0-readback-tajwal_qa_cem05_202605.json`](data/stage0-p0-readback-tajwal_qa_cem05_202605.json).
- API port: `3600`; app port: `4773`. The initial listener scan showed both free. The API log reported `tajwal api listening on http://localhost:3600/api`; the app proxy health check returned 2xx with upstream port `3600`. Both ports were clear after teardown. Other already-listening or reserved ports were left alone.
- Bootstrap set `QA_EXPECTED_DB=tajwal_qa_cem05_202605`. The Bash-only `qa-env.sh` read the copied worktree `.env`, remapped PostgreSQL URLs to the selected allowlisted database, and re-exported QA ports and identity. No `.env` contents or credentials were recorded.
- Before any UI action on the primary stack, the API-pool check and authenticated live API check both read `current_database() = tajwal_qa_cem05_202605`; the live pool readback found three API sessions on that database. Evidence: [`data/stage0-api-pool-database-tajwal_qa_cem05_202605.json`](data/stage0-api-pool-database-tajwal_qa_cem05_202605.json) and [`data/stage0-live-api-database-tajwal_qa_cem05_202605.json`](data/stage0-live-api-database-tajwal_qa_cem05_202605.json).
- Created the immutable p0 snapshot `tajwal_qa_cem05_202605_snap_p0` after stopping the primary stack. Its migration and p0 seed readback passed: [`snapshots/tajwal_qa_cem05_202605_snap_p0.json`](snapshots/tajwal_qa_cem05_202605_snap_p0.json) and [`snapshots/tajwal_qa_cem05_202605_snap_p0.readback.json`](snapshots/tajwal_qa_cem05_202605_snap_p0.readback.json).

## Shared-action smoke

Created disposable `tajwal_qa_cem05_202605_snap_smoke_actions` from the p0 snapshot. For this smoke only, the guarded environment's `QA_EXPECTED_DB` was set to that clone so the API and E2E database guard matched the disposable database. Before the UI action, the API-pool and authenticated live API checks returned `current_database() = tajwal_qa_cem05_202605_snap_smoke_actions`; the live check found three API sessions on the clone. Evidence: [`data/stage0-api-pool-database-tajwal_qa_cem05_202605_snap_smoke_actions.json`](data/stage0-api-pool-database-tajwal_qa_cem05_202605_snap_smoke_actions.json) and [`data/stage0-smoke-live-api-database-tajwal_qa_cem05_202605_snap_smoke_actions.json`](data/stage0-smoke-live-api-database-tajwal_qa_cem05_202605_snap_smoke_actions.json).

Ran the requested one-token command:

```bash
pnpm -C tools/e2e actions:smoke -- --only t10
```

Result: `PASS t10`; `SUMMARY 1/1 PASS`. This exercised existing `t10.inspectUnprovisionedCapture` on T-10 as U-140. Journey row: [`journey-log.md`](journey-log.md). Screenshot: [`screenshots/stage0-t10-unprovisioned-site-gate.png`](screenshots/stage0-t10-unprovisioned-site-gate.png). Smoke output: [`logs/stage0-action-smoke-t10.log`](logs/stage0-action-smoke-t10.log). No shared action or app test ID was added or changed. No full smoke sweep was run.

## Database inventory and shutdown

| Database | Operation | Final state |
|---|---|---|
| `tajwal_qa_cem05_202605` | Created from `template0`, migrated and seeded through p0 | Retained at p0 |
| `tajwal_qa_cem05_202605_snap_p0` | Snapshot of the p0 database | Retained |
| `tajwal_qa_cem05_202605_snap_smoke_actions` | Disposable clone of `_snap_p0` for the `t10` smoke | Dropped after smoke |

The before-inventory was empty. The final exact-name inventory lists only the working DB and `_snap_p0`: [`sql/stage0-database-inventory.sql`](sql/stage0-database-inventory.sql) and [`sql/stage0-database-inventory-after.txt`](sql/stage0-database-inventory-after.txt). PostgreSQL `postgres` was used only as the maintenance connection for exact-name inventory and guarded create/drop operations. No other application database was opened, changed, seeded, or dropped.

The primary stack was stopped by `snapshot-p0.sh` through the ownership-aware `stop-stack.sh`; the clone stack was stopped by `drop-smoke-db.sh` through the same helper before the exact-name drop. Only run-owned PIDs were stopped. Final listener check found no process on `3600` or `4773`.

Successful lifecycle commands (the `start-stack.sh` calls were run in held PTY-backed Bash sessions):

```bash
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/bootstrap-stack.sh
rtk proxy bash -c 'set -euo pipefail; bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cem05_202605; exec bash'
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/snapshot-p0.sh
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/clone-smoke-db.sh
rtk proxy bash -c 'set -euo pipefail; bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cem05_202605_snap_smoke_actions; exec bash'
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/drop-smoke-db.sh
```

The `snapshot-p0.sh` and `drop-smoke-db.sh` helpers call their matching `stop-stack.sh` for the primary and clone DBs respectively. All QA environment scripts were run or sourced inside Bash, never zsh.

## Runner and measurement notes

- The first stack-start attempt used a non-PTY wrapper. The start helper observed successful health and the API log confirmed `3600`, but the wrapper session ended and both listeners were gone before identity checks. No UI action ran. The ownership-aware stop helper removed only the stale PID files; the stack was restarted in a held PTY and all identity checks then passed. Classification: harness/session setup, not product.
- The screenshot's top-bar `650` employee figure is the fixed prototype reference count in `app/src/shell/TopBar.tsx` (documented as fake seed-data magnitude); it is not a live database count. The T-10 employee KPI shows `0`, matching the p0 readback's zero `person` rows. This is not a product/data mismatch.
- The GitNexus MCP index does not register this `wt-cem05` checkout. Against the indexed main worktree, `seedThrough` impact was LOW with `seedAll` as the only direct caller; the index was 62 commits behind. The index could not resolve `inspectUnprovisionedCapture` (`UNKNOWN`/not found), so a worktree text search confirmed its current export and smoke registration in `tools/e2e/actions/t10.ts` and `tools/e2e/actions/smoke.ts`. No product symbol was edited.
- `events.jsonl` is empty and no relay `result.json` exists. `lane-metrics.mjs --prefix stage0 --cases 1` therefore reports zero event-derived commands/action references, not total shell work. Its stage0 scan counted one screenshot, zero traces, and five data files. Metrics are in [`data/stage0-lane-metrics.json`](data/stage0-lane-metrics.json), with a row in [`qa/QA-PERFORMANCE-BENCHMARK.md`](../../../../../QA-PERFORMANCE-BENCHMARK.md).
- Dependency installation completed with `pnpm install --prefer-offline`. No failed business action or product defect was observed. No full action-smoke sweep or unrelated app/API test suite was run; the requested single-token smoke passed.

## Stage 1 scope — pre-import Cementra May world

Stage 1 started from the accepted p0 state in `tajwal_qa_cem05_202605` / [`_snap_p0`](snapshots/tajwal_qa_cem05_202605_snap_p0.json), completed setup through the owning UI actions, consolidated the current state in [`system/world.json`](system/world.json), verified the source DB, created [`_snap_world`](snapshots/tajwal_qa_cem05_202605_snap_world.json), and stopped the stack. No import or payroll run was performed.

### Organization, contracts, and roles

- U-152 created «شركة سمنترا (Cementra)», «سمنترا — الراجحي», department «الراجحي», and five SALARY job titles because p0 contained no Cementra client. This is **CONVENTION SITE-INPUT**. Payroll only: no work package, A-4 sale rate, invoice evidence, billing run, or client billing recognition.
- U-121 prepared onboarding and U-133 / HR approved it. Exactly 60 people M01–M60 have one primary contract each; each job title matches SALARY. M61 was excluded under **OR-01** (row 88 duplicates M20's name and has no rate, pattern, or hours, outside totals). There are no second contracts, work packages, device work codes, or invented end dates.
- Contract starts are the first SALARY workday for mid-month joiners: M06 05-18, M09 05-11, M11 05-11, M15 05-18, M19 05-19, M28 05-18, M36 05-18, M42 05-10, M51 05-12; all others start 05-01. These are **CONVENTION EMPLOYMENT-DATES**. E-2 saved 2026-01-01 for all 28 advance bearers; none was refused, including people whose contract starts later in May. E-9 independently verified those hire-date plans before the advance batch was posted.
- A-14 created the client's daily-sheet chain before any sheet existed. Owners: site supervisor U-121, department head, HR U-133, and client representative. Super-admin is not a station owner; the representative invitation was accepted.

### Attendance, holidays, and scoped rules

- U-140 created shifts `cementra-m-day-8h` and `cementra-k-day-8h`, both 08:00–16:00 with no break. M (38 people) works Saturday–Thursday for 8h and rests Friday; K (22) is patterned every day for 8h. One pattern is assigned to every contract from its start. No double-shift evidence exists; 16-hour days remain one continuous pair.
- HR entered 25 May Independence Day and 26–30 May Eid al-Adha on the shared Jordan legal-entity calendar. **OR-09:** no 1 May holiday entry because the workbook does not mark it and M has Friday rest. The global calendar overlays six K dates (25–30 May) as public holidays even though K's source pattern is every-day work; this is recorded as a finding.
- U-104 cloned the CEMO July profile «الصيانة — يوميات», configured a **site profile**, and applied it to the Cementra site. U-140 completed completeness → dry run → activation preview → activation. The p0 system-rule digest is unchanged; no system rule set was edited. The active site snapshot starts 2026-05-01 (`01M4V05DGECDXDJS5HPRJ2S4YS`). Completeness covered 60 with 0 errors / 0 warnings. Dry run completed with `row_count=38`, `changed_subjects=38`, and `skipped_kinds=25`; skipped subjects cite `pay_model.daily_wage` reading the contract rate while the cohort form cannot price it. Preview allowed activation.

| Rule kind | Monthly M (38) | Daily K (22) | Result / limit |
|---|---|---|---|
| Pay model | Salary 290; `denominator_hours_per_day=8` | `fixed_site_rate=9`, `day_divisor=8`, `days_param=31` | M resolves to 290 ÷ (8 × 31) = 290/248 JOD/h; there is no literal 248 field. E-3 accepts K in daily JOD/day: 9 JOD per 8h = 1.125 JOD/h. |
| Overtime | 1.25 multiplier | `same_rate`, 1.0000 multiplier | K OT stays at 1.125 JOD/h. |
| Rest | `rest_day_multiplier=1.5`; weighted weekly proration, nominal 8h, `min_qualifying_days=3` | Rest multiplier/proration disabled | Requested M rule expressible and active. |
| Public holiday | Enabled ×1.5 | Disabled (`enabled=false`, multiplier value 1.5) | K resolves with no PH premium. Its pattern projection still marks 25–30 May as PH due to the global calendar; no payroll amount was computed. |
| Holiday allowance | `roster_hours_of_day`, continuity required, cutoff 3 | Disabled | Monthly enabled; K disabled. |
| Allowance proration | `worked_days / pattern_days`, round 2, cap 100% | Same fields | M's 21 workday denominator matches 21. K resolves to 25 because the global holiday overlay removes six days from `pattern_days`; there is no fixed 31 denominator or attendance-specific holiday exclusion. `worked_days` is the closest numerator to positive-basic days. No existing G-id was identified as the same gap. |
| SS policy | Site-level `by_employment_type`, 7.5% / 14.25%, registered-wage pot, 16-day threshold | Same site-level policy | A-10 renders `counted_entitled_states` as plain text; submitting `[]` is rejected (422). Inherited empty array retained; same scalar-array editor issue as G-40. |

Effective rule params were read for M04 (شهري) and M01 (يوميات); see [`data/stage1-cem05-site-rules.json`](data/stage1-cem05-site-rules.json). **CONVENTION SS-LIST-MAY:** exactly 34 SALARY BK=21.75 people enrolled at 290 JOD; the other 26 (BK zero/blank) are not enrolled. U-152 set P-8 before P-2: valid 2026-01-01, ceiling 3,733, no floor, employee 7.5%, employer 14.25%, source “P-8 manual”, unconfirmed (fresh-seed setup gap G-50). The Jordan-2026 six-bracket income-tax seed is a labelled **WORKAROUND** with annual exemption 9,000 and unconfirmed source values (G-28).

### Money inputs, adjustments, leave, and devices

- `system/world.json` carries SALARY money inputs and source cells for each alias, plus actual contract rate, SS, allowances, advance schedules, and any requested adjustment. M contracts are 290 JOD/month; K contracts are 9 JOD/day, not SALARY C=290.
- **CONVENTION ADV:** HR created E-9 plans and U-104 reconciled/posted `CEM05-MAY26-ADV`: 29 plans across 28 people, 2,895 JOD principal. The 26 current plans use SALARY BL for one May installment; the three old plans (M12/M18/M53) use BM+BQ principal and BM installments, with final remainder. SALARY BL overrides the ledger VLOOKUP for M09/M22/M32 (SI-004). Schedules are in the world JSON. First post was refused because the setup script omitted E-9 hire-date plans; after adding/verifying all 28, posting passed. This was a recovered setup/harness omission.
- HR entered eight E-3 allowances: general D=25 for M12/M20/M25/M33/M34; personal BB=60/40/32 for M03/M47/M56. M17/M59 D is blank despite manual BA (**OR-10**), so neither got an allowance; no bonuses were entered.
- P-7 could not accept the ten signed May differences before P-2. Its A-6 category list is empty (`— لا فئات —`) and its period options are 2026-08, 2026-09, 2026-10. The DB has zero May periods and payslips; no adjustment was saved, all ten are deferred to delta 3. Evidence and exact amounts are in [`data/stage1-cem05-adjustments.json`](data/stage1-cem05-adjustments.json). Classification: **environment** (empty p0 category/period setup and no pre-P-2 May payslip), not a confirmed product defect. G-22 was a historical P-7 target-period case but is not claimed as the same cause here.
- M33 has SALARY BF=72 sick hours, but `employees.json` contains `sick_records=[]` and no dates. No sick leave was entered because dates cannot be determined; this is recorded as unavailable client evidence in `system/world.json`.
- U-140 created one A-15 device at the site (`CEM05-MAY-SYNTH-01`). HR mapped 60 unique site-scoped E-4 `client_badge` values from the REF manifest, valid from 2026-05-01. M61 was skipped; no import or unresolved-sighting action ran. **Copied-label cleanup:** the first create pass used July CEMO text for three optional labels (representative display name, chain title, device free-text location). I corrected the run scripts after creation, which does not update those existing objects; their core client/site links, accepted representative, chain stations and device identity are correct. These optional labels remain for a later cleanup.

### Smoke, snapshot, and shutdown

- New A-8 `createHolidayCalendar` action and holiday-flow smoke passed 1/1 on disposable `_snap_smoke_actions` with `pnpm -C tools/e2e actions:smoke -- --only a8`. Stage-0 `t10` also passed 1/1 on a disposable p0 clone. A-10 nullable-field handling was exercised by the scoped rule-save/activation flow; no dedicated A-10 smoke token ran in this delta.
- Final readback verifies 60 people/contracts/pattern assignments; eight allowances; 34 enrolled / 26 not enrolled; 29 posted advance plans; 28 posted hire-date plans; one device; 60 badges; and zero May periods, runs, payslips, settlement components, or punch events. See [`system/world.json`](system/world.json) and [`data/stage1-pre-snapshot-world-check.json`](data/stage1-pre-snapshot-world-check.json).
- `_snap_world` was cloned from the verified main DB after stopping its owned API/app PIDs at 2026-10-13 19:34:20 +03:00. Snapshot metadata/readback: [`snapshots/tajwal_qa_cem05_202605_snap_world.json`](snapshots/tajwal_qa_cem05_202605_snap_world.json) and [`snapshots/tajwal_qa_cem05_202605_snap_world.readback.json`](snapshots/tajwal_qa_cem05_202605_snap_world.readback.json). Metadata records worktree `HEAD` `b44f495e05437ee185ac49c1e2460b3418b24086`; this lane performed no Git ref operation. No listener remains on 3600/4773.
- DBs retained: `tajwal_qa_cem05_202605`, `_snap_p0`, `_snap_world`. Disposable `_snap_smoke_actions` was created from `_snap_p0` for the two single-token smokes and dropped after each. No other QA database was accessed, created, seeded, or dropped. See [`sql/stage1-database-inventory-after.txt`](sql/stage1-database-inventory-after.txt).

Start/stop commands (Bash only):

```bash
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cem05_202605
rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/snapshot-world.sh
```

The snapshot helper calls the ownership-checked `stop-stack.sh` and stops only this lane's recorded PIDs. No commit was made.

## Delta 2 — import through one P-2 and stop

Start from _snap_world in tajwal_qa_cem05_202605, branch qa/coverage-2026-05-cementra at b44f495e05437ee185ac49c1e2460b3418b24086 (main parent eb0368cad46f55783e772ad18609c680040b1ed1). API 3600 and app 4773. The API log and API-backed current_database() both verified the permitted DB before UI work. QA scripts ran under Bash.

- Start: rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cem05_202605
- Stop/snapshot: rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/snapshot-stage2-cem05.sh computed
- Stop helper created _snap_computed and stopped only this lane's owned API/app PIDs. No close/payment was run.
- Stage 2 snapshots created and retained: tajwal_qa_cem05_202605_snap_imported, tajwal_qa_cem05_202605_snap_sheets_approved, tajwal_qa_cem05_202605_snap_computed. Existing retained databases: tajwal_qa_cem05_202605, tajwal_qa_cem05_202605_snap_p0, tajwal_qa_cem05_202605_snap_world. No DB was dropped in delta 2 and no disposable clone was created. The earlier _snap_smoke_actions clone had already been dropped.
- At stop, listeners on 3600/4773 were clear.

## Delta 3 — attempt 2 restore, compute, and stop

Restored the exact working database tajwal_qa_cem05_202605 from _snap_imported by dropping and recreating only that name. The restore helper recorded the exact-name guard; API pool and authenticated API checks confirmed current_database() = tajwal_qa_cem05_202605 before UI activity. The permitted branch/worktree revision remained qa/coverage-2026-05-cementra at b44f495e05437ee185ac49c1e2460b3418b24086, main parent eb0368cad46f55783e772ad18609c680040b1ed1. API and app ports were 3600 and 4773. QA scripts were run with Bash.

- Restore evidence: [restore record](data/stage3-cem05-restore-from-imported.json), [API identity](data/stage3-cem05-r2-live-api-database-tajwal_qa_cem05_202605.json).
- Start command: rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cem05_202605
- Final stop/snapshot command: rtk proxy bash qa/coverage/2026-05/cementra/runs/2026-10-13-run-01/scripts/snapshot-stage3-cem05.sh computed_r2_seq2
- The snapshot helper stopped only this lane's recorded API/app PIDs. The final listener check found no process on 3600 or 4773. No close or payment action was run.

Attempt 2 created and retained snapshots tajwal_qa_cem05_202605_snap_sheets_approved_r2, tajwal_qa_cem05_202605_snap_computed_r2, and tajwal_qa_cem05_202605_snap_computed_r2_seq2. Existing _snap_p0, _snap_world, _snap_imported, _snap_sheets_approved, and _snap_computed remain unchanged. Sequence-2 snapshot validation and payroll/attendance readbacks are in [snapshot readback](snapshots/tajwal_qa_cem05_202605_snap_computed_r2_seq2.readback.json), [payslips](system/payslips-r2-seq2.json), and [attendance](system/attendance-r2-seq2.json).

### Database names and final state

| Exact database name | Created for | Delta-3/final state |
|---|---|---|
| tajwal_qa_cem05_202605 | Initial p0 DB from template0; attempt 2 exact-name recreation from _snap_imported | Retained at sequence 2 |
| tajwal_qa_cem05_202605_snap_p0 | p0 snapshot | Retained |
| tajwal_qa_cem05_202605_snap_world | pre-import world snapshot | Retained |
| tajwal_qa_cem05_202605_snap_imported | post-import snapshot | Retained and used as attempt-2 restore source |
| tajwal_qa_cem05_202605_snap_sheets_approved | attempt-1 sheets snapshot | Retained; untouched in attempt 2 |
| tajwal_qa_cem05_202605_snap_computed | attempt-1 compute snapshot | Retained; untouched in attempt 2 |
| tajwal_qa_cem05_202605_snap_sheets_approved_r2 | attempt-2 sheet checkpoint | Retained |
| tajwal_qa_cem05_202605_snap_computed_r2 | attempt-2 sequence-1 checkpoint | Retained |
| tajwal_qa_cem05_202605_snap_computed_r2_seq2 | attempt-2 final sequence-2 checkpoint | Retained |
| tajwal_qa_cem05_202605_snap_smoke_actions | disposable shared-action smoke clone used in earlier stages | Dropped after smoke; not created in attempt 2 |

No other tajwal_qa_* database was accessed or changed. Attempt 2 created no disposable clone. The working DB was the only DB name dropped/recreated in attempt 2, and only by exact name. No commit or git staging action was performed.

### Import, queues and sheets
- Two-person file first: 94 rows / 47 pairs / 0 quarantines. M04 2026-05-04: one entry-date 16-hour record, 08:00–00:00 next day. M01 2026-05-11: one entry-date 24-hour record, 08:00–08:00 next day. No split or segment_conflict; 24-hour time conclusions remain uncertain because punch source gives daily hours.
- Full file: 2,208 rows, 2,114 inserted, 94 overlap with the first file, 0 quarantines. M61 had no person/badge.
- OT: exactly the workbook positive overtime was authorized, 530 person-days / 4,335 h total: 515 queue requests / 4,183 h plus 15 K PH-date rows / 152 h that were not OT queue items. Those 15 K rows were authorized only for workbook.overtime excess and remain public-holiday work for classification; they were not dismissed or relabelled as OT. U-121 requested; U-112 authorized; A-21 reason. Eight M rest-day cells / 104 h accepted by U-121.
- Final queues: 652 site + 19 global = 671 classified. The CSV lists every alias/date/kind: 515 OT authorized; 41 May attendance facts/no leave; 60 open-ended placeholders/no end date; 32 uncertain synthetic-time rows; 18 stale G-23 roster_mismatch items after condition clear; five input long-day rows with OT authorized. Eighteen >20 h and nineteen global >16 h remain open. PH attendance was not dismissed. T-6 retries for M46 24 h on May 10 and M55 20 h on May 16 returned HTTP 200.
- Sheets: 31 created by U-121; 19 eligible, approved through U-121 → U-112 → U-133 → qa-cem05-clientrep (76 actions); 12 blocked; 0 UI failures. Chain existed before sheets.

### P-7 and one P-2
- U-152 created the positive/negative A-6 settlement categories. U-104 attempted M24 first in P-7; May was selectable, but screen text said there is no compiled payslip, and save failed HTTP 422 because payslip_id must be nonempty. No adjustment saved; the other nine were not attempted after the shared blocker was established. All ten BE values are deferred. No second P-2.
- M33's 72 sick hours had no dates in employee evidence; skipped under OR-06.
- U-104 ran P-2 once for May / Cementra site / الراجحي. Preflight: 31 sheets, 19 approved, 12 open, six tax brackets, one SS bound, 34 SS enrolments, 28 E-9 holder hire dates, 29 advance plans / 2,895 JOD principal / 29 May due entries.
- Run 01M4V5YVBAV47TWFC1S4NDE8G2 completed: 60 slips, 0 halts. Immutable readback: 60 people/contracts, 354 lines, 1,104 attendance/classification rows, 60 SS assessments, 34 enrolled, 29 advances. See system/payslips.json and system/attendance.json.

### Delta 2 rulings, limitations and evidence
- Dry run: 0 errors / 0 warnings, 38 monthly subjects changed, 25 daily-wage kinds skipped. Screen says cohort form cannot price pay_model.daily_wage from contract rates. Product limitation; dry run would need the daily contract rate and 8-hour conversion. Not blocking to activation/P-2; proposed G-63.
- A-10 allowance proration offers worked_days ÷ pattern_days, cap100%, rounding 2 dp. M resolves to 21 days; K resolves to 25 because 25–30 May PH overlays affect the K pattern. No fixed ÷31 field/PH exclusion. No K D allowance due in May; proposed G-64.
- A-6 categories were empty at first Stage 1 read; delta 2 created them. Prior empty-category note is historical. P-7 still could not save because May has no compiled slip.
- Representative, chain and device optional labels retain July-CEMO wording. A-14/A-15 had no edit path; existing records were not recreated.
- G-23 and G-55 reproduced; G-48 not reproduced. P-2 monthly basic includes rest/holiday entitlement quantities while those component lines have zero amounts; proposed G-65. See findings.md and compare/comparison.md.
- No shared actions or comparator tools changed. No new-action smoke was needed. Lane metrics are data/stage2-lane-metrics.json; model and wall time unavailable.
