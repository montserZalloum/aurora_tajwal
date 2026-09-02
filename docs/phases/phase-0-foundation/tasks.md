# Phase 0 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Kimi K3 at max effort (Sonnet 5 fallback per `ORCHESTRATION.md` §3), from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours.

## Wave 0 — orchestrator only (nothing fans out before this lands)

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P0-T01 | Workspace scaffold | orchestrator | — | `package.json` (workspace + scripts of CONVENTIONS §8), `pnpm-workspace.yaml`, `docker-compose.yml` (postgres:16, dev + test DBs, volume), `api/` NestJS 11 skeleton with the module folders of CONVENTIONS §1, `packages/contracts`, `packages/seed-data` (moved from `app/src/data`, `TraceStep` relocated), `.github/workflows/gate.yml`, `.env.example`, root `README.md` pointer to `docs/phases` | `pnpm install && pnpm db:up && pnpm typecheck && pnpm lint` green; `app` still builds and runs on the seed package |
| P0-T02 | DB platform | orchestrator | T01 | `api/src/platform/db/*` (client, migration runner, tx, repository base stub), `api/db/migrations/0001_extensions.sql` (btree_gist, pgcrypto), `0002_roles_and_grants.sql` (app role, no DELETE), `0003_legal_entity.sql`, `api/test/setup.ts` (migrate once, truncate per file), `api/src/platform/time.ts` | migrations apply on a fresh DB and are idempotent; the test harness runs one trivial test |
| P0-T03 | Money/Hours contracts + failing tests | orchestrator | T01 | `packages/contracts/src/money.ts` (types only, throwing bodies), `packages/contracts/test/money.spec.ts`, `tools/lint-money.ts` (skeleton + fixtures), `api/test/invariants/inv-05.spec.ts` | tests exist and are red for the right reasons |
| P0-T04 | Kernel schema shape + failing gate tests | orchestrator | T02 | migrations `0004_audit.sql` `0005_iam.sql` `0006_rules.sql` `0007_partitions.sql` (DDL only, per spec §1), `api/test/invariants/inv-10.spec.ts`, `inv-15.spec.ts`, `api/test/gates/p0/*.spec.ts` (the five gate scenarios + monthly golden + partitions + idempotency + scope-context + field-visibility), `api/test/authz/matrix.ts` (P0 rows), `api/test/fixtures/p0/*` | migrations apply; every gate test is red; the matrix generator runs |

## Wave 1 — fan out (≤ 3 Kimi lanes + Sonnet for the rest)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P0-T05 | `Money`/`Hours`/`truncate` + `lint:money` | implementer | T03 | `packages/contracts/src/money.ts`, `tools/lint-money.ts`, root `lint:money` script | `packages/contracts/test/money.spec.ts`, `api/test/invariants/inv-05.spec.ts` | decimal.js precision 40; construction rejects excess decimals; no `toNumber`; lint fixtures in `tools/fixtures/money/{ok,bad}/` |
| P0-T06 | Audit spine + reason codes + override/ledger | implementer | T04 | `api/src/kernel/audit/*`, repository base write path, trigger `override_to_ledger`, migration `0008_override_ledger_trigger.sql` | `api/test/gates/p0/audit-spine.spec.ts`, `override-ledger.spec.ts`, `inv-10.spec.ts` | before/after capture; reason mandatory on sensitive actions; ledger append-only grants |
| P0-T07 | IAM kernel + auth | implementer | T04 | `api/src/kernel/iam/*` (argon2, sessions, guards, `ScopeContext`, `scoped()`, `project()`), auth endpoints | `api/test/gates/p0/auth.spec.ts`, `scope-context.spec.ts`, `field-visibility.spec.ts`, `api/test/authz/matrix.spec.ts` (P0 rows) | realm check precedes role check; missing scope context throws; cookie flags |
| P0-T08 | Rules tables services + template registry + versioning | implementer | T04 | `api/src/kernel/rules/{rule-set,rule,template}.service.ts`, `packages/contracts/src/rules/templates/*.ts` (Zod schema per kind with defaults), fork/diff, INV-15 trigger | `api/test/gates/p0/template-version-snapshot.spec.ts`, `inv-15.spec.ts`, `rule-validation.spec.ts` | every kind registered; every parameter has a default; scope_level validation |
| P0-T09 | Targeting compiler + resolver + trace | implementer | T04 | `api/src/kernel/rules/targeting/*`, `resolver.ts`, `trace.ts` | `api/test/gates/p0/resolution-three-scopes.spec.ts`, `tie-halts.spec.ts`, `targeting-property.spec.ts` | closed attribute set; person in/not_in; `(scope_level DESC, priority DESC)`; tie → halt with both ids; SQL fragment ≡ predicate |
| P0-T10 | API platform | implementer | T02 | `api/src/platform/http/*` (idempotency interceptor, error envelope, trace_id, pagination + totals, request id), `sse.ts`, OpenAPI via nestjs-zod, `/health` | `api/test/gates/p0/idempotency.spec.ts`, `envelope.spec.ts`, `pagination-row-count.spec.ts` | replay returns stored response; different hash → 422 |
| P0-T11 | Frontend data layer + login | implementer | T01 | `app/src/api/client.ts`, `auth.ts`, `app/src/pages/Login.tsx`, `app/src/main.tsx` provider + `AuthBoundary`, `screens.ts` permission column, `app/AGENTS.md` rewrite | `app/test/api-client.spec.ts`, `app/test/auth-boundary.spec.tsx` | design law unchanged; `<Num>` for numbers; API money is strings |

## Wave 2 — engine completion (after T08 + T09)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P0-T12 | Completeness check + report + fix links | implementer | T08, T09 | `api/src/kernel/rules/completeness/*`, `CohortSource` interface + `SeedCohortSource`, `completeness_report` migration | `api/test/gates/p0/completeness-gap-and-ambiguity.spec.ts`, `completeness-person-scope.spec.ts`, `completeness-denominator.spec.ts` | cohorts derived incl. `person_id`; report rows carry `fix_link`; warnings need acknowledgement |
| P0-T13 | Dry run + activation guardrails + `pay_model.monthly` | implementer | T08, T09, T05 | `api/src/kernel/rules/dry-run/*`, `DryRunEvaluator`, `MonthlyEvaluator`, pg-boss job + SSE progress, `activate()` | `api/test/gates/p0/dry-run-money-difference.spec.ts`, `monthly-golden-576-9230.spec.ts`, `activation-guardrails.spec.ts` | the golden numbers and the trace steps are asserted verbatim from spec §2.6; `truncate` call-site count |
| P0-T14 | Site profiles + system rule set v1 + seeds | implementer | T08, T12 | `api/db/seed/*`, `site_profile` service, `pnpm db:seed` | `api/test/gates/p0/seed-idempotent.spec.ts`, `profiles-complete.spec.ts` (each profile passes completeness) | values from `requirements.md` §9.1; `unconfirmed` tags on DD-5/6/14 parameters |

## Wave 3 — screens and ops (after T10–T14)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P0-T15 | Wire A-9 + A-12 | implementer | T11, T13, T12 | `app/src/api/rules.ts`, `A09RuleSets.tsx`, `A12Completeness.tsx` | `app/test/pages/a09.spec.tsx`, `a12.spec.tsx` (msw against the OpenAPI examples) | fix links focus the rule + parameter in A-10 |
| P0-T16 | Wire A-10 | implementer | T11, T08 | `A10RuleEditor.tsx`, targeting builder components under `app/src/pages/admin/rule-editor/` | `app/test/pages/a10.spec.tsx` | RHF + Zod from contracts; person include/exclude; locked on non-draft |
| P0-T17 | Wire A-11 + A-16 | implementer | T11, T14 | `app/src/api/tags.ts`, `A11SiteProfiles.tsx`, `A16Tags.tsx` | `app/test/pages/a11.spec.tsx`, `a16.spec.tsx` | apply-to-site disabled with a phase-1 hint |
| P0-T18 | Ops: partitions job, backup/restore, capacity note, threat model, a11y token audit, VPS compose | implementer | T02, T04 | `ops/backup.sh`, `ops/restore.sh`, `docker-compose.prod.yml`, `docs/ops/{capacity,threat-model,a11y-tokens}.md`, partition-maintenance job | `api/test/gates/p0/partitions.spec.ts`, `partition-job-idempotent.spec.ts` | restore is exercised in the gate, not just written |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P0-T19 | Run `gate.md`, record, hand off | orchestrator | all | every automated item green, every manual item checked in the running app, one real restore done, `STATUS.md` updated with the handoff paragraph |

## Notes on sequencing

- T05 can start the moment T03 lands (it does not need the DB). T11 needs only T01. Use them to keep Kimi busy while T04 is being written.
- T12 and T13 share `resolver.ts`; they are separate lanes only because T09 is landed first. If T09 slips, serialize T12 → T13.
- Do not let an implementer touch a migration another lane depends on; migrations are wave 0 unless a task's file list names one.
