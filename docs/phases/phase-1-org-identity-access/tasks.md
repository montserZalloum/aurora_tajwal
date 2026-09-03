# Phase 1 — tasks

Owner `orchestrator` = Opus 5, the orchestrator, does it directly. Owner `implementer` = Sonnet 5 always, from a brief written with the §7 template, against tests that already exist and fail. Sizes are implementer hours (≤ 2 h each). Test paths are under `api/test/` unless stated.

## Wave 0 — orchestrator only

| Id | Title | Owner | Depends | Files | Done when |
|---|---|---|---|---|---|
| P1-T01 | Migrations shape + contracts + seed skeleton | orchestrator | phase 0 gate green | `api/db/migrations/0101_org.sql` `0102_lookups.sql` `0103_identity.sql` `0104_person_adjacent.sql` (disbursement, documents, onboarding, mobilization, sightings, merge candidates) `0105_iam_completion.sql` (delegation, external_user_link, user_account FKs, contract `external_reverify_days`, `quotation_id`, `correction_policy`) `0106_triggers.sql` (draft-person contract guard, primary-contract partial index); `packages/contracts/src/{org,lookups,identity,onboarding,users}.ts` Zod schemas; `api/db/seed/p1/*.ts` skeleton with the witness ids | migrations apply on a fresh DB; `pnpm typecheck` green; the legal_entity migration lint passes for every new table |
| P1-T02 | Failing tests | orchestrator | T01 | `cases/a/a01-four-id-chains.spec.ts` … `a10-structured-hire-dates.spec.ts`; `invariants/inv-08.spec.ts`; `gates/p1/two-concurrent-contracts.spec.ts`, `identity-resolution.spec.ts`, `merge.spec.ts`, `external-lifecycle.spec.ts`, `contract-cohort-source.spec.ts`, `audited-reads.spec.ts`, `scoped-external-rep.spec.ts`, `draft-person-guard.spec.ts`, `mobilization-preview.spec.ts`, `title-rate-not-in-money-path.spec.ts`, `movers-registered.spec.ts`, `profiles-complete-on-real-population.spec.ts`; `authz/matrix.ts` rows for this phase's entities and sensitive fields; `fixtures/p1/*` (witness persons, the 456-row batch, A8 memos) | every new test is red for the right reason; the matrix generator emits the new rows |

## Wave 1 — backend fan-out (Sonnet 5 lanes)

| Id | Title | Owner | Depends | Files | Tests to make green | Notes for the brief |
|---|---|---|---|---|---|---|
| P1-T03 | Org module: clients, commercial contracts (successor rows), sites, dated departments, work packages | implementer | T02 | `api/src/kernel/org/*` (controllers, services, repos, `index.ts` public API) | `gates/p1/org-crud-dated.spec.ts`, `a04-cross-site-assignment.spec.ts` (org half) | in-place `PUT` on a contract only while `valid_from` is future; department close is sensitive; `EXCLUDE` errors map to 409 with the overlapping row id |
| P1-T04 | Price lists + job titles/grades/default rates + lookups | implementer | T02 | `api/src/kernel/org/price-list.*`, `api/src/kernel/lookups/*` | `gates/p1/price-list-preview-diff.spec.ts`, `lookups.spec.ts`, `title-rate-not-in-money-path.spec.ts`, `a07-no-trainee-entity.spec.ts` | bulk item `PUT` returns a diff with `?preview=true`; active lists immutable (clone); archive not delete; usage counts |
| P1-T05 | Persons + identifiers + audited reads + search | implementer | T02 | `api/src/kernel/identity/person.*`, `identifier.*`, `search.ts` | `a01-four-id-chains.spec.ts` (identifier half), `a05-name-keyed-join.spec.ts`, `a10-structured-hire-dates.spec.ts`, `audited-reads.spec.ts`, `invariants/inv-08.spec.ts` (static query check) | `q` never joins on a name; `DuplicateNationalId` 409 offers a candidate; every read path audited; merged job numbers follow the redirect |
| P1-T06 | Employment contracts: concurrent, amend/close successors, primary, overlap warnings, tags on contracts | implementer | T02, T05 | `api/src/kernel/identity/contract.*` | `gates/p1/two-concurrent-contracts.spec.ts`, `a02-atwil-two-contracts.spec.ts`, `a03-zaid-mixed-types.spec.ts`, `a08-effective-dated-title-change.spec.ts`, `draft-person-guard.spec.ts` | `[from, to)` boundary (DD-9 old rate through the day before); 422 without `effective_from`; `EXCLUDE` → 409; cross-site overlap → `warnings[]`; `attendance_type` mandatory, never a tag |
| P1-T07 | Identity resolution + `ContractCohortSource` + contract tag membership | implementer | T05, T06 | `api/src/kernel/identity/resolve.ts`, `cohort-source.ts`, tag membership subject kind | `gates/p1/identity-resolution.spec.ts` (night-shift 06:00 out-punch, month-start reassignment, reused badge → ambiguous, unknown → never created), `a01-four-id-chains.spec.ts` (resolve half), `contract-cohort-source.spec.ts`, `profiles-complete-on-real-population.spec.ts` | PRD §3.5 verbatim; validity on `entry_date`; person_id stays in the cohort vector; equivalence-class reduction |
| P1-T08 | Merge: candidates scan, preview, execute, redirect, mover registry | implementer | T05, T06 | `api/src/kernel/identity/merge/*` | `gates/p1/merge.spec.ts`, `a05-name-keyed-join.spec.ts` (scorer half), `a06-shutdown-ghost-rows.spec.ts` (candidate half), `movers-registered.spec.ts` | name never enters `matched_on`/score; preview hash required on execute; one transaction; old badge resolves after merge |
| P1-T09 | External-user lifecycle + user administration + matrix rows | implementer | T02, T03 | `api/src/kernel/iam/external.*`, `users.admin.*`, `delegation.*`, jobs `external-reverify-lapse`, `contract-expiry-cascade` | `gates/p1/external-lifecycle.spec.ts` (invite → accept → reverify → lapse with a fake clock → offboard; contract-expiry cascade in one transaction), `scoped-external-rep.spec.ts`, `authz/matrix.spec.ts` (all rows) | realm law precedes roles; `SelfGrant` 409; silence deactivates; delegations CRUD only |
| P1-T10 | Field onboarding + bulk mobilization + `site_profile.apply` | implementer | T05, T06 | `api/src/kernel/identity/onboarding/*`, `mobilization/*`, `OcrAssist` interface + stub, `api/src/kernel/rules/site-profile.apply.ts` | `gates/p1/onboarding.spec.ts` (draft cannot hold a contract; approve assigns the job number), `mobilization-preview.spec.ts` (four outcomes, `PreviewStale` 409), `a06-shutdown-ghost-rows.spec.ts` (batch half: 452 + 4), `site-profile-apply.spec.ts` | preview computed server-side; matching by ids only; documents via ObjectStore |
| P1-T11 | Seeds | implementer | T01 (schema) | `api/db/seed/p1/*` (org, lookups, persons, contracts, identifiers, disbursement, witnesses, duplicates, sightings, users/roles/scopes) | `gates/p1/seed-idempotent.spec.ts`, `seed-witnesses.spec.ts` (every witness resolvable by job number) | role mapping from spec §6 incl. the two extra roles; national ids blank for 28 % as in the seed; `unconfirmed` tags none in this phase |

## Wave 2 — screens (after wave 1; Sonnet 5 lanes)

| Id | Title | Owner | Depends | Files | Tests | Notes |
|---|---|---|---|---|---|---|
| P1-T12 | Wire A-1, A-2, A-3, A-4 | implementer | T03, T04, T11 | `app/src/api/org.ts`, `A01Clients.tsx`, `A02Sites.tsx`, `A03WorkPackages.tsx`, `A04PriceLists.tsx` | `app/test/pages/a01.spec.tsx` … `a04.spec.tsx` (msw with OpenAPI examples) | successor chain timeline; department close → `closed_on`; price-list preview diff modal; active list locked (DS-59) |
| P1-T13 | Wire A-5, A-6 | implementer | T04, T11 | `app/src/api/lookups.ts`, `A05JobTitles.tsx`, `A06Lookups.tsx` | `a05.spec.tsx`, `a06.spec.tsx` | rates matrix from `job_title_grade_rate`; archive not delete; usage counts |
| P1-T14 | Wire A-13, A-18 (reps) | implementer | T09, T11 | `app/src/api/users.ts`, `A13Users.tsx`, `A18ExternalUsers.tsx` | `a13.spec.tsx`, `a18.spec.tsx` | reason prompt on every sensitive mutation; own row read-only; delegations tab read-only with phase-6 callout |
| P1-T15 | Wire E-1, E-2 | implementer | T05, T06, T11 | `app/src/api/identity.ts`, `E01EmployeeList.tsx`, `E02EmployeeFile.tsx` | `e01.spec.tsx` (F3, merged redirect badge, `total_row_count`), `e02.spec.tsx` (masked fields rendered verbatim, upload) | "held only" filter removed with a callout; tags per contract |
| P1-T16 | Wire E-3, E-4 | implementer | T06, T07, T11 | `E03ContractLinking.tsx`, `E04IdMapping.tsx` | `e03.spec.tsx` (amend with effective date, 409 inline, warnings callout), `e04.spec.tsx` (map a sighting) | as-of filter; primary toggle |
| P1-T17 | Wire E-5, E-6 | implementer | T08, T11 | `E05DuplicateMerge.tsx`, `E06FinancialAccount.tsx` | `e05.spec.tsx` (preview before execute, reason required), `e06.spec.tsx` (empty states with `RowCount 0`) | `moved` counts after merge |
| P1-T18 | Wire E-7, E-8 (Touch) | implementer | T10, T11 | `app/src/api/onboarding.ts`, `E07FieldOnboarding.tsx`, `E08Mobilization.tsx` | `e07.spec.tsx` (offline banner, submit), `e08.spec.tsx` (preview modal with four outcome counts, commit with hash) | ≥ 44 px targets, `text-sm`, one primary action per view (DS-54); `touch` prop on primitives |

## Gate

| Id | Title | Owner | Depends | Done when |
|---|---|---|---|---|
| P1-T19 | Run `gate.md`, record, hand off | orchestrator | all | **DONE 2026-09-03.** Every automated item green (api 1,870/62 files, app 511/24, contracts 24/24, authz matrix 1,090 cells); all twelve §3 items walked against the running server over a real database; `gate.md` §6 holds the record and `STATUS.md` the handoff paragraph naming the INV-17 deviation (PD-14) |

## Notes on sequencing

- T03, T04, T05 and T11 only need T02 (T11 needs only the schema) — start them first, in parallel.
- T06 and T07 both touch `contract.*`; land T06 before dispatching T07. T08 needs both.
- T09's contract-expiry cascade depends on T03's `commercial_contract`; dispatch T09 after T03 lands.
- No wave-1 task edits a migration; a needed schema fix goes back to the orchestrator as `P1-FIX-<nn>` and is landed before the dependent lane restarts.
