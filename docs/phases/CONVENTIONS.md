# Conventions — binding for every phase and every implementer

Phase 0 turns these into code (scripts, lint rules, migrations, folder layout). Later phases follow them. A brief that contradicts this file is wrong; fix the brief.

## 1. Repository layout (pnpm workspace)

```
tajwal/
  app/                      the React SPA (existing prototype, progressively wired)
  api/                      NestJS modular monolith (PRD §2.3), one deployable
    src/
      kernel/               identity · org · rules · audit · iam   (kernel modules)
      operations/           rostering · attendance · classification
      money/                payroll · disbursement · billing
      surfaces/             workflow · reporting · portals · sync · migration
      platform/             db, migrations runner, jobs (pg-boss), object store, sse, idempotency, errors
    db/
      migrations/           drizzle-kit SQL migrations, numbered, never edited after merge
      seed/                 seed loaders (read packages/seed-data)
    test/
      invariants/           inv-05.spec.ts … one file per PRD-INV
      cases/<group>/        a1-four-id-chains.spec.ts … one file per case-bank case
      authz/                matrix.<module>.spec.ts shards, matrix-coverage.spec.ts, matrix.ts
      gates/p<N>/           the phase gate specs named in gate.md
      perf/                 budget assertions (PRD §7.1), tagged, run on demand
      corpus/               §8.2 parallel-run harness (phase 5)
  packages/
    contracts/              Zod schemas, API types, Money/Hours value types, formatters — shared by api and app
    seed-data/              the deterministic reference data (moved from app/src/data) used by seeds and by the app until each screen is wired
  docs/phases/              this plan
  docker-compose.yml        postgres:16 (dev + test databases)
  package.json              workspace root: gate scripts below
```

Module boundaries follow PRD §2.3 **exactly**: each module exposes one `index.ts` public API; cross-module imports go through it; no cross-module foreign keys except to `identity` and `org`; `classification` never imports `payroll`; `payroll` and `billing` are siblings. A dependency-cruiser (or equivalent) rule enforces the arrow direction in CI.

## 2. Stack (DD-1 as recorded in DECISIONS.md)

| Layer | Choice |
|---|---|
| Runtime | Node 24 (installed), TypeScript strict, ESM |
| API | NestJS 11, REST + SSE, OpenAPI generated from the Zod contracts (`nestjs-zod`) |
| DB | PostgreSQL 16 (`postgresql@16` is installed locally; `docker-compose.yml` for dev/test) |
| ORM | Drizzle ORM + drizzle-kit migrations; **hand-written SQL** for constraints, partitions, grants, and the payroll read models |
| Money & hours | `decimal.js` behind `Money` and `Hours` value types in `packages/contracts`; durations are **integer seconds** in the DB |
| Jobs | pg-boss (Postgres-backed) — payroll runs, imports, report renders |
| Sessions / cache | Postgres (no Redis on the single-VPS deployment) |
| Object storage | `ObjectStore` interface; local-volume adapter now (attachments on a volume separate from the DB disk), S3-compatible adapter later |
| Auth | local identity provider, argon2 password hashes, signed cookie sessions, two realms (`staff`, `external`); MFA hook reserved |
| Tests | Vitest everywhere; API tests run against a real Postgres (`tajwal_test`), migrations applied once per run, **tables truncated per TEST** (`api/test/setup.ts`'s `beforeEach` — this row said «per file» until PD-147 corrected it, and the grain decides how a heavy corpus spec is structured: `beforeAll` data is truncated out from under the first `it()`) |
| Lint | oxlint (already in `app/`) + `lint:money` (a TypeScript-AST check banning bare arithmetic and `round`/`toFixed` on `Money`/`Hours`) + a CI grep for forbidden column names (`INV-2`) |
| Frontend data | TanStack Query v5, React Hook Form, Zod; a typed `api` client in `app/src/api/` generated from `packages/contracts` |
| PDF / Excel | Playwright (headless Chromium) / ExcelJS — phase 8 |

## 3. Database rules

- **Money** columns are `NUMERIC(18,4)`; `settlement.net_payable` is `NUMERIC(18,2)`. **No `double precision`, no `real`, no `float` anywhere.** A migration lint fails the build on those types.
- **Durations** are `INTEGER` seconds. Hours exist only as a `Hours` value type derived at the edge.
- **Validity time** uses `valid_from`/`valid_to` (`valid_to NULL` = open-ended) or `daterange`; overlaps are prevented with `EXCLUDE USING gist` (`btree_gist` extension). **Decision time** is the rule-set version snapshotted on the payroll run. **Transaction time** is `timestamptz` on append-only tables. (PRD §3.4)
- **All business dates are computed in `Asia/Amman`.** The DB session timezone is UTC; conversion happens in one helper (`platform/time.ts`), never ad hoc.
- **No hard delete.** The application role has no `DELETE` grant on business tables; archival is a status column. (`INV-10`)
- **Append-only tables** (`audit_event`, `exception_ledger_entry`, `resolution_trace`, `punch_event`): no `UPDATE`/`DELETE` grant for the application role.
- **Activated rule sets are immutable** (`INV-15`): a trigger rejects `UPDATE` on `rule_set`/`rule` when `status = 'active'` or later.
- **Partitioning at creation**: `punch_event` (monthly on `punched_at`), `resolution_trace` (monthly on `computed_at`), `audit_event` (monthly on `at`). Retrofitting is a downtime event; creating them partitioned is free. (PRD §7.4)
- **Every scoped table carries `legal_entity_id`** (the reserved «الشركة» dimension, third meeting §2.4), defaulting to the single seeded row.
- **Naming**: snake_case tables and columns; singular table names as in PRD §3.2; FK columns `<table>_id`; enum-like columns are `TEXT` with a `CHECK (col IN (...))` so a new value is a migration, not a redeploy of a Postgres enum.
- **Migrations** are numbered `0PNN_<slug>.sql` where `P` is the phase digit and `NN` runs 00–99 within the phase (phase 0 uses `0001`–`0099`, phase 1 `0100`–`0199`, … phase 8 `0800`–`0899`), one concern each, never edited once merged; a fix is a new migration in the same phase range. Each phase `spec.md` names its migrations with these numbers. Each migration has a matching down script only when a phase gate demands reversibility (phase 0 says which).
- **Forbidden column names** anywhere except the projection namespace: `required_hours|matloob|target_hours|mandatory_hours` (`INV-2`). CI greps for them.

## 4. API rules

- Base path `/api`. Resources as in PRD §12.1; new endpoints follow the same nouns.
- **Every mutating endpoint accepts `Idempotency-Key`** (stored in `idempotency_key` with the response hash; a replay returns the stored response). Offline replay (`POST /api/sync/outbox`) depends on this.
- **Every money-producing response carries `trace_id`.**
- **No write path to a projection**: `required_hours`, `roster_hours`, `transition_days` are `GET`-only. No service method accepts them as arguments.
- **No bulk change without a preview**: paste returns a diff, batch approval returns its exclusions, a flip returns the المطلوب and pay delta. A bulk endpoint that only says "ok" is a defect.
- **Aggregates are computed server-side over the full set and state their row count** (`INV-9`): every list/total response has `{ rows, total_row_count, totals: {...} }`.
- **Errors** use one envelope `{ code, message_ar, message_en, details, trace_id }`; domain halts (e.g. `AmbiguousRuleResolution`) are `409` with both rule ids in `details`.
- **Data scope is a mandatory predicate** applied in the repository layer for every operations/money query; a query without a scope context throws in tests. **As of 6 Sep 2026 this is a claim, not a fact**: `WriteContext` carries no legal entity, `repository.ts:62` describes a `scoped()` call `writeAudited` never makes, and three attendance modules each wrote their own `scopedByLegalEntity`. Until carried-forward 41 closes it, the tenancy probe in §5 is the only thing that enforces this line.
- **Field visibility is projection filtering server-side**; the UI reflects it, never implements it.
- **Reads are not audited** (PD-620, owner 30 Sep 2026): `audit_event` records writes, approvals, overrides and other sensitive state-changing actions only — never list, detail, report, preview or export reads.
- SSE (`/api/events`) for job progress (payroll runs, imports) and notifications.

## 5. Testing rules

- **Invariant tests attempt the violation and assert it is impossible** (constraint error, permission error, halt) — not merely absent. Two are detective by design (`INV-4` cross-record, `INV-9`) and their tests say so in their name.
- **Case-bank tests carry their case id in the filename and describe** (`a1-four-id-chains.spec.ts`, `describe('A1 …')`) and cite the requirements.md line they come from.
- **Golden numbers come from the corpus, never from the implementation.** A test that asserts a number the implementer computed is not a test.
- **A fixture may create the subject of a test, never its outcome.** If a spec asserts a row, a column or a side effect, the code under test must be the thing that produced it, reached through the module barrel. A spec whose fixture writes the column it asserts is green for every implementation and is a defect (P3-FIX-05; ORCHESTRATION §2.5 A).
- **Every spec is shown to fail before it is trusted**: red for the right reason before it commits, and red again when the reviewer knocks out the line that made it green before the diff lands (ORCHESTRATION §2.4 step 3a).
- **Every route that addresses an entity-scoped row by id has a tenancy probe**: one call as a session in a second legal entity, against the first entity's id, asserting 404 in the error envelope. `asStaff()` cannot see this; use `asStaffOf(legalEntityId)` (P3-T29).
- **A pin without a source is a PD waiting to happen.** A status code, operator, boundary or count a spec asserts cites the PD, spec line or corpus fixture it comes from in the file header (PD-128, PD-178, PD-183).
- Performance tests are real measurements against the seeded dataset (`api/test/perf`), tagged `@perf`, excluded from `pnpm gate` and run by the phase gate.
- During iteration, target the affected spec with `pnpm -C api test <spec>` / `pnpm -C api test -- <spec>`, or use `pnpm -C api test:changed` / `pnpm -C api test:related <source>`; use the same commands with `-C app` for frontend work. Run the full suite at gates and merge.
- A lane database starts from this recipe; substitute the name printed by `db:test-clone` when needed:
  ```sh
  pnpm -C api db:test-template
  pnpm -C api db:test-clone tajwal_test_speed
  set -a; . ./.env; set +a
  export TEST_DATABASE_URL="${TEST_DATABASE_URL%/*}/tajwal_test_speed"
  ```
  `pnpm -C api db:test-prune` is a dry run; dropping requires `--apply` plus explicit names, `--older-than <days>`, or `--orphans`. When a lane lands: `pnpm -C api db:test-prune --apply <lane db>` (drops its workers too).
- `pnpm gate` is the merge gate. `pnpm gate:phase <n>` runs `api/test/gates/p<n>` plus the manual checklist in that phase's `gate.md`.

### Stable UI test ids

- The screen token is the lower-cased `ScreenDef.id` with its dash removed (`P-11` → `p11`). `Page` emits `data-testid="screen-<token>"` from `screen.id`; pages do not set the root themselves. Login uses `screen-login` because it renders before a `ScreenDef` exists.
- A control uses `<token>-<meaningful-kebab-case-element>` (`p11-propose`, `a8-add-holiday`, `p10-export`). IDs use English names and never come from Arabic labels or screen position. Keep them stable as QA API.
- A repeated row uses `data-testid="<token>-row"` and a stable business `data-row-key` (job number, `YYYY-MM-DD`, `YYYY-MM`, or code; use a database id only when no stable key exists). Actions inside rows reuse their plain control id and are scoped to the row. Grid cells use `<token>-cell` with both `data-row-key` and `data-col-key`.
- A dialog root uses `dialog-<name>`; its buttons use `dialog-confirm` and `dialog-cancel`, scoped to the dialog. Toast regions use `toast`; screen error regions use `<token>-error`.
- UI primitives forward `data-testid` to the rendered DOM control/root, and table rows/cells forward their business keys. Screen selectors live in the React-free `app/src/testids.ts` manifest so app tests and Playwright helpers share the same values.
- A PR that adds a screen or control on a QA path adds its test ids.

## 6. Frontend wiring rules (for `app/`)

- The prototype's design law (`design-guidelines.md`, `app/AGENTS.md`) stays in force for anything visual. Phase 0 rewrites `app/AGENTS.md` for the wiring era (the "DO NOT EDIT" list changes; the density and RTL rules do not).
- **Wiring a screen** means: replace its imports from `@tajwal/seed-data` (`packages/seed-data`) with hooks from `app/src/api/<module>.ts` (TanStack Query), replace local mutation state with mutations that carry an `Idempotency-Key`, add the loading/error/locked/offline states the screen's row in `screens.md` requires, and keep the screen's fake-data fallback **deleted**, not commented out.
- Forms use React Hook Form + the Zod schema from `packages/contracts` (the same schema the API validates with).
- Numbers still render through `<Num>`/`<Code>`; the API returns money as **strings** (`"576.9230"`), never JS numbers, and the client formats with the contracts' formatter.
- Until a screen is wired, it keeps reading `packages/seed-data` (moved from `app/src/data`) so the prototype keeps working for client demos.
- **Fix at the source, never in the presentation layer.** A screen renders the server's values as they arrive. When a value is wrong (a label carrying an internal key, a raw code where a name belongs, an id in a label), fix the data (a guarded data migration), the read (return the right field, e.g. the reason code's Arabic name), or the domain logic. Never strip, relabel, regex-guess or trim it in the client or in display SQL. A presentation workaround needs a documented reason in the review (P8-T18: three such fixes were sent back; ORCHESTRATION §9.2 rule 5).

## 7. Commit and task conventions

- Branch: work on `main` unless the user says otherwise (single-developer repo). Commit per task.
- Message: `P<phase>-T<nn>: <imperative summary>`; test-first commits are `P<phase>-T<nn>: tests (red)`; gate fixes are `P<phase>-FIX-<nn>: …`. Trailers as required by the session (Co-Authored-By, Claude-Session).
- Never commit `.env`, credentials, or customer files from `docs/files-sent-from-them`.
- **Definition of done for a task**: its tests green, `pnpm gate` green, the diff limited to the brief's file list, reviewed by the orchestrator, committed, `STATUS.md` updated.
- **Definition of done for a phase**: every task done, `gate.md` executed in full with output recorded, handoff written.

## 8. Root scripts phase 0 must create (names are part of the contract)

| Script | Does |
|---|---|
| `pnpm db:up` / `pnpm db:down` | docker compose up/down for Postgres 16 |
| `pnpm db:migrate` / `pnpm db:reset` | apply migrations / drop and recreate dev + test DBs |
| `pnpm db:seed` | load `packages/seed-data` into dev |
| `pnpm dev` | api + app concurrently |
| `pnpm typecheck` / `pnpm lint` / `pnpm lint:money` / `pnpm test` | across workspaces |
| `pnpm gate` | typecheck + lint + lint:money + test (everything but `@perf`) |
| `pnpm gate:phase <n>` | the phase's gate specs + prints the manual checklist from `docs/phases/phase-<n>-*/gate.md` |
| `pnpm perf` | `@perf` tests against the seeded dataset |
