# QP-8 — scope and environment

## Scope

- Run: **QP-8**, Lane A — environment, DB guard, seeded-data selection and written-rule oracle.
- User-directed model: **gpt-6-luna / high**, routine setup copied from Run 03’s guarded stack. No delegated agents were used.
- Code under test: detached worktree `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8`, HEAD `3dcd8d4a` (`3dcd8d4a` resolved); no application/API/contracts source edits.
- Run folder: `/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/` (untracked; never commit).
- Database activity in Lane A: template0 database creation, migrations, deterministic seed, one guarded p6 seed reset to restore unsigned approval state, snapshots, and read-only baseline queries. **No UI business writes.**
- Baseline aliases suppress source names and database IDs. See [`data/zero-state.json`](data/zero-state.json).

## Environment

| Item | Verified value |
|---|---|
| Worktree | `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp8` |
| HEAD | `3dcd8d4a` (detached) |
| Root `.env` | Copied from `tajwal-approval-wt/.env` into the worktree; ignored, unstaged, never copied to the run folder |
| PostgreSQL endpoint | Copied `.env` host `localhost`, port `5433`; credentials omitted |
| QA database | `tajwal_qa_e2e_qp8` |
| Setup snapshot | `tajwal_qa_e2e_qp8_after_setup`, cloned after unsigned-state reset with zero active source DB connections |
| API | `3800`; listener PID `51554`; PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/api-3800.pid`; detached Screen session `qp8-api` |
| App | `4873`; listener PID `51605`; PID file `/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/app-4873.pid`; detached Screen session `qp8-app` |
| App API upstream | 3800; `x-qa-upstream-port: 3800` checked on `/api/health` |
| Timezone | `Asia/Amman` |

## Build and seed record

- `pnpm install --prefer-offline --frozen-lockfile` completed.
- Root `pnpm exec tsc -b` completed successfully.
- Migrations ran through `scripts/qa-run.sh pnpm db:migrate`: **166 migrations applied**, final migration `1136_retire_billing_approval_override`.
- Clean seed ran through the guard with `TAJWAL_SEED_SKIP_WALK=1`. The flag skips the P5/P6/P7 walk layers, but the full seed still calls `restorePayrollApprovalState()` after phase 6. Read-back found 79 completed approval instances / `supervisor_signed` sheets. To keep the approval test baseline unsigned without dropping seeded P7/P8 references, Lane A then reran the supported `seedThrough('p6', { walk: false })` stage via the guarded runner. It reset all approval instances and left **79 open sheets**, zero approval instances, zero payroll runs, zero billing runs and zero invoices. The reset and state were verified before the final snapshot.
- App production build succeeded (Vite emitted its standard large-chunk advisory).
- The normal API Nest build did **not** pass its type check: `api/src/operations/attendance/grid/grid.service.ts:349` assigns `PersonDayAlert[]` to `GridPersonAlert[]`; the contract type requires `days` and `review_queue_item_ids`, absent from `PersonDayAlert`. Rebuilding `packages/contracts` did not change this. No product code was changed. To start the requested runtime, SWC emitted the API with type checking disabled using `scripts/nest-cli-no-typecheck.json`; this is a runtime setup workaround, not a clean API build. Keep the type error open for the product owner.

## Guard design and proof

- `qa-env.sh` sources only the copied worktree `.env`, rewrites every PostgreSQL URL to `tajwal_qa_e2e_qp8`, aligns `PGHOST`/`PGPORT`/`PGUSER`, forces `PGDATABASE`/`POSTGRES_DB`, removes service/host-address overrides, and sets the worktree and service ports.
- Every migration, seed, build, query, snapshot and service-validation command is invoked through `qa-run.sh`; it calls `guard-db.sh` before running the command.
- `guard-db.sh` permits only `tajwal_qa_e2e_qp8` for normal work. It compares URL, libpq database selector, host, port and user before connecting; then checks `current_database()` in a read-only transaction. Database creation is restricted to the exact target from `template0` through maintenance DB `postgres`. Snapshot creation is restricted to the exact `after_setup` name and requires zero active source connections. The stale first snapshot was removed through the separately guarded `--drop-snapshot` path, which is restricted to that exact snapshot and zero active connections.
- The negative proof is [`data/guard-proof.txt`](data/guard-proof.txt): a supplied URL for `tajwal_dev` was refused with exit code 1 before `psql` was invoked (`psql_invoked=false`, `connection_made=false`). No connection to `tajwal_dev` was made.
- `start-rt-stack.sh` starts both guarded processes in detached Screen sessions so they remain alive after the launcher exits. Guard validation matches each PID file to its listening port, proves process environment names the pinned worktree and isolated database, checks API health, and verifies the app proxy points to API 3800. `stop-rt-stack.sh` validates the same identities before closing only the named QP8 sessions.

## Data selection and open setup items

- Seven seeded clients each have a current client-scoped chain. C-03 and C-04 have an internal-only required chain. C-01 has the external-final chain topology. The seed calls the optional third station `custom` / `project_manager`; plan §8 names its analogous optional station “SE.” The route topology is present, but that label/role is a recorded mapping difference.
- All seven clients have a chain at baseline; U4 must be **DERIVED** by ending C-07’s chain in A-14 for the selected date. Do not describe it as a seed-backed missing chain.
- Seeded actors exist for the external chain at C-01. Internal actor scopes for C-03 and preparer scope for C-07 need Lane B setup through the owning A-13 access workflow. U3 also needs U008’s `site_manager` eligibility at C-03. These access changes are **DERIVED**; no operational approval actor is super-admin.
- C-03/D-022 and C-07/D-030 have generated attendance on the selected August dates but no seeded daily-sheet rows. Verify T-2 exposes those days; Lane A did not insert sheets. If it does not, classify the blocker as environment/setup until the owning UI seed path is established.
- The chosen payroll/billing cohort is C-01/D-003 for August 2026: 152 attendance rows, 27 open sheets. No August accounting-period row exists for that department; the only baseline period row is C-05/D-012, September 2026, closed. Lane B may need to establish the August period through its owning payroll UI.
- The full standard API type-checked build remains open as noted above. The app and SWC API runtime are built; both health checks passed at startup and through the final guard check.

## Repro commands

Run from the detached worktree. Guard helpers live in the external run folder:

```sh
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh --create-from-template0
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh pnpm db:migrate
TAJWAL_SEED_SKIP_WALK=1 /Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh pnpm db:seed
TAJWAL_SEED_SKIP_WALK=1 /Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh pnpm -C api exec tsx -e "import { seedThrough } from './db/seed/index.ts'; import { closePool } from './src/platform/db/pool.ts'; import { closeOwnerPool } from './db/seed/owner-pool.ts'; (async()=>{ await seedThrough('p6', { walk: false }); await closePool(); await closeOwnerPool(); })().catch(e=>{ console.error(e); process.exitCode=1; });"
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh --snapshot tajwal_qa_e2e_qp8_after_setup
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/start-rt-stack.sh
/Users/montaser/projects/corex-customers/tajwal/qa/approval-routing-runs/2026-10-01-qp8/scripts/qa-run.sh --api --app true
```

The p6 reset command used after the full seed is recorded in the seed section; `scripts/qa-run.sh` remains required for all database commands.
