import { seedId } from '../ids.js'

/**
 * Phase-6 seed constants and deterministic ids (P6-T16a; spec §6; gate.md §3).
 *
 * Most of what this phase seeds is driven through the landed workflow/IAM SERVICES
 * (`createChainService`, `createApprovalService`, `createExternalUserService`,
 * `createDelegationService`, …), which mint their own `ulid()` and offer no
 * id-injection seam — the same shape `p5/keys.ts`'s own header documents for the
 * payroll services. Those rows are found again by a NATURAL-KEY detection query
 * (a chain by its `(scope_kind, scope_ref, valid_from)`, an account by its `login`,
 * a delegation by its `(from_user_id, to_user_id, from_date)`) rather than by a
 * pinned id — see `chains.ts`/`external.ts`/`delegations.ts`.
 *
 * What IS written directly (`close_policy`, `notification`, the ESS demo account, a
 * queue item, a few flag columns) gets a deterministic id from `p6Id` below, the same
 * `seedId(namespace, key)` primitive every other phase's `keys.ts` uses.
 */

/** A directly-inserted phase-6 row's id, keyed by `(kind, key)` like every seed id. */
export const p6Id = (kind: string, key: string): string => seedId(`p6_seed:${kind}`, key)

/**
 * The walk's fictional "now" (spec §6's «September 2026» delegations; gate.md §3
 * items 5/8). One fixed instant, reused everywhere a business date is needed, so the
 * seed reads no real clock (CONVENTIONS: idempotent means identical, not merely
 * non-duplicating) — a second `pnpm db:seed`, run on any real calendar day, produces
 * byte-identical rows.
 */
export const ANCHOR_NOW = '2026-09-15T09:00:00+03:00'
/** `ANCHOR_NOW`'s Asia/Amman business date. */
export const ANCHOR_TODAY = '2026-09-15'

/** The delegation's «next week» (gate item 5) — a plain seven-day span after ANCHOR_NOW. */
export const NEXT_WEEK_FROM = '2026-09-21'
export const NEXT_WEEK_TO = '2026-09-27'

/** The lapsed rep's `reverify_due_at` — ten days before `ANCHOR_NOW` (gate item 8). */
export const LAPSED_DUE_AT = '2026-09-05T09:00:00+03:00'

/**
 * The Cementra `external_client_admin` and the lapsed JPMC rep are NEW accounts
 * `accept()`'s schema requires a 12-character password for — the shared
 * `SEED_DEFAULT_PASSWORD` (`change-me`, 9 chars, `.env.example`) is too short. Every
 * OTHER seeded account (including this phase's ESS demo account) writes
 * `password_hash` directly, bypassing that schema, so only these two need it. Logging
 * in as either uses this exact string, documented here so a manual tester (gate.md §3
 * items 1, 4, 8) has it without reading the seed source.
 */
export const seedInvitedPassword = (base: string): string => `${base}-p6-invite`

export const CEMENTRA_ADMIN_LOGIN = 'client-admin-cementra'
export const LAPSED_REP_LOGIN = 'jpmc-rep-lapsed'
export const ESS_DEMO_LOGIN = 'ess-emp-80228'
