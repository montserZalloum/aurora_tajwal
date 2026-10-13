# JPMC & Shadeeh — scope and environment

Date: 2026-10-12 (Asia/Amman)  
Branch: `qa/coverage-2026-07-jpmc-shadeeh`  
Revision: `fcbb4fefaeed4320b91632e3da530264a7f46ed7`  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-jpmc`

## Stack

- Created `tajwal_qa_jpmc_202607` from `template0`; applied all migrations through `schema_migration.version=1280`; then ran `seedThrough('p0')`.
- Built `packages/contracts`, `packages/seed-data`, API, and app. Bootstrap and startup logs are under [`logs/`](logs/).
- API port: `3580`; app port: `4753`. Both were free before startup. The API log reported `tajwal api listening on http://localhost:3580/api`; the app proxy health check identified upstream port `3580`.
- Loaded the copied root `.env` only from Bash. The environment script remapped every PostgreSQL URL and re-exported the QA settings after loading `.env`: `DATABASE_URL` and `TEST_DATABASE_URL` both resolved to `tajwal_qa_jpmc_202607`, `PORT=3580`, `QA_EXPECTED_DB=tajwal_qa_jpmc_202607`, and `JPMC_API_PORT=3580` / `JPMC_APP_PORT=4753`. No `.env` values were recorded.
- The p0 readback reports 1 legal entity, 12 roles, 263 permissions, 969 role-permission links, 9 users, 8 tags, 27 reason codes, 51 rule templates, 5 rule sets, and 4 site profiles. It has no data scopes, clients, or people. See [`data/stage0-p0-readback-tajwal_qa_jpmc_202607.json`](data/stage0-p0-readback-tajwal_qa_jpmc_202607.json).

## API database verification and smoke

Before any UI action, both API database checks passed on the disposable p0 clone:

- `verify-api-db.ts`: API pool `current_database()` matched `tajwal_qa_jpmc_202607_snap_smoke_actions`.
- `verify-live-api-db.ts`: authenticated API session readback found three live API sessions on `tajwal_qa_jpmc_202607_snap_smoke_actions`; app proxy health pointed to API port `3580`.
- Evidence is in [`data/`](data/) and [`sql/`](sql/). The API log for the smoke stack contains the port-3580 listener line.

The one-token shared-action smoke passed on the disposable clone:

```bash
pnpm -C tools/e2e actions:smoke -- --only t10
```

Result: `PASS t10` and `SUMMARY 1/1 PASS`. It used the existing `t10.inspectUnprovisionedCapture` action; no action or test ID was added or changed. The action screenshot is [`screenshots/stage0-codes-t10-unprovisioned-site-gate.png`](screenshots/stage0-codes-t10-unprovisioned-site-gate.png), and the action wrote [`journey-log.md`](journey-log.md).

## Snapshots and database inventory

| Database | Operation | Final state |
|---|---|---|
| `tajwal_qa_jpmc_202607` | Created from `template0`, migrated and seeded to p0 | Retained at p0 |
| `tajwal_qa_jpmc_202607_snap_p0` | Snapshot of the p0 working database | Retained; readback passed at migration 1280 |
| `tajwal_qa_jpmc_202607_snap_smoke_actions` | Disposable p0 clone for the T-10 action smoke | Dropped after the smoke |

The exact-name database inventory is [`sql/stage0-database-inventory.sql`](sql/stage0-database-inventory.sql). The final inventory returned only the working database and `_snap_p0`; the disposable clone was absent. No pre-existing database was changed or dropped, and no other database was created or dropped. Snapshot manifest and readback are [`snapshots/tajwal_qa_jpmc_202607_snap_p0.json`](snapshots/tajwal_qa_jpmc_202607_snap_p0.json) and [`snapshots/tajwal_qa_jpmc_202607_snap_p0.readback.json`](snapshots/tajwal_qa_jpmc_202607_snap_p0.readback.json).

## Lifecycle commands

All QA environment scripts were invoked with `bash`; `qa-env.sh` was never sourced from zsh.

```bash
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/bootstrap-stack.sh
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_jpmc_202607
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/stop-stack.sh tajwal_qa_jpmc_202607
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/clone-smoke-db.sh
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/start-stack.sh tajwal_qa_jpmc_202607_snap_smoke_actions
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/drop-smoke-db.sh
bash qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/scripts/snapshot-p0.sh
```

The command runner reaped detached API/app processes when a one-shot launch shell exited. For the live verifications and smoke, the Bash launch session was kept open; `stop-stack.sh` then stopped only the recorded API/app PIDs. `snapshot-p0.sh` confirmed the stack was stopped and ports `3580` / `4753` were clear. A final listener check found both ports clear.

Screenshot, data, and SQL evidence filenames use the `stage0-` prefix for lane-metrics discovery; snapshot files keep their required database names. The interactive lane had no relay `events.jsonl` or `result.json`; its command counts and model/wall telemetry are unavailable, and the metrics artifact marks event-derived fields as unavailable or zero. See [`data/stage0-lane-metrics.json`](data/stage0-lane-metrics.json). The 16 stack/lifecycle scripts remain unprefixed, so the stage0 prefix scan reports no script matches.

## Runner notes

- The first API verification was attempted after the one-shot runner had reaped the detached services; its health guard failed, and no UI action ran. Holding the Bash launch session kept the services available and the subsequent API checks passed. Class: environment/runner.
- The first `tsx` verification invocation passed a relative `--tsconfig` path that resolved below `tools/e2e`; it failed before connecting to the database. The command was corrected to use `$WORKTREE/api/tsconfig.json`. Class: harness/command invocation.
- Worker: current primary Codex session. This was routine stack setup and an existing shared-action smoke; no reusable action work was needed.

## Stage 1 — world, import, sheets, and P-2 readiness

Date: 2026-10-12 (Asia/Amman)  
Database: `tajwal_qa_jpmc_202607`  
Revision: `fcbb4fefaeed4320b91632e3da530264a7f46ed7`

### Scope and conventions

- Payroll only. The workbook has no sale rate, invoice, purchase order, or billable-status evidence. No work package, A-4 price list, B-1 invoice, or copied worker-to-sale rate was created.
- Reused the p0 JPMC client «شركة مناجم الفوسفات الأردنية». Created sites «الأبيض» and «الشيدية», each with «Belt JPMC»; contract/project label «JPMC & Shadeeh».
- CONVENTION / SITE-INPUT: J15 and J21 went to JPMC because their Roster rows tied across sites; J06, J11, J12, J16, and J19 went to JPMC because Roster omits their site. These assignments need client confirmation.
- CONVENTION / ROSTER-J02 and ROSTER-J07: SALARY patterns were authoritative where Roster disagreed. All patterns started 2026-07-01.
- CONVENTION / EMPLOYMENT-DATES: E-3 contracts used the 2026-07-01 placeholder. E-2 changed the ten advance-bearers (J02, J03, J05, J06, J09, J11, J14, J15, J17, J26) to the explicit 2026-01-01 QA placeholder with the required reason. Actual hire/termination dates remain unconfirmed.
- CONVENTION / SS: aliases with SALARY BK > 0 were enrolled and registered wage set to BK ÷ 7.5%; blank/zero BK remained unenrolled. This convention is not source confirmation. P-8 2026 bounds were entered before P-2. K-017/K-039 were compared, not hand-set.
- CONVENTION / ADVANCES: E-9 posted ten opening advances; principal followed the SALARY July amount except J11/J14, where the matching «سلف» ledger value was used. The July installment equals SALARY BL or BM for J09/J17. Voucher confirmation remains open for unmatched/manual balances.
- CONVENTION / OT-AUTH: authorized exactly workbook-paid OT: 649 person-days / 2,031.50 hours. Accepted 21 off-pattern workdays for J02/J07/J08/J09/J10/J21. Six 22-hour July 11 spans (J12/J13/J16/J19/J23/J24) stayed on July 11 and were acknowledged without changing clocks.
- J05's 72 annual-leave hours were not entered (CONVENTION / LEAVE-J05); they remain an expected difference.

### Rules and statutory inputs

Rules were configured in client/site profiles before import; the baseline system-rule digest is unchanged. Both site profiles completed A-12 with zero errors/warnings, A-9 dry run, activation preview, and activation. Effective parameters and resolved daily/monthly rules are in [`data/stage1-site-rules.json`](data/stage1-site-rules.json).

| Attendance type | Effective July parameters |
|---|---|
| Monthly (9) | E-3 carries each person's SALARY C; hourly basis C/248; OT multiplier 1.2500; rest-day work multiplier 1.5000; weekly rest proration; nominal day 8h; holiday allowance none. |
| Daily wage (18) | E-3 rate 14 JOD/day; fixed site rate 14.0000 JOD per 8h (1.7500 JOD/h); OT `flat_per_hour` 1.0000 JOD/h; no rest proration; holiday allowance none. A-10 has no flat rest-day amount, so 0.5714 multiplier is the closest available value for 1 JOD/h on a 1.75 JOD/h base; this fit is a finding. |
| Social security | Distinct attendance days, operator `>` 16, employee 7.5%, employer 14.25%, registered-wage pot. |

The repo's six Jordan-2026 tax brackets were loaded as a labelled workaround; the P-8 2026 wage bound (ceiling 3,733 JOD, floor NULL; employee 7.5%, employer 14.25%, effective 2026-01-01) was set before P-2. No close/payment action was performed.

### Stack, import, sheets, and completed P-2 runs

- API 3580 / app 4753. Before UI work, live API verification returned `current_database() = tajwal_qa_jpmc_202607`; logs and app health identified API port 3580. Final stage-1 helpers stopped only the recorded API/app PIDs; ports are clear.
- One shared synthetic device was used because the punch source is single-device. T-5 imported the two-person file first (122 valid events), then the full file (1,340 new events + 122 overlaps = 1,462 unique). All 27 synthetic badges were mapped.
- OT-AUTH authorized 649 person-days / 2,031.50 hours. Accepted exactly 21 off-pattern workdays listed in `punches/README.md`; six July 11 22-hour spans remained on that date and were acknowledged without clock edits.
- All 62 daily sheets completed the owning-role chain: U-121 preparer/site supervisor, U-112 department head, U-133 HR, and `qa-jpmc-clientrep`. Readback: 62 completed instances and 62 decisions per approval stage. See [`data/stage1-jpmc-sheet-approvals.json`](data/stage1-jpmc-sheet-approvals.json).
- The c1 action accepts an explicit department ID for repeated «Belt JPMC» labels. Focused duplicate-label smoke passed 1/1; see [`data/action-smoke-c1-duplicate-department-id.json`](data/action-smoke-c1-duplicate-department-id.json).
- Readiness passed independently for the two July department cells; each had 31 completed sheets, a valid SS bound, and six tax brackets. P-2 then ran once per cell through owning payroll-accountant role U-104:
  - «الأبيض / Belt JPMC», department `01M4R2PRP6WY1881PFJSMCN04R`, run `01M4RCZ2V13SRDX7R3K5APGPXK`, sequence 1 completed, 16 slips, 0 halts: J01,J03,J04,J06,J10,J11,J12,J14,J15,J16,J17,J18,J19,J21,J25,J27.
  - «الشيدية / Belt JPMC», department `01M4R2PTAAFZ555YG1C3K7YMPV`, run `01M4RCZPDK4W8CX64KX4HKW5S0`, sequence 1 completed, 11 slips, 0 halts: J02,J05,J07,J08,J09,J13,J20,J22,J23,J24,J26.
- Run evidence: [`data/stage1-p2-albayda-run.json`](data/stage1-p2-albayda-run.json), [`data/stage1-p2-shadeeh-run.json`](data/stage1-p2-shadeeh-run.json). Merged payslips are [`system/payslips.json`](system/payslips.json) (27 aliases, 142 lines); attendance/classification is [`system/attendance.json`](system/attendance.json) (731 rows). No halt reason existed; no close/payment was performed.
- P-2 readback: G-48 not reproduced (SS pot used registered wage); G-49 not reproduced (no halted run/slip binding). Nine installments posted; J14's whole 200 JOD installment was deferred because it exceeded pre-installment net 188.6729. See [`data/stage1-p2-money-audit-readback.json`](data/stage1-p2-money-audit-readback.json).
- `_snap_computed` was taken once after both completed site runs. The stack is stopped and ports are clear.

### Snapshots and database inventory

| Database | Operation | State |
|---|---|---|
| `tajwal_qa_jpmc_202607` | Created from `template0`, migrated through 1280, seeded through p0, then stage 1 | Retained working DB at computed state; stack stopped |
| `tajwal_qa_jpmc_202607_snap_p0` | p0 baseline | Retained |
| `tajwal_qa_jpmc_202607_snap_world` | People, contracts, patterns, rules | Retained |
| `tajwal_qa_jpmc_202607_snap_imported` | Rules/statutory inputs, advances, device/badges, imports | Retained |
| `tajwal_qa_jpmc_202607_snap_sheets_approved` | Daily approval chain complete | Retained |
| `tajwal_qa_jpmc_202607_snap_computed` | One snapshot after both site runs | Retained |
| `tajwal_qa_jpmc_202607_snap_smoke_actions` | Disposable stage-0 p0 clone for `t10` smoke | Dropped after smoke |

Exact-name inventory and readbacks are under [`sql/`](sql/) and [`snapshots/`](snapshots/). No other database was accessed, created, dropped, or reseeded. Startup/shutdown commands were invoked through Bash. The final stage-1 shutdown stopped only the recorded API/app PIDs and verified ports 3580/4753 clear. No close or payment action was performed.


## Delta 3 — allowance correction and recompute-path disposition (checkpoint history)

This records the state and scope ruling at the end of delta 3. Delta 4 superseded the no-recompute decision: the orchestrator ruled that recompute is P-2 sequence 2, and both site runs were then completed and read back below.

- Resumed the retained `tajwal_qa_jpmc_202607` at `_snap_computed`. Port checks were clear before startup. `start-stack.sh` was invoked with `bash`; the API log confirmed port 3580, app proxy health confirmed upstream 3580, and `verify-live-api-db.ts` verified eight live API sessions on `tajwal_qa_jpmc_202607` before the E-3 browser action.
- HR owning role `qa-jpmc-contract-hr` used the existing shared `e3.addAllowance` action at E-3 → contract → recurring allowances. The initial readback count was 0. E-3 created 10 rows (HTTP 201 each): general allowances from SALARY D for J02=100, J03=50, J07=100, J08=284, J09=200, J10=100, J14=100, J21=200, J27=100; and J21 personal allowance SALARY BB=250. All start 2026-07-01. BC was blank/zero for all aliases. One action screenshot and the final readback are in [`screenshots/stage2-allowance-first-general.png`](screenshots/stage2-allowance-first-general.png) and [`data/stage2-allowances-readback.json`](data/stage2-allowances-readback.json); the SQL readback count is 10 and values match the source cells.
- No action-library code changed in delta 3; the existing E-3 allowance action was reused, so no new action smoke was needed. The run-specific entry script is [`scripts/enter-jpmc-allowances.ts`](scripts/enter-jpmc-allowances.ts).
- **P-2 recompute could not be performed under the stated scope.** This checkout exposes only the P-2 start button and `POST /payroll/runs`; the service increments sequence and inserts a new run row. There is no completed-run recompute control or endpoint. A second start would create sequence 2, which delta 3 forbids. Existing sequence-1 slips remain the attempt-1 result. The original run had nine posted advance instalments; their post-recompute persistence was not checked. No `_snap_final` was taken and no post-correction payslip comparison could be produced. Path audit: [`data/stage2-p2-recompute-path-audit.md`](data/stage2-p2-recompute-path-audit.md).
- Read-only BR-6a adjudication is in [`data/stage2-br6a-readback-adjudication.json`](data/stage2-br6a-readback-adjudication.json). The source calculator was not edited. Findings classify J07/J10/J21/J27's weekly denominator/numerator behavior as product (proposed G-55); J14/J20 match. See F-07 in `findings.md`.
- Stack stop was run via `bash stop-stack.sh tajwal_qa_jpmc_202607`. It verified only the run-owned app/API PIDs and confirmed ports 3580 and 4753 are clear. No new database was created or dropped in delta 3; no close or payment was run.

### Lane metrics

Ran `node tools/e2e/bench/lane-metrics.mjs --lane …/lanes-jpmc/ui --run <run> --prefix stage1 --cases 27 --json`. The requested external lane directory was absent (`events.jsonl` ENOENT). To keep all writes in this worktree, reran against the run-local empty lane record; model, wall-time, and event command telemetry are therefore unavailable/zero, not measured. JSON: [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json); input note: [`data/stage1-lane-metrics-input-note.md`](data/stage1-lane-metrics-input-note.md).

## Delta 4 — sequence-2 compute, final readback, and stop

- Resumed the same working database `tajwal_qa_jpmc_202607`, with the ten E-3 allowance rows from delta 3. Before UI actions, the Bash environment guard passed; authenticated live API readback returned `current_database() = tajwal_qa_jpmc_202607` with eight live sessions. The API log confirmed listener port 3580 and app proxy health confirmed upstream 3580.
- Stack commands were invoked through `rtk proxy bash`: `bash scripts/start-stack.sh tajwal_qa_jpmc_202607`, then `bash scripts/snapshot-stage-jpmc.sh final`. The snapshot helper stopped only the PIDs recorded by this run, checked no connections remained, confirmed ports 3580/4753 clear, cloned the working DB to `_snap_final`, and read the snapshot back. The keepalive shell started by this run was closed with Ctrl-C after the helper stopped the services.
- **CONVENTION / P-2 sequence 2:** per the orchestrator ruling, a recompute of an unclosed month is a new P-2 sequence on the same department-period. U-104/payroll accountant used the existing `p2.runPayroll` business action exactly once per cell, guarded to one recorded sequence-1 audit run before and exactly one sequence-2 run after:
  - «الأبيض / Belt JPMC», department `01M4R2PRP6WY1881PFJSMCN04R`, aliases J01,J03,J04,J06,J10,J11,J12,J14,J15,J16,J17,J18,J19,J21,J25,J27: sequence 1 `01M4RCZ2V13SRDX7R3K5APGPXK`; sequence 2 `01M4RHTHMDW8NSHKK3185TERZN`, completed, 16 slips, 0 halts.
  - «الشيدية / Belt JPMC», department `01M4R2PTAAFZ555YG1C3K7YMPV`, aliases J02,J05,J07,J08,J09,J13,J20,J22,J23,J24,J26: sequence 1 `01M4RCZPDK4W8CX64KX4HKW5S0`; sequence 2 `01M4RHTRRCYS004561S7YN8P4Y`, completed, 11 slips, 0 halts.
- The read-only sequence-2 readback wrote latest slips to [`system/payslips.json`](system/payslips.json) (27 people, 144 lines), retained sequence 1 in [`system/payslips-attempt1.json`](system/payslips-attempt1.json), and refreshed [`system/attendance.json`](system/attendance.json) (731 rows). Advance pointers: nine instalments remain on sequence-1 lines and are absent from sequence-2 slips; J14's 200 JOD is on sequence 2 after the allowance correction. Full pointer/line readback: [`data/stage3-p2-advance-binding.json`](data/stage3-p2-advance-binding.json). No close or payment action was taken.
- `_snap_final` readback reports migration 1280, 27 people, 27 contracts, four `payroll_run` rows, 54 payslips, 286 payslip lines, 731 attendance records, 10 advances, and 10 allowance rows. Snapshot manifest/readback: [`snapshots/tajwal_qa_jpmc_202607_snap_final.json`](snapshots/tajwal_qa_jpmc_202607_snap_final.json) and [`snapshots/tajwal_qa_jpmc_202607_snap_final.readback.json`](snapshots/tajwal_qa_jpmc_202607_snap_final.readback.json).
- Exact-name database inventory after stop: `tajwal_qa_jpmc_202607`, `tajwal_qa_jpmc_202607_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, and `_snap_final` exist. `tajwal_qa_jpmc_202607_snap_smoke_actions` was the only disposable DB; it was dropped after stage-0 smoke. No other DB was used, created, dropped, or reseeded.
- Ran the requested metrics command with lane `/Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-jpmc/ui`, prefix `stage1`, and 27 cases. The directory is readable but has no `events.jsonl`; the command returned ENOENT and emitted no delta-4 JSON. No file was created outside this worktree. See [`data/stage1-lane-metrics-delta4-note.md`](data/stage1-lane-metrics-delta4-note.md).
- No shared action or app test ID changed in delta 4. The existing action library remains as previously reported (`a10`, `a13`, `c1` changes and their prior smokes); sequence-2 used existing `p2.runPayroll`. No new action smoke was needed.
