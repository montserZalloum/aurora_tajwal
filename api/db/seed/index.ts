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
import { seedPhase1 } from './p1/index.js'
import { seedPhase2 } from './p2/index.js'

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
 *                            matrix without a seed row fails `api/test/authz/matrix.spec.ts`.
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
export async function seedAll(): Promise<void> {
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

  // 12. the phase-1 business load (P1-T11): the org, the catalogue, the price lists,
  // the 240 persons with their chains and contracts, the corpus witnesses, the merge
  // and badge queues, and the account links. It comes LAST because every table it
  // writes points at legal_entity, role or site_profile — and it is idempotent, so
  // `gates/p1/seed-idempotent.spec.ts` calling it again after `seedAll()` is a no-op.
  await seedPhase1()

  // 13. the phase-2 rostering load (P2-T11): shift types, cycles, the eight Phosphate
  // yearly plans and their monthly slices, the authored and personal patterns, the 2026
  // holiday calendar with its per-client recognition, the special-period windows, one
  // assignment segment per contract with ~30 % gaining a second THROUGH THE FLIP SERVICE,
  // and the client's declared roster. It comes last for the same reason phase 1's half
  // does: every table it writes points at something phase 1 loaded.
  await seedPhase2()
}

const entry = process.argv[1]
const invokedDirectly = entry !== undefined && import.meta.url === pathToFileURL(entry).href

if (invokedDirectly) {
  seedAll()
    .catch((error: unknown) => {
      console.error(error)
      process.exitCode = 1
    })
    .finally(async () => {
      await closePool()
      await closeOwnerPool()
    })
}
