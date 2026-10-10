# Code refactor equivalence harness

The harness freezes the seeded estate at the BEFORE migration head, recomputes payroll
and billing through the running HTTP API, and writes normalized JSON for deterministic
comparison. It keys people by master job number plus client name and employment start
date, contracts by client name plus start date, and effective versions by name plus
`valid_from`. It omits row ids, codes, run ids/sequences, hashes and timestamps.

## Prerequisites

- Run commands from the worktree whose API build you want to exercise.
- The repository `.env` must configure the local PostgreSQL owner/app roles, session
  secret, and `SEED_DEFAULT_PASSWORD`. Do not print or commit its values.
- PostgreSQL is available on port 5433. `tsx` is supplied by `api` dependencies.
- Reserve a free API port. Examples below use 3411 for BEFORE and 3412 for AFTER.
- Seeded staff login defaults to `U-152`; override with `EQUIV_LOGIN` if needed. The
  account password is `SEED_DEFAULT_PASSWORD`.

## BEFORE run

From the L0 BEFORE worktree:

```sh
cd /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/wt-L0
set -a && . ./.env && set +a
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts build-base
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts clone tajwal_eq_before
DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_eq_before PORT=3411 pnpm -C api dev
```

In another terminal, with the same worktree and `.env` loaded:

```sh
cd /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/wt-L0
set -a && . ./.env && set +a
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts capture \
  --db tajwal_eq_before --api http://localhost:3411 \
  --out /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/L0-equiv/out/before
```

`build-base` creates `tajwal_eq_base`, runs `DATABASE_URL=... pnpm -C api db:migrate`
and `DATABASE_URL=... pnpm -C api db:seed`, records the final migration head and both
durations, then copies the closed database to `tajwal_eq_base_tpl`. It takes about 3.5
minutes on the measured local machine. Clone/capture takes roughly 2–3 minutes per
capture; the per-person month-end balance reads dominate capture time.

## AFTER run

Use the worktree containing the integrated AFTER migrations and API code. Keep the
BEFORE template; clone it, apply only the AFTER worktree's migrations to the clone, then
run that worktree's API on a free port:

```sh
cd <AFTER_WORKTREE>
set -a && . ./.env && set +a
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts clone tajwal_eq_after
DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_eq_after pnpm -C api db:migrate
DATABASE_URL=postgres://tajwal:tajwal@localhost:5433/tajwal_eq_after PORT=3412 pnpm -C api dev
```

In another terminal in `<AFTER_WORKTREE>`:

```sh
set -a && . ./.env && set +a
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts capture \
  --db tajwal_eq_after --api http://localhost:3412 \
  --out /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/L0-equiv/out/after
pnpm -C api exec tsx ../tools/code-refactor-equiv/index.ts diff \
  /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/L0-equiv/out/before \
  /Users/montaser/projects/corex-customers/tajwal-qa-work/lanes-codes/L0-equiv/out/after
```

The capture intentionally exercises August 2026 because that is the seeded payroll and
billing walk, and captures leave balances at June, July and August month ends. Payroll
uses fresh `audit` runs: this is the official non-finalizing version and calls the same
compute function as payment runs. Billing uses its official run endpoint and reads the
resulting B-1 line list. A stable 409 period refusal is recorded by business scope.

Each capture database is a one-use snapshot: payroll runs recompute attendance
classification and persist run results. To repeat a capture, create a fresh clone from
`tajwal_eq_base_tpl`; do not rerun `capture` against a database that has already been
captured. The comparison uses separate fresh clones.

## Whitelist

`expected-diffs.json` is an empty array by default. Add entries as
`{"path":"area[business-key].field","reason":"owner-approved intentional change"}`.
Every expected difference needs a reason. The diff command prints differences grouped by
area and exits 1 for any non-whitelisted difference. For a focused diagnostic such as a
rate mutation, append `--focus rateMatrices`; without `--focus`, the tool compares every
area.
