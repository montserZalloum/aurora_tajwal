# Stage 0 scope and environment

Date: 2026-10-12 (Asia/Amman)  
Branch: `qa/coverage-2026-07-tadamon`  
Revision: `759fb5509bcc4b927b9a6f172d4919d65463f7d8`  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-tadamon`

## Stack

- Created `tajwal_qa_tadamon_202607` from `template0`, ran all migrations through `schema_migration.version=1280`, then ran `seedThrough('p0')`.
- API: `3570`; app: `4743`. Both ports were checked before startup. The API log reported `tajwal api listening on http://localhost:3570/api`.
- The copied root `.env` was loaded only from Bash. The run environment remapped every PostgreSQL URL to an allowlisted Tadamon DB and re-exported the prefixed QA ports and DB guards.
- Before UI work, the API pool query and an API login followed by a live API-session query both returned `current_database() = tajwal_qa_tadamon_202607`. The same checks passed on the disposable smoke clone before its UI actions.
- The p0 seed readback reported 1 legal entity, 12 roles, 263 permissions, 969 role-permission links, 9 users, 8 tags, 27 reason codes, 51 rule templates, 5 rule sets, and 4 site profiles. It had no data scopes, clients, sites, departments, people, employment contracts, punch events, or review-queue items. See [`data/p0-readback-tajwal_qa_tadamon_202607.json`](data/p0-readback-tajwal_qa_tadamon_202607.json) and the snapshot readback.

## Snapshots and database handling

| Database | Operation | Final state |
|---|---|---|
| `tajwal_qa_tadamon_202607` | Created from `template0`, migrated and seeded to p0 | Retained at p0 |
| `tajwal_qa_tadamon_202607_snap_p0` | Snapshot of the p0 database | Retained |
| `tajwal_qa_tadamon_202607_snap_smoke_actions` | Disposable clone of `_snap_p0` for UI smokes | Stopped and dropped after the smokes |

The clone record identifies `_snap_p0` as its source. The post-drop inventory contained the working DB and `_snap_p0`, with no `_snap_smoke_actions` database. No pre-existing databases were changed or dropped.

## Lifecycle commands

All QA scripts are invoked with `bash`; load `qa-env.sh` from Bash so `.env` values are remapped before using PostgreSQL or starting the stack.

```bash
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/bootstrap-stack.sh
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/snapshot-p0.sh
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/clone-smoke-db.sh
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_tadamon_202607_snap_smoke_actions
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/drop-smoke-db.sh
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_tadamon_202607
bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/stop-stack.sh tajwal_qa_tadamon_202607
```

The final restart on `tajwal_qa_tadamon_202607` passed both API database identity checks. `stop-stack.sh` then stopped only the owned API/app processes; the runner supervisor was interrupted, and a final listener check found ports 3570 and 4743 clear. The stack is stopped.

## Evidence

- Build and seed logs are in [`logs/`](logs/): contracts build, seed-data build, API build, app build, migration, and p0 seed.
- The p0 snapshot record and readback are [`snapshots/tajwal_qa_tadamon_202607_snap_p0.json`](snapshots/tajwal_qa_tadamon_202607_snap_p0.json) and [`snapshots/tajwal_qa_tadamon_202607_snap_p0.readback.json`](snapshots/tajwal_qa_tadamon_202607_snap_p0.readback.json).
- API pool and live API-session checks are in [`data/`](data/), with corresponding SQL readbacks in [`sql/`](sql/).
- UI smoke outcomes and harness fixes are in [`smoke-results.md`](smoke-results.md).

## Stage 1 / TAD-UI delta 1

Stage 0 left the working database at p0. This delta advanced only `tajwal_qa_tadamon_202607`, then ran the first July audit payroll computation once. The API database identity was checked through the live API session before the P-2 and P-12 UI actions: `current_database() = tajwal_qa_tadamon_202607`. The final restart recipe was `bash .../scripts/start-stack.sh tajwal_qa_tadamon_202607`; startup health probes, `guard-db.sh --api --app`, and the API log's port-3570 line passed. A later separate-shell verification found the listener had already exited, so no UI action followed that restart. `snapshot-stage.sh computed` ran `stop-stack.sh` and confirmed ports 3570 and 4743 clear. Stage-1 snapshot revision: `0286b3614841018175f20869d3ad7927c369ec06`.

### Applied conventions

Each entry below is a labelled **CONVENTION** from the orchestrator, not a client-source fact.

1. **CONVENTION — client and site:** client «شركة مناجم الفوسفات الأردنية»; site «تضامن»; the single department is «تضامن». Raw SALARY title `تضامن ` (SI-003) is trimmed. Tadamon is a site whose employees punch on Phosphate devices (FR-ATT-13).
2. **CONVENTION — payroll only:** this client is not billed in this run. No work package, A-4 price list, B-1 or invoice was created because the source has no sale rate / price list.
3. **CONVENTION — contract pay:** E-3 offered `شهري`, `شفتات`, `يوميات`, `مقطوع`; E-3 had no all-or-prorate choice, so `شهري` was used as the closest monthly-salary type and labelled. The activated site pay-model rule is `all_or_prorate` with `threshold_source='pattern'` per PD-432. Contract start is placeholder `2026-07-01` for all 36 people; client hire dates were not entered. T06 keeps employee number `9`; T27 receives a labelled QA number to avoid the duplicate.
4. **CONVENTION — Social Security:** employees with nonblank SALARY BJ were enrolled with that registered wage; blank BJ was not enrolled (K-039). Workbook 14-day / 8-day thresholds were compared, not manually entered.
5. **CONVENTION — patterns:** one `TAD-10H` shift, 06:00–16:00, no break. T is Saturday–Thursday, Friday rest, 260 h; TT is every day, 310 h; BB is T18's personal 5-on / 2-off pattern. Assignments start `2026-07-01`.
6. **CONVENTION — rules before import:** the site-only classification, holiday-weekday and OT rules were configured, completeness-checked, dry-run, previewed and activated before imports. No July public holidays were configured. No system rule set was edited. The repo Jordan-2026 tax brackets were loaded as a labelled workaround before P-2; exact six rows are in [`data/workaround-tax-brackets.json`](data/workaround-tax-brackets.json).
7. **CONVENTION — manual OT and advances:** manual OT amounts T02 25 / T20 25 / T26 87 / T28 25 JOD were not entered; there are no recorded hours, so these remain OR-01 differences. July old-advance recoveries T03 50 / T07 100 / T09 100 / T36 250 JOD were not posted because the client-provided opening principal was missing; no balance was invented. This is recorded as an input difference.
8. **CONVENTION — approvals:** the client's daily-sheet chain was created before signing. Roles were site supervisor / field preparer U-121, department head U-112, HR U-133, then the external client representative `qa-tadamon-clientrep`; all 31 sheets completed all four stages. The signers were role owners, not a super-admin.

### Stage-1 setup and outcome

| Stage | Outcome / evidence |
|---|---|
| World | U-152 (setup admin) created the Phosphate client, Tadamon site/department, 20 normalized job titles, synthetic client representative and A-14 client chain. U-121/U-133 approved 36 E-7 onboarding records. HR `qa-tadamon-contract-hr` created 36 E-3 contracts and T/TT/BB assignments. See [`data/world-stage1-readback.json`](data/world-stage1-readback.json), [`data/world-setup-readback.json`](data/world-setup-readback.json). |
| Rules | U-104 prepared and applied the site-only payroll profile; U-140/project manager ran completeness, dry-run, activation preview and activation. `all_or_prorate.threshold_source='pattern'`; the effective inherited rest-proration rule is enabled with `nominal_day_hours=8` (see P-2 comparison and OR-02 note). |
| Import | U-140 registered one BioTime device. The two-person format file was accepted first (114/114 valid rows); full file was accepted through T-5 (2,010/2,010 valid, 1,896 inserted, 114 already present, 948 punch pairs, 0 unpaired). E-4 mapped all 35 observed badge aliases; T13 has no synthetic punches. Readback: 2,010 punch events, 1,005 pairs / attendance records. |
| Queues | Post-mapping readback: 37 open `roster_mismatch` rows (1 July T13 no-punch and 36 September rows, left open/outside July); 34 resolved `roster_mismatch` rows and 35 resolved `unknown_badge` rows; no OT or rest-day-work queue was raised. The T-7 roster-specific site filter returned 37/37 rows. The separate no-kind T-7 overview site filter returned 0 rows/totals while its kind rail showed 37; read-only DB and targeted-list evidence confirm 37 open rows. This is a suspected product inconsistency documented in [`smoke-results.md`](smoke-results.md). |
| Sheets | U-121 created 31 July daily sheets and signed/submitted them. U-112, U-133 and the external client representative approved all 31; final DB readback has 31 completed approval instances and 31 `supervisor_signed` sheets. |
| P-2 | U-104 ran July 2026 `audit` exactly once: run `01M4QHZFJ22Z7XK9EPKT5HC6Y6`, sequence 1, status `halted`, 35 `roster_exceeds_nominal` halts and 1 computed T18 slip. No close/payment action. The effective `monthly` E-3 attendance type and enabled rest-proration rule with 8 h nominal collide with the configured 10 h shift; all-or-prorate threshold itself is pattern-based and matches the convention. This stays `owner_ruling_needed` under expected.json OR-02; no setting was changed and no recompute was run. |
| P-12 | Read-only readiness for T01 showed “review P-2 before settlement”; assemble was disabled and settle was absent/disabled. No close or payment action was taken. |

## Delta 2 / r2 ruling redo (2026-10-12)

### Stack and snapshots

- The redo database is `tajwal_qa_tadamon_202607_r2`, cloned from `tajwal_qa_tadamon_202607_snap_world` before import. The r2 API/app ports are 3570/4743. Bash-loaded QA env and `guard-db.sh --api --app` passed; API-session readback was checked against the r2 database before UI work.
- The API log reported port 3570, and the live API-session readback returned `current_database() = tajwal_qa_tadamon_202607_r2`: [`data/live-api-database-tajwal_qa_tadamon_202607_r2.json`](data/live-api-database-tajwal_qa_tadamon_202607_r2.json), [`data/api-pool-database-tajwal_qa_tadamon_202607_r2.json`](data/api-pool-database-tajwal_qa_tadamon_202607_r2.json). The accepted working-clone and snapshot metadata record revision `0286b3614841018175f20869d3ad7927c369ec06`.
- Rules, import, queue processing, approvals, sheets, E-9 and the single July P-2 were run on r2. `_r2_snap_imported`, `_r2_snap_sheets_approved` and `_r2_snap_computed` were created. After the computed snapshot, the owned stack was stopped with `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/stop-stack.sh tajwal_qa_tadamon_202607_r2`; ports 3570 and 4743 were confirmed clear. No close or payment action was taken.
- Lifecycle commands: start with `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_tadamon_202607_r2`; stop with `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/stop-stack.sh tajwal_qa_tadamon_202607_r2`. The run ended stopped.
- `tajwal_qa_tadamon_202607` and the delta-1 evidence remain untouched. The first delta-2 r2 clone created during setup was dropped after its check failed; the accepted r2 clone was recreated from `_snap_world`. Attempt-1 databases were left untouched.
- Delta-2/3 databases created: `tajwal_qa_tadamon_202607_r2` (retained), `tajwal_qa_tadamon_202607_r2_snap_imported` (retained), `tajwal_qa_tadamon_202607_r2_snap_sheets_approved` (retained), and `tajwal_qa_tadamon_202607_r2_snap_computed` (retained). The initial failed instance of the r2 target was dropped before the accepted instance with the same name was created. No disposable DB was created in delta 3; attempt-1 DBs remain untouched.
- Snapshot metadata: [`snapshots/tajwal_qa_tadamon_202607_r2.json`](snapshots/tajwal_qa_tadamon_202607_r2.json), [`snapshots/tajwal_qa_tadamon_202607_r2_snap_imported.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_imported.json), [`snapshots/tajwal_qa_tadamon_202607_r2_snap_sheets_approved.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_sheets_approved.json), [`snapshots/tajwal_qa_tadamon_202607_r2_snap_computed.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_computed.json).

### Rulings applied to r2

Each numbered decision below is an orchestrator **CONVENTION**.

1. **Pay rules:** the Tadamon site-only profile has `all_or_prorate` with `threshold_source='pattern'`; `rest_proration=none`; no holiday allowance; and the roster classification rule set to the site convention. Completeness, dry run, activation preview and activation were completed before import. The inherited 8-hour rest-proration rule that halted 35 attempt-1 slips is no longer active at the site. OR-02 remains only for T18's rest-pay question. System rule sets were not edited. Readback: [`data/stage1-r2-site-rules.json`](data/stage1-r2-site-rules.json) and the activation/readback SQL in [`sql/`](sql/).
2. **Advance opening balances:** E-9 created, verified, reconciled and posted four plans from the source recoveries and schedules: T03 principal 300 / July 50; T07 600 / July 100; T09 750 / July 100; T36 1,500 / July 250 JOD. The principal is July recovery plus scheduled Aug–Dec instalments; each schedule has six July–December installments from REF. Synthetic voucher IDs and the default bank channel are labelled because historical voucher/channel are absent. The required hire-date plans were completed by the authorized E-2 placeholder convention below. All ten E-9 batch controls matched; evidence is [`data/stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json).
3. **T-7 overview:** the no-kind first answer carries the rail; the UI then applies its first rail kind to the list request. In the site-filter retest that implicit request was `kind=unpaired_punch`; its 0 rows/0 totals do not contradict the all-kind rail's 37 open `roster_mismatch`. The previous product suspicion is reclassified as harness. `readQueueOverview` now exposes the actual response rows and `requestKind`. See [`smoke-results.md`](smoke-results.md) and [`data/stage1-r2-t7-queue-overview-retake.json`](data/stage1-r2-t7-queue-overview-retake.json).
4. **Roster deviations:** one readback shows the 34 resolved July rows had old zero-actual evidence before the full file import: 14 T-pattern rows (T02,T03,T07,T09,T10,T12,T19,T22,T24,T25,T27,T29,T31,T36), 19 TT rows (T04,T05,T06,T08,T11,T14,T15,T16,T17,T20,T21,T23,T26,T28,T30,T32,T33,T34,T35), and T18's BB row. All are `condition_cleared`; current pattern hours/attendance match. These reflect the two-person format check preceding the full import, not mismatched current punches, shift or pattern, and not a detector defect. T13 is the single July open mismatch: it has zero punches by the source convention and a 310-hour TT pattern. The 36 September mismatches have no attendance records and are out of July scope; they remain. Evidence: [`data/stage1-r2-t7-roster-deviation-readback.json`](data/stage1-r2-t7-roster-deviation-readback.json).

### r2 checkpoints

| Stage | Result / evidence |
|---|---|
| World | Restored from `_snap_world`; people, contracts, shifts, patterns and assignments were accepted from delta 1. |
| Rules | Site profile corrected before the full import; rule activation passed as above. |
| Import | Two-person file format check: 114/114 valid. Full file through T-5: 2,010/2,010 valid; 1,896 inserted and 114 duplicates from the check; 948 punch pairs. |
| Queues | No unauthorized-OT or rest-day-work action was needed. The 34 July roster rows cleared after the full import; T13 remains open as source-backed zero punches. |
| Sheets | 31/31 July sheets completed all four owned approval stages; the approved checkpoint totals 1,116/1,116 person-days. |
| E-9 | U-133 created, U-104 verified/reconciled/posted the four opening-balance plans after E-2 set the authorized placeholder hire dates. All ten controls matched; leave controls are not part of this batch. [`data/stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json) |
| P-2 | U-104 ran July audit once: `01M4QRMN4MYQPWMZ4RHWBJ6BRW`, sequence 1, `halted`; 27 slips computed and 9 halted by BR-9d for missing SS wage bounds. No rerun, close or payment. `_r2_snap_computed` was taken and the stack stopped. [`data/stage1-r2-p2-run.json`](data/stage1-r2-p2-run.json) |

### Reusable action retest

`t7-queue-overview` was N/A on the p0 smoke clone and was rerun on the r2 world after the T-7 ruling. It passed with 31 API rail kinds and 31 UI kinds, `requestKind=unpaired_punch`, 0 selected-kind rows, and rail count 37 for `roster_mismatch`. E-9 `e9-installment-schedule` was also rerun on r2 and passed its six-installment persistence readback. The E-9 shared action changed to match hidden source-reference markers; the T-7 shared action now returns the actual response page. Details are in [`smoke-results.md`](smoke-results.md).

System readbacks [`system/attendance.json`](system/attendance.json) (1,005 stored classifications) and [`system/payslips.json`](system/payslips.json) (36 slips, all lines, deductions, SS and net) are direct read-only DB evidence. The comparator's source is the read-only `day_classification`/`attendance_record` state; the 1116 expected person-days include 111 missing-classification days, which correctly compare as zero where the oracle expects zero.

Shared `qa/coverage/tools/compare_hours.py` was run without edits. Tadamon expected input was copied/normalized to [`data/compare-expected.json.gz`](data/compare-expected.json.gz) because the source oracle uses `basic/overtime/rest_day` fields while the shared comparator consumes `regular/ot/ot_holiday`. The original `calc/expected.json` was not changed. The tool's empty billing input is explicitly payroll-only; its 1,005 billing-row placeholders are `environment` / out of scope, not client billing differences. The shared tool's generic Friday footer was corrected in the generated Tadamon report: July had no public holiday, and the normalized bucket label does not mean holiday pay.

Money comparison and classifications are in [`compare/comparison.md`](compare/comparison.md). Payroll attendance hours match the workbook and written rule for 1,116/1,116 person-days in regular, OT and OT-holiday classes; basic payslip quantities match all 36 aliases (10,050 hours). Basic amounts and all four advance recoveries match. Four manual OT amounts remain OR-01; nine nonblank-BJ SS deductions are absent because no July wage-bound rows exist, and the 9 slips halted as specified by BR-9d. The three nonzero Jordan-2026 workaround taxes have no workbook tax comparator. No product claim was made; P-2 was not rerun after the readback.

### Snapshots and database state after delta 1

| Database | Operation | State |
|---|---|---|
| `tajwal_qa_tadamon_202607` | Stage-0 p0; advanced to the approved world, import, 31 sheets and first P-2 audit | Retained at computed/halted state |
| `tajwal_qa_tadamon_202607_snap_p0` | Stage-0 snapshot | Retained |
| `tajwal_qa_tadamon_202607_snap_world` | People, contracts and patterns | Retained |
| `tajwal_qa_tadamon_202607_snap_imported` | Imported attendance and badge mappings | Retained |
| `tajwal_qa_tadamon_202607_snap_sheets_approved` | All 31 client sheets approved | Retained |
| `tajwal_qa_tadamon_202607_snap_computed` | First P-2 audit and persisted payslips | Retained |

The computed snapshot readback passed at migration head 1280 with 36 people/contracts, 2,010 punch events, 1,005 attendance records, 141 queue rows, one payroll run, 36 payslips, 37 payslip lines and six workaround tax brackets; see [`snapshots/tajwal_qa_tadamon_202607_snap_computed.readback.json`](snapshots/tajwal_qa_tadamon_202607_snap_computed.readback.json). Final PostgreSQL inventory contains exactly the working DB and these five retained snapshots: `_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`.

**Database inventory:** created and retained `tajwal_qa_tadamon_202607` plus the five snapshots above; created and dropped the disposable clones `tajwal_qa_tadamon_202607_snap_smoke_actions` and `tajwal_qa_tadamon_202607_snap_smoke_imported`. No other database was created or dropped, and no pre-existing database was changed. The final stack is stopped; `bash .../scripts/stop-stack.sh tajwal_qa_tadamon_202607` is the explicit stop command, while `bash .../scripts/snapshot-stage.sh computed` performs that stop before taking the final snapshot.

## Delta 3 final result — r2 (2026-10-12)

The delta 2 statements above that described E-9 as pending and P-2 as not run were the checkpoint state at that time; this section records the completed r2 outcome.

### Authorized CONVENTION and E-9 outcome

- **CONVENTION — hire-date placeholders:** at the user's authorization, U-133/HR set hire date `2026-01-01` through E-2 `e2.setHireDate` for T03, T07, T09 and T36 only. The exact reason was `QA placeholder — hire date is a client input (Tadamon July 2026 coverage)`. All four calls returned HTTP 200 and read back saved dates. The dates are placeholders for older-than-July advances, not client-confirmed facts. Evidence: [`data/stage1-r2-e2-hire-dates.json`](data/stage1-r2-e2-hire-dates.json). No refusal or retry path occurred.
- U-133 created and U-104 verified, reconciled and posted E-9 batch `TAD-JUL26-OPENING-R2`. Principals / July recovery installments were T03 300/50, T07 600/100, T09 750/100 and T36 1,500/250 JOD. Each principal includes the workbook's scheduled Aug–Dec installments; the six July–December amounts match REF. All ten controls matched. Evidence: [`data/stage1-r2-e9-advances.json`](data/stage1-r2-e9-advances.json).
- For E-3 attendance type, the UI offered `شهري`, `شفتات`, `يوميات`, and `مقطوع`, without an `all_or_prorate` choice. `شهري` and `شفتات` both resolve to the same monthly JOD attendance type with these site rules. `شهري` remains selected because SALARY AU is blank; no evidence supports switching to `شفتات` for less override. The site rule supplies `all_or_prorate` with pattern threshold as required.

### Delta 3 first P-2 and readbacks (historical; superseded by delta 4)

- U-104 ran July 2026 audit P-2 exactly once on `tajwal_qa_tadamon_202607_r2`: run `01M4QRMN4MYQPWMZ4RHWBJ6BRW`, sequence 1, result `halted`. It persisted 36 slips: 27 computed, 9 halted under BR-9d for a missing SS wage bound. No close or payment action occurred, and no second P-2 was run. Evidence: [`data/stage1-r2-p2-run.json`](data/stage1-r2-p2-run.json).
- Read-only comparison readbacks are [`system/payslips.json`](system/payslips.json), [`system/attendance.json`](system/attendance.json), and [`data/stage1-r2-ss-assessment-and-bounds-readback.json`](data/stage1-r2-ss-assessment-and-bounds-readback.json). The SS bounds query returned zero effective July rows; the missing bound is an environment prerequisite, while BR-9d's halt is specified behavior. The 9 expected SS deductions total JOD 328.50; no product claim is made.
- `compare_payslips.py` and unchanged `compare_hours.py` outputs are summarized in [`compare/comparison.md`](compare/comparison.md). Payroll hours match 1,116/1,116 person-days in all three classes. All 36 basic amounts and all four advance recoveries match. The only component differences are OR-01 manual OT (JOD 162 total), missing SS bounds, and workaround tax with no workbook amount. Billing remains out of scope.
- Case verdicts were re-derived from this r2 result. The final table contains 15 COV, 5 PART, 0 GAP, and 10 N-E cases (30 total), also recorded in `REPORT.md` and `coverage-matrix.csv`. The missing SS bound is registered as an environment prerequisite in [`needs-register.md`](needs-register.md); it does not create a new G-ID. Existing references are G-01, G-28, G-40 and G-45; no G-48+ behavior was observed.

### Delta 3 snapshot, stack and database record (historical; superseded by delta 4)

- Snapshot `_r2_snap_computed` was created after the single P-2. Its readback is [`snapshots/tajwal_qa_tadamon_202607_r2_snap_computed.readback.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_computed.readback.json). It records 36 people/contracts, 2,010 punches, 1,005 attendance records, one payroll run, 36 payslips, 76 payslip lines, 4 advances, 8 opening-balance plans and 6 tax brackets at migration head 1280.
- The stack was stopped by `snapshot-stage-r2.sh computed`; the final listener check found no process on 3570 or 4743. Lifecycle commands remain `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_tadamon_202607_r2` and `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/stop-stack.sh tajwal_qa_tadamon_202607_r2`. No process started by another owner was killed.
- Delta 3 created and retained only `tajwal_qa_tadamon_202607_r2_snap_computed`; it created no disposable clone and dropped no database. The retained r2 databases are `tajwal_qa_tadamon_202607_r2`, `tajwal_qa_tadamon_202607_r2_snap_imported`, `tajwal_qa_tadamon_202607_r2_snap_sheets_approved`, and `tajwal_qa_tadamon_202607_r2_snap_computed`. The prior r2 setup's initially failed clone instance was dropped in delta 2; attempt-1 databases remain untouched.
- Final lane metrics: [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json). The d3 relay output has no `result.json`, so model and wall time are unavailable; latest event-derived totals are 77 shell commands, 9 nonzero events, 5 script reruns, and 71 stage-prefixed evidence files.

## Delta 4 final r2 recompute (2026-10-12)

This section supersedes the delta 3 halted-P-2 state above. Delta 3's first r2 P-2 attempt remains retained as historical evidence; delta 4 made one normal recompute after the authorized P-8 setup.

### P-8 wage bounds CONVENTION

- **CONVENTION — orchestrator ruling:** the 2026 SS bound was entered in P-8 by U-152 (`super_admin`, the only role with `payroll.ss.manage_bounds`). Effective `2026-01-01`, open-ended: ceiling JOD 3,733; floor NULL; employee 7.5%; employer 14.25%. The ceiling is from `docs/requirements.md` BR-9d; floor/rates are values from `api/db/seed/p5/ss-bounds.ts`. The P-8 row has `source=P-8 manual`, `confirmed=false`; official bounds remain for client/owner confirmation. Readback: [`data/stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json).
- The P-8 action smoke `p8-wage-bounds` passed 1/1 on disposable `tajwal_qa_tadamon_202607_r2_snap_smoke_p8`; HTTP 200 response, GET list and SQL readback agreed. On working r2, the U-152 P-8 write returned 200 and persisted; the GET list was empty because the role lacks active legal-entity `data_scope`. Direct SQL readback confirmed the row, so the empty list is environment scope setup, not a product finding. Smoke evidence and diagnostic are in [`smoke-results.md`](smoke-results.md) and [`data/`](data/).

### Final P-2, SS and advance readbacks

- Before the final recompute, the only effective bound was the P-8 CONVENTION above. U-104 ran July audit P-2 once through the normal recompute path: run `01M4QVA3HPKPEMS236GM2RNEMD`, sequence 2, `completed`, 36 slips, 0 halts. Sequence 1 (`01M4QRMN4MYQPWMZ4RHWBJ6BRW`) remains as the attempt-1 halted run. No close/payment action occurred.
- Final readback: 36 alias payslips, 90 lines, 1,005 attendance/classification rows; all 36 SS assessments and the effective bound are in [`data/stage1-r2-ss-assessment-and-bounds-final.json`](data/stage1-r2-ss-assessment-and-bounds-final.json). Eight of nine BJ-enrolled SS line amounts differ because the assessed pot follows earned pay instead of the saved registered BJ wage. All nine assessments have 26 days, above the workbook 14-day and written first-month 16-day tests. Blank-BJ T33–T36 remain unenrolled at zero SS.
- The four posted E-9 plans persist their July amounts and six-installment schedules, but final P-2 has no `advance_recovery` lines; those four July recovery amounts are zero. This is not an omitted-input classification. Product findings and row-level attribution are in [`findings.md`](findings.md) and [`compare/comparison.md`](compare/comparison.md).
- `compare_payslips.py` compared 504 rows: 398 match, 34 differ, 36 tax rows have no workbook amount, 36 balances are not comparable. The 34 differing rows are 20 `product`, 12 `owner_ruling_needed`, and 2 mixed `product + source_inconsistency`. `compare_hours.py` found all 1,116 payroll person-days match in regular, OT and OT-holiday. Its 1,005 billing-regular placeholders are environment/out of scope under the payroll-only CONVENTION. Full row classifications are in [`compare/comparison.md`](compare/comparison.md).
- Verdicts re-derived from final r2: 14 COV, 5 PART, 1 GAP, 10 N-E (30 total), checked against [`coverage-matrix.csv`](coverage-matrix.csv). Existing references are G-01, G-28, G-40, G-45. New behavior proposals are G-48 (SS registered-wage assessment) and G-49 (posted E-9 installment absent from P-2); `GAPS.md`, `COVERAGE` and `CASE-CATALOGUE` were not edited.
- Final `stage1` lane metrics: [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json). Branch HEAD is `0286b361`; no commit was made.

### Final snapshot and stop

- After the final P-2 readback and comparison, `bash qa/coverage/2026-07/tadamon/runs/2026-10-12-run-01/scripts/snapshot-stage-r2.sh final` created `tajwal_qa_tadamon_202607_r2_snap_final` from working `tajwal_qa_tadamon_202607_r2` and stopped the owned API/app. Snapshot readback at migration head 1280: 36 people/contracts, 2,010 punches, 1,005 attendance rows, 2 payroll runs, 72 historical payslips, 166 historical payslip lines, 1 SS wage bound, 36 SS assessments, 4 advances, 8 opening-balance plans, and 6 tax brackets. The final run itself has 36 payslips and 90 lines. The readback and snapshot manifest are [`snapshots/tajwal_qa_tadamon_202607_r2_snap_final.readback.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_final.readback.json) and [`snapshots/tajwal_qa_tadamon_202607_r2_snap_final.json`](snapshots/tajwal_qa_tadamon_202607_r2_snap_final.json).
- Stack ports: API 3570 / app 4743. Start and stop commands use `bash .../scripts/start-stack.sh tajwal_qa_tadamon_202607_r2` and `bash .../scripts/stop-stack.sh tajwal_qa_tadamon_202607_r2`. Final owned stop verification found both ports clear; no other port/PID was touched.
- Delta 4 created the final snapshot and disposable P-8 smoke clone `tajwal_qa_tadamon_202607_r2_snap_smoke_p8`; the smoke clone was dropped after passing. A post-stop PostgreSQL inventory returned these 11 retained names: `tajwal_qa_tadamon_202607`, `tajwal_qa_tadamon_202607_snap_p0`, `tajwal_qa_tadamon_202607_snap_world`, `tajwal_qa_tadamon_202607_snap_imported`, `tajwal_qa_tadamon_202607_snap_sheets_approved`, `tajwal_qa_tadamon_202607_snap_computed`, `tajwal_qa_tadamon_202607_r2`, `tajwal_qa_tadamon_202607_r2_snap_imported`, `tajwal_qa_tadamon_202607_r2_snap_sheets_approved`, `tajwal_qa_tadamon_202607_r2_snap_computed`, and `tajwal_qa_tadamon_202607_r2_snap_final`. The smoke clone is absent; no attempt-1 DB was dropped.

