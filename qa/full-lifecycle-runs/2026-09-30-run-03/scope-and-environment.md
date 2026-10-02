# Run 03 — scope and environment

## Scope

- Run: **03**, Lane A (environment, guard, real-data selection, independent oracle), Lane B (UI lifecycle through AC-1), and Lane C (payroll through close and post-close).
- Period/cohort: **Phosphate, July 2026, four real source employees**, pseudonymised as QA-E01..QA-E04.
- Code under test: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03`, commit `d2ee4f27d770e75661488abf9cb2f115d2f2d09a`.
- Run folder: `/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03/` (untracked; do not commit).
- Real-name crosswalk/raw source extracts: `/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/` only.
- Lane A prepared the stack and reviewable source/oracle/setup artifacts without UI business writes. Lane B initially hit the seeded September close at A-9. After the orchestrator ruling, it reopened that seed fixture through P-11, activated the July rule set through A-9, and completed role setup, onboarding, contracts, roster/device mapping, T-5, attendance review, and AC-1. Lane C corrected the R-2/R-5 daily mapping, completed payroll → settlement/disbursement → close and post-close probes, and stopped at the final report. Separate action-smoke fixtures remain in the isolated DB and are excluded from the target cohort read-backs.

The period was selected by comparing the supplied source families, not by carrying forward a prior month. Phosphate July is the only located period joining BioTime punches, a customer payroll workbook, per-day hours and a dated employee roster. Other periods each miss at least one core source needed for an independent attendance-to-payroll comparison.

| Candidate period/source family | Punch evidence | Payroll + roster | Public holiday / other evidence | Decision |
|---|---|---|---|---|
| Phosphate — July 2026 | BioTime transaction export; four joined records selected for the cohort. | Matching SALARY, daily-hours and Roster tabs. | Real overnight shifts, multiple patterns, rest-day work, OT, unmatched events and cleanup cases. No July PH, allowance, advance or contract-change document for this cohort. | **Selected.** Strongest joined evidence for import → attendance → payroll and source-total comparison. |
| Maint / Cementra — May 2026 | No matching BioTime punch export found for the payroll cohort. | Payroll and roster evidence exist. | Real holiday/payroll comparisons; attendance is not device-backed for the selected month. | Not selected for the primary device-import journey. |
| JPMC — July 2026 | No matching BioTime event export joined to the payroll cohort found. | Payroll and roster evidence exist. | Useful payroll/roster facts, but no device-to-payroll identity chain. | Not selected. |
| FILO — August 2026 | Client-device attendance export exists. | No matching monthly payroll and employee roster package found for the same cohort/month. | Real overnight split rows; customer payroll oracle unavailable. | Not selected for end-to-end payroll comparison. |
| AMCO — July 2026 | Signed/manual attendance sheets, no BioTime transaction export found. | Some payroll/roster linkage is present. | Manual source evidence does not exercise BioTime import/cleaning. | Not selected for the device-import baseline. |

The cohort is four people because that preserves three roster patterns and the strongest real case diversity without inflating the setup beyond the source-backed records. See [`scenario-matrix.md`](scenario-matrix.md).

## Worktree and service environment

| Item | Verified value |
|---|---|
| Detached worktree | `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03` |
| HEAD | `d2ee4f27d770e75661488abf9cb2f115d2f2d09a` |
| Git status | Clean at initial verification. Final status is dirty only for the requested `tools/e2e/actions/` and `tools/e2e/ACTIONS.md` additions/updates; no `api/`, `app/`, or `packages/` files changed. HEAD remains pinned. |
| PostgreSQL database | `tajwal_qa_e2e_r03` |
| PostgreSQL server | Copied worktree `.env` endpoint, port 5433 |
| API | port 3300; PID `4683`; detached PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3300.pid` |
| App | port 4473; PID `17522`; detached PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4473.pid` |
| App API upstream | 3300, checked through `x-qa-upstream-port: 3300` |
| Timezone | `Asia/Amman` |

The database was created fresh from `template0`; migrations then applied through the guarded wrapper (138 migrations); the clean-install seed ran with `TAJWAL_SEED_SKIP_WALK=1`. The flag was verified in the current seed code. The flag skips later demo/business-walk seed stages; it does not remove the normal reference/system and base fixture rows.

[`data/zero-state.json`](data/zero-state.json) is the guarded read-only baseline. It records 7 seeded clients, 7 commercial contracts, 261 seeded people, 286 seeded employment contracts, 5,873 attendance records, 9,268 punch events and 297 pattern assignments. Classification runs, payroll runs, payslips, settlements and payment instructions are 0. Actual read-only selectors for the planned Run 03 client/commercial contract/site/department, four employee master-job aliases, their contracts and attendance all returned 0; payroll-run and payslip tables are 0 in full. This is a clean-install baseline rather than a literal empty database.

The API and app builds succeeded. The Vite build reported its standard large-chunk advisory; the build completed. Both processes are detached and health checks returned 2xx. The app health proxy returned the expected port header. The QA guard checks the API process’s live `DATABASE_URL` against the target, performs its own guarded read-only `current_database()` query, and verifies API health. The API pool closes idle PostgreSQL sessions, so the guard does not require a persistent backend connection.

## Fresh-seed rule profile, July gate, and resolution

After service startup, a guarded read-only query inspected the clean seed’s rule state. It found the active system ruleset effective from 2026-01-01, a `Site profile — PHOSPHATE` draft that is Monthly (salary 600.00), uses `ss_policy.pot_source=full_salary`, and has holiday allowance enabled, plus accounting period **2026-09 closed**. The close comes from the seed fixture in `api/db/seed/p8/close-period.ts`, which runs even with `TAJWAL_SEED_SKIP_WALK=1`; it is absent from a real customer install. The initial A-9 refusal was correct under PD-582 because a closed period anywhere in the legal entity blocks the backdate.

Lane B cloned `PHOSPHATE` to `QA-R03-PHOSPHATE-SHIFTS`, changed the pay model to Shifts, and applied it to `QA-PHX-R03-S1` through A-11. The initial A-9 dry-run returned HTTP 201, 68 evaluated subjects, 0 changes, `effective_from=2026-09-30`, and `period_before_effective=true`; no E-3 cohort contracts existed then. After the initial refusal, P-11 reopened TAD-D03 2026-09 through the UI with reason `RC-P02`, a written note, and a distinct approver. A-9 preview then allowed 2026-07-01 and the owning actor activated the rule set through the UI. A-9 list and read-only SQL show `active` from `2026-07-01`, and July classification and payroll outputs use that profile. A post-activation dry run was requested but not available from the active detail page; this sub-check remains unverified and is recorded as an improvement. See [`data/env-reopen-postcheck.json`](data/env-reopen-postcheck.json), [`data/a9-july-gate.json`](data/a9-july-gate.json), [`data/a9-active-readback.json`](data/a9-active-readback.json), and [R03-001](issues/R03-001.md). The cloned profile retains seeded SS-source and holiday-allowance values; DD-7 remains open.

The original R-2 cycle anchor/phase and pattern-entry choices did not reproduce the source’s daily roster. Cycles/patterns and assignment boundaries were corrected through R-2/R-5 UI, then reclassification ran; comparison of all 403 employee-date assignments against the customer Roster tab found zero mismatches. This was setup/harness, resolved; no roster-generator defect was filed.

At AC-1, QA-E04’s kept July 22 IN was roster-window paired to a T-5-discarded noise OUT, adding 11.95 exact hours and leaving a contradictory open T-7 item. T-6 provided no unpair/replace/mark-stray-IN control; no SQL/API repair was made. This is product issue [R03-002](issues/R03-002.md). Lane C later attempted the source-consistent T-7 discard after July close. The action was accepted while the UI reported `period_closed=false`; the item is resolved but the false pair remains and `payment#1` stays frozen. This is separate product issue [R03-003](issues/R03-003.md).

Lane C completed audit, post-audit and payment; a P-4 comparison for four aliases; one settlement, one synthetic cash instruction with a different-actor hold/release, and a close with a true `SameActor` refusal followed by distinct HR approval. Post-close P-2/P-4 controls were disabled, T-1 showed the month lock, E-3/A-17 returned 409, and the T-5 duplicate reused the original batch. See [`data/c-p4-final-readback.json`](data/c-p4-final-readback.json), [`data/c-p12-settlement.json`](data/c-p12-settlement.json), [`data/c-p11-close-sod-valid.json`](data/c-p11-close-sod-valid.json), and [`data/c-postclose-probes.json`](data/c-postclose-probes.json).

## Guard design and proof

- All migrations, seed commands, build/service starts and future QA/Playwright commands must run through `scripts/qa-run.sh`.
- `qa-env.sh` sources only the copied `.env`, rewrites PostgreSQL `DATABASE_URL`, `TEST_DATABASE_URL` and other PostgreSQL URL variables to the Run 03 database, aligns `PGHOST`/`PGPORT`/`PGUSER`, forces `PGDATABASE`/`POSTGRES_DB`, and removes service/host-address overrides.
- `guard-db.sh` validates URL database names, libpq database selectors and URL host/port/user before its read-only `current_database()` check. It refuses create/reuse/drop; create mode is allowed only for the exact Run 03 target from `template0` through the `postgres` maintenance DB.
- Service verification checks the PID owns the requested port, process environment points to the pinned worktree and Run 03 DB, API health, app-to-API proxy, and API DB activity under application name `qa-api-3300`.
- `data/guard-proof.txt` records the negative proof: a supplied `DATABASE_URL` ending in `tajwal_dev` was refused with exit code 1 before the `psql` shim could run; `psql_invoked=false`, `connection_made=false`.
- **No connection to `tajwal_dev` was made.** No R01/R02/rules/QP-1 database was reused.

During setup, a host/port mismatch was caught before migrations or seed. An empty target-named database had briefly been created on the default port 5432; it was verified to have no connections and dropped. No migration or seed ran there. The isolated database was then created and populated on the copied `.env` endpoint at port 5433. The guard was tightened to compare host, port and user as well as database name before continuing.

## Data handling and oracle basis

- Source workbook hashes and exact tab/row pointers are in `data/source-manifest.json`.
- Only QA aliases, fictitious Arabic names, remapped badges `R03-9301..R03-9304`, and remapped device name/serial are in the run folder. Source dates, times, states, masks, temperatures, work codes, data-source values and event order remain unchanged.
- `data/pseudonymisation-audit.json` records zero source-name/full-header hits in the run folder, four pseudonymised import headers, four remapped badges, and no source badge in an import employee-header slot. The source crosswalk stays private.
- The transformed workbook and CSV are under `data/imports/`; they have the documented T-5 BioTime single-sheet shape. The workbook was uploaded through T-5 using the shared action.
- The independent oracle uses Python standard library only and imports no `api/` or `packages/` code. It applies PRD/decision rules to the pseudonymised customer facts. Written sources and all detailed day/source fields are in `data/oracle-expected.json`; the readable result is `data/oracle-expected.md`.
- The source’s QA-E03 “Eid 1.5” 48-hour label conflicts with July’s calendar and its zero-hours roster dates. The baseline classifies these hours as rest-day work under BR-1/PD-428 and retains the workbook totals for three-way comparison.
- No source document exists for contract changes, an overtime authorization, allowances or advances in this cohort. Those are not invented in the baseline. The PH, authorization and correction variants are separately labeled DERIVED.
- The closed-period issue is an environment/seed fixture observation, not a product verdict. The intended P-11 reopen and A-9 activation paths resolved it without API/SQL writes; the exact PD-582 improvement note is in [`improvements/pd582-seed-closed-period-observation.md`](improvements/pd582-seed-closed-period-observation.md).

## Written-rule status

- **E2E-006 is settled:** the owner ruling of 26 Sep 2026 says a شفتات E-3 contract rate is the monthly salary. Setup and oracle use the customer monthly amount; basic hourly pay is derived as monthly salary ÷ required hours.
- **DD-5 remains open:** the customer corpus does not provide income-tax brackets/exemptions. Net after tax is `null`; headline net is before tax and after employee SS, truncated to 2 decimals.
- **DD-7 remains open:** Shifts SS treatment is inferred as monthly salaried. The figures use written 7.5%/14.25% rates and the 2026 JOD 3,733 cap, conditional on that inference. Customer SS deductions align with 7.5% of source base.

DD-5 and DD-7 limit payroll assertions. C1 therefore compares net before tax and states the conditional Shifts SS assumption; no after-tax verdict is asserted.
