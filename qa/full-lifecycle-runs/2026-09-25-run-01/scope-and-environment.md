# Scope and environment

## Run identity

- Run: `2026-09-25-run-01`
- Date: `2026-09-25` (Asia/Amman)
- Product worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r01`
- Worktree commit: `2767bd71bbb9e9bc18e5930f9d5a3150fa37f653` (detached at the requested revision)
- Source period: `2026-07-01` through `2026-07-31`; source export window ends `2026-08-01 23:59:59`.
- Node: `v26.8.1`; pnpm: `11.0.8`.
- Postgres: `16.14 (Debian 16.14-1.pgdg13+1)`, 64-bit.
- Postgres endpoint: `localhost:5433` (the Docker Compose Postgres service); the isolated database used here is `tajwal_qa_e2e_r01`.
- System/business timezone: `Asia/Amman` (UTC+03 on the run date). QA `TZ=Asia/Amman`, source/application business timezone is `Asia/Amman`, and PostgreSQL session timezone is `UTC` (`api/src/platform/db/pool.ts` sets `options=-c timezone=UTC`).
- Cached Playwright Chromium for later lanes: `/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`.

## Isolation and environment selectors

All migrations, seed commands and the API start were routed through `scripts/qa-run.sh`. It sources `scripts/qa-env.sh`, then runs `scripts/guard-db.sh` before exec. The guard scans all environment values that begin with `postgres://` or `postgresql://`; every such URL is rewritten to database `tajwal_qa_e2e_r01`. It rejects any non-QA database name and checks `current_database()` when the database exists.

Source inspection covered `api/src/platform/db`, `api/src/main.ts`, `api/db/seed`, and the migrate/reset CLI files:

| Selector | Product use | QA resolution |
|---|---|---|
| `DATABASE_URL` | Owner URL outside tests; runtime app URL is derived from this URL with the app role credentials | Path rewritten to `tajwal_qa_e2e_r01` |
| `TEST_DATABASE_URL` | Selected when `NODE_ENV=test` or `VITEST=true`; also read by the reset CLI | Rewritten to `tajwal_qa_e2e_r01` |
| `APP_DATABASE_ROLE`, `APP_DATABASE_PASSWORD` | Credentials placed on the selected URL for the API pool | Values remain private; they do not select a database |
| `DATABASE_POOL_MAX` | API pool size | Retained; does not select a database |
| `PORT` | `api/src/main.ts` API listener; default 3000 | `3100` |
| `QA_EXPECTED_DB`, `PGDATABASE` | Guard / libpq for the one-time QA database create command | `tajwal_qa_e2e_r01` |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGSSLMODE` | libpq fields derived from the sourced URL for `createdb`/`psql` | Derived from the QA-rewritten URL; values never logged |
| `POSTGRES_DB` | Container environment name, not selected by API source | Set to `tajwal_qa_e2e_r01` |
| `NODE_ENV`, `VITEST` | Choose owner vs test URL in `dbConfig` | Both URL choices remain guarded and point to QA |
| `TAJWAL_SEED_SKIP_WALK` | Seed walk switch | Set to `1` only for the seed invocation |
| `SEED_DEFAULT_PASSWORD` | Seed account password input | Used by seed; value is not recorded or printed |
| `CLASSIFICATION_REQUEST_AUTO_DRAIN_DISABLED` | API background classification-drain switch | Unset in QA environment, so automatic drain is enabled |
| `BUSINESS_TIMEZONE`, `TZ` | Business-day calculations and process timezone | `Asia/Amman` |

`DATABASE_URL` and any exported PostgreSQL URL were never printed. The API process listens on 3100; the app server listens on 4273. The built app API base is the relative `/api` path (`app/src/api/client.ts`); no `VITE_*` API base variable is used. The Node static server proxies `/api` to 3100, including streaming `/api/events`.

## Build, database, and seed

- `pnpm install --prefer-offline --frozen-lockfile`: completed.
- `pnpm exec tsc -b`: completed.
- `pnpm -C api build`: completed.
- `pnpm -C app build`: completed (Vite emitted its usual large-chunk notice; build exit was successful).
- Created new `tajwal_qa_e2e_r01` from PostgreSQL `template0`; it was not cloned from `tajwal_dev`.
- `pnpm -C api db:migrate`: completed through `qa-run.sh`; 103 migrations applied.
- `TAJWAL_SEED_SKIP_WALK=1 pnpm -C api db:seed`: completed through `qa-run.sh`.
- The base seed retains its four requested accounts by role: U-152 `super_admin`, U-133 `hr`, U-104 `payroll_accountant`, and U-140 `project_manager`. Base rule/policy templates and holiday calendar are present. `payroll_run` count is 0; seeded walk/payroll/close history was skipped.

### Seed baseline (before any UI data entry)

| Entity/table | Rows |
|---|---:|
| clients | 7 |
| sites | 8 |
| persons | 261 |
| users | 10 |
| employment contracts | 286 |
| attendance import batches | 13 |
| payroll runs | 0 |
| rule sets | 1 active, 5 draft (1 system and 5 site-profile sets) |
| holidays in the 2026 calendar | 15 |

Rule rows by kind (all six rows per listed kind, except `pay_model` with nine):

| Rule kind | Rows | Rule kind | Rows |
|---|---:|---|---:|
| `absence_policy` | 6 | `allowance_proration` | 6 |
| `billing_ot` | 6 | `billing_recognition` | 6 |
| `classification_source` | 6 | `correction_policy` | 6 |
| `eos` | 6 | `fingerprint_exempt_policy` | 6 |
| `grace_policy` | 6 | `holiday_allowance` | 6 |
| `income_tax` | 6 | `lateness_policy` | 6 |
| `leave_policy` | 6 | `midnight_ph` | 6 |
| `ot_authorization` | 6 | `ot_rule` | 6 |
| `pay_model` | 9 | `ph_multiplier` | 6 |
| `qualifying_day` | 6 | `queue_sla` | 6 |
| `rest_day_multiplier` | 6 | `rest_proration` | 6 |
| `rounding` | 6 | `ss_allocation` | 6 |
| `ss_policy` | 6 | `transition_day` | 6 |

The seed includes these 26 distinct rule kinds. `absence_policy` is enabled with `incomplete_day=pending`. `ot_authorization` is enabled with `mode=required`. QA seed contains no July 2026 holiday; its full 2026 list is below. These are seed values, not customer-confirmed calendar/policy decisions.

Lane B's guarded, read-only QA database query recorded `legal_entity.ot_authorization_gate_from = 2026-01-01`. The gate is effective before July 2026, so the seeded `required` policy treats July overtime as unauthorized unless an authorization is recorded. No authorization was created in this lane.

| 2026 date(s) | Seeded holiday |
|---|---|
| Jan 1 | رأس السنة الميلادية |
| Jan 16 | الإسراء والمعراج |
| Mar 20–23 | عيد الفطر |
| May 1 | عيد العمال |
| May 25 | عيد الاستقلال |
| May 27–30 | عيد الأضحى |
| Jun 17 | رأس السنة الهجرية |
| Aug 26 | المولد النبوي |
| Dec 25 | عيد الميلاد المجيد |

The base seed has one Phosphate-like client, one Phosphate/Shidiya-like site, and 39 persons attached to that client’s contracts. Before Lane B, the proposed QA client code `QA-PHX`, site code `QA-PHX-S1`, and exact fake display names did not exist in the QA database (zero collisions). Lane B then created the QA customer, site and department through the UI; guarded verification found one `QA-PHX` client.

## Development database safety snapshot

The only `tajwal_dev` access in this lane was a separate, clearly-labelled read-only SELECT transaction. Counts and max identifiers/creation timestamps for client, person, employment contract, import batch, and payroll run were saved to the private file `tajwal-qa-work/private/dev-snapshot-before.json`. The public summary is that five tables were snapshotted before QA execution; no business-data write was sent to `tajwal_dev`. The snapshot file is private scratch, not in the run folder.

## API and app proof

- API: detached PID `93833`, port `3100`, log `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3100.log`, PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3100.pid`.
- App static/proxy server: detached PID `94146`, port `4273`, log `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4273.log`, PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4273.pid`.
- API `/api/health` returned `200` on 3100. App `http://localhost:4273/api/health` returned `200`, with the verification header `x-qa-upstream-port: 3100`.
- Final guard method: API PID file matched the listener on 3100 and was not the listener on 3000. No pooled API connection was open at the moment of the check, so the guard verified the API PID’s sanitized process environment contains QA database path + `PORT=3100` + `PGAPPNAME=qa-api-3100`, paired with a successful `current_database()` query to QA. The app guard verified PID/port 4273 and the proxied health response’s upstream marker 3100.
- The development services on 3000/5173 were not stopped, restarted, or called.

## Lane C rule-resolution and close context

- Guarded read-only rule resolution confirms `legal_entity.ot_authorization_gate_from = 2026-01-01`; the active system `ot_authorization` rule is `required`. No OT authorization was created. T-7’s `accepted_unauthorised` disposition left all 22 OT items unpaid and removed their close-blocker status.
- Guarded read-only site resolution found `QA-PHX-S1.profile_id IS NULL`. The product used the active system `rest_day_multiplier=1.5000` and `ph_multiplier=1.5000`; the independent shifts rules baseline remains rest ×1.25. A-2 exposed a profile selector only during new-site creation, with no existing-site edit path; A-11’s “apply to site” control was disabled. No profile/configuration change was made. See `data/C03-site-profile-ui.json`, `data/C03-active-rule-rows.json`, and `data/C03-rule-resolution.json`.
- Guarded read-only `close_policy` resolution for QA-PHX-D1 found no department-specific policy. The legal-entity default, valid from 2026-01-01, names `payroll_accountant` as proposer and `hr` as approver. P-11 therefore showed U-152’s approve control disabled despite the broader matrix permission; the period remained proposed. See `scripts/C04-close-policy.sql`, `data/C04-close-policy-readonly-verification.txt`, and `data/C04-p11-U152-approval-fallback.json`.
- C01 created audit, post-audit, and payment versions through P-2, but all four payment slips are halted (`ss_pot_missing`). No completed or frozen payment snapshot exists. C04 used UI blocker overrides only to clear the four `negative_net` close blockers with notes that the slips remain stopped/unpaid; it did not change payslips or authorize OT. The period was proposed, not closed.
