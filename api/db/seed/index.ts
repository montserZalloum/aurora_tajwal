import { pathToFileURL } from 'node:url'
import { loadEnv } from '../../src/platform/env.js'
import { closePool } from '../../src/platform/db/pool.js'
import { seedLegalEntity } from './legal-entity.js'
import { seedFieldVisibility, seedPermissions, seedRolePermissions, seedRoles } from './access-control.js'
import { seedUserAccounts } from './accounts.js'
import { seedReasonCodes, seedTags } from './catalog.js'
import { seedRuleTemplates } from './templates.js'
import { seedSystemRuleSet } from './system-rule-set.js'
import { seedSiteProfiles } from './site-profiles.js'
import { closeOwnerPool } from './owner-pool.js'
import { markSeedRefreshConsumedForClassification } from './refresh-consumers.js'
import { seedPhase1 } from './p1/index.js'
import { seedPhase2 } from './p2/index.js'
import { seedPhase3 } from './p3/index.js'
import { seedPhase5 } from './p5/index.js'
import { restorePayrollApprovalState } from './p5/walk.js'
import { seedPhase6 } from './p6/index.js'
import { seedPhase7 } from './p7/index.js'
import { seedPhase8 } from './p8/index.js'

loadEnv()

/**
 * `pnpm db:seed` — the deterministic reference load (phase-0 spec §6).
 *
 * Signature fixed in P0-T04 so the gate specs have something to import; the body
 * lands in P0-T14. Declaring it here rather than letting the specs import a file
 * that does not exist is what makes the red test say "P0-T14 has not run" instead
 * of "module not found".
 *
 * What it must load, in dependency order (spec §6, read alongside `packages/seed-data`):
 *
 *   1. `legal_entity`      — the one «الشركة» row, ON CONFLICT DO NOTHING: migration
 *                            0003 already inserted it and a second one is impossible.
 *   2. `role`              — the eight base roles of PRD §5.8; `external_client_rep`
 *                            is the only one in the external realm.
 *   3. `permission`        — the catalog, generated from the modules' permission
 *                            constants, `<module>.<entity>.<action>`; activation and
 *                            approval carry `is_sensitive`.
 *   4. `role_permission`   — from the authorisation matrix, so a row added to the
 *                            matrix without a seed row fails `api/test/authz/matrix*.spec.ts`.
 *   5. `user_account`      — from seed-data `USERS`, staff realm, argon2 hashes of
 *                            passwords read from `.env.seed` (never committed).
 *   6. `tag`               — from seed-data `TAGS`, `applies_to` including `contract`
 *                            (third meeting §5.4).
 *   7. `reason_code`       — from seed-data `REASON_CODES`.
 *   8. `rule_template`     — one per kind, all 24 of them, every parameter carrying a
 *                            default (guardrail 1); only `pay_model.monthly` has a
 *                            real `implementation_key`.
 *   9. the system rule set v1, ACTIVE — one system-scope rule per kind on template
 *                            defaults, with its `completeness_report` and
 *                            `dry_run_report` attached so A-9 shows a real report on
 *                            first login.
 *  10. the four `site_profile` rule sets — Phosphate, Maint, Golden, Shutdown — as
 *                            drafts, values from `requirements.md` §9.1, targeting the
 *                            placeholder site `'$PROFILE'` (spec §1.4) — encoded as
 *                            `site not_in ['$PROFILE']` rather than `eq` (see
 *                            `site-profiles.ts`'s header for why an `eq` reading
 *                            cannot pass `profiles-complete.spec.ts` against the real
 *                            population `createSeedCohortSource()` enumerates).
 *                            Parameters the customer has not confirmed (DD-5, DD-6,
 *                            DD-14, and the others DECISIONS.md marks open) ship with
 *                            the default and are tagged `unconfirmed`; a session never
 *                            blocks on a DD.
 *  11. `field_visibility`  — rows for the phase-1 entities' sensitive fields, so the
 *                            matrix is complete before the data exists.
 *
 * It must be idempotent: running it twice leaves identical row counts AND identical
 * ids, because a completeness report's `fix_link` carries a rule id and a developer's
 * bookmark should survive a re-seed.
 */
/** The eight seeded phases, in the order they load. */
export const SEED_PHASES = ['p0', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 'p8'] as const
export type SeedPhase = (typeof SEED_PHASES)[number]

/**
 * Seed the database THROUGH `phase`, and no further.
 *
 * **Why this exists.** `seedAll()` grew a fourteenth step in P3-T04 — a full generated month
 * of ~6,000 attendance records, 9,540 punch events, 5,897 pairs, 162 queue items — and
 * `seedAll()` is called by nine gate specs, every one of them in a `beforeEach`, which is to
 * say ONCE PER CASE. A `gates/p0` idempotency check was paying for a phase-3 month it never
 * looks at. Measured: the api suite went from **931 s at P3-T02 to 1,336–1,551 s**, and the
 * two files that failed in those runs (`cases/b/b8-rest-day-diversity` and
 * `invariants/inv-05`) failed on the 30 s per-test budget rather than on any assertion —
 * process-heavy tests tipped over by a longer, busier suite. The budget is not the defect and
 * was not raised; the unnecessary work is, and this is where it is removed.
 *
 * Each phase's loaders depend on the ones before — phase 2 points at phase 1's contracts,
 * phase 3's `attendance_record` insert trigger walks phase 2's roster — so this is a
 * PREFIX, never a selection. `seedThrough('p2')` runs the phase-0 core, then phase 1, then
 * phase 2.
 *
 * **A gate under `gates/pN` seeds through `pN`.** That is deliberate and it narrows two
 * assertions, which is recorded here rather than left to be discovered: `gates/p0` and
 * `gates/p1`'s `seed-idempotent.spec.ts` each compare a re-seed against itself over
 * `businessTables()` — EVERY table in the schema — so seeded through their own phase, the
 * later phases' entries become `0 === 0` and stop proving anything. That coverage is not
 * lost: `gates/p2/seed-idempotent.spec.ts` and `gates/p3/seed-idempotent.spec.ts` exist and
 * own their own phases, and every one of the four files floors its own phase's tables with a
 * `> 0` assertion so its own half can never go vacuous. **The rule that keeps this honest is
 * that every phase has such a gate; a phase that lands without one silently loses its
 * idempotency check here.**
 */
export async function seedThrough(phase: SeedPhase, options: { walk?: boolean } = {}): Promise<void> {
  // 1. legal_entity
  await seedLegalEntity()

  // 2–4. role, permission, role_permission — all three generated from
  // api/test/authz/matrix.ts (spec §6, gate.md §2).
  await seedRoles()
  await seedPermissions()
  await seedRolePermissions()

  // 5. user_account, from seed-data USERS.
  await seedUserAccounts()

  // 6–7. tag, reason_code, from seed-data TAGS / REASON_CODES.
  await seedTags()
  await seedReasonCodes()

  // 8. rule_template — one per kind, all 24, via the owner connection (migration
  // 0006 leaves the app role SELECT-only on this table).
  await seedRuleTemplates()

  // 9. the system rule set v1 — built as a draft, checked, dry-run, activated
  // (INV-15's own path). Idempotent: a second run finds it already `active` and
  // the freeze trigger means there is nothing left for it to do.
  await seedSystemRuleSet()

  // 10. the four site_profile rule sets, drafts, never activated (guardrail 4).
  await seedSiteProfiles()

  // 11. field_visibility — the phase-1/phase-5 entities' sensitive fields, so the
  // authorisation matrix is complete before the data exists (spec §1.3).
  await seedFieldVisibility()

  if (phase === 'p0') return

  // 12. the phase-1 business load (P1-T11): the org, the catalogue, the price lists,
  // the 240 persons with their chains and contracts, the corpus witnesses, the merge
  // and badge queues, and the account links. It comes LAST because every table it
  // writes points at legal_entity, role or site_profile — and it is idempotent, so
  // `gates/p1/seed-idempotent.spec.ts` calling it again after `seedAll()` is a no-op.
  await seedPhase1()

  if (phase === 'p1') return

  // 13. the phase-2 rostering load (P2-T11): shift types, cycles, the eight Phosphate
  // yearly plans and their monthly slices, the authored and personal patterns, the 2026
  // holiday calendar with its per-client recognition, the special-period windows, one
  // assignment segment per contract with ~30 % gaining a second THROUGH THE FLIP SERVICE,
  // and the client's declared roster. It comes last for the same reason phase 1's half
  // does: every table it writes points at something phase 1 loaded.
  await seedPhase2()

  // P4-FIX-12c: phase 2's generation and flips enqueued every touched (contract, period)
  // pair while no Nest process was running, so nothing drained them. Mark them consumed for
  // the classification consumer before returning — a seeded estate must not make the first
  // roster edit reclassify its history (see `refresh-consumers.ts`). `seedAll()` repeats the
  // mark after phase 3 as its last step; this call is what covers `seedThrough('p2')`.
  await markSeedRefreshConsumedForClassification()

  if (phase === 'p2') return

  // 14. the phase-3 attendance load (P3-T04): the estate's alert rule, pulls and alerts, the
  // 28-pair travel matrix computed from the coordinates this task filled in, the two sync
  // clients, T-5's import history, ONE GENERATED MONTH of punches → pairs → records for every
  // seeded contract, ten open items per queue kind resolving their SLA from the `queue_sla`
  // rule, and a few overtime authorisations with their placeholder documents. Last, because
  // every table it writes points at something phases 1 and 2 loaded — and because
  // `attendance_record`'s insert trigger walks the roster, which must exist first.
  await seedPhase3()

  // P4-FIX-12c, last: the whole seed's roster generation is served to the classification
  // consumer, so the first roster edit in the running app classifies ITS OWN pair rather
  // than the backlog the seed left. Idempotent — a re-seed's newly bumped generations are
  // simply re-marked — and the reason `classification_run = 0` holds after a seed.
  await markSeedRefreshConsumedForClassification()

  if (phase === 'p3') return

  // 15. the phase-5 payroll reference load (P5-T03a): leave types + tiers + windows, the
  // two effective-dated SS bounds, the tax brackets + taxable-base definition (PD-360) and
  // the payroll reason codes. It runs after phase 3 because it is the tail of the prefix
  // and references nothing phase 3 loaded, but keeping it last preserves the phase order.
  await seedPhase5({ walk: options.walk ?? true })

  if (phase === 'p5') return

  // 16. the phase-6 workflow/portals load (P6-T16a): one dated client chain per seeded
  // client (PD-651), U-171's link and the two new external accounts, delegations, the
  // default close policy, N-1's notification fixtures and the attendance approval reset
  // (PD-650/653). It runs last
  // because it reads phase 1's org, phase 3's generated month and phase 5's payroll
  // reference tables, and forks its own `walk` option the same way phase 5's does.
  await seedPhase6({ walk: options.walk ?? true })

  if (phase === 'p6') return

  // P6 deliberately resets attendance for its QA baseline. The full seed then restores
  // the P5 payment months through the approval engine before P7 adds its billing sources.
  await restorePayrollApprovalState()

  // 17. the phase-7 billing source rows and the billing walk's approved attendance.
  await seedPhase7({ walk: options.walk ?? true })

  if (phase === 'p7') return

  // 18. Phase 8's security catalog and reporting/migration reference data follow the
  // complete phase-7 source estate so fixed templates can name every landed domain.
  await seedPhase8()
}

/**
 * The whole seed, every phase. What `pnpm db:seed` runs, and what a gate that genuinely needs
 * the complete database asks for. Prefer `seedThrough(phase)` in a spec: it is the same seed
 * with the phases that spec does not read left out.
 *
 * `walk: false` leaves out phase 5's and phase 6's WALK layers (`p5/walk.ts`, PD-418;
 * `p6/walk.ts`): the walk DRIVES the runtime services (classification runs, payroll runs,
 * advances, settlements, approval submit/act/reject), whose ids and instants are the
 * runtime's, not the seed's — the phase-3 idempotency gate compares the derived seed
 * without it. `TAJWAL_SEED_SKIP_WALK=1` does the same for `pnpm db:seed`.
 */
export async function seedAll(options: { walk?: boolean } = {}): Promise<void> {
  await seedThrough('p8', options)
}

const entry = process.argv[1]
const invokedDirectly = entry !== undefined && import.meta.url === pathToFileURL(entry).href

if (invokedDirectly) {
  seedAll({ walk: process.env['TAJWAL_SEED_SKIP_WALK'] !== '1' })
    .catch((error: unknown) => {
      console.error(error)
      process.exitCode = 1
    })
    .finally(async () => {
      await closePool()
      await closeOwnerPool()
    })
}
