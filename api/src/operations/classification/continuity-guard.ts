import type { Buckets, DayInput } from '@tajwal/contracts'

/**
 * The continuity guard — PRD-INV-1 in code, run after EVERY source and before any persist
 * (spec §2.2, §4). Common to all three sources, so phase 7 cannot register a source that
 * skips it.
 *
 * The identity is `basic + overtime + restDay + holiday === actualSeconds`. `phAllowance` is
 * deliberately EXCLUDED: it is the day's own scheduled seconds on an UNWORKED public holiday,
 * an allowance input to phase 5's `holiday_allowance`, not a slice of the day.
 *
 * DEFENSIVE BY CONSTRUCTION. The contract types say integer seconds, but this runs on the way
 * to the one place a float could ever become money-adjacent data, so non-integer or negative
 * values are refused as plainly as a broken sum: a bucket of `1.5` or `-1` must never be
 * treated as a valid slice of the day (CONVENTIONS §3 — durations are integer seconds, no
 * rounding here). No new error type is invented: every refusal is the existing
 * `ContinuityViolation`, the 500 the API maps it to (spec §4).
 *
 * NO IMPORT OF THE BARREL AT ALL — runtime OR type-only, so the file graph stays acyclic.
 * `ContinuityViolation` stays DECLARED on `index.ts`, so its public identity (`instanceof`,
 * the 500 mapping) is unchanged, and the class is INJECTED through `buildContinuityGuard`
 * below. The return value is the local structural `ContinuityGuardShape`; `index.ts`'s public
 * `createContinuityGuard(): ContinuityGuard` is the compatibility check.
 */

/** What the guard throws — the barrel's `ContinuityViolation` constructor, passed in. */
export type ContinuityViolationConstructor = new (message: string) => Error

/**
 * The guard's shape, declared locally to avoid importing the barrel. Structurally identical
 * to the public `ContinuityGuard`, which is what `createContinuityGuard`'s return type checks.
 */
export type ContinuityGuardShape = {
  check(input: DayInput, buckets: Buckets): void
}

export function buildContinuityGuard(
  ContinuityViolation: ContinuityViolationConstructor,
): ContinuityGuardShape {
  return {
    check(input: DayInput, buckets: Buckets): void {
      assertSeconds(ContinuityViolation, 'actualSeconds', input.actualSeconds)
      assertSeconds(ContinuityViolation, 'basic', buckets.basic)
      assertSeconds(ContinuityViolation, 'overtime', buckets.overtime)
      assertSeconds(ContinuityViolation, 'restDay', buckets.restDay)
      assertSeconds(ContinuityViolation, 'holiday', buckets.holiday)
      assertSeconds(ContinuityViolation, 'phAllowance', buckets.phAllowance)

      const sum = buckets.basic + buckets.overtime + buckets.restDay + buckets.holiday
      if (sum !== input.actualSeconds) {
        throw new ContinuityViolation(
          `continuity guard: basic + overtime + restDay + holiday = ${sum} but actualSeconds ` +
            `= ${input.actualSeconds} (PRD-INV-1, day_classification_continuity). The record ` +
            `is left at its previous classification; this is a defect, never data.`,
        )
      }
    },
  }
}

/** Every quantity in the identity must be a non-negative integer number of seconds. */
function assertSeconds(
  ContinuityViolation: ContinuityViolationConstructor,
  name: string,
  value: number,
): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContinuityViolation(
      `continuity guard: ${name} is ${value} — every bucket must be a non-negative integer ` +
        `number of seconds (CONVENTIONS §3; configured rounding belongs to station D, never here; ` +
        `the OD-6 default keeps exact seconds).`,
    )
  }
}
