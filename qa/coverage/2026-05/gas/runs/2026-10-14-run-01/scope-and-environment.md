# GAS05 — isolated stack and p0 (stage 0)

## Scope

- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gas05`
- Branch: `qa/coverage-2026-05-gas`
- Tested revision: `898190b89eee3203439172aa4c1b4b34eb90fe01`
- Database: `tajwal_qa_gas05_202605` (created from `template0`; all migrations applied; `seedThrough('p0')` only; migration head 1282)
- `QA_EXPECTED_DB=tajwal_qa_gas05_202605`
- API: `3620`; app: `4793`. Both were free in the initial listener check and clear at finish.
- The API log reported `tajwal api listening on http://localhost:3620/api`. An authenticated API request followed by a `pg_stat_activity` read-back confirmed the API pool's current database was `tajwal_qa_gas05_202605` before any UI smoke.

## Start and stop

Run all environment scripts through Bash. `qa-env.sh` rewrites `DATABASE_URL` and PostgreSQL URLs from `.env` to the selected GAS05 allowlisted database, then exports `PORT=3620`, `QA_APP_PORT=4793`, and the guarded `QA_EXPECTED_DB` values.

```sh
rtk proxy bash qa/coverage/2026-05/gas/runs/2026-10-14-run-01/scripts/bootstrap-stack.sh
rtk proxy bash qa/coverage/2026-05/gas/runs/2026-10-14-run-01/scripts/start-stack.sh tajwal_qa_gas05_202605
rtk proxy bash qa/coverage/2026-05/gas/runs/2026-10-14-run-01/scripts/stop-stack.sh tajwal_qa_gas05_202605
```

`start-stack.sh` builds the API and app before launch. The p0 snapshot helper stops the stack, confirms the ports and working DB connections are clear, and creates the immutable snapshot. The smoke clone used the same ports and was stopped as part of its exact-name cleanup.

## p0 read-back

See [`system/p0-readback.json`](system/p0-readback.json). It reports:

- No legal entity, client, or site record matched «العطارات», `Attarat`, or `gas`; p0 has one default legal entity and no clients or sites.
- The active system mappings include `شفتات` → `shifts` and `يوميات` → `daily_wage` (the JSON also records `مقطوع` → `lump_sum`). Monthly is present as a system mapping; the seeded site profiles are drafts.
- No May 2026 national holiday rows/calendar exist in p0.
- No income-tax brackets and no Social Security wage bounds exist in p0.

This is reference-seed evidence only; the client/site/legal-entity estate is not present until later setup.

## Harness checks

- Dependency install: `pnpm install --prefer-offline` completed.
- Shared-action smoke: on the disposable p0 clone, `pnpm -C tools/e2e actions:smoke -- --only a1-successor` passed `1/1`. The A-1 action exercised the UI against the isolated API/app and read back its commercial-contract successor. Those smoke-only rows existed only in the clone, which was dropped after the check.
- One initial token selection, `a1`, routed to the legacy approval-routing smoke and failed before UI action because its expected run-local `qa-run.sh` helper was absent while it tried to resolve legacy Cementra fixtures. Classified as **harness/setup**; it did not write database rows. The GAS05 check then used the generic `a1-successor` live action smoke above.
- Typecheck: `pnpm -C tools/e2e typecheck` passed.
- Live API database evidence: `data/stage0-live-api-database-tajwal_qa_gas05_202605.json` and `data/stage0-smoke-live-api-database-tajwal_qa_gas05_202605_snap_smoke_actions.json`.

## Databases and final state

Created during this stage:

1. `tajwal_qa_gas05_202605` — retained p0 working database.
2. `tajwal_qa_gas05_202605_snap_p0` — retained immutable p0 snapshot.
3. `tajwal_qa_gas05_202605_snap_smoke_actions` — disposable clone of `_snap_p0`, dropped by exact name after smoke.

Final inventory is [`sql/stage0-database-inventory-final.txt`](sql/stage0-database-inventory-final.txt). Final listener check is [`sql/stage0-listeners-final.txt`](sql/stage0-listeners-final.txt). No other database was seeded, cloned, or dropped. The API and app are stopped.

## Files written

- `scripts/`: adapted GAS05 bootstrap, environment, DB guard, start/stop, p0 seed/read-back, app server, guarded psql wrapper, p0 snapshot, smoke clone/drop, and API DB verifier.
- `system/p0-readback.json`: one p0 business/statutory read-back.
- `data/`: live API database confirmations for the working database and smoke clone.
- `snapshots/`: p0 and disposable-smoke snapshot metadata and verified read-backs.
- `sql/`: p0 query evidence, API connection evidence, smoke action read-backs, final DB inventory, and final listener check.
- `logs/`: contracts/seed-data/API/app builds, migrations, p0 seed, and API/app startup logs.

No QA accounts, client data, sites, punches, or payroll data were created in the retained databases. No product files were edited. No commit or branch operation was performed.

## Stage 1 — GAS May world before import

### Scope and environment

- Stage 1 starts from the retained `tajwal_qa_gas05_202605_snap_p0`. `restore-working-from-p0.sh` stopped the stack, dropped only the stage-0 working database by its exact name, and recreated `tajwal_qa_gas05_202605` from `_snap_p0`. Migration head remains 1282; seed state is p0. `_snap_p0` is retained and unchanged.
- Database: `tajwal_qa_gas05_202605`; `QA_EXPECTED_DB=tajwal_qa_gas05_202605`. API port 3620; app port 4793. Every QA environment file is run through Bash. No import is in scope.
- No legal-entity, client, site, department, person, contract, approval-chain, holiday, rule, payroll, attendance, or import row is present before this stage's setup. The p0 seed has one default legal entity, which is the owner context for the new client/site hierarchy.

### Orchestrator rulings recorded

1. **OMCO client and payroll-only site.** Create client `شركة العطارات للتشغيل والصيانة (OMCO)` as the owner, site `العطارات — مشروع الغاز` (**CONVENTION SITE-INPUT**), and department `GAS CYLINDER`. Use the existing p0 legal-entity owner context. No work package, A-4, B-1, billable flag, or billing setup. After the hierarchy exists, write `qa-org.json`, run `pnpm -C api db:seed:qa`, and use the scoped QA personas for owning-role actions. `SALARY!AT28:AT44` is blank; use job title `عامل` from `Sheet1!AK2:AK18`, labelled **CONVENTION JOB-TITLE (SI-019)**.
2. **17 people / 17 primary contracts.** Every contract starts 2026-05-01 and has no end date (**CONVENTION EMPLOYMENT-DATES**). Shifts: 12 monthly-salary contracts; C=290 JOD except G11=300; D general allowance=40 JOD except G11=50. GAS1 = G01, G03, G07, G10, G16. GAS2 = G04, G08, G09, G11, G14, G15, G17. Daily wage: G02, G05, G06, G12, G13; screen's daily unit is to be read and recorded; rate = 14 JOD per 8-hour day (=1.75 JOD/hour), no allowance.
3. **Payroll rules before any import.** Set rules only in a cloned client/site profile or another client/site/contract scope; never edit the system rule set. Run completeness, dry run, activation preview, then activate. Shifts: `hours × C ÷ required` with PH days excluded from required hours; OT ×1.25, rest-day work ×1.25, PH work ×1.5, all on the basic denominator; rest proration off (**BR-6a**); no holiday allowance; general allowance D prorated by positive-basic days / pattern workdays. Daily wage: 1.75 JOD/hour basic; OT flat 1.00 JOD/hour; rest-day work flat 1.00 JOD/hour is not expressible (**G-54**, none occurs on K); rest proration off; no holiday allowance; nominal day 8. Record the exact A-10 choices and closest supported values for anything the screen cannot express; cite existing G-IDs. Read effective parameters once and resolve them for one GAS1, one GAS2, and one K contract.
4. **Public holidays.** Add May 25–30, 2026 to the client-owner holiday calendar for the GAS shift patterns only; May 1 stays ordinary for everyone. Inspect A-8 / R-2 scope. If the only supported calendar is legal-entity-wide and also marks K, use it and record the offered scope and the K day classes under **G-64**. Read the May 25–30 day class for one GAS1, one GAS2, and one K contract.
5. **Shift types, cycles, and assignments.** From `punches/README.md`: `gas1-day-12h` 08:00–20:00, `gas2-night-12h` 20:00–08:00 next day, and `k-day-8h` 08:00–16:00; no breaks. GAS1 is 4-on / 4-off anchored 2026-04-28; GAS2 is 4-on / 4-off anchored 2026-04-24; K works every day 8 hours. Assign all contracts from 2026-05-01. Read May roster work/rest dates against the README and required hours 156 / 144 / 248.
6. **Hire-date placeholders.** Through E-2, set G01, G03, G04, G07, G08, G09, G10, G15, G16, and G17 to 2026-01-01 before SS enrollment and E-9. Reason: `QA placeholder — hire date is a client input (GAS May 2026 coverage)` (**CONVENTION HIRE-PLACEHOLDER**).
7. **Social Security.** Enrol exactly those 10 people at registered wage 290 JOD once per person; G11, G14, and all K contracts remain unenrolled (**CONVENTION SS-BK**). Set P-8 bounds before any P-2: effective 2026-01-01, ceiling 3733.0000 JOD, floor unset, employee rate 0.075000, employer rate 0.142500, following the earlier May runs.
8. **Income tax.** Load repository Jordan-2026 brackets as a labelled **WORKAROUND** under G-28; do not represent the values as client-confirmed.
9. **Advances.** After the hire-date actions, E-9 current advances have principal = installment, first due period May 2026: G01 100, G04 70, G07 50, G08 200, G09 50, G15 50, G17 50 JOD; total 570 JOD (**CONVENTION ADV-BL**). Read back each installment schedule.
10. **Allowances and leave.** General allowance D only on the 12 shift contracts. No personal allowance, bonus, فروقات, deductions, sick leave, or annual leave. G14's 48 sick hours have no dates and are not entered. Read all contract money inputs.
11. **Approval chain and OT authority.** Create the daily-sheet chain before any sheet exists, with owner-role stations and no super-admin station. The next stage uses the entity-scoped project manager for OT authorization (**G-75**); ensure the seeded/created PM exists and has legal-entity scope (and the minimum GAS site/department scope needed for roster administration).
12. **Device and badges.** Create one device for the GAS site and map each person to the badge from `punches/manifest.json`.

The final stage-1 setup and read-back outcomes follow.

## Stage 1 final world read-back and stop point

The working database was restored from `_snap_p0`; the completed pre-import world was captured in `tajwal_qa_gas05_202605_snap_world` at 2026-10-14 18:06:38 Asia/Amman. The independent final read-back passed and is in [`system/world.json`](system/world.json). The stack was stopped after the snapshot. The read-back confirms 17 people, 17 contracts, zero daily sheets, zero device punch events, and no import.

### Objects and creating roles

- **U-152 / administrator:** created client `شركة العطارات للتشغيل والصيانة (OMCO)`, site `العطارات — مشروع الغاز`, department `GAS CYLINDER`, job title `عامل` (CONVENTION JOB-TITLE, Sheet1 SI-019), and the project-manager scope grant through A-13. The site has an attached `Attarat GAS payroll — May 2026 QA-GAS05-PAYROLL` profile. It is payroll-only: zero work-package contracts and zero billed contracts.
- **G-29 scoped accounts:** seeded through `pnpm -C api db:seed:qa` using `qa-org.json`: `QA-GAS05-HR`, `QA-GAS05-PAYROLL`, `QA-GAS05-SUPERVISOR`, `QA-GAS05-CLIENT`, and `QA-GAS05-DEPARTMENT-HEAD`. Their roles/scopes are captured in `system/world.json`. U-140 is the project manager with legal-entity, site, and department scopes, for the chain and next-stage G-75 OT authorization.
- **QA-GAS05-HR:** created and approved the 17 people and 17 primary contracts; entered the ten E-2 hire placeholders; enrolled the ten specified people in SS once each; created general allowances, the seven advance plans, and the 17 site-scoped badge identifiers. The specified hire placeholders are 2026-01-01; other people retain the 2026-05-01 contract-start hire date. SS enrollment dates read back as 2026-05-01 (contract start), with registered wage 290 JOD for each enrolled person.
- **U-140 / project manager:** set the three shift types and pattern cycles, created all three May patterns, created the client-scoped daily-sheet approval chain through A-14, and created the site's one synthetic device. U-140 also ran A-9 completeness, dry run, activation preview, and activation as the permitted project-manager owner role.
- **QA-GAS05-SUPERVISOR:** assigned all 17 contracts to a pattern from 2026-05-01.
- **QA-GAS05-PAYROLL:** cloned/configured the GAS05 payroll profile in A-10/A-11; created the rule rows with site and attendance-type selectors. This actor reconciled and posted the E-9 advance batch. The tax workaround was loaded from the repository seed.

### Contracts and money inputs

All contracts are primary, start 2026-05-01, and have no end date (CONVENTION EMPLOYMENT-DATES). The complete per-contract source cells, persisted money fields, and read-backs are in `system/world.json` under `moneyInputsByContract`.

| People | Type / pattern | Contract rate | General allowance |
|---|---|---:|---:|
| G01, G03, G07, G10, G16 | شفتات / GAS1 | 290 JOD/month | 40 JOD each |
| G04, G08, G09, G14, G15, G17 | شفتات / GAS2 | 290 JOD/month | 40 JOD each |
| G11 | شفتات / GAS2 | 300 JOD/month | 50 JOD |
| G02, G05, G06, G12, G13 | يوميات / K | 14 JOD/day for an 8-hour day = 1.75 JOD/hour | none |

No personal allowance, bonus, فروقات, deductions, sick leave, or annual leave was entered. G14's 48 sick hours remain unentered because the client supplied no dates. The contracts preserve monthly salary C for the daily-wage people as source data; their contract rate is 14 JOD/day and the monthly salary is not used to price their daily work.

### Shifts, patterns, and holiday calendar

Shift types read back as `gas1-day-12h` 08:00–20:00, `gas2-night-12h` 20:00–08:00 with next-day end, and `k-day-8h` 08:00–16:00; each has no break. Assignment start is 2026-05-01. The monthly schedule agrees with `punches/README.md`:

| Pattern | May assigned shift days from the README | Displayed classes after holiday overlay | Required hours |
|---|---|---|---:|
| GAS1 (G01) | 1, 6–9, 14–17, 22–25, 30–31 | 13 work days, 2 public holidays (25, 30), 16 rest days; 26–29 are rest | 156 |
| GAS2 (G04) | 2–5, 10–13, 18–21, 26–29 | 12 work days, 4 public holidays (26–29), 15 rest days; 25 and 30 are rest | 144 |
| K (G02) | every day, 8 hours | 25 work days, 6 public holidays (25–30), no rest days | 248 scheduled; 200 non-PH work-class hours |

A-8 exposed an annual **legal-entity** calendar only; it offered no client, site, department, attendance-type, or pattern selector. The calendar contains Independence Day on May 25 and the five-day Eid al-Adha block May 26–30. May 1 remains ordinary. Because the only available scope overlays K as well as GAS1/GAS2, the K PH classes remain as the explicit G-64 fallback for the next stage. The read-back by person and day is in `system/world.json` under `publicHolidays.dayClassReadbackByPattern`.

### Payroll rules and resolution

The configured rules target the GAS site plus attendance type (shared SS rules target the GAS site). The p0 system-rule content digest is identical before and after: `38f2169cd36e3cf6527e922535c9fbc7`. The A-9 activation response returned an active **system-kind** version-2 snapshot named `Tajwal — system rule set v1`, effective 2026-05-01; its pay-rule rows carry GAS site selectors and the resolved samples below use those site-scoped rows. The original p0 rules' content did not change, but the prior system row was marked superseded by the activation workflow. This is the exact behavior observed; the UI did not return an active ruleset whose catalog `kind` was `site_profile`.

| Rule scope / kind | Effective parameters |
|---|---|
| Site + attendance type شفتات — `pay_model` | Enabled; basic is hours × monthly contract rate ÷ assigned required hours; premium denominator source `basic` (GAS1 156 h; GAS2 144 h; PH excluded from required hours). |
| Site + شفتات — `ot_rule`, `rest_day_multiplier`, `ph_multiplier` | OT ×1.25; rest-day work ×1.25 (PD-428); PH work ×1.5 (PD-383); each premium uses the basic denominator. |
| Site + شفتات — `rest_proration`, `holiday_allowance` | Rest proration disabled (`weighting=none`, nominal day 12 h); holiday allowance disabled/source `none`. |
| Site + شفتات — `allowance_proration` | Enabled; closest offered `worked_days ÷ pattern_days`, 2 decimal places, capped at 100%. Effective May denominator read-back is 13 for GAS1 and 12 for GAS2. |
| Site + attendance type يوميات — `pay_model` | Enabled; fixed site rate 14 JOD/day, `day_divisor=8`, resolving to 1.75 JOD/hour. |
| Site + يوميات — `ot_rule`, `rest_day_multiplier`, `ph_multiplier` | OT is `flat_per_hour` at 1.00 JOD/hour. Flat 1.00 JOD/hour rest-day work is not offered; A-10 only offers a multiplier, so the closest is 0.5714 × 1.75 = 0.99995 JOD/hour (G-54); no K rest-day work is scheduled. PH multiplier is disabled for K. |
| Site + يوميات — `rest_proration`, `holiday_allowance` | Rest proration disabled (`weighting=none`, nominal day 8 h); holiday allowance disabled/source `none`. |
| Site + attendance type — `allowance_proration` | A-10 offers only numerator `worked_days`, denominator `pattern_days`, rounding 2, cap 100%; it has no positive-basic-days numerator or fixed pattern-workday denominator. K has no allowance; the legal-entity holiday overlay makes its effective `pattern_days` denominator 25 rather than 31 (G-64). |
| Site — `ss_policy`, `ss_allocation` | SS enabled from registered wage; 7.5% employee / 14.25% employer; 16-day threshold. Allocate once on the primary contract, falling back to earliest active contract. |

The A-9 completeness report returned 0 errors and 0 warnings across 17 subjects. The May dry run completed with zero rows and 25 skipped subjects because the cohort form cannot price the contract-rate `shifts`/`daily_wage` pay models; it also reported the profile's pre-activation `effective_from` as 2026-10-14, so May was before that dry-run effective date. The activation preview allowed the explicit 2026-05-01 effective date and activation returned HTTP 201. Resolved samples: G01/GAS1 = 290 ÷ 156 = 1.85897436 JOD/hour; G04/GAS2 = 290 ÷ 144 = 2.01388889 JOD/hour; G02/K = 14 ÷ 8 = 1.75 JOD/hour. The full resolved rules and parameters are in `system/world.json` under `payrollRules`.

### Statutory setup, advances, approvals, and device

- **Social Security:** P-8 bounds are effective 2026-01-01 with floor unset, ceiling 3,733 JOD, employee rate 7.5%, and employer rate 14.25%. Exactly G01, G03, G04, G07, G08, G09, G10, G15, G16, and G17 are enrolled once at registered wage 290 JOD. G11, G14, and all five K contracts are not enrolled. Enrollment start read-back is the contract start (2026-05-01).
- **Income tax:** six Jordan-2026 brackets from the repository seed were loaded as the labelled G-28 WORKAROUND; values remain unconfirmed GAS customer statutory data.
- **E-9 advances:** one current advance per G01 100, G04 70, G07 50, G08 200, G09 50, G15 50, G17 50 JOD. Each has one scheduled 2026-05 instalment equal to its principal; total principal and May recovery are 570 JOD (CONVENTION ADV-BL).
- **Approval chain:** U-140 created a client-scoped chain before any sheet existed. Its required stations are site supervisor → department head → HR → client representative; no super-admin station. U-140's entity/site/department scopes are present for G-75 next-stage OT authorization.
- **Device and badges:** U-140 created `GAS05-GAS-SYNTH-01` (`Attarat GAS May Synthetic`) for the GAS site. QA-GAS05-HR mapped 17 site-scoped badges, `GAS-G01` through `GAS-G17`, to the matching people.

### Snapshot, databases, stack, and lane metrics

- Snapshot: `tajwal_qa_gas05_202605_snap_world`; metadata is in `snapshots/tajwal_qa_gas05_202605_snap_world.json`. The snapshot read-back passed after shutdown.
- Final DB inventory is in `sql/stage1-database-inventory-final.txt`; final port check is in `sql/stage1-listeners-final.txt`. The inventory lists the retained main DB and `_snap_p0` / `_snap_world`; the exact smoke clone `_snap_smoke_actions` was created and dropped during stage 0. No other GAS05 database was created or dropped.
- Stack commands remain the stage-0 `bootstrap-stack.sh`, `start-stack.sh tajwal_qa_gas05_202605`, and `stop-stack.sh tajwal_qa_gas05_202605` commands above. API 3620 and app 4793 are stopped at this stage's end. The worktree revision remains `898190b89eee3203439172aa4c1b4b34eb90fe01`.
- Lane metrics output is `data/stage1-lane-metrics.json`.
- The A-11 reusable action was extended to select a long profile title by `profileId`/`data-row-key` and verify the card text. `tools/e2e/actions/smoke-a11-profile-id.ts` passed 1/1. No new business action was added. The A-8 holiday-calendar action and its smoke were already added during accepted stage 0 and were reused here.



## Stage 2 — import, queues, approvals, one P-2, final stop

The source state was restored from tajwal_qa_gas05_202605_snap_world; all UI work stayed on the guarded tajwal_qa_gas05_202605 database and owning scoped roles. API 3620 and app 4793 were stopped at the end. No product code was edited.

### Import and queue decisions

- T-5 two-person smoke file was imported before the full file. Its 48 events formed 24 resolved pairs with no held/quarantined event. G04 GAS2 night pair 20:00–08:00 on May 26 retained entry date May 26 and PH class. The G04 May29→30 boundary pair retained May29 entry date and was handled through the BR-5a midnight decision. Full import added 228 unique events from 276 source rows, ending at 138 active pairs and 0 quarantines.
- One T-7 checkpoint read 37 open rows and item detail for each. 34 were roster_mismatch: 17 May summaries totaling 234 sidecar shortfall/absence person-dates and 17 September summaries produced by open-ended contracts (lesson 24). They remain unacknowledged because the source gives no missing-hour reason. The other three were source OT queue rows (G12 May16, G02 May18, G12 May18); they were authorized through A-17. The item-level class/evidence file contains all 37 rows.
- U-140, the entity-scoped project manager, authorized exactly 13 person-date OT rows / 50.12 h; QA-GAS05-SUPERVISOR was requester. Reason: تفويض OT-AUTH — GAS05 May 2026 QA (GAS05 May 2026 synthetic OT authorization). This follows existing G-75; no department-head requester attempt was made.
- Individually accepted 7 rest-day records / 83.45 h; 20 Shift PH records / 223.65 h; and 12 K PH records / 131.48 h. K rows cite the existing G-64 legal-entity calendar overlay.
- The T-2 readiness path named three May29 midnight PH choices: G04, G08, G15. Each detail was read. overtime_first was selected because both candidate routes produced the same buckets and zero weighted-hours delta. Read-back: G04 8 basic / 4 PH h; G08 4 basic / 4 PH h; G15 7.43 basic / 4 PH h.

### Sheets and P-2

All 31 May daily sheets completed their scoped chain supervisor → department head → HR → client with 124 approval actions and no readiness blockers/mismatches. The one P-2 readiness read confirmed the sheet gate, six tax brackets, P-8 bound, hire placeholders, seven advance schedules, and 570 JOD May scheduled recovery. P-2 ran exactly once in audit mode for May: run 01M4XHXKPECH4FE36TB0QWQNG0, sequence 1, completed, 17 payslips, 0 halted slips. Close and payment were not run. Snapshot tajwal_qa_gas05_202605_snap_computed was captured.

### Comparison and known differences

Final attendance totals are 1,586.35 h: 1,156.56 basic, 10.64 OT, 83.45 rest, and 335.70 PH. Written-rule totals are 1,229.13 basic, 50.12 OT, 83.45 rest, and 223.65 PH. The 131.48 K PH h are the accepted existing G-64 overlay; 39.48 h of K OT shift into PH. The remaining 19.43 h class delta is the three synthetic GAS2 May29 BR-5a boundary splits. All 66 payslip status differences and 40 hour-class cells are classified in CSV adapters linked from compare/comparison.md. No new product defect is confirmed. Tax is zero; the 10 enrolled workers each have 21.75 JOD SS (217.50 total); all seven May advance instalments total 570 JOD; all 17 person-level INV-12 nets are positive.

### Stage 2 evidence and database state

Read-backs: system/payslips.json and system/attendance.json. One run-only result: data/stage2-gas05-p2-run.json. Snapshot inventory: tajwal_qa_gas05_202605, tajwal_qa_gas05_202605_snap_p0, tajwal_qa_gas05_202605_snap_world, tajwal_qa_gas05_202605_snap_imported, tajwal_qa_gas05_202605_snap_sheets_approved, tajwal_qa_gas05_202605_snap_computed. The exact temporary tajwal_qa_gas05_202605_snap_smoke_actions clone was created from _snap_p0 for the stage-0 action smoke and dropped by exact name. No other database was created or dropped. Final port evidence: sql/stage2-listeners-final.txt.

Lane metrics use 23 verdict units because the single reference row K-101–K-106 expands into six cases. Output: data/stage2-lane-metrics.json.
