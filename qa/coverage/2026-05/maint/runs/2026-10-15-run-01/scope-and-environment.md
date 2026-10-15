# MAINT05 UI — stage 0 scope and environment

## Stack

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-maint05`
- Branch/revision: `qa/coverage-2026-05-maint` at `80dcb3a643bfd14dd6e195a3518398130736c587`
- Working database: `tajwal_qa_maint05_202605`, created from `template0`, migrated through `1282`, then seeded through `p0` only.
- P0 snapshot: `tajwal_qa_maint05_202605_snap_p0`, cloned from the working database at migration `1282`.
- API/app ports: `3640` / `4813`. The initial listener inventory showed both free; both are clear after shutdown.
- The API-only login and live `pg_stat_activity` readback proved `current_database()` was the working database before snapshotting and the disposable smoke clone before browser smoke.
- `pnpm install --prefer-offline` completed before stack build/setup.

The proxied shell reaped detached services when its command exited. Start the stack in a held Bash session for the duration of the work, then use the stop script:

```bash
rtk proxy bash -c 'bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/start-stack.sh tajwal_qa_maint05_202605 && exec sleep 3600'
rtk proxy bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/stop-stack.sh tajwal_qa_maint05_202605
```

The smoke stack used the same start command with `tajwal_qa_maint05_202605_snap_smoke_actions`; `drop-smoke-db.sh` stopped it before dropping the disposable database. `snapshot-p0.sh` stopped the working stack before taking the p0 snapshot. Final listener check: no process listening on `3640` or `4813`.

## Build and checks

- Bootstrap command: `rtk proxy bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/bootstrap-stack.sh`.
- The initial bootstrap completed package builds, migrations, and `seedThrough('p0')`. Its first readback attempt exposed a stale harness reference to `reason_code.code`, removed in migration `1210`. The readback helper was corrected to sort by `reason_code.name_ar, id`; the guarded official readback then passed at migration `1282`. No product/API/contracts code was changed.
- The first live API probe after a normal start command could not connect because the proxied shell reaped the detached services. Classified as a harness/process-lifecycle issue; the held-session start command above kept services alive, and both required API database identity checks passed before UI smoke.
- Typecheck: `rtk pnpm -C tools/e2e typecheck` — PASS (`tsc --noEmit -p tsconfig.json`).
- Shared-action smoke: `pnpm -C tools/e2e actions:smoke -- --only a1-successor` through `qa-run-guarded.sh`, on disposable clone `tajwal_qa_maint05_202605_snap_smoke_actions` — PASS, `1/1` (`a1-successor`, 3740 ms). No full smoke sweep was run.
- API runtime identity checks: U-152 API login plus live API pool database readback passed on the working database and the disposable clone. Evidence is in `data/` and `sql/`.

## P0 readback

The authoritative readback is [`system/p0-readback.json`](system/p0-readback.json). It records database identity, migration head, the requested rule/configuration rows, and row counts.

- Default legal entity: Tajwal (`TAJWAL`). There are no seeded clients or sites matching `OMCO`, `MHD`, `صيانة`, or `Attarat`; the p0 client and site tables are empty.
- Monthly attendance: one active generic system pay-model rule targets legal entity `TAJWAL`, with salary `600.0000` and `8` denominator hours per day. Four draft site-profile copies also exist. Active system rules include the monthly pay model and generic payroll/attendance policies; the full active monthly rule set is in the JSON. Shifts and daily pay-model rules are also active.
- May 2026 national holiday rows: none. Tax brackets and Social Security wage bounds: none. The active income-tax rule has an empty bracket list.
- Leave types: none. An active generic leave policy is configured: annual leave accrues per contract year at 14 days for years 1–5 and 21 days from year 6; sick leave pays 100% for days 1–14, then 100% for hospitalized or 50% by medical committee for days 15–28, with evidence required for the latter tiers. Balances cap usage and sick leave does not carry over.
- Active overtime authorization reasons: none. The active generic authorization rule is required at a zero-hour threshold.
- Advances (`سلف`): recovery detection after 2 periods, payroll close target day 5, negative-net policy `halt`; no active advance reasons or request windows, and no advance, installment, or recovery records.
- P0 contains no client/site/department estate, so no run-scoped QA persona cohort was provisioned at stage 0. The shared-action smoke used the seeded U-152 admin on the disposable p0 clone.

## Database lifecycle

Created by this run:

- `tajwal_qa_maint05_202605` — retained as the working p0 database.
- `tajwal_qa_maint05_202605_snap_p0` — retained as the immutable p0 snapshot.
- `tajwal_qa_maint05_202605_snap_smoke_actions` — created from the p0 snapshot for the single action smoke, then dropped after the smoke passed.

Final exact-name inventory contains the working database and p0 snapshot; the disposable action-smoke clone is absent. No other database was created or dropped.

## Run artifacts

- `scripts/`: adapted MAINT05 bootstrap, environment guard, start/stop, p0 readback, snapshot, disposable-clone lifecycle, app proxy, and live API database-check helpers.
- `system/p0-readback.json`: requested read-only p0 baseline.
- `data/`: live API database identity evidence for the working DB and disposable clone.
- `snapshots/`: p0 and smoke-clone metadata plus snapshot readback evidence.
- `sql/`: read-only query evidence, smoke contract/readback evidence, and initial listener inventory.
- `logs/`: package build, migration, p0 seed, API, and app logs.

## Delta 1 — Maint May world, before import

The delta starts from `tajwal_qa_maint05_202605_snap_p0` in the accepted stage-0 branch/worktree. The working database is `tajwal_qa_maint05_202605`; all browser actions used the scoped QA logins below. The API identity was rechecked through the live API before the stage-1 UI action and reported `current_database() = tajwal_qa_maint05_202605`. The API and app use ports `3640` and `4813`; the held Bash session keeps the detached stack alive between commands. The prohibited ports `3000/3002/3003/3100/3200/3600/3610/3620/3630/4773/4783/4793/4803/5173/5273` were not used; unrelated listeners on 3002, 3003, and 5273 were left untouched.

### Scope and owning roles

- U-152 created «شركة العطارات للتشغيل والصيانة (OMCO)» under the p0 default `TAJWAL` legal entity, then site «MHD صيانة — العطارات» and department «Maintenance». The raw department value `Maintenence ` was normalized by convention. The work is payroll-only: no work package, A-4 price list, or B-1 billing evidence.
- G-29 scoped accounts were created and used for owning-role work: `QA-MAINT05-HR`, `QA-MAINT05-PAYROLL`, `QA-MAINT05-SUPERVISOR`, `QA-MAINT05-CLIENT`, and `QA-MAINT05-DEPARTMENT-HEAD`. U-140 has entity, site, and department scopes plus the project-manager role for the next-stage OT authorization.
- U-152 created the job titles; the 42 people and 42 contracts were entered through the scoped Supervisor → HR onboarding/approval flow and E-3. All contracts are primary monthly `شهري`, salary C, effective 2026-05-01 with no end date. N12, N31, and N41 use «فني صيانة» as ruled.

### Explicit conventions applied

- `SITE-INPUT`: client and site names above, no new legal entity.
- `EMPLOYMENT-DATES`: contract start 2026-05-01 and no end date for all 42 people.
- `CLOCKS-DAY`: one `maint-day-8h` shift, 08:00–16:00 with no break; the source MP day/night roster is not modelled.
- `HIRE-PLACEHOLDER`: everyone except N12 and N41 has a 2026-01-01 E-2 date with reason `QA placeholder — hire date is a client input (Maint May 2026 coverage)`; N12 and N41 remain 2026-05-01.
- `SS-BK`: 39 enrolees at registered wage BK ÷ 7.5%; N12, N39, and N41 are not enrolled. N31's 4,000 JOD wage was accepted. P-8 has the 2026 floor (null), ceiling 3,733 JOD, employee rate 7.5%, employer rate 14.25%; values remain unconfirmed customer data.
- `TAX-JO2026`: six Jordan-2026 brackets are recorded as a labelled G-28 workaround, not as customer-confirmed tax data.
- `N16-BB`: N16's personal allowance is 100 JOD per the orchestrator correction. Zero general allowance D values were not entered because E-3 refuses zero amounts.
- `ADV-BL` / `ADV-OLD`: one May plan for each positive BL amount and one older BM plan for N10/N15/N21/N26/N29/N36. Principal equals the one known May installment because outstanding balances and later installments are unknown. N15's zero BL plan was refused by E-9 with HTTP 422 validation; classified environment/input because the supplied amount is zero and no plan persisted. Evidence is in `data/stage1-advances-zero-current-attempt.json`. Zero D allowances were not submitted because E-3 rejects zero amounts.
- `OT-REASON`: A-21 had no active reason at p0; U-152 added «تشغيل/صيانة طارئة» with note required.
- Client input supplies national public holidays only for May 25–30, 2026. May 1 remains an ordinary day; no site/client holiday-recognition row was created.
- `BC` bonus amounts are stored under E-3 `purpose` scope, the closest offered kind; the system has no dedicated bonus kind. All 13 entries total 800 JOD. The normal D/general and N16 BB/personal amounts are retained per contract in the world read-back.
- No P-7 manual amounts were entered; those belong after the first P-2. No import, daily sheet, or device punch event was created.

### Calendar, patterns, and payroll rules

- A-8 has one confirmed legal-entity calendar with exactly May 25–30; May 1 is absent. The six dates are Independence Day on May 25 and Eid al-Adha on May 26–30.
- Eighteen patterns R-1…R-18 were assigned from 2026-05-01 to all 42 aliases. Each pattern uses `maint-day-8h` on every work date. The one-person-per-pattern required-hours targets are R-1 136, R-2 168, R-3 168, R-4 176, R-5 160, R-6 168, R-7 160, R-8 160, R-9 168, R-10 168, R-11 176, R-12 168, R-13 168, R-14 168, R-15 176, R-16 184, R-17 184, and R-18 184. The consolidated read-back compares the full May work/rest/holiday dates and the May 25–30 day classes against the REF pattern table.
- Payroll U-104 cloned a run-scoped monthly profile and applied it to the site through A-11. The completeness check, dry run, activation preview, and activation completed before import. The active monthly rule set resolves: basic C ÷ 248 (8 × 31); BR-6a monthly completion rest at nominal 8 hours, annual and sick qualifying, FR-FRI-12; public-holiday work ×1.5; rest-day work ×1.5; OT ×1.25; holiday allowance sourced from roster hours with continuity and `denial_cutoff=0`; allowance proration `worked_days ÷ pattern_days`. Effective parameters and N01 (R-3) / N31 (R-1) resolution are in `data/stage1-rules-readback.json` and the final world file. The p0 system-rule digest before/after is unchanged; the cloned profile is site-scoped. The rule evidence reports no unsupported pay-rule parameter.

### Leave, advances, device, and next-stage readiness

- A-7 contains «إجازة سنوية» and «إجازة مرضية»; the existing p0 leave policy remains 14/21 annual tenure tiers, sick day 1–14 at 100%, day 15–28 at 100% when hospitalized or 50% by medical committee, and annual/sick count toward rest. A-7's sick carry-over flag follows Golden's E-9 entry-workflow workaround; the A-10 policy still has `sick_carries_over=false`. Maint has no sourced opening leave-balance amount, so no E-9 leave balance was invented.
- P-5 holds 18 whole-day requests for N01, N07, N16, and N23. P-5 has no hours field; N07's partial-hour dates were replaced by REF's three full days (May 1, 10, and 28). The first request for each alias (4 total) was approved; 14 remaining approvals were refused with the leave-balance exhaustion response after the first approval left −1.00 day available. This is classified as environment/input due to missing opening-balance input, not as a product defect. Evidence and per-request statuses are in `data/stage1-leave-readback.json`.
- E-9 posted 41 advance plans (35 positive BL rows and six BM rows), 4,050 JOD + 900 JOD = 4,950 JOD in May installments, and 36 verified E-2 hire-date plans. The one rejected zero BL amount is retained as a refusal, not converted to an advance.
- U-140 created the client daily-sheet approval chain before any sheet: site supervisor → department head → HR → client. Four required stations are read back; sheet count remains zero. A-21's active OT reason is ready for U-140's entity-scoped authorization next stage.
- U-140 created site device `MAINT05-UI-SYNTH-01`; QA-MAINT05-HR mapped the 42 manifest badges `MNT-N01`…`MNT-N42` site-wide from 2026-05-01. Device event count remains zero.

### Shared actions and retries

- `a8.confirmHoliday` was changed in stage 0 to target the exact row first, with an exact-block toolbar fallback; the focused A-8 smoke passed 1/1 on the disposable p0 clone.
- `a11.applyProfileToSite` now waits for the first profile card before resolving a profile ID, fixing the A-11 first-render list race observed during the rules flow. The focused `a11` smoke passed 1/1 on the disposable p0 clone. `tools/e2e/ACTIONS.md` records both the action change and smoke.
- P-5 run-local readback had a first harness assertion that rejected a valid pending request and a nested aggregate SQL error. Both were corrected in the run-local script; the successful read-back captured all 18 requests, the 4 approvals, the 14 HTTP 409 refusals, and all 84 person/type balance rows. No product/API/contracts code was changed.

### World snapshot and final environment

The exact `_snap_world` database was created from the working database by `scripts/snapshot-world.sh world`. At `2026-10-15T07:28:33.845472Z`, it recorded source `tajwal_qa_maint05_202605`, revision `80dcb3a643bfd14dd6e195a3518398130736c587`, and the consolidated readback `system/world.json`. The readback passed with 42 people, 42 contracts, 18 patterns, 18 leave requests, 41 advance plans, and 42 badges. The snapshot metadata is `snapshots/tajwal_qa_maint05_202605_snap_world.json`.

Stack lifecycle:

- Start command: `rtk proxy bash -c 'bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/start-stack.sh tajwal_qa_maint05_202605 && exec sleep 3600'` (held detached Bash session; API 3640, app 4813).
- Stop command: `rtk proxy bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/stop-stack.sh tajwal_qa_maint05_202605`. `snapshot-world.sh world` stopped API/app after snapshotting; the held session was then interrupted. Final `lsof` for ports 3640/4813 returned no listeners.
- Exact-name PostgreSQL inventory after shutdown: `tajwal_qa_maint05_202605`, `tajwal_qa_maint05_202605_snap_p0`, and `tajwal_qa_maint05_202605_snap_world` remain. `tajwal_qa_maint05_202605_snap_smoke_actions` was the only disposable database and was dropped after smoke. No other database was created or dropped.
- No import, daily sheet, device event, or P-7 manual amount was entered. The world snapshot is the stop point before import.

Final day-class readback compared with the REF pattern table (PH = public holiday; Rest = scheduled rest). All 18 rows matched; every PH row has 8 roster hours and each Rest row has 0 roster hours. Required hours are 8 × non-PH work days.

| Pattern | Sample | Required h | 25 | 26 | 27 | 28 | 29 | 30 | Match |
|---|---:|---:|---|---|---|---|---|---|---|
| R-1 | N31 | 136 | PH | PH | PH | PH | Rest | Rest | PASS |
| R-2 | N25 | 168 | PH | PH | PH | PH | Rest | Rest | PASS |
| R-3 | N01 | 168 | PH | PH | PH | PH | Rest | PH | PASS |
| R-4 | N08 | 176 | PH | PH | PH | Rest | Rest | PH | PASS |
| R-5 | N32 | 160 | PH | PH | PH | PH | PH | Rest | PASS |
| R-6 | N06 | 168 | PH | PH | PH | PH | PH | Rest | PASS |
| R-7 | N30 | 160 | PH | PH | PH | PH | PH | PH | PASS |
| R-8 | N11 | 160 | PH | PH | PH | PH | PH | PH | PASS |
| R-9 | N05 | 168 | PH | PH | PH | PH | PH | PH | PASS |
| R-10 | N19 | 168 | PH | PH | PH | PH | PH | PH | PASS |
| R-11 | N04 | 176 | PH | Rest | PH | PH | PH | PH | PASS |
| R-12 | N14 | 168 | PH | PH | PH | PH | PH | PH | PASS |
| R-13 | N07 | 168 | PH | PH | PH | PH | PH | PH | PASS |
| R-14 | N28 | 168 | PH | PH | PH | PH | PH | PH | PASS |
| R-15 | N27 | 176 | Rest | PH | PH | PH | PH | PH | PASS |
| R-16 | N09 | 184 | Rest | Rest | PH | PH | PH | PH | PASS |
| R-17 | N03 | 184 | PH | Rest | Rest | PH | PH | PH | PASS |
| R-18 | N42 | 184 | PH | PH | Rest | Rest | PH | PH | PASS |

### Per-contract money readback

The single snapshot readback `system/world.json` contains source inputs and persisted values for each contract. Values below are JOD; `BC` is stored using the closest available E-3 `purpose` kind, and `BL`/`BM` are May installments. A dash in SS means not enrolled. Sum checks: general D = 3,300; N16 personal BB = 100; BC purpose = 800 across 13 contracts; current BL = 4,050; older BM = 900. N15's zero BL was refused, so its table value reflects source input and no current advance row.

| Alias | C | D general | BB personal | BC purpose | BL May | BM May | SS wage |
|---|---:|---:|---:|---:|---:|---:|---:|
| N01 | 600 | 100 | 0 | 0 | 50 | 0 | 600 |
| N02 | 400 | 50 | 0 | 50 | 50 | 0 | 400 |
| N03 | 450 | 50 | 0 | 0 | 100 | 0 | 450 |
| N04 | 400 | 50 | 0 | 50 | 50 | 0 | 400 |
| N05 | 700 | 200 | 0 | 0 | 300 | 0 | 700 |
| N06 | 400 | 50 | 0 | 50 | 70 | 0 | 400 |
| N07 | 400 | 50 | 0 | 50 | 100 | 0 | 400 |
| N08 | 400 | 50 | 0 | 0 | 0 | 0 | 400 |
| N09 | 400 | 50 | 0 | 0 | 100 | 0 | 400 |
| N10 | 600 | 50 | 0 | 50 | 50 | 100 | 600 |
| N11 | 1,000 | 200 | 0 | 100 | 150 | 0 | 600 |
| N12 | 400 | 50 | 0 | 0 | 0 | 0 | — |
| N13 | 600 | 100 | 0 | 0 | 150 | 0 | 600 |
| N14 | 800 | 400 | 0 | 100 | 100 | 0 | 800 |
| N15 | 710 | 0 | 0 | 0 | 0 | 150 | 710 |
| N16 | 600 | 50 | 100 | 0 | 200 | 0 | 600 |
| N17 | 400 | 50 | 0 | 0 | 100 | 0 | 400 |
| N18 | 600 | 50 | 0 | 50 | 0 | 0 | 600 |
| N19 | 600 | 50 | 0 | 0 | 50 | 0 | 600 |
| N20 | 400 | 50 | 0 | 50 | 100 | 0 | 400 |
| N21 | 400 | 100 | 0 | 50 | 50 | 100 | 400 |
| N22 | 710 | 0 | 0 | 0 | 150 | 0 | 710 |
| N23 | 600 | 100 | 0 | 0 | 150 | 0 | 600 |
| N24 | 400 | 50 | 0 | 0 | 50 | 0 | 400 |
| N25 | 400 | 50 | 0 | 50 | 100 | 0 | 400 |
| N26 | 700 | 100 | 0 | 0 | 150 | 100 | 700 |
| N27 | 600 | 50 | 0 | 0 | 100 | 0 | 600 |
| N28 | 600 | 50 | 0 | 0 | 150 | 0 | 600 |
| N29 | 1,280 | 0 | 0 | 100 | 80 | 250 | 300 |
| N30 | 600 | 100 | 0 | 0 | 100 | 0 | 600 |
| N31 | 2,000 | 300 | 0 | 0 | 0 | 0 | 4,000 |
| N32 | 400 | 50 | 0 | 50 | 300 | 0 | 400 |
| N33 | 400 | 50 | 0 | 0 | 80 | 0 | 400 |
| N34 | 600 | 50 | 0 | 0 | 50 | 0 | 600 |
| N35 | 600 | 50 | 0 | 0 | 300 | 0 | 600 |
| N36 | 640 | 0 | 0 | 0 | 150 | 200 | 640 |
| N37 | 650 | 200 | 0 | 0 | 0 | 0 | 650 |
| N38 | 400 | 50 | 0 | 0 | 70 | 0 | 400 |
| N39 | 400 | 100 | 0 | 0 | 100 | 0 | — |
| N40 | 400 | 50 | 0 | 0 | 50 | 0 | 400 |
| N41 | 400 | 50 | 0 | 0 | 0 | 0 | — |
| N42 | 600 | 50 | 0 | 0 | 150 | 0 | 600 |

The 39 SS enrollees use BK ÷ 7.5%; the registered wage equals C except N11 (600), N29 (300), and N31 (4,000). N31's 4,000 was accepted. P-8's recorded bounds are floor `null`, ceiling 3,733, employee 7.5%, employer 14.25%, marked unconfirmed. Six Jordan-2026 tax brackets, all labelled G-28 WORKAROUND and unconfirmed, are read back in `system/world.json`: 0–5,000 at 5%, 5,000–10,000 at 10%, 10,000–15,000 at 15%, 15,000–20,000 at 20%, 20,000–1,000,000 at 25%, then above 1,000,000 at 30%; annual exemption 9,000.

### Final rules, leave, chain, and device readback

The active payroll overlay is on the run-scoped cloned profile applied to this site for `شهري`; the system rule-set digest is unchanged. Completeness, dry run, activation preview, and activation passed before any import. Effective rule kinds and parameters:

| Rule kind | Scope | Effective parameters |
|---|---|---|
| `pay_model` | Site + `شهري` | Monthly, basic C ÷ (31 × 8) = C/248 JOD/hour; saved `salary=500` is the Golden template value, and each contract's C supplies the actual wage. |
| `rest_proration` | Site + `شهري` | BR-6a monthly completion rest; nominal day 8 hours; annual/sick leave qualify under FR-FRI-12. |
| `ph_multiplier` | Site + `شهري` | Public-holiday work ×1.5. |
| `rest_day_multiplier` | Site + `شهري` | Scheduled rest-day work ×1.5. |
| `ot_rule` | Site + `شهري` | OT ×1.25 against C/248; no base override. |
| `holiday_allowance` | Site + `شهري` | Roster hours of the day; continuity required; `denial_cutoff=0`. |
| `allowance_proration` | Site + `شهري` | `worked_days ÷ pattern_days`, 2 dp, 100% cap. |

The resolved readback on N01/R-3 and N31/R-1 found the same site-scoped rules. The application expressed all requested pay-rule parameters; no unsupported pay-rule parameter was returned. A-8 has the default legal-entity national calendar only: May 25 Independence Day, May 26–30 Eid al-Adha, with May 1 ordinary and no site/client recognition rows.

The two A-7 leave types are «إجازة سنوية» and «إجازة مرضية». Annual entitlement is 14 days with the p0 14/21 tenure policy; sick tiers remain day 1–14 at 100%, hospitalized day 15–28 at 100%, medical-committee day 15–28 at 50%. All four aliases have 18 whole-day P-5 requests total: the first request for N01, N07, N16, and N23 is approved (4 approved); 14 subsequent approvals remain pending after HTTP 409 `LeaveBalanceExhausted` at −1.00 day available. P-5 has no partial-hour field, so N07 uses REF's whole-day fallback (May 1, 10, and 28). The opening sick-balance amount was not supplied; no E-9 leave plan was fabricated. This is classified environment/input. See `data/stage1-leave-readback.json` for all request and balance rows.

U-140 configured the client-scoped daily-sheet chain before sheet creation: site supervisor → department head → HR → client; readback count is zero daily sheets. U-140 also has the entity/site/department-scoped project-manager account for next-stage OT authorisation. A-21 has active «تشغيل/صيانة طارئة» requiring a note. U-140 created site device `MAINT05-UI-SYNTH-01`; HR mapped all 42 `MNT-N01`…`MNT-N42` badges from May 1. There are zero device events. Run roles for each setup action are recorded under `actors` in `system/world.json`; no generated import or P-7 amount is present.

### Metrics and files

The requested command was run and saved to `data/stage1-lane-metrics.json`. It reports 419 shell commands, 62 failed commands, 22 script reruns, 9 run scripts created / 15 present / 5 edited after creation, 2 shared action files touched, 50 shared action uses, and 53 screenshots + 15 data files = 68 evidence items (0 traces). The JSON contains the action-name list. Shared action changes are `tools/e2e/actions/a8.ts`, `tools/e2e/actions/a11.ts`, and the A-11 catalogue entry in `tools/e2e/ACTIONS.md`; both focused action smokes passed 1/1. The stage-0 `a1-successor` smoke and E2E typecheck passed; E2E typecheck was rerun after the shared A-11 change and passed. No application test ID or product code was added.

The consolidated world snapshot is `system/world.json`; run-local scripts are in `scripts/`; action, rule, leave, advance, tax, allowance, hire/SS, badge/device, setup, and live-API evidence is in `data/`; snapshot records are in `snapshots/`; UI evidence is in `screenshots/`; query and environment evidence is in `sql/` and `logs/`. `journey-log.md` records the UI transitions, the A-11 smoke, leave classification, and final snapshot/stop checkpoint.

### Delta 2b — Step 0c stopped after E-9 refusal

For N16, E-3 was checked once for a row-level void/correct action. The allowance row exposes only dated amend and end actions; the end dialog says it is “dated closure, not deletion.” The attempted E-3 end on 2026-05-01 returned HTTP 422 `before_allowance_start`: `effective_to must be after the allowance's valid_from (2026-05-01)`. Code fact: `E03ContractLinking.tsx` renders only amend/end allowance actions, and `contract.service.ts` requires `effective_to > valid_from`. With the approved **WORKAROUND ALLOW-VOID**, one guarded transaction first checked `current_database()='tajwal_qa_maint05_202605'`, then deleted only N16's 100 JOD personal row by ID `01M4Z554MCDCBR7DDCEGP3J5WZ`. Before/after SQL output is in `sql/stage2-allow-void-output.txt`; the final alias-mapped contract read-back is `data/stage2-allow-void-contract-readback.json` (the earlier SQL read-back is `data/stage2-allow-void-readback.json`). N15's 100 JOD personal allowance remains; both contracts still have one version.

For E-9, the UI path without a batch query was tried once. The workbench selected the single posted `MAINT05-MAY26-OPENING-ADV` batch (77 plans); the dropdown had no blank/new option and the open-batch form was absent. Under the approved **WORKAROUND E9-SECOND-BATCH**, scoped HR `QA-MAINT05-HR` then posted once to the same endpoint as the form, `POST /api/opening-balances/batches`. It returned HTTP 409 `OpeningBatchPosted`, Arabic: `رُحّلت دفعة الأرصدة الافتتاحية — استخدم مسار الفروقات للقيود اللاحقة`; English: `an opening balance batch has posted; use the adjustment path for later entries`. The before/after DB read-back confirms no batch was created. Evidence is `data/stage2-e9-second-batch-api.json` plus the earlier workbench screenshot/read-back.

The `OpeningBatchPosted` refusal's named adjustment route was checked once as scoped HR: `POST /api/leave-balances/opening` for N01's requested 14.00 sick days. It returned HTTP 409 `OpeningBatchPosted` with the same Arabic/English refusal, and the before/after leave-balance rows were unchanged (`data/stage2-e9-leave-opening-adjustment-path.json`). Code fact: `LeaveBalanceController.opening` checks for a posted entity batch and throws before calling the leave-balance service; `api/test/gates/p8/leave-opening-route-locked.spec.ts` specifies the 409 after posting. P-7 settlement components are signed money amounts attached to a payslip/category, so using P-7 for leave days would misclassify the entry and change payroll; the run ruling also places the requested P-7 money amounts after P-2 sequence 1. No P-7 entry was made. Fourteen P-5 sick requests remain pending (four approved earlier); no sick opening balance was posted. This blocks `_snap_world2` and import because approval would change attendance/pay classification. No alternate opening-balance path succeeded within the ruling. The working DB remains `tajwal_qa_maint05_202605`; no additional snapshot or database was created. The owned API/app were stopped cleanly and ports 3640/4813 were verified clear.

Stack retry classification: the first probe failed at login navigation with ERR_CONNECTION_REFUSED on port 4813 before an API request. After restart in the owned PTY session, the authenticated leave-opening request returned 409 and no balance rows changed. The stack was stopped again; the final listener check was empty.


## Delta 2c closure — world2 through sequence-2 verdict

This section supersedes the delta-2b stopping point above. The E-9 second opening batch and the named leave-opening adjustment path were locked; the approved guarded SQL leave-balance workaround resolved the pay/classification blocker and the run continued through sequence-2 comparison.

### Corrected world and leave balances

- **WORKAROUND ALLOW-VOID:** E-3 exposed dated amend/end only; ending on `valid_from` returned HTTP 422 `before_allowance_start`. After a `current_database()` guard, one row was deleted by N16's allowance row ID. N15's 100 JOD personal row remains, and N15/N16 each retain one contract version. Evidence: `data/stage2-allow-void-readback.json`, `data/stage2-allow-void-contract-readback.json`, `sql/stage2-allow-void-output.txt`.
- **Input-order lesson:** the 14-day sick openings should have been in the same E-9 batch as the advance plans before posting. The 77-plan advance batch was posted first; E-9 then returned 409 `OpeningBatchPosted`. The message was `an opening balance batch has posted; use the adjustment path for later entries`. The named `POST /api/leave-balances/opening` route also returned 409 before writing.
- **WORKAROUND LEAVE-SQL:** after a database guard, one row matching `balances.service.ts opening()`'s column shape was inserted per N01/N07/N16/N23: 14.00 days, `as_of=2026-01-01`, default Tajwal entity, `source='opening'`. The SQL captures target rows before and after in `sql/stage2-leave-sql-workaround-output.txt`; the guarded script is `sql/stage2-leave-sql-workaround.sql`. The schema has no free-form QA label column, so the workaround label is in SQL/evidence/report text.
- Scoped HR approved the 14 pending P-5 requests. All 18 requests are approved and none remain pending. Aggregating the 14-day openings with the approved request rows leaves N01 8, N07 11, N16 8, N23 11 days. N07 uses REF's whole-day fallback because P-5 has no partial-hour input. No A-7 carry-over workaround was needed.
- `_snap_world2` was created and kept. `system/world2.json` is the corrected full-world read-back and feeds the final comparison.

### Import, queues, acceptances, and sheets

- The 2-person file imported first: 94 events / 47 pairs, zero quarantines. The full file had 1,904 source rows, 1,810 new rows, 952 active pairs, zero quarantines. N13's May 2 08:00 → May 3 08:00 pair was read back with BR-5 entry date May 2. Snapshots `_snap_imported` and `_snap_sheets_approved` are retained.
- One T-7 overview and one read-back per open kind found 496 open rows: 431 exact OT inputs / 1,267 h; 22 expected monthly shortfall aggregates; 41 future open-ended `roster_mismatch` rows (lesson 24); and two synthetic `over_20h_span` rows (N37 May 1, N13 May 2). Every row is classified in `data/stage2-maint05-queue-classifications.csv`; none was acknowledged. No product-classified queue item was found. Remaining uncovered shortfalls total 748.5 h, as expected from REF.
- U-140's entity-scoped project manager authorized 494 A-17 rows / 1,444 h, with reason «تشغيل/صيانة طارئة». Ordinary OT is 1,267 h; 177 h are separately classified as PH work. T-2 accepted 24 rest dates / 242 h and 133 PH dates / 1,215.5 h; all 157 read back successfully.
- 31 daily sheets were created; 29 completed the supervisor → department head → HR → client chain. Two remain open for the source 24-hour spans on May 1 (N37) and May 2 (N13). A T-2 assertion mismatch was classified as harness after readiness/DB readback found the sheet. P-2 readiness was enabled with zero blockers.

### Payroll and comparison

- P-2 preflight read back 42 persons/contracts, six tax brackets, P-8 ceiling 3,733, hire dates, 39 SS enrolments, 41 advance installments / 4,950 JOD, and 31 sheets (29 complete, 2 open). Sequence 1 completed for 42 slips with zero halts; all 41 installments were first posted on sequence 1.
- After sequence 1, scoped payroll entered three positive BE amounts and two signed negative BN amounts through P-7; the scoped checker approved all five. P-7 persists four decimal places; N37/N38 source values carry more precision. The first pending-line verifier checked the wrong field, so it was changed to read `adjustment_request.amount` and resumed the same proposal IDs; no duplicate rows were created.
- P-2 sequence 2 completed 42 slips with zero halts. G-49 re-check shows all 41 installments / 4,950 JOD point to sequence-2 `advance_repayment` lines; person-level details are in `data/stage2-maint05-g49-seq2-by-person.csv`. `_snap_computed_r2` is the verdict basis. Sequence-2 totals: gross 34,666.1205, deductions 7,395.2707, net 27,270.8498 JOD; INV-12 holds for all 42.
- Payslip comparison: 714 rows, 402 match, 270 differ, 42 not comparable. Every 312 non-match/not-comparable row is classified in `compare/payslip-adjudication.csv`. Hour comparison: 5,208 cells; all 1,302 cells in each of basic/OT/rest/PH match the written-rule oracle; 14 workbook-only class differences are seven dates × two rest/PH columns.
- Existing G-48, G-55, and G-79 reproduced; no new G-id is assigned. E-3 allowance correction and E-9/leave-credit findings remain unnumbered candidates for the orchestrator. The E-9 input-order error is recorded in `findings.md`. `REPORT.md` contains the 28-case verdicts: 9 COV, 3 PART, 1 GAP, 15 N-E.

### Final stack and database lifecycle

- Worktree/branch/revision: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-maint05`, `qa/coverage-2026-05-maint`, `80dcb3a643bfd14dd6e195a3518398130736c587`. Working DB `tajwal_qa_maint05_202605`; API/app ports 3640/4813. The live API identity was checked against the expected DB before UI work.
- Start command used a held Bash session so services survived between commands: `rtk proxy bash -c 'bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/start-stack.sh tajwal_qa_maint05_202605 && exec sleep 3600'`. Stop with `rtk proxy bash qa/coverage/2026-05/maint/runs/2026-10-15-run-01/scripts/stop-stack.sh tajwal_qa_maint05_202605`; it stops only owned API/app PIDs. Final listener check is recorded in the closeout row of `journey-log.md`.
- Retained names: working DB plus `_snap_p0`, `_snap_world`, `_snap_world2`, `_snap_imported`, `_snap_sheets_approved`, `_snap_computed`, `_snap_computed_r2`. The stage-0 disposable `_snap_smoke_actions` clone was dropped after its one-action smoke. Delta 2 created no disposable DB and dropped none.
- Delta 2 itself added or changed no shared action; it used existing `t5`, `a17`, `t2`, `t6`, `p2`, `p7`, `a6`, and `p5` actions. The lane-wide shared-action diff contains `a7.setCarryOverForOpeningBalance` (added), `a8.confirmHoliday` (updated exact-row/block confirmation), and `a11.applyProfileToSite` (updated first-card wait), plus the action catalogue and smoke dispatcher. Focused A-8 and A-11 smokes passed 1/1 on the disposable p0 clone. The A-7 carry-over smoke helper is present, but has no run-local result artifact; this continuation did not run it because the carry-over workaround was not needed. No product/API/contracts code or app test IDs changed.
- Stage-2 lane metrics are in `data/stage2-lane-metrics.json`: 28 cases, 117 shell commands, 18 failed commands, 6 script reruns, 3 run scripts created, 30 run scripts present, 2 edited after creation, 3 shared action files touched lane-wide, 27 shared action names observed, and 27 screenshots + 33 data files = 60 evidence items. These are lane totals; the action-file count includes the earlier A-7/A-8/A-11 changes. Final listener check is `sql/stage2-final-port-check.txt`; no process listened on ports 3640 or 4813 after stop.
