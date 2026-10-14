# GOLD05 — isolated stack and p0 (stage 0)

## Scope and environment

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gold05`
- Branch: `qa/coverage-2026-05-golden`
- Tested revision: `074f705c7d1a30a81c271244a732a51f0cadd4cd`
- Base: `main` merge-base `af6520c594e95267ea53acf2bdcbbb889e7d05cb`; this branch includes the GAS May run base and the GOLD05 IN PROGRESS record.
- Database: `tajwal_qa_gold05_202605` (created from `template0`; all migrations applied; `seedThrough('p0')` only; migration head 1282)
- `QA_EXPECTED_DB=tajwal_qa_gold05_202605`
- API: `3630`; app: `4803`. Both were free in the initial listener check. The final live-API verification read `current_database()` as `tajwal_qa_gold05_202605` through the API pool before any UI action.
- API log: `logs/api-tajwal_qa_gold05_202605-3630.log` reports `tajwal api listening on http://localhost:3630/api`.
- Initial listener evidence: `sql/stage0-listeners-initial.txt`. Unrelated listeners on 3002, 3003 and 5273 were left untouched; none of the reserved or occupied ports was used.
- Live API identity evidence: `data/stage0-main-live-api-database-tajwal_qa_gold05_202605.json`.

## Start and stop

Run every QA environment script through Bash. `qa-env.sh` retargets the PostgreSQL URLs from the copied root `.env` to the explicit GOLD05 allowlist, then exports `PORT=3630`, `QA_APP_PORT=4803`, and matching `QA_EXPECTED_DB` values.

```sh
rtk proxy bash qa/coverage/2026-05/golden/runs/2026-10-14-run-01/scripts/bootstrap-stack.sh
rtk proxy bash qa/coverage/2026-05/golden/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_gold05_202605
rtk proxy bash qa/coverage/2026-05/golden/runs/2026-10-14-run-01/scripts/stop-stack.sh tajwal_qa_gold05_202605
```

`bootstrap-stack.sh` builds contracts and seed data, creates the working database from `template0`, applies all migrations, seeds p0 only, and writes the p0 read-back. `start-stack.sh` builds the API and app before launch. The stack was held in a persistent shell session during the live checks; the stop script verifies PID, database and worktree ownership before terminating either process.

## p0 read-back

See [`system/p0-readback.json`](system/p0-readback.json). The read-only query is stored under `sql/` and returns:

- No legal entity, client or site matched `المثلث الذهبي` / `Golden Triangle`; p0 has one default legal entity and no clients or sites.
- `شفتات` has an active system `shifts` pay-model rule with an explicit attendance-type selector. `يوميات` has an active system `daily_wage` rule with an explicit selector. `شهري` has an active system `monthly` rule targeted to the legal entity without an attendance-type selector; four site-profile copies are drafts.
- No May 2026 public-holiday rows, income-tax brackets or Social Security wage bounds exist in p0.
- The `leave_type` catalog has no annual/sick rows; there are no leave requests or balances. An active system `leave_policy` rule is present: annual 14 days for contract years 1–5 and 21 from year 6, accrual window per contract year; sick days 1–14 at 100%, days 15–28 at 100% if hospitalised or 50% by medical committee, both conditional tiers requiring evidence. The rule says annual/sick count toward rest week, sick leave does not carry over, and leave is capped at balance. Four site-profile copies are drafts.

## Harness checks

- Dependency install: `pnpm install --prefer-offline` completed.
- Typecheck: `pnpm -C tools/e2e typecheck` passed after the required contracts build. An earlier check before that build reported missing generated `@tajwal/contracts` declarations; no product source was changed.
- Shared-action smoke: `pnpm -C tools/e2e actions:smoke -- --only a1-successor` passed `1/1` on `tajwal_qa_gold05_202605_snap_smoke_actions`. Its live API identity was checked before the first UI action. The smoke-only SQL read-backs are in `sql/`; smoke-created rows stayed in the disposable clone.
- The legacy `a1` token was not run. No shared action or action catalogue row was added or changed.
- Resolved setup-only failures: the first p0 query used reserved SQL alias `window` (harness; corrected to `accrual`); the first typecheck preceded the contracts build (environment/setup; passed after build); one relative TSX path resolved under `tools/e2e` (harness invocation; rerun by absolute path); and the initial one-shot shell ended the background stack before the API identity probe (environment/session lifecycle; the persistent-session launch passed). None reached UI before the DB identity guard passed, and none indicates a product defect.

## Stage 0 database and final state

Created databases:

1. `tajwal_qa_gold05_202605` — retained p0 working database.
2. `tajwal_qa_gold05_202605_snap_p0` — retained immutable p0 snapshot.
3. `tajwal_qa_gold05_202605_snap_smoke_actions` — disposable clone of `_snap_p0`, dropped by exact name after the action smoke.

The final exact-name inventory in `sql/stage0-database-inventory-final.txt` shows only the working DB and p0 snapshot. Final listener evidence is `sql/stage0-listeners-final.txt`; ports 3630 and 4803 are clear. No other QA database was used.

No QA accounts, client data, sites, punches, or payroll data are created in the retained database. No product files are edited. No commit or branch operation is performed.

## Stage 1 delta 1b — completed world checkpoint

- Starting point: `tajwal_qa_gold05_202605_snap_p0` restored to the working database `tajwal_qa_gold05_202605`, migration head 1282. GOLD05 API/app used the owned ports 3630/4803; the database identity guard passed before UI setup.
- Corrected ownership: p0's default TAJWAL legal entity «تجوال» is the employing entity. U-152 created client «شركة المثلث الذهبي» on A-1 under TAJWAL, then its single site «موقع المثلث الذهبي — غير مسمى» and department «عام». No legal entity was created. Billing stayed out of scope: no work package, A-4 price list, or B-1 billing rows.
- Scoped QA accounts from G-29 performed owning-role work. The HR/payroll outside-scope witness was not created or used. U-140 has entity, site, and department scope for next-stage OT authorization.
- Setup scripts used the reusable `@tajwal/e2e/actions` modules. The final Golden client, 14 people, 14 contracts, site profile, holiday calendar, patterns, leave setup, chain, and device/badges are captured in [`system/world.json`](system/world.json).
- `tajwal_qa_gold05_202605_snap_world` was cloned after setup. One read-only snapshot read-back passed against that immutable snapshot, at `2026-10-14T19:02:17.894Z`; migration head 1282. Snapshot provenance is in `snapshots/tajwal_qa_gold05_202605_snap_world.json`; its timestamp note explains that the initial assertion failure prevented the normal metadata write. It confirms zero daily sheets, import batches, device punch events, manual differences, and imports. An initial reader assertion counted cycle templates with monthly projections; the run-owned query was corrected to read `period_kind='monthly_slice'`, then passed without changing the snapshot.
- The stack stop script ended the owned API/app, and the final listener check records ports 3630 and 4803 clear in `sql/stage1-listeners-final.txt`.

### Binding stage-1 rulings recorded for this run

1. Use p0's default TAJWAL legal entity. Create the Golden Triangle client «شركة المثلث الذهبي» through A-1 under the acting owning user, then site «موقع المثلث الذهبي — غير مسمى» (`CONVENTION SITE-INPUT`) and department «عام» with raw source «شركة المثلث الذهبي» (`CONVENTION DEPT-INPUT`). Payroll only; no work package, A-4 price list, or B-1 billing.
2. Create D01–D14 as one primary contract each, 2026-05-01 through open-ended (`CONVENTION EMPLOYMENT-DATES`). Monthly M: D01 500, D02 840, D03 960, D06 500, D07 350, D08 475, D09 450, D10 350, D14 500. Shift monthly salary: D05/S1 450, D04/S2 430. Daily K: D11–D13 C=450/day with `salary_div_days`, divisor 12 and 27 days (1.388888… JOD/basic hour). D04/D05 title «أمن بوابة»; D14 blank title uses «عامل» (`CONVENTION D14-JOB-TITLE`). D/BB, advances, and personal allowance stay blank/zero.
3. Create scoped payroll rules, never edit the system set. M: monthly C/248, BR-6a monthly rest (8 h nominal; Annual/Sick qualify), roster-hours holiday allowance with continuity and `denial_cutoff=0`, PH/rest ×1.5, OT ×1.25. S1/S2: C/required basic, no rest proration or holiday allowance, OT/rest ×1.25, PH ×1.5. K: C=450 daily input at 12 h/day and 27-day divisor; OT `(290/248)×1.25`, plain rest ×1, no rest proration/holiday allowance, 12 h nominal. Completeness, May dry run, activation preview, and activation precede any import. Record the closest offered setting and G-id whenever a requested rule is not expressible.
4. A-8 has only 2026-05-25 Independence Day and 26–30 Eid al-Adha; May 1 is ordinary (`CONVENTION`). Calendar scope is legal entity only. K PH classes on its working days 25, 26, 28, 30 are expected under G-64.
5. Roster input: M 08:00–16:00, Friday rest, work dates 2–7, 9–14, 16–21, 23–28, 30–31; expected 168 required / 208 roster h. S1 06:00–22:00, 7-on/7-off anchored 2026-04-26; expected 160 / 256 h. S2 14:00–06:00 next day, 7-on/7-off anchored 2026-05-03; expected 240 / 240 h. K 08:00–20:00, rest 1, 8, 27, 29; expected 324 roster h before the G-64 overlay and 276 required afterward. Assign every contract from May 1 and read back representative dates/hours.
6. D01–D12 E-2 hire placeholder 2026-01-01 with the specified QA reason (`CONVENTION HIRE-PLACEHOLDER`); D13/D14 remain 2026-05-01.
7. P-8 bounds are the prior-run 2026 values, unconfirmed; enroll D01–D10 once at C from May 1, leave D11–D14 unenrolled (`CONVENTION SS-BK`). Record the source day thresholds and that E-2 offers no person-level threshold field.
8. Load Jordan-2026 brackets through the explicit-entity workaround and label them G-28 WORKAROUND / unconfirmed customer data.
9. A-7 creates paid «إجازة سنوية» and «إجازة مرضية», both counting toward rest. E-9 opening balances convert source hours to nominal-day hours (`CONVENTION LEAVE-BALANCE-UNIT`); P-5 enters and approves all 12 requested dated leave entries. Read balances and requests back.
10. Create the client's four-required-station daily-sheet approval chain before sheets. U-140 must have entity/site/department scope for next-stage A-17 OT authorization (G-75).
11. Create one site device and map one synthetic badge per person from the REF manifest.
12. Do not enter the D05/D08/D09 differences, D04 deduction, or D14 gross override in stage 1; they belong to next-stage P-7 around compute.

## Completion details, limitations, and final state

### Rules and read-back

- `QA-GOLD05-PAYROLL` cloned and edited the Golden site profile, applied it to the Golden site, and left the baseline system-rule digest unchanged (before/after digest `38f2169cd36e3cf6527e922535c9fbc7`). U-140 completed A-9 completeness (14 subjects, 0 errors, 0 warnings), dry run, activation preview, and activation. Activation preview allowed `effectiveFrom=2026-05-01`; the activated site-targeted rules are effective from that date.
- Effective rules read back on D01/M, D05/S1, D04/S2, and D11/K are in `system/world.json`. M uses C/248, BR-6a monthly at nominal 8 hours with annual/sick qualifying, holiday allowance = roster hours with continuity and `denial_cutoff=0`, PH/rest ×1.5, OT ×1.25. S1/S2 use C/assigned required hours, no rest proration or holiday allowance, rest ×1.25, PH ×1.5, OT ×1.25. K uses C=450/day with 12-hour nominal days and 27-day divisor, OT `(290/248)×1.25`, rest ×1.0, no rest proration/holiday allowance, and PH premium disabled.
- A-9's dry-run report was complete but limited for this historical cohort: it reports `effective_from=2026-10-14`, `period_before_effective=true`, 9 rows, 25 skipped rule kinds, and 0 evaluated contracts. Two shifts and three daily-wage subjects were skipped because their pay models read contract rates that the cohort form cannot price. This is G-63; the May 1 activation preview was allowed and the site rule set was activated with the requested effective date.
- A-10 allowance proration offers only numerator `worked_days`, denominator `pattern_days`, `rounding_dp=2`, and `cap_percent=100`; it has no positive-basic-days numerator or fixed workday denominator. The closest rule was saved; D/BB are blank for all contracts, so it has no amount impact here (G-66 / OR-12).
- For K rest work, A-10 offers a multiplier and no flat JOD/hour field. The closest is ×1.0 on the personal C/324 hourly rate; the workbook's flat 1 JOD/hour cannot be expressed (G-54 / PD-438). K has no rest dates in May, so this did not affect the current setup.
- A-8 exposes a legal-entity-only calendar. As expected under G-64, its holidays overlay K working dates 25, 26, 28, and 30 May. Daily PH premium remains disabled. The daily-wage rule's stored `ot_rule_ref` points to profile rule `01M4XW2BEBG2D5X008VTSS29BQ`, while the site/attendance resolution returns `01M4XW2P4X2DDB88PA609QJJP2`; both IDs and that difference are recorded for the next-stage calculation trace.

### World and data

- Pattern read-back matches the ruling. May 25–30: M = PH/PH/PH/PH/rest/PH; S1 = PH/PH/PH/PH/PH/PH; S2 = rest/rest/rest/rest/rest/rest; K = PH/PH/rest/PH/rest/PH. M required/roster hours 168/208; S1 160/256; S2 240/240; K 276 after the G-64 overlay, from 324 before it. The exact work-date lists and assignments for all 14 contracts are in the JSON read-back.
- A-7 created paid «إجازة سنوية» and «إجازة مرضية»; both count toward the rest week. A-10 retains p0 annual/sick policy: annual 14 days in years 1–5, 21 from year 6; sick days 1–14 at 100%, days 15–28 at 100% if hospitalised or 50% by medical committee with evidence. E-9 posted 20 positive opening balances, rounded to 0.01 day from source hours ÷ nominal day hours; 8 zero/blank balances were omitted. It also required 12 verified E-9 hire-date prerequisite rows, matching E-2 for D01–D12. The A-7 sick type is `carriesOver=true` only because E-9 rejects an opening balance for a non-carrying type; the A-10 sick policy remains `sick_carries_over=false`.
- P-5 shows all 12 requested leave days approved: D01 annual 2 May; D02 annual 31 May; D07 annual 12–14 May; D09 annual 6 May; D10 annual 6 May; D03 sick 23–24 May; D10 sick 16, 23, and 24 May. Balances and requests are read back in `system/world.json`.
- SS enrolled D01–D10 at their C wage from May 1; D11–D14 are not enrolled. P-8 bounds are ceiling 3,733 JOD, employee 7.5%, employer 14.25%, floor unset, unconfirmed. E-2 has no person-level day-threshold field; source thresholds are recorded, and each enrollee exceeds their threshold.
- The six Jordan-2026 income-tax brackets and taxable-base line types are a labelled, unconfirmed G-28 workaround. Hire-date placeholders, the company/site/department scope, approval chain, account scopes, one site device, and 14 manual badge mappings are in the world read-back.
- All 14 contracts start 2026-05-01 with no end date. M monthly C: D01 500, D02 840, D03 960, D06 500, D07 350, D08 475, D09 450, D10 350, D14 500. Shifts: D05/S1 450 and D04/S2 430 monthly. K: D11–D13 450/day, `salary_div_days`, 12 h / 27 days = 1.388888… JOD/basic hour. D/BB, advances, personal allowance, manual differences, manual deduction, and manual gross override are all blank/zero. The instructed D05/D08/D09 differences, D04 deduction, and D14 gross override remain next-stage P-7 inputs.

### Harness, actions, snapshots, and database

- Shared action change: `a7.readTypes` accepts optional `expectedNames` and waits for each requested row before reading the A-7 table. `smoke-fix-retest.ts` now permits guarded QA-database `a7-read`, accepts a scoped read user and expected names, and verifies those names; the A-7 catalogue records the smoke. The GOLD05 A-7 read smoke passed for both expected leave types (`data/action-smoke-a7-read.json`). Stage-0 `a1-successor` smoke passed; `pnpm -C tools/e2e typecheck` passed again after the A-7 action change.
- Resolved setup failures were harness/environment issues, not product findings: the initial setup map coupled hire placeholders to the SS cohort; the first E-9 post lacked the required verified hire-date plans; the A-7 first-render read raced the refreshed table; one E-9 read query used a nonexistent `created_at` field; and the initial snapshot assertion counted templates as monthly patterns. Each was corrected and retried successfully. No product source was changed.
- Lane metrics are in `data/stage1-lane-metrics.json`; the metrics report 54 wall minutes, 349 shell commands, 36 failed commands, 10 script reruns, 79 screenshots, 0 traces, and 9 data files. The scorer reports zero shared action files/actions from lane events even though the setup scripts import `@tajwal/e2e/actions` and the A-7 smoke passed; the action imports and smoke are recorded above.
- Exact database inventory is in `sql/stage1-database-inventory-final.txt`. GOLD05-created databases: `tajwal_qa_gold05_202605` (working), `tajwal_qa_gold05_202605_snap_p0`, `tajwal_qa_gold05_202605_snap_smoke_actions` (dropped by exact name after stage-0 smoke), and `tajwal_qa_gold05_202605_snap_world` (retained). No other Tajwal application or QA database was selected, modified, or dropped; permitted maintenance catalog connections were used only for database cloning and inventory. No commit, git staging, or branch operation was performed.

## Stage 2 delta 2 — import, approvals, payroll, and final state

- Started from `tajwal_qa_gold05_202605_snap_world` on the same isolated DB `tajwal_qa_gold05_202605`, API 3630 / app 4803. Final tested revision remains `074f705c7d1a30a81c271244a732a51f0cadd4cd`. The stack start/stop commands are the Bash invocations in the Start and stop section above.
- Before UI actions, the API pool again read `current_database()` as `tajwal_qa_gold05_202605`; evidence is `data/stage2-live-api-database-tajwal_qa_gold05_202605.json`.
- Imported the D01/D05 72-event segment first, then the 556-event full file. The final import readback has 556 unique events, 278 pairs, no quarantine/holds. The D04 S2 May 3 14:00 → May 4 06:00 pair is grouped under the May 3 entry date (BR-5).
- Read T-7 once: 130 rows (109 OT authorization items, 21 roster mismatches), each individually classified. All 12 leave dates read covered. U-140 authorized the exact 130 listed OT rows / 613.17 h; 63 PH-date excess hours remain classified as PH. Accepted 16 rest dates / 165 h, 22 shift PH dates / 285 h, and 12 K G-64 PH instances / 153 h.
- Created 31 daily sheets and completed 124 role actions across supervisor, department head, HR, and client. Final readiness is 31/31 clear. Snapshot `_snap_imported` is before acceptance; `_snap_sheets_approved` follows the completed approval chain.
- P-7's pre-compute refusal was the expected no-payslip prerequisite. P-2 sequence 1 completed with 14 slips and zero halts; the five P-7 adjustments were then maker/checker approved; P-2 sequence 2 completed on the same May cell with 14 slips and zero halts. Zero advance plans were verified before recompute. Snapshot `_snap_computed_r2` is the verdict basis; there was no close or payment.
- Final readbacks: 14 nonnegative INV-12 person totals; employee SS 397.8750 JOD; zero advances. Attendance totals: 2,236 basic, 541.17 OT, 165 rest, 438 PH hours (285 written-rule PH + 153 K G-64). Payslip totals: gross 9,518.2572 JOD, deductions 583.4574 JOD, net 8,934.7998 JOD. Final payslips and attendance are in `system/`.
- The final stop check returned no listener on ports 3630 or 4803. Exact post-compute inventory is `sql/stage2-database-inventory-after-computed_r2.txt`; it lists the working database and six snapshots. The stage-0 smoke clone was dropped by exact name; no other DB name was created or dropped in delta 2.
- Comparison/adjudication outputs and the new G-79/G-80 proposals are summarized in `REPORT.md`, `findings.md`, and `coverage-matrix.csv`. Delta 2 added or changed no shared action and changed no app/API/contracts source. The run-local comparison adapter maps system `holiday_work` to expected `public_holiday_work`.
