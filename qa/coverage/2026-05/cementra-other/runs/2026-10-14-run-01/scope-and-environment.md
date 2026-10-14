# Cementra Other May 2026 — stages 0–3 scope and environment

Date: 2026-10-14 (Asia/Amman)  
Branch: `qa/coverage-2026-05-cementra-other`  
Revision: `c2d9b5dfb4e12b7822cfffd49bd212b53d0599a4`  
Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05o`

## Stage 0 scope

Installed dependencies, created an isolated p0 database from `template0`, applied migrations, ran `seedThrough('p0')`, verified the primary and disposable-clone API database identities, exercised one existing shared action on a clone, retained the p0 snapshot, dropped the disposable clone, and stopped the stack. No client workbook/reference work, business data, QA account seeding, punches, payroll, or product code changes were performed.

## Stack

- Working database: `tajwal_qa_cemo05_202605`, created from `template0`; migration head `1282`; p0 seed only. The p0 readback confirms an empty client/person estate and no data scopes: [`data/stage0-p0-readback-tajwal_qa_cemo05_202605.json`](data/stage0-p0-readback-tajwal_qa_cemo05_202605.json).
- API: port `3610`; app: port `4783`. Both were free before start. The API log reported `tajwal api listening on http://localhost:3610/api`; the app proxy health check passed with upstream `3610`. Both ports were clear after shutdown.
- The port scan also found existing listeners on `3002`, `3003`, `5173`, and `5273`; they were left untouched. No reserved port was used.
- `qa-env.sh` was sourced only inside Bash. It remaps every PostgreSQL URL from the copied root `.env` to the allowlisted database and sets `QA_EXPECTED_DB`, `TAJWAL_E2E_EXPECTED_DB`, `PORT`, and the E2E ports. Credentials are not recorded.
- Before any browser action, the API-pool query and authenticated live API check both returned `current_database() = tajwal_qa_cemo05_202605`; the live check found three API sessions on that database. Evidence: [`data/stage0-api-pool-database-tajwal_qa_cemo05_202605.json`](data/stage0-api-pool-database-tajwal_qa_cemo05_202605.json) and [`data/stage0-live-api-database-tajwal_qa_cemo05_202605.json`](data/stage0-live-api-database-tajwal_qa_cemo05_202605.json).
- The contracts, seed-data, API, and app builds passed. `pnpm install --prefer-offline` completed. E2E typecheck passed after the required contracts build; the log is [`logs/stage0-typecheck.log`](logs/stage0-typecheck.log). A preliminary pre-build typecheck could not resolve `@tajwal/contracts`; it was rerun after bootstrap and passed without source changes.

## Snapshot and shared-action smoke

- Stopped the primary stack before cloning `tajwal_qa_cemo05_202605_snap_p0`. Snapshot metadata and p0 readback passed at migration head `1282`: [`snapshots/tajwal_qa_cemo05_202605_snap_p0.json`](snapshots/tajwal_qa_cemo05_202605_snap_p0.json) and [`snapshots/tajwal_qa_cemo05_202605_snap_p0.readback.json`](snapshots/tajwal_qa_cemo05_202605_snap_p0.readback.json).
- Created disposable `tajwal_qa_cemo05_202605_snap_smoke_actions` from `_snap_p0`. For the smoke, `QA_EXPECTED_DB` and the API/E2E guard were set to that clone, and both API identity checks returned `current_database() = tajwal_qa_cemo05_202605_snap_smoke_actions` before the browser action: [`data/stage0-api-pool-database-tajwal_qa_cemo05_202605_snap_smoke_actions.json`](data/stage0-api-pool-database-tajwal_qa_cemo05_202605_snap_smoke_actions.json) and [`data/stage0-smoke-live-api-database-tajwal_qa_cemo05_202605_snap_smoke_actions.json`](data/stage0-smoke-live-api-database-tajwal_qa_cemo05_202605_snap_smoke_actions.json).
- Command: `pnpm -C tools/e2e actions:smoke -- --only t10`. Result: `PASS t10`, `SUMMARY 1/1 PASS`. This exercised the existing `t10.inspectUnprovisionedCapture` read action as U-140. Evidence: [`logs/stage0-action-smoke-t10.log`](logs/stage0-action-smoke-t10.log), [`journey-log.md`](journey-log.md), and [`screenshots/codes-t10-unprovisioned-site-gate.png`](screenshots/codes-t10-unprovisioned-site-gate.png). No action or test ID was added or changed; no full smoke sweep was run.

## Database inventory and shutdown

The before/after inventory files list database names observed on the local PostgreSQL server. Before creation, none of the three exact CEMO05 names below existed. Final inventory confirms only the primary DB and p0 snapshot remain from this stage; pre-existing databases, including other Cementra QA databases, were not changed.

| Exact database name | Operation | Final state |
|---|---|---|
| `tajwal_qa_cemo05_202605` | Created from `template0`, migrated and seeded through p0 | Retained |
| `tajwal_qa_cemo05_202605_snap_p0` | Snapshot of the p0 database | Retained |
| `tajwal_qa_cemo05_202605_snap_smoke_actions` | Disposable clone of `_snap_p0` for the `t10` smoke | Dropped after smoke |

Inventory evidence: [`sql/stage0-database-inventory-before.txt`](sql/stage0-database-inventory-before.txt) and [`sql/stage0-database-inventory-after.txt`](sql/stage0-database-inventory-after.txt). The disposable clone was stopped and dropped by exact name through its ownership-aware helper. No other database was created, seeded, or dropped.

Lifecycle commands (run with Bash):

```bash
rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/bootstrap-stack.sh
rtk proxy bash -c 'set -euo pipefail; bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_cemo05_202605; exec bash'
rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/snapshot-p0.sh
rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/clone-smoke-db.sh
rtk proxy bash -c 'set -euo pipefail; bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_cemo05_202605_snap_smoke_actions; exec bash'
rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/drop-smoke-db.sh
```

`snapshot-p0.sh` stopped the primary stack; `drop-smoke-db.sh` stopped the clone stack and dropped only its recorded disposable clone. No commit or Git ref operation was made.

## Files written

- Adapted stage-0 stack, DB-guard, snapshot, readback, and verification scripts under [`scripts/`](scripts/).
- P0/API identity readbacks under [`data/`](data/), DB inventory and query evidence under [`sql/`](sql/), and snapshot metadata/readbacks under [`snapshots/`](snapshots/).
- Typecheck and action-smoke logs under [`logs/`](logs/), plus the shared action journey and screenshot.
- This stage record: `scope-and-environment.md`.

Stage 0 made no shared-action or app test-ID changes. No full action-smoke sweep or unrelated app/API test suite was run.

## Stage 1 — Cementra Other May world (delta 1; stop at `_snap_world`)

### Scope, roles, and conventions

- Starting point: `tajwal_qa_cemo05_202605_snap_p0`, from the Stage 0 database. Working DB: `tajwal_qa_cemo05_202605`; API `3610`; app `4783`; branch revision `c2d9b5dfb4e12b7822cfffd49bd212b53d0599a4`. Ports were checked before start and were clear after shutdown. Stage 1 stack use was only on these ports.
- U-152 (admin) reused the p0 client `شركة سمنترا (Cementra)` or created it only if absent, then set up site `سمنترا — الأقسام الأخرى`, department `الراجحي-اقسام`, and the needed job titles. The site-input convention is `SITE-INPUT`. This is payroll-only: zero work-package contracts and zero billed contracts; no A-4 or B-1 setup.
- G-29 scoped QA accounts were seeded on the working DB with `pnpm -C api db:seed:qa <absolute-path>/qa-org.json`: `QA-CEMO05-HR` (HR/legal entity), `QA-CEMO05-PAYROLL` (payroll/legal entity), `QA-CEMO05-SUPERVISOR` (site supervisor/legal entity + department), `QA-CEMO05-CLIENT` (external client rep/client), and `QA-CEMO05-DEPARTMENT-HEAD` (department head/department). Owning-role actions used these logins. G-29 does not provide the project-manager actions needed for A-14, A-15, rule activation, or R-1/R-2; U-152 gave U-140 the exact legal-entity, site, and department scopes through A-13. U-140 remained the project-manager actor; no super-admin action was used.
- Ten people (O01–O10) were drafted in E-7 by `QA-CEMO05-SUPERVISOR` and approved by `QA-CEMO05-HR`; scoped HR created their twelve contracts. All are `يوميات`; P contracts use the per-row SALARY C rate as JOD/hour and `CEMO-P`; S contracts use `CEMO-S`. O02 has P row 29 `الشافطه` 1.125 and S row 30 `التشدير` 1.125. O04 has P row 32 `صيانه الاليات غسيل تشحيم` 1.25 and S row 33 `صيانه الاليات غسيل بناشر` 2.25. Every contract starts `2026-05-01`, has no end date, and preserves the trimmed title; raw titles (including trailing spaces) are in the world readback. The API create path is E-3’s `POST /api/persons/:id/contracts`: the reusable E-3 action adds `device_work_code` to that create request as scoped HR. No contract was amended, avoiding dated successors and the G-58/G-60 split effects. An O01 contract was read back in E-3’s UI and matched the normal contract presentation. This is the labelled `WORKAROUND WC-API` / G-62; the UI has no work-code field, so it was not re-investigated.
- Approval chain was created by U-140 through A-14 before any daily sheet existed: site supervisor/preparer → department head → HR → external client representative. `dailySheetsAtReadback=0`; no super-admin station.

### Payroll rules, calendar, shifts, and patterns

- `QA-CEMO05-PAYROLL` configured the rules through A-10 on a Cementra site profile, not by editing the p0 baseline rules; A-11 attached profile `Cementra Other — May 2026` to the site. A-12 completeness returned 0 errors and 0 warnings; the A-9 dry run completed; activation preview allowed `2026-05-01`; U-140 activated the site-targeted configuration. The active database snapshot is recorded as `kind=system`, version 2, effective `2026-05-01`, because that is how the current A-11/A-9 flow materializes the scoped profile. The original p0 system-rule digest is unchanged (`38f2169cd36e3cf6527e922535c9fbc7` before and after), and the new overrides resolve at scope level 3 for this site.
- Resolved `يوميات` pay is `personal_hourly × worked hours`, with `days_param=31` and `day_divisor=8`; OT is `same_rate ×1.0000`; rest-day multiplier is disabled at 1.0000; rest proration is disabled (`weighting=none`, nominal day 8); PH multiplier is disabled; holiday allowance is disabled (`source=none`). The effective parameters were read back for both O04 contracts and O01. Their own contract rates were 1.25, 2.25, and 1.125 JOD/hour respectively. Existing G-54 is not implicated: hourly OT and rest multipliers are expressible at 1.0000, and KK has no rest-day work.
- **System limitations recorded:** A-10 exposes allowance proration as `worked_days ÷ pattern_days` (rounding 2, cap 100%); it offers no positive-basic-days numerator or fixed-31 denominator field. This matches the allowance-proration rule family exercised as K-048 in the July run; we used the closest supported setting and labelled it, and the full KK May pattern resolves `pattern_days=31`. The A-9 dry-run report completed but did not price this daily-wage cohort: `pay_model.daily_wage ... reads the contract rate — the cohort form cannot price it; compare payroll runs (GET /payroll/runs/{a}/diff/{b})`. Its summary reported `effective_from=2026-10-14`, `period_before_effective=true`, and all 12 subjects skipped for that reason. The separate activation preview accepted `2026-05-01`, and activation succeeded. No other unsupported CEMO05 rule input was found.
- p0 holiday readback had zero 2026 calendars, so no May holiday dates were present there; the site-side readback also had zero entity calendars and zero client holiday recognitions. No client calendar, recognition, or PH day kind was created. All 62 persisted May KK pattern rows (31 per pattern) are `work`; zero are PH-marked, including 1 May and 25–30 May. The system therefore does not classify those days as public holidays for this site; G-64 was not observed.
- U-140 created shifts `kk-day-8h` 08:00–16:00 and `kk-eve-8h` 16:00–00:00 (crosses midnight), both 8 hours with no break; U-140 also created the KK cycles and generated the May patterns. The KK cycle/pattern is 31 work days × 8 hours, no rest days. `QA-CEMO05-SUPERVISOR` made R-5 assignments from `2026-05-01`, with no end date, mapping all P contracts to the day shift and all S contracts to the evening shift. The generated pattern cache currently ends `2028-10-31`; assignments remain open-ended.

### Employment dates, SS, tax, advances, and allowances

- Every contract starts `2026-05-01`, no end dates. The client-input convention `EMPLOYMENT-DATES` is explicit: O03/O07/O08 short attendance is not used to invent contract end dates. E-2 set O02/O04/O06 hire date to `2026-01-01` with the exact placeholder reason `QA placeholder — hire date is a client input (Cementra Other May 2026 coverage)` before E-9. Other people retain the setup date `2026-05-01`.
- U-152 set P-8 wage bounds before P-2: effective `2026-01-01`, floor blank, ceiling JOD 3,733, employee 7.5%, employer 14.25%, unconfirmed. `QA-CEMO05-HR` set hire dates and E-2 SS enrolment. Under `CONVENTION SS-LIST`, only O02/O04/O06 were enrolled at registered wage JOD 290 once per person; O01/O05/O09/O10 and all others were not enrolled.
- Jordan-2026 income-tax brackets were seeded as the labelled `WORKAROUND` / DD-5, unconfirmed: annual bands 0–5,000 at 5%; 5,000–10,000 at 10%; 10,000–15,000 at 15%; 15,000–20,000 at 20%; 20,000–1,000,000 at 25%; and above 1,000,000 at 30%. The annual exemption is JOD 9,000 for each bracket entry. The readback is marked `confirmed=false`.
- `QA-CEMO05-HR` entered and posted five E-9 person-level `CONVENTION ADV` plans after the hire-date changes; `QA-CEMO05-PAYROLL` supplied control totals and reconciled the batch. Plans: O02 current 100 (BL29 50 + BL30 50) and old 425 (BM29 100 + BQ29 325); O04 current 100 and old 425 (BM32 100 + BQ32 325); O06 current 100. Each old 425 plan schedules 100 for May–August and 25 for September. Readback total principal is 1,150 JOD and expected May recovery is 500 JOD.
- `QA-CEMO05-HR` entered E-3 general allowance D per contract: O02 P 25, O02 S 25, O03 25, O04 P 25, O04 S 25, O06 50, O08 25, O09 25; O01/O05/O07/O10 have none. There is no personal allowance, bonus, فروقات, deduction, sick leave, or annual leave input; those cells are blank or zero. The world JSON preserves each contract’s exact money-column values, source cells, and formulas (C, D, BA, BB, BC, BE, BF, BG, BH, BI, BK, BL, BM, BN, BQ).

### Device, badges, and pre-import boundary

- U-140 created one site device, `CEMO05-OTHER-SYNTH-01`. Scoped HR manually mapped one synthetic badge per person from the REF manifest: `CEMO-OTHER-O01` through `CEMO-OTHER-O10`, effective `2026-05-01`.
- `system/world.json` was read back from the immutable snapshot after verifying `current_database()` through the API connection. It contains 10 people, 12 contracts, patterns and assignments, site holidays, active/resolved rules, SS, advance schedules, tax brackets, chain, scoped accounts, device/badges, and per-contract money inputs. Pre-import state is `dailySheetCount=0`, `devicePunchEventCount=0`, `importPerformed=false`. No punch import was run.

### Snapshot, database inventory, and commands

- Created `tajwal_qa_cemo05_202605_snap_world` once from the stopped working database after verifying no listeners and no remaining working-database connections. The first snapshot readback attempt exposed a run-only verifier issue; after fixing it, the existing snapshot was started by exact name, API-verified as `current_database() = tajwal_qa_cemo05_202605_snap_world`, fully read back, and stopped. The stack cleanup confirmed ports 3610/4783 were clear. Snapshot metadata: [`snapshots/tajwal_qa_cemo05_202605_snap_world.json`](snapshots/tajwal_qa_cemo05_202605_snap_world.json); full state: [`system/world.json`](system/world.json).
- Final exact CEMO05 inventory: retained `tajwal_qa_cemo05_202605`, `tajwal_qa_cemo05_202605_snap_p0`, `tajwal_qa_cemo05_202605_snap_world`; disposable action-smoke DB `tajwal_qa_cemo05_202605_snap_smoke_actions` is absent/dropped. No other CEMO05 DB was used or left behind. Final inventory evidence: [`sql/stage1-database-inventory-after.txt`](sql/stage1-database-inventory-after.txt).
- Bash lifecycle commands: `rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_cemo05_202605`; `rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/stop-stack.sh tajwal_qa_cemo05_202605`; `rtk proxy bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/snapshot-world-cemo05.sh world`. The final retry used `start-stack-d1.sh tajwal_qa_cemo05_202605_snap_world`, `verify-live-api-db-d1.ts world`, `readback-world-cemo05.ts world`, then `stop-stack-d1.sh tajwal_qa_cemo05_202605_snap_world`. Stack is stopped.

### Actions, smoke, typecheck, metrics, and files

- Added reusable `e3.createContractWithDeviceWorkCode` to [tools/e2e/actions/e3.ts](/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05o/tools/e2e/actions/e3.ts), with a disposable-clone smoke `e3-device-work-code` that created/read back `CEMO05-SMOKE` through E-3’s own POST create path. Updated `tools/e2e/actions/smoke.ts` and [tools/e2e/ACTIONS.md](/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-cem05o/tools/e2e/ACTIONS.md). The smoke passed 1/1; evidence is [`data/e3-device-work-code-smoke.json`](data/e3-device-work-code-smoke.json).
- Changed shared A-9 rule-set row matching to wait for the list’s first visible row before exact matching; this fixed the observed load race and A-9 completeness/dry-run/preview/activation then passed. E2E typecheck passed (`pnpm -C tools/e2e typecheck`). No app test ID was needed.
- D1 SQL evidence keys and run-only messages use `cemo05`. Stage 0 files and labels were left untouched. Lane metrics were emitted by the requested command to [`data/stage1-lane-metrics.json`](data/stage1-lane-metrics.json).
- Stage 1 artifacts are in [`scripts/`](scripts/), [`data/`](data/), [`sql/`](sql/), [`screenshots/`](screenshots/), [`snapshots/`](snapshots/), and [`system/world.json`](system/world.json); the run log is [`journey-log.md`](journey-log.md). No import was performed and no commit/ref operation was made.

## Stage 2 — import, queues, sheets, one P-2, compare (delta 2, attempt 1; preserved)

### Stack and immutable checkpoints

- Started from `tajwal_qa_cemo05_202605_snap_world`; working DB `tajwal_qa_cemo05_202605`, migration head 1282; branch revision `c2d9b5dfb4e12b7822cfffd49bd212b53d0599a4`. API port 3610 and app port 4783 were checked free before start. The live API returned `current_database() = tajwal_qa_cemo05_202605` before import and immediately before P-2. The stack is stopped and ports 3610/4783 are clear.
- Start: `rtk proxy bash -lc 'bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_cemo05_202605'`. Stop/snapshot: `rtk proxy bash -lc 'bash qa/coverage/2026-05/cementra-other/runs/2026-10-14-run-01/scripts/snapshot-stage2-cemo05.sh computed'`. Environment and guards were run through Bash only.
- `_snap_imported` records the completed full import and queue state. T-2 created 31 sheets, but none advanced beyond open because all were blocked by unauthorized OT; zero approval instances completed. Therefore `_snap_sheets_approved` was not created. The one audit P-2 then completed; the stopped working DB was snapshotted as `_snap_computed`. Read-backs: [`_snap_imported`](snapshots/tajwal_qa_cemo05_202605_snap_imported.readback.json), [`_snap_computed`](snapshots/tajwal_qa_cemo05_202605_snap_computed.readback.json).
- P-2 ran once for May 2026 on `سمنترا — الأقسام الأخرى / الراجحي-اقسام`, as scoped payroll, audit mode. It completed with 12 contract slips and no halts. No close, payment, or recompute was performed. The UI preflight was start-enabled with no blockers while 31 sheets remained open; recorded as an observation, no new G-id.

### Import, T-7 queue, A-17, and T-2

- The two-person O02/O04 file covered 4 contracts and read back 208 events, 104 pairs, 104 segments. Every segment was attributed at step 1 by `work_code`. O02's May 30 S 16:00–May 31 08:00 segment is assigned to O02 S with `entry_date=2026-05-30`; it meets O02 P at 31 May 08:00. O04 P-end/S-start meet at 16:00. No segment was held or assigned to the wrong contract. [`2-person JSON`](data/stage2-cemo05-import-2p.json), [`segment SQL`](sql/1791970246488-stage2-cemo05-t5-two-person-segment-readback.txt).
- Full import through T-5 passed: 478 unique events, 270 newly inserted, zero quarantined, 239 active pairs. [`full-import JSON`](data/stage2-cemo05-import-full.json), [`SQL`](sql/1791970254629-stage2-cemo05-t5-full-import-readback.txt).
- One queue checkpoint counted 73 detail items: 51 unauthorized OT rows /402 h and 22 roster mismatches (10 May source/roster comparisons plus 12 September open-ended-contract warnings). No rest-day/PH-date acceptance, conflict, overlap, or ambiguous-attribution item was present. Every detail row is listed once in [`queue dispositions`](data/stage2-cemo05-queue-dispositions.csv), with the aggregate SQL evidence in [`T-7 read-back`](sql/1791970264088-stage2-cemo05-t7-open-queue-readback.txt).
- The same overview showed `over_16h_person_day.open_count=1`, while its UI list had zero rows and the 73-item aggregate read-back had no corresponding detail. It is an uncertain overview-only observation, not a guessed queue item.
- Exact 51-row A-17 authorization as `QA-CEMO05-DEPARTMENT-HEAD` was blocked before submit because `QA-CEMO05-SUPERVISOR` was absent from requester options. No POST or authorization row exists; no A-13 scope was added. This is the proposed G-75 candidate in [`findings-attempt1.md`](findings-attempt1.md). The shared `a17-department-period` smoke passed 1/1 on disposable `_snap_smoke_actions` cloned from `_snap_world`; that clone was dropped by exact name.
- T-2 materialized 31 May sheets. All stayed open, blocked by `unauthorised_overtime`; UI outcomes: 0 passed, 31 blocked, 0 action failures. No approval-chain decision was submitted because the prerequisite was not met. [`sheet preparation`](data/stage2-cemo05-daily-sheet-preparation.json), [`SQL`](sql/1791971370568-stage2-cemo05-t2-sheet-preparation-readback.txt).

### P-2 and comparison

- Read P-2 readiness once: tax brackets 6, P-8 SS wage bound present, hire dates and advance schedules present; the UI start button was enabled with no blockers. P-2 was then called exactly once. Audit run `01M4WX90JE4SK3DJ41QWXZMHZJ` completed; 12 slips, no halt. [`preflight`](data/stage2-cemo05-p2-preflight.json), [`run`](data/stage2-cemo05-p2-run.json), [`SQL`](sql/1791971591902-stage2-cemo05-p2-one-run-readback.txt).
- Slip granularity is 12 contract slips for 10 people. Attendance totals 2,314 h: 1,912 basic, 402 OT, zero rest/PH. `compare_hours.py` matched all person-day and contract-day classes to workbook and written rule. Payslip comparisons: person/category 122/150 match, 28 differ; contract/category 145/180 match, 35 differ. Classification rows are in [`money-line-classifications.csv`](data/stage2-cemo05-money-line-classifications.csv); narrative and top differences are in [`comparison`](compare-attempt1/comparison.md).
- Person-level SS and ADV readback: O02/O04/O06 each have pot 290 JOD and employee SS 21.75 once on primary P; G-48 was not reproduced. Five May recovery entries total 500 JOD: O02 200, O04 200, O06 100, all posted to primary P under ADV. O02 P is negative but the summed person net is positive; INV-12 is satisfied. G-49 was not retested because the run was not recomputed. O04 P's 8.40 JOD tax is from the labelled G-28 workaround.
- `bank_net` was excluded from the comparator because no close/payment occurred. No payout amount is asserted.

### Rule, calendar, actions, and verdict notes

- The A-9 dry-run screen offered a period choice; May 2026 was selected. It still reported `effective_from=2026-10-14`, `period_before_effective=true`, and skipped all 12 subjects. Its existing G-63 limitation is that it cannot price `pay_model.daily_wage` from contract rates. Activation preview separately accepted 1 May. No separate effective-date override was offered; this is recorded under G-63, with no new gap.
- G-64 was not observed: p0 had no May 2026 national calendar; site/client application and PH pattern rows were also zero. No holiday was created or recognized for this site. Daily-wage holiday dates remained ordinary KK attendance.
- Stage 2 changed shared `a17.ts` to wait for the exact requester option in the existing person-day and department-period actions. The existing `a17-department-period` smoke passed 1/1. Stage 1 shared changes remain: E-3 `createContractWithDeviceWorkCode` plus smoke passed 1/1; A-9 first-visible-row wait; `ACTIONS.md` and smoke registry updated. No app test ID was needed.
- Attempt 1 verdict matrix: 24 K-ids recounted as 9 COV, 3 PART, 0 GAP, 12 N-E in [`coverage-matrix-attempt1.csv`](coverage-matrix-attempt1.csv) and [`REPORT-attempt1.md`](REPORT-attempt1.md). It is retained as evidence; attempt 2 below is the final verdict basis. No `COVERAGE.md`, `GAPS.md`, or `CASE-CATALOGUE.md` edit.

### Database inventory and deliverables

- Final exact CEMO05 inventory after `_snap_computed`: `tajwal_qa_cemo05_202605`, `_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_computed`. `_snap_smoke_actions` was created from `_snap_world` for the A-17 smoke and dropped by exact name. `_snap_sheets_approved` was not created. The complete inventory is [`stage2-database-inventory-after-computed.txt`](sql/stage2-database-inventory-after-computed.txt). Across this lane, the durable names created are the primary DB and four snapshots listed above; the disposable smoke clone was removed. No other database was readied, seeded, or dropped.
- Run deliverables: [`REPORT-attempt1.md`](REPORT-attempt1.md), [`findings-attempt1.md`](findings-attempt1.md), [`coverage-matrix-attempt1.csv`](coverage-matrix-attempt1.csv), [`needs-register-attempt1.md`](needs-register-attempt1.md), [`journey-log.md`](journey-log.md), [`system/attendance.json`](system/attendance.json), [`system/payslips.json`](system/payslips.json), [`compare-attempt1/comparison.md`](compare-attempt1/comparison.md). Lane metrics output is [`stage2-lane-metrics.json`](data/stage2-lane-metrics.json).

## Stage 3 — delta 3 attempt 2: authorization, approvals, one P-2

### Restore and verified stack

- `restore-imported-attempt2.sh` verified that `_snap_imported` contained 10 people, 12 contracts, 478 device events, 239 active pairs, zero sheets, and zero payroll runs. It dropped/recreated only `tajwal_qa_cemo05_202605` from that exact source snapshot. `_snap_imported` and the earlier `_snap_computed` remained intact. [`source read-back`](data/stage3-source-imported-snapshot.json), [`restored DB`](data/stage3-restored-imported-database.json), [`inventory`](sql/stage3-database-inventory-after-restore.txt).
- Ports 3610/4783 were clear before startup. The stack was held by an owned persistent `rtk proxy bash -lc` session running `bash scripts/start-stack.sh tajwal_qa_cemo05_202605`; API log confirmed 3610 and app log confirmed 4783. `verify-live-api-db-stage3.ts` returned `current_database() = tajwal_qa_cemo05_202605` before browser actions. The snapshot helper stopped the API/app via `bash scripts/stop-stack.sh tajwal_qa_cemo05_202605`; ports are now clear.
- Stage-3 shell scripts source QA environment only inside Bash and guard exact CEMO05 database names. Readback compares use immutable `_snap_computed_r2`; no application or API/contracts source was changed in this stage.

### OT authorization and T-7

- `QA-CEMO05-SUPERVISOR` submitted exactly 51 workbook-derived contract-day items /402 h; U-140 (`project_manager`, entity-scoped) authorized them using the registered OT-AUTH reason. The first helper execution completed all 51 API writes and then hit a run-script `ReferenceError` in its final summary. An idempotent retry created no duplicates and read back 51 matching rows, each with an authorization record/document. [`authorization JSON`](data/stage3-cemo05-overtime-authorizations.json), [`SQL`](sql/1791973842208-stage3-cemo05-a17-final-ot-auth-readback.txt).
- One T-7 read showed 51/51 overtime items closed with `authorisation_attached`, 22 open period-level `roster_mismatch` items, and no rest-day, PH-date, segment conflict, overlap, or ambiguous-attribution rows. The 10 May roster items reflect K-009 blank/short hours and/or K-006 OT; 12 September rows are post-May noise for open-ended contracts (lesson 24). No queue item was acknowledged. The `over_16h_person_day` overview count 1 vs UI list 0 / SQL 0 remains uncertain. The aggregate open total is 0 while UI and DB lists contain 22 roster items; also uncertain with no second read. [`queue read`](data/stage3-cemo05-queue-read.json), [`dispositions`](data/stage3-cemo05-queue-dispositions.csv), [`SQL`](sql/1791973917489-stage3-cemo05-t7-open-queue-readback.txt).

### Sheets and P-2

- T-2 recreated 31 May daily sheets from the imported checkpoint. All 31 completed the scoped supervisor → department head → HR → client chain; 124 station actions; zero blocked or failed approvals. Snapshot [`_snap_sheets_approved`](snapshots/tajwal_qa_cemo05_202605_snap_sheets_approved.json) reads 31 sheets, 31 completed approvals, zero runs, zero slips.
- P-2 readiness was read once by `QA-CEMO05-PAYROLL`: 31 approvals, 239 attendance rows, six tax brackets, one P-8 bound (ceiling 3,733; employee 7.5%, employer 14.25%), hire dates set for O02/O04/O06, five advance plans, and five May installments totaling 500 JOD. May / single department was selected; start was enabled with no blocker. [`preflight`](data/stage3-cemo05-p2-preflight.json).
- One audit P-2 call completed run `01M4WZYMBSJDMMQT4Z0AK7PC5Z` (sequence 1), 12 contract slips, no halted slips/people. No close or payment action was taken. Snapshot [`_snap_computed_r2`](snapshots/tajwal_qa_cemo05_202605_snap_computed_r2.json) reads 31 sheets, 31 completed approvals, one May run, 12 slips.
- Approval gate rule: PRD §1940 / PD-656 permits calculations and audit/post-audit runs before chain completion; full-chain completion gates department close, payment-run start, and freeze. Attempt 1's audit P-2 with 31 open sheets and no readiness blocker was designed behavior, not a product defect.

### Readbacks, classification, and final inventory

- Attempt-2 payslips are one per contract (12 /10 people); attendance is 2,314 h =1,912 basic +402 OT, zero rest/PH. Person SS and advances were read back, and the comparison includes both workbook and written-rule oracle columns. [`payslips`](system/payslips-r2.json), [`attendance`](system/attendance-r2.json), [`comparison`](compare/comparison.md).
- Money differences: 25 person/category rows and 32 contract/category rows. The row-wise classifications have 57 entries; causes and top differences are summarized in `REPORT.md` and [`money classification CSV`](data/stage3-cemo05-money-line-classifications.csv). Hours comparison has zero differing cells.
- Current exact CEMO05 inventory: `tajwal_qa_cemo05_202605`, `_snap_p0`, `_snap_world`, `_snap_imported`, `_snap_computed`, `_snap_sheets_approved`, `_snap_computed_r2`. Attempt 2 dropped/recreated only the working database; no disposable clone was created in stage 3. The earlier `_snap_smoke_actions` clone was dropped by exact name after its smoke. [`final database inventory`](sql/stage3-database-inventory-final.txt).
- The lane ended with the stack stopped and ports 3610/4783 clear ([`listener check`](sql/stage3-listeners-final.txt)). Final artifacts are in `data/`, `system/`, `compare/`, and `snapshots/`; stage-3 lane metrics are [`stage3-lane-metrics.json`](data/stage3-lane-metrics.json).
