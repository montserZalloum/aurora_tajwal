import { z } from 'zod'

/**
 * The BR-1 buckets (phase-4 spec §2.2) — the output of every
 * `ClassificationSource.firstPass`, in INTEGER SECONDS (CONVENTIONS §3,
 * PRD-INV-5). CamelCase, exactly as the spec's `ClassificationSource` interface
 * names them: these are the pure function's shape, not a wire row — the
 * snake_case columns live on the row schemas in `api.ts`.
 *
 * Nothing here prices. There is no `Money` in this module and no field that could
 * carry one; `phAllowance` is the day's own pattern seconds on an unworked public
 * holiday, an input to phase 5's `holiday_allowance`, not an amount.
 *
 * Null-vs-zero is deliberate and matches 0400: every bucket is a non-negative
 * integer and ZERO is a real value (an absence is an all-zero row, INV-7) — the
 * nullable quantities are on `DayInput` (`roster`, `standardDaySeconds`), never
 * on the buckets.
 */

const bucketSeconds = z.int().nonnegative()

export const bucketsSchema = z.strictObject({
  basic: bucketSeconds,
  overtime: bucketSeconds,
  restDay: bucketSeconds,
  holiday: bucketSeconds,
  phAllowance: bucketSeconds,
})
export type Buckets = z.infer<typeof bucketsSchema>

/**
 * The §5.4.1 result: the actual seconds and the buckets they were split into.
 *
 * The continuity invariant (PRD-INV-1, `day_classification_continuity` in 0400)
 * is asserted AT THE EDGE here — the same arithmetic the database CHECKs on
 * persist and the `ContinuityGuard` throws on in code. `phAllowance` is NOT part
 * of the sum: it is an allowance input, not a slice of the day.
 */
export const firstPassResultSchema = z
  .strictObject({
    actualSeconds: z.int().nonnegative(),
    buckets: bucketsSchema,
  })
  .superRefine((result, ctx) => {
    const { basic, overtime, restDay, holiday } = result.buckets
    if (basic + overtime + restDay + holiday !== result.actualSeconds) {
      ctx.addIssue({
        code: 'custom',
        message:
          'BR-1 continuity: basic + overtime + restDay + holiday must equal actualSeconds ' +
          `(got ${basic} + ${overtime} + ${restDay} + ${holiday} ≠ ${result.actualSeconds})`,
        path: ['buckets'],
      })
    }
  })
export type FirstPassResult = z.infer<typeof firstPassResultSchema>

/**
 * One midnight-split distribution (spec §2.3): the five buckets after moving the
 * in-PH seconds out of basic/overtime into holiday. Both orientations are stored
 * on `midnight_ph_decision` (`computed_overtime_first`, `computed_basic_first`)
 * and carried on the queue item, so the shape is the engine's own `Buckets`.
 */
export const bucketDistributionSchema = bucketsSchema
export type BucketDistribution = z.infer<typeof bucketDistributionSchema>
