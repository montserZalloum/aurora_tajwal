import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Rest-day proration (spec §2.5, §3) — v2 (PD-358).
 *
 * The weighted ratio of worked to available days that turns the roster gap into a
 * rest entitlement. v1 shipped one weighting (`weekly`) and nothing else; phase 5
 * adds `partial_week_handling` (§2.5's `{weighted, excluded}`) and
 * `nominal_day_hours` (§3's default 8; the explicit §5.5.1 parameter, and the value
 * `roster_exceeds_nominal` compares the roster against).
 *
 * v1 keys keep their name, type and default, so a v1 rule's stored parameters still
 * parse under this schema (Zod fills the new keys from their defaults). The KEY is
 * still called `weighting` even though spec §3 calls it «the proration kind»
 * (`weekly` | `monthly` | `none`) — a v1 rule wrote `weighting`, and renaming a key
 * would break exactly the backward compatibility this version exists to preserve.
 *
 * Cementra-family sites carry `min_qualifying_days = 3`; the statutory default is 0
 * (DD-3 adjacency). `weekly` remains the default.
 */
export const restProrationParameters = z.strictObject({
  enabled: templateEnabled,
  min_qualifying_days: z.int().default(0),
  /** The proration kind (spec §3): `weekly` (weighted), `monthly` (Maint's practice) or `none` (1). */
  weighting: z.enum(['weekly', 'monthly', 'none']).default('weekly'),
  /** §2.5: a week with fewer than `min_qualifying_days` worked days is weighted or dropped wholesale. */
  partial_week_handling: z.enum(['weighted', 'excluded']).default('weighted'),
  /** §5.5.1/§3: the explicit nominal day; default 8 h. */
  nominal_day_hours: z.int().default(8),
})
export type RestProrationParameters = z.infer<typeof restProrationParameters>
