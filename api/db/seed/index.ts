import { pathToFileURL } from 'node:url'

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
 *                            placeholder `site = '$PROFILE'` (spec §1.4). Parameters the
 *                            customer has not confirmed (DD-5, DD-6, DD-14) ship with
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
  throw new Error('seedAll() is implemented by P0-T14')
}

const entry = process.argv[1]
const invokedDirectly = entry !== undefined && import.meta.url === pathToFileURL(entry).href

if (invokedDirectly) {
  seedAll().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
