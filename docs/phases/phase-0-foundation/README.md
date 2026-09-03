# Phase 0 — Foundation

## 1. Objective

At the end of this phase the repo is a running system with an empty business: PostgreSQL 16 with the kernel schema (rules, audit, IAM, the reserved company dimension), a NestJS API with the platform conventions every later module reuses (idempotency, trace ids, scoped queries, field visibility, error envelope, SSE, OpenAPI), the **rules engine core exercised for real**, the `Money`/`Hours` value types with their lint, the frontend data layer, and the five rules-engine screens (A-9, A-10, A-11, A-12, A-16) running on real data behind a real login. Nothing pays anyone yet; everything that later pays someone is shaped here.

## 2. PRD mapping

PRD phase **P0** (`docs/PRD.md` §9). Modules (§2.3): kernel `rules`, `audit`, `iam` in full; `org` only for `legal_entity`; `identity` only for `tag`. Plus the platform layer (§2.4, §2.5) and the shell/navigation deliverable for all 81 screens (already built as the prototype; this phase puts it behind auth and real permissions).

## 3. Prerequisites

- **DD-1 (stack)** — recorded as PD-1 in `DECISIONS.md`: Node 24 + TypeScript + NestJS 11 + Drizzle + PostgreSQL 16. The session's first message is the place to override it; after task P0-T01 lands it is expensive to change.
- **DD-2 (hosting)** — closed: one Hostinger VPS (16 GB RAM, 320 GB HDD, Germany), app + DB on one box. This phase writes the capacity note and the backup/restore procedure for that box (third meeting §5.5).
- Local tools present on this machine: Node 24, pnpm, Docker 29, `psql` 16.13. Kimi CLI 0.38.0 with K3 at max effort — the primary implementer for phase 0 only (retired 3 Sep 2026, PD-98; `ORCHESTRATION.md` Appendix A).
- No customer deliverable gates this phase.

## 4. Scope

**In**

- Monorepo, scripts named in `CONVENTIONS.md` §8, CI (`pnpm gate` on every commit; a GitHub Actions workflow file is written even if the remote is not set up yet).
- Schema baseline: extensions, application role with **no DELETE grant**, append-only grants, **partitioning at creation** for `audit_event`, `resolution_trace` (and the `punch_event` partition scheme documented for phase 3), `legal_entity` on every scoped table, the timezone helper.
- `Money`/`Hours` value types, the single truncation function, `lint:money`, the migration type lint, the `INV-2` column-name grep.
- Audit spine: `audit_event`, `reason_code`, **`override` (action) + `exception_ledger_entry` (immutable)**, the repository base that writes before/after.
- IAM kernel: realms, eight base roles, permission catalog, dated role grants, data scopes as a mandatory predicate, field visibility as server-side projection, sessions, login, the authorisation-matrix generator with the P0 subset.
- Rules engine core: `rule_set` versions, `rule`, versioned `rule_template` with `parameter_schema` for **every** kind in PRD §4.3, `tag`, Layer-1 targeting compiler (closed attribute set + tags + **person include/exclude**), Layer-2 resolver with the tie **halt**, `resolution_trace`, fork, dry run, activation guardrails, completeness check over **derived cohorts including person scope** with fix links, template versioning, four shipped site profiles, and the `pay_model.monthly` template with its §4.5 golden case.
- API platform conventions and OpenAPI.
- Frontend: TanStack Query + React Hook Form + Zod, the typed client, login, `packages/seed-data` (moved from `app/src/data`), A-9 A-10 A-11 A-12 A-16 wired, a rewritten `app/AGENTS.md` for the wiring era.
- Seeds for everything above. Ops: capacity note, backup script with a tested restore, threat model, accessibility token audit.

**Out** (owned elsewhere)

- Any org/identity table beyond `legal_entity` and `tag` → phase 1. `site_profile.apply-to-site` needs `site` → phase 1 (the button exists, the endpoint lands in phase 1).
- Cohort enumeration over `employment_contract` → phase 1 replaces the seed-backed `CohortSource`.
- Every pay model except `monthly`; every other template implementation → phases 2–7 (schemas are registered here, implementations are not).
- Approval chains, notifications → phase 6. Reports → phase 8.

## 5. Deliverables (checklist)

From PRD §9's P0 row, expanded, plus the third-meeting items the README matrix assigns here:

- [ ] Repo, CI, workspace, scripts (`CONVENTIONS.md` §8)
- [ ] Schema baseline **including partitioning** (§7.4) and the reserved company dimension (third meeting §2.4)
- [ ] **IAM kernel** (`user_account`, `role`, `permission`, `role_permission`, `user_role`, `data_scope`, `field_visibility`, realms) + sessions + login
- [ ] **Audit spine** + `reason_code` + override/ledger split (third meeting §5.2)
- [ ] Effective-dating primitives (`daterange`, `EXCLUDE` helper, as-of helpers, three time kinds)
- [ ] **Rules engine core**: targeting · resolution · trace · versions · dry run · completeness (all targeting attributes + person scope, third meeting §5.3; fix links §4.3; person include/exclude §4.2) · template versioning
- [ ] Tags (`applies_to` includes `contract`, third meeting §5.4)
- [ ] `Money`/`Hours` value types + `lint:money` (`INV-5`)
- [ ] i18n + RTL shell behind auth; navigation taxonomy for all 81 screens driven by permissions
- [ ] Design-system components incl. accessibility tokens audit (§8.5)
- [ ] Screens A-9, A-10, A-11, A-12, A-16 on real data
- [ ] Seeds; `pnpm db:seed` idempotent
- [ ] Capacity note, backup/restore, threat model (§8.5, third meeting §5.5)

## 6. Screens

| Screen | Device | Needs from the API | Prototype file |
|---|---|---|---|
| Shell (top bar, sidebar, status bar) | all | `GET /api/auth/me` (user, realm, roles, permissions, scopes); sidebar shows only screens the user may open | `app/src/shell/*`, `app/src/nav/screens.ts` |
| A-9 Rule sets | Desktop | list versions with status/effective range; diff a↔b; dry-run report; activate (blocked without report); fork | `app/src/pages/admin/A09RuleSets.tsx` |
| A-10 Rule editor | Desktop | templates + parameter schemas; rules CRUD on **draft** sets only; targeting builder (conditions, AND/OR, tags, person include/exclude); priority; validation errors per field | `app/src/pages/admin/A10RuleEditor.tsx` |
| A-11 Site profiles | Desktop | list four profiles; clone; edit parameters; *apply to site* (wired in phase 1) | `app/src/pages/admin/A11SiteProfiles.tsx` |
| A-12 Configuration completeness | Desktop | run check on a rule set; report rows (gap / ambiguous / missing default / denominator inversion / warnings) each with a **deep link** to A-10 rule + parameter | `app/src/pages/admin/A12Completeness.tsx` |
| A-16 Tags | Desktop | tag catalog CRUD, `applies_to`, current membership (seed cohort in this phase, contracts in phase 1) | `app/src/pages/admin/A16Tags.tsx` |

## 7. Exit gate (PRD §9, verbatim)

> `INV-5`, `INV-10`, `INV-15` green. **And the rules engine is exercised for real, not trivially**: a rule set with **overlapping targeting across ≥3 scope levels including a person-scope rule** resolves deterministically; a deliberate tie **halts** with both rules named (§4.2); the **completeness check rejects a seeded gap and a seeded ambiguity** with the cohort named (`INV-11`); a **dry run reports a per-employee money difference**; a template version change leaves an activated snapshot resolving unchanged.

Full checklist and commands: [`gate.md`](gate.md).

## 8. Handoff to phase 1

Phase 1 inherits: the migration runner and naming; the repository base with audit; `ScopeContext` and `scoped()`; `project()` for field visibility; the authorisation-matrix generator (extend the table, regenerate); the `CohortSource` interface (replace the seed source with the contract source); `tag`; the API platform (idempotency, envelope, pagination with totals); the frontend client and hooks pattern (`app/src/api/rules.ts` is the reference implementation); `packages/seed-data` as the seed source.

## 9. Risks

- **Foundation built in parallel drifts.** Wave 0 (schema shape, contracts, tests) is the orchestrator alone; implementers start only when the migrations' shape and the failing tests exist. Waves never cross a migration boundary (ORCHESTRATION.md §5).
- **The completeness check "passes" on a subset of attributes** (third meeting §5.3, the previous vendor's failure mode). The gate seeds a person-scope rule that beats a site rule and asserts the check sees it.
- **A float creeps in.** `lint:money` and the migration type lint are gate tests, not advice; the `Money` API has no `toNumber()`.
- **The single-VPS reality** (16 GB, HDD, app + DB) is treated as a later problem. It is not: partitions, the attachments volume, and the off-box backup are P0 deliverables with a tested restore.
