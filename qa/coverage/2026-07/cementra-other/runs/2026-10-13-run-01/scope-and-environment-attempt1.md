# Cementra Other — scope and environment

Date: 2026-10-13 (Asia/Amman)  
Branch: `qa/coverage-2026-07-cementra-other`  
Revision: `ee9a0978c15aaf436638064dca03783c28be3e5e`  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cemo`

## Stage 0 scope

This checkpoint established the isolated p0 stack and exercised one existing shared read action. It did not process the Cementra workbook, create reference data or punches, or begin stage 1.

Worker: current primary Codex session. This was routine stack setup plus a one-token smoke of an existing action; no new UI flow was needed.

## Stack

- Created `tajwal_qa_cemo_202607` from `template0`, applied all migrations through `schema_migration.version=1280`, then ran `seedThrough('p0')`. The p0 readback is [`data/stage0-p0-readback-tajwal_qa_cemo_202607.json`](data/stage0-p0-readback-tajwal_qa_cemo_202607.json).
- Built `packages/contracts`, `packages/seed-data`, API, and app. Logs are under [`logs/`](logs/).
- API port: `3590`; app port: `4763`. Both were free before startup. API log reported `tajwal api listening on http://localhost:3590/api`; app health identified upstream port `3590`.
- `qa-env.sh` was sourced only by Bash scripts. It loaded the copied worktree `.env`, remapped `DATABASE_URL`, `TEST_DATABASE_URL`, and every other PostgreSQL `*_DATABASE_URL` to the selected allowlisted DB, then re-exported the QA ports and identity. No `.env` values or passwords were recorded.
- `QA_EXPECTED_DB=tajwal_qa_cemo_202607` for bootstrap and the primary-stack identity check. For the isolated action smoke, it was set to the disposable clone so the E2E guard and API connection both targeted that clone.

## API identity checks

Before any UI action, the API pool check and an authenticated live API check both returned `current_database() = tajwal_qa_cemo_202607`. The live check found one API session on that database. The app proxy health check returned 2xx and identified upstream port `3590`. Evidence: [`data/stage0-api-pool-database-tajwal_qa_cemo_202607.json`](data/stage0-api-pool-database-tajwal_qa_cemo_202607.json) and [`data/stage0-live-api-database-tajwal_qa_cemo_202607.json`](data/stage0-live-api-database-tajwal_qa_cemo_202607.json).

The same checks were repeated against `tajwal_qa_cemo_202607_snap_smoke_actions` before UI automation; the live API session readback found three API sessions on that clone. Evidence is in the correspondingly named `stage0-*` files under [`data/`](data/).

## Shared-action smoke

Created disposable `tajwal_qa_cemo_202607_snap_smoke_actions` from the p0 snapshot, then ran:

```bash
pnpm -C tools/e2e actions:smoke -- --only t10
```

Result: `PASS t10`; `SUMMARY 1/1 PASS`. This exercised existing `t10.inspectUnprovisionedCapture` on T-10 as U-140. The journey row is in [`journey-log-attempt1.md`](journey-log-attempt1.md), and the screenshot is [`screenshots/stage0-codes-t10-unprovisioned-site-gate.png`](screenshots/stage0-codes-t10-unprovisioned-site-gate.png). No shared action or app test ID was added or changed.

## Database inventory and shutdown

| Database | Operation | Final state |
|---|---|---|
| `tajwal_qa_cemo_202607` | Created from `template0`, migrated and seeded to p0 | Retained at p0 |
| `tajwal_qa_cemo_202607_snap_p0` | Snapshot of the p0 working DB | Retained |
| `tajwal_qa_cemo_202607_snap_smoke_actions` | Disposable clone of `_snap_p0` for `t10` smoke | Dropped after smoke |

The final exact-name inventory returned only the working DB and `_snap_p0`; the disposable clone was absent. The inventory query is [`sql/stage0-database-inventory.sql`](sql/stage0-database-inventory.sql). Snapshot manifest and readback files are under [`snapshots/`](snapshots/). PostgreSQL `postgres` was used only as the maintenance connection for guarded create, inventory, and drop operations. No other application database was opened, changed, seeded, or dropped.

The stack was stopped through the recorded PID files after each live-stack segment. The stop helper verified process ownership by database, worktree, and port, and confirmed ports `3590` and `4763` clear. No process started by another lane was stopped.

Lifecycle commands (run through `rtk proxy bash`; the startup Bash session was kept open until the matching stop helper completed):

```bash
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/bootstrap-stack.sh
rtk proxy bash -c 'bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cemo_202607; exec bash'
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/snapshot-p0.sh
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/clone-smoke-db.sh
rtk proxy bash -c 'bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cemo_202607_snap_smoke_actions; exec bash'
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/drop-smoke-db.sh
```

## Runner and measurement notes

- The first API verification attempt passed a relative script path after `pnpm -C tools/e2e`; `tsx` resolved it below `tools/e2e` and failed before a DB connection. The invocation was corrected to use `$WORKTREE/$s/<script>.ts`; both API checks then passed. Class: harness/command invocation. No UI action ran before the successful primary DB identity checks.
- Lane metrics are in [`data/stage0-lane-metrics.json`](data/stage0-lane-metrics.json). This interactive session had no relay `result.json` or populated `events.jsonl`, so model, wall time, command counts, and event-derived action references are unavailable; the event-derived zeros are not total shell work. The stage0 filename scan found one screenshot and five data files. The metric script itself is excluded from that count.
- The `t10` smoke registry was the only action smoke run; no full smoke sweep was run. No product defect was observed.
- GitNexus impact could not resolve this worktree: the MCP index listed other registered Tajwal worktrees and this checkout has no `.gitnexus/run.cjs`. No app/API product symbol was edited; this lane only added run-local stack helpers and records.

## Stage 1 — pre-import world (`_snap_world`)

Worker: current primary Codex session. This was routine setup through the existing UI actions, plus one new E-4 UI flow and one dedicated action smoke. The JPMC report/journey log and the requested JPMC stack recipes were read before the stage.

### Rulings applied and read back

1. **Client and billing:** p0 readback had zero clients, so U-152 (super-admin) created `شركة سمنترا (Cementra)`; created site `سمنترا — الأقسام الأخرى` (CONVENTION SITE-INPUT), department `الراجحي-اقسام`, and the listed job titles. Payroll only: zero work-package contracts, zero billed contracts, and no A-4/B-1 or sale-rate inputs.
2. **People and concurrent contracts:** approved 14 people and 19 contracts. The first E-3 probe created C01's primary and a concurrent second contract with a distinct job title; the system allowed it. C12 primary was then created; C12's same-person/site/department/title/period second contract returned HTTP 409 with Arabic `يوجد عقد آخر لنفس الشخص على نفس الموقع والقسم والمسمى في نفس الفترة` (English API text: `a contract for the same person, site, department and job title already covers part of this period`). The response named no alternate path (`pathNamedBySystem=null`); there was no valid path to try without changing the ruling's title/department/date. Applied the required fallback: C12 keeps only its primary contract, so the final cohort is 19 contracts, not 20. C12's D47=25 therefore has no second contract to receive it.
3. **Pay rules:** configured the `Cementra Other — July 2026` site profile before any import. The profile's source `rule_set` remains a draft; A-11 applied it by creating/activating the product's site-targeted copy (`kind=system`) effective 2026-07-01. All CEMO overrides in that active copy resolve at this site, and the seeded p0 baseline system rule-set ID/hash stayed unchanged. This is the JPMC A-11/A-9 activation path; the active copy is recorded separately from the source profile in `system/world.json`.
   - يوميات pay model: `daily_wage`, `rate_source=personal_hourly`, `day_divisor=8`; each contract's SALARY C is stored as its personal hourly JOD rate and pays rate × hours.
   - OT: multiplier `1.0000`, no premium. Friday/rest-day: multiplier `1.0000`. Rest proration disabled (`weighting=none`, nominal day 8). Holiday allowance disabled/source none.
   - General allowance proration: `worked_days ÷ pattern_days`, 2-decimal rounding, capped at 100%; KK has 26 workdays, so this expresses days ÷ 26.
   - Completeness: 19-contract cohort, 0 errors / 0 warnings. Dry run completed with 0 payroll rows and 25 skipped kinds because there were no punches. Activation preview allowed; A-9 activated the site-targeted copy effective 2026-07-01. Resolved values were read back for C01 primary + second and C02 primary, with each sample's active rule IDs matching the active copy.
4. **Shifts and patterns:** created `kk-day-8h` 08:00–16:00 and `kk-eve-8h` 16:00–00:00, each 8 paid hours with no break; the evening shift crosses midnight. KK is Saturday–Thursday work / Friday rest, 8h. All 19 contracts have an assignment from 2026-07-01: primary contracts use the day pattern, accepted second contracts use the evening pattern. July read-back shows 26 work and 5 Friday rest days per contract.
5. **Hire and contract dates:** all accepted contracts start 2026-07-01. E-2 set C01, C06 and C07 hire dates to 2026-01-01 before E-9, with reason `QA placeholder — hire date is a client input (Cementra Other July 2026 coverage)`.
6. **Social security:** enrolled C01, C04, C06, C07 and C11 once per person at registered wage 290, allocated through the primary contract. Others are not enrolled. P-8 entered the 2026 bounds before any P-2: employee 7.5%, employer 14.25%, ceiling 3733, no floor, effective 2026-01-01, unconfirmed.
7. **Income tax:** loaded the six Jordan-2026 brackets and annual exemption 9000 as an unconfirmed, labelled WORKAROUND; no statutory-source claim was made.
8. **Advances:** E-9 posted one batch, total 900 JOD: C01 current 100/100; C06 current 50/50 plus old principal 225 in 100/100/25 installments; C07 current 300/300 plus old principal 225 in 100/100/25 installments. The saved schedule contains 5 advance records and 9 installments. No other person has an advance.
9. **Contract money:** all accepted rates are the row-specific SALARY C values (JOD/h), and all contracts start 2026-07-01. D=25 was saved as a general allowance on 11 contracts: C01 P+S, C03 P+S, C06 S, C07 P+S, C08 S, C12 P, C13 P, C14 P. Blank D means none. C12 S D47=25 was not applied because E-3 refused that second contract. BB personal and BC bonus are blank for every contract. The complete 19-row rate/allowance/start table is in `system/world.json` under `moneyInputsPerContract`.
10. **Approval chain:** created before any daily sheet: site supervisor → department head → HR → client representative. Each required station is owned by its named role; super-admin is not a station owner. The world read-back finds zero daily sheets.
11. **Device and badges:** U-140 created one active BioTime device for the CEMO site, serial `CEMO-OTHER-SYNTH-01`. U-133 used E-4's pre-import manual-mapping UI to save all 14 REF manifest values as site-scoped `client_badge` identifiers from 2026-07-01 (`source=e4_manual_mapping`). One badge maps to each person; none is device-specific. No punches were imported.

### World checkpoint and stack

- `tajwal_qa_cemo_202607_snap_world` was cloned from the working DB after the 14 badge identifiers had been saved. [`system/world.json`](system/world.json) is one read-only SQL `SELECT` against that snapshot and verifies 14 people, 19 contracts, contract money, pattern assignments, the source profile and active site-targeted rule copy, resolved rule IDs, SS, advances/installments, tax, approval stations, 14 badges, zero device events and zero daily sheets.
- The first snapshot read-back stopped on a harness assertion that incorrectly expected the source `site_profile` record itself to be active. The product keeps that profile as a draft source and activates an A-11 site-targeted copy. The assertion was corrected to read the active copy and baseline digest; the immutable snapshot was then read back successfully once. The recovery is recorded in [`snapshots/tajwal_qa_cemo_202607_snap_world.json`](snapshots/tajwal_qa_cemo_202607_snap_world.json).
- Before each UI segment, `verify-live-api-db.ts stage1` confirmed through the authenticated API pool that `current_database()` was the selected CEMO DB. The E-4 smoke targeted the disposable clone; after dropping it, the working stack was restarted and verified before the 14 mappings. The world snapshot helper stopped the working stack and confirmed ports 3590/4763 clear. The final stack is stopped.
- Lifecycle commands (through `rtk proxy bash`; the start-shell stays open until the matching stop helper completes):

```bash
rtk proxy bash -c 'bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cemo_202607_snap_smoke_e4_manual; exec bash'
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/drop-e4-smoke-db.sh
rtk proxy bash -c 'bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cemo_202607; exec bash'
rtk proxy bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/snapshot-stage-cemo.sh world
```

### Database inventory and drop scope

The stage-1 exact-name inventory query is in [`data/stage1-database-inventory.txt`](data/stage1-database-inventory.txt). Final retained DBs are `tajwal_qa_cemo_202607`, `tajwal_qa_cemo_202607_snap_p0`, and `tajwal_qa_cemo_202607_snap_world`. Stage 0's `tajwal_qa_cemo_202607_snap_smoke_actions` and this delta's `tajwal_qa_cemo_202607_snap_smoke_e4_manual` were each created as disposable clones and dropped by exact name after their smoke. No other DB was created, opened, reseeded or dropped.

### Actions, smokes, and non-PASS disposition

- Shared action change: `e4.createManualBadgeIdentifier` drives the existing E-4 pre-import modal by exact job number, site option and valid-from date. Added smoke token `e4-manual-identifier`; it passed 1/1 on the disposable clone and SQL confirmed HTTP 201, C01/90000, `CEMO-OTHER-C01`, site scope, 2026-07-01 and source `e4_manual_mapping`. No app `data-testid` was needed.
- Also retained from stage 0: `r5.assign` exact `patternId` selection and smoke; `a11.applyProfileToSite` exact `siteId` selection and smoke. Their smoke artifacts and catalogue rows are preserved. No full smoke sweep was run.
- Non-PASS classification: C12's HTTP 409 is a product refusal matching the overlap guard, with the ruled one-primary fallback (not a filed product defect). U-133's initial R-1 HTTP 403 was the expected role boundary; U-140, the owning roster role, created the shifts. The first E-3 submit timeout, A-10 empty-array HTTP 422, A-11 name-only selector miss, A-10 literal-`null` parameter timeout, E-4 smoke's initial clone-name guard typo, the first run-folder package import, and the first snapshot-readback assertion were harness/input issues; each was corrected without classifying it as a product defect. The final E-4 action smoke and world read-back passed.
- The two one-time CEMO contract probes call shared `e3.createContract`; their small run-local `getByTestId`/alert reads capture the unique E-3 refusal text and distinguish the accepted distinct-title case from the refused same-title case. These are the only run-folder selector reads in the contract probes; they do not implement a second mutation action.
- New action smoke artifact: [`data/action-smoke-e4-manual-identifier.json`](data/action-smoke-e4-manual-identifier.json). The 14-row production-world mapping read-back is [`data/stage1-cemo-badge-mappings.json`](data/stage1-cemo-badge-mappings.json).
- Stage 1 metrics are [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json). There is no relay `result.json` or populated interactive `events.jsonl`; wall/model and event-derived command/action counts are unavailable/zero, not the total interactive work. The stage1-prefixed scan found 49 screenshots and 12 data files (61 total, 0 traces).
- GitNexus impact for the existing E-4 symbol could not resolve against this checkout: the MCP index did not include `wt-cemo`; the registered Tadamon index returned `risk=UNKNOWN`/target-not-found. I confirmed call sites with `rg` across `tools/e2e/actions/`, `ACTIONS.md`, and the CEMO run scripts before adding the new exported action; no existing action function was edited or deleted.


## Stage 2 — imports, queues, sheets and one P-2 computation

Worker: current primary Codex session. Delta 2 started from the retained `tajwal_qa_cemo_202607_snap_world` state. The requested JPMC scripts were adapted; source inputs were read from CEMO REF. No REF-owned `reference/`, `punches/`, `calc/`, comparator or `qa/coverage/tools/` files were edited.

### Stack and database

- Main DB: `tajwal_qa_cemo_202607`; API 3590, app 4763. Before the UI segment, authenticated API identity read-back was `current_database()=tajwal_qa_cemo_202607` in [`data/stage2-live-api-database-tajwal_qa_cemo_202607.json`](data/stage2-live-api-database-tajwal_qa_cemo_202607.json).
- Input state: `_snap_world`. Checkpoints created after import, approval, and compute: `tajwal_qa_cemo_202607_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, with manifests/readbacks in [`snapshots/`](snapshots/).
- Stack commands, via `rtk proxy bash` and held Bash startup session:
  - `bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/start-stack.sh tajwal_qa_cemo_202607`
  - `bash qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/scripts/stop-stack.sh tajwal_qa_cemo_202607`
- The computed snapshot helper stopped the stack; the final stop helper was run after report generation. API/app PIDs were only stopped by the worktree ownership guard. No delta-2 smoke clone was created.
- Retained DBs: `tajwal_qa_cemo_202607`, `tajwal_qa_cemo_202607_snap_p0`, `tajwal_qa_cemo_202607_snap_world`, `tajwal_qa_cemo_202607_snap_imported`, `tajwal_qa_cemo_202607_snap_sheets_approved`, `tajwal_qa_cemo_202607_snap_computed`. Created and dropped by exact name in earlier stages: `tajwal_qa_cemo_202607_snap_smoke_actions`, `tajwal_qa_cemo_202607_snap_smoke_e4_manual`. Delta 2 created no other DB.

### Import, queues and decisions

- U-140 imported the 2-person C07/C02 file first: 158 events. The inspected T-7 item text says `إسناد العقد ينشئ الحضور` and asks the reviewer to choose one contract for the day. `إسناد وإنشاء الحضور` returned HTTP 201 but selected P for the whole day, placing both 08:00–16:00 and 16:00–00:00 on P at 2.25 JOD/h. The evening segment should be S at 1.25; the route produced one record of 16 h, out of roster and 0 payable. This was not a refusal; no alternate split path was named.
- U-140 then imported the full 650-event file through T-5: 492 new events, no quarantines; 650 unique events / 325 pairs total. The C07 full-month readback is 62 segments: 53 correct, 1 misattributed and 8 unattributed.
- The initial 103 queue items were read individually. U-121/U-112 authorized all 53 exact positive OT excesses (420 h). Through the named T-7 contract route, six attribution items whose workbook had one positive contract were assigned: C03:S four Fridays and C06:S two Fridays. Ten multi-contract person-days remain open. U-121 accepted 12/34 source-backed Friday contract rows (112/288 h); 22 rows (176 h) remain blocked. U-112 acknowledged C12's single monthly mismatch with cause “C12 single contract (input)”. Twelve July roster mismatch counters remain stale per G-23; one C02 mismatch is source/input; 19 September items are setup artifacts; C06 Jul 1's 18 h cross-contract total remains an input queue item. No bulk acknowledgements.
- Per-item decisions are in [`data/stage2-queue-dispositions.csv`](data/stage2-queue-dispositions.csv); per-contract Friday rows are in [`data/stage2-rest-day-dispositions.csv`](data/stage2-rest-day-dispositions.csv).

### Sheets and payroll

- U-121 prepared 31 July sheets through T-2: 26 readiness PASS, five Friday sheets BLOCKED by unresolved attribution/rest-day readiness. U-121 submitted, then U-112, U-133 and `qa-cemo-clientrep` each approved the 26 eligible sheets. Five remain open. Readbacks: [`data/stage2-cemo-daily-sheet-preparation.json`](data/stage2-cemo-daily-sheet-preparation.json), [`data/stage2-cemo-sheet-approvals.json`](data/stage2-cemo-sheet-approvals.json).
- U-104's P-2 preflight for the one site/department cell showed no blockers. P-2 was called exactly once for July audit. Run `01M4TANHWEW5EMA43STGGD6B6Y`, sequence 1, completed; 19 contract slips for 14 people, zero halts; no close or payment. One C06 primary slip nevertheless persisted at net −34.50 with no halt, contrary to the P-2 preflight policy text; tracked as proposed G-58.
- One payslip is emitted per contract. SS is once per person and all SS/advance lines in this run landed on the primary contract slip. Five SS assessments used registered wage 290 and carried `pot_below_actual` warnings (G-48 not reproduced). P-2 sequence 1 posted the first five due instalments; G-49 recompute was not exercised under the one-run limit.
- Readbacks and results: [`system/payslips.json`](system/payslips.json), [`system/attendance.json`](system/attendance.json), [`compare/comparison-attempt1.md`](compare/comparison-attempt1.md), [`findings-attempt1.md`](findings-attempt1.md).

### Shared actions, evidence and metrics

Delta 2 added no shared action. Reused `t7.assignAttributionCandidate` and existing import, queue, sheet, P-2 and read-back actions. Changes carried from delta 1: `tools/e2e/actions/t7.ts`, `tools/e2e/actions/smoke.ts`, new `tools/e2e/actions/smoke-t7-attribution-assignment.ts`, and `tools/e2e/ACTIONS.md`. `pnpm -C tools/e2e actions:smoke -- --only t7-attribution-assignment` passed 1/1; evidence: [`data/stage2-action-smoke-t7-attribution-assignment.json`](data/stage2-action-smoke-t7-attribution-assignment.json). No app test ID or shared comparator was changed.

Lane metrics ran with `--prefix stage2 --cases 15`: 262 completed shell-command events, 28 nonzero command events, 6 script reruns, 18 script-creation events, 5 post-creation script edits, 21 screenshots, 31 data files, 0 traces. The lane events were readable; `result.json` was unavailable, so model and wall time are unavailable. Full metrics: [`data/stage2-lane-metrics.json`](data/stage2-lane-metrics.json).
