import { z } from 'zod'
import { templateEnabled } from './common.js'

/**
 * Time rounding (DD-16, phase-3 spec §2.8 and §3).
 *
 * WIDENED IN PHASE 3, and the narrowing was not a simplification — it was a rule
 * that could only say one thing. Phase 0 shipped
 * `granularity: z.enum(['nearest_quarter'])` and `applied_at: z.enum(['per_day'])`,
 * so a rule seeded with `per_month_total` was rejected by its own parameter schema,
 * §2.8's `applied_at` branch was dead code, and `c7-rounding-is-a-choice.spec.ts`
 * — whose whole subject is that the corpus shows `11h22m → 11.5` beside
 * `5h40m → 6` in ONE statement, i.e. that no rounding rule exists and the customer
 * must choose one — had no second value to choose.
 *
 * SYMMETRIC ONLY, and this is the load-bearing absence. There is no `always_up`
 * and no `always_down` in this enum and there never will be: rounding that only
 * ever moves one way is a wage decision wearing an arithmetic costume, and the
 * corpus already shows it happening by accident. `c7` asserts the absence, not
 * merely the presence of the four values.
 *
 * `per_month_total` leaves the DAY exact and rounds the month's sum (phase 5's
 * rollup). `per_day` rounds each day. They are different money on the same hours.
 * OD-6 settles the system default as no rounding; a customer/site/profile that
 * explicitly enables rounding still chooses its granularity and application point.
 */
export const roundingParameters = z.strictObject({
  enabled: templateEnabled,
  granularity: z
    .enum(['exact_minutes', 'nearest_quarter', 'nearest_half', 'nearest_hour'])
    .default('exact_minutes'),
  applied_at: z.enum(['per_day', 'per_month_total']).default('per_day'),
})
export type RoundingParameters = z.infer<typeof roundingParameters>

/**
 * The exact note on the frozen system-v1 rule shipped before OD-6. That rule's
 * nearest-quarter parameters were a seed default, not an explicit customer policy.
 * Existing rule sets stay immutable; consumers treat this one marker as no rounding
 * until a customer-authored rule supersedes it. Scope-specific rules and rules with
 * any other provenance remain effective.
 */
export const LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE =
  'unconfirmed — DD-16: time-rounding granularity is open with customer payroll; shipped ' +
  'default granularity=nearest_quarter, applied_at=per_day. Phase 3 widened the template ' +
  'from one granularity to four and from one applied_at to two, so the choice DD-16 ' +
  'describes is now expressible; symmetric only — there is no always_up.'

/** True only for the superseded, frozen system-v1 seed choice. */
export function isLegacyUnconfirmedSystemRoundingDefault(input: {
  scopeLevel: number
  notes?: string | null
  parameters: RoundingParameters
}): boolean {
  return (
    input.scopeLevel === 0 &&
    input.notes === LEGACY_UNCONFIRMED_ROUNDING_DEFAULT_NOTE &&
    input.parameters.enabled &&
    input.parameters.granularity === 'nearest_quarter' &&
    input.parameters.applied_at === 'per_day'
  )
}

/** The four granularities as a value, for the payable layer's own table. */
export const ROUNDING_GRANULARITIES = [
  'exact_minutes',
  'nearest_quarter',
  'nearest_half',
  'nearest_hour',
] as const
export type RoundingGranularity = (typeof ROUNDING_GRANULARITIES)[number]

export const ROUNDING_APPLIED_AT = ['per_day', 'per_month_total'] as const
export type RoundingAppliedAt = (typeof ROUNDING_APPLIED_AT)[number]

/**
 * The step each granularity rounds to, in SECONDS.
 *
 * Integer seconds, like every duration in this system (CONVENTIONS §3): the payable
 * layer divides and multiplies whole seconds and never touches decimal hours, so
 * there is no place for a float to enter. `exact_minutes` has a step of 1 — it is
 * not «no rule», it is the rule that rounds to the second the machine recorded, and
 * saying so as a step keeps one code path instead of two.
 */
export const ROUNDING_STEP_SECONDS = {
  exact_minutes: 1,
  nearest_quarter: 900,
  nearest_half: 1800,
  nearest_hour: 3600,
} as const satisfies Record<RoundingGranularity, number>
