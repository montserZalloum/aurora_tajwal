import { Decimal } from 'decimal.js'
import type {
  BucketDistribution,
  FirstPassResult,
  MidnightSplitSource,
  ResolvedMultipliers,
  WeightedHoursDelta,
} from '@tajwal/contracts'

/**
 * P4-T05 — the midnight/PH second pass (BR-5a, spec §2.3, PD-349).
 *
 * PURE: integer seconds in, integer seconds out, no DB, no clock. The runner calls
 * `compute` on a stored first pass before any write; the queue item's payload is
 * `buildChoicePayload(compute(...))`.
 *
 * IT NEVER IMPORTS THE BARREL — runtime OR type-only. `classification/index.ts ->
 * second-pass-midnight-ph.ts -> classification/index.ts` is exactly the structural
 * barrel cycle P4-T04 removed from the source registry, so this file declares the
 * narrow local structural dependency types below and imports only the contract
 * leaves. The barrel's unchanged `createMidnightPhSecondPass(): MidnightPhSecondPass`
 * is the compatibility check.
 *
 * THE TWO ORIENTATIONS (spec §2.3, PD-349, PD-621):
 *
 *   - FORWARD (`roster.kind = 'work'`): the entry day is a work day and the shift
 *     crosses INTO the PH. This is a REDISTRIBUTION of the stored first pass: move
 *     `phSeconds` into `holiday`, drawn from overtime then basic (`overtime_first`,
 *     DD-17's default) or from basic then overtime (`basic_first`). The two
 *     candidates differ unless the moved seconds fit entirely inside one bucket.
 *
 *   - REVERSE (`roster.kind = 'public_holiday'`): the entry day IS the PH and the
 *     shift crosses OUT. This is PHYSICAL-SEGMENT classification against the PH
 *     day's carried `R`, never a redistribution of the all-holiday first pass:
 *     `holiday = phSeconds`, `basic = MIN(nonPhSeconds, R)`,
 *     `overtime = MAX(nonPhSeconds − R, 0)`, `restDay = 0`. Both candidates are
 *     identical and the weighted-hours delta is exactly zero. No next-day roster is
 *     invented and the whole-PH first pass is not inspected.
 *
 *   - REST ENTRY: the recognised PH may be on either side while the roster remains
 *     `rest`. The in-PH seconds leave `restDay` and enter `holiday`; the other segment
 *     remains `restDay`. Both candidates coincide and their delta is zero (PD-621).
 *
 * `phAllowance` is preserved verbatim: it is the day's own pattern seconds on an
 * unworked PH, an input to phase 5's `holiday_allowance`, and is deliberately
 * OUTSIDE the actual-seconds continuity identity — it is not a bucket to redistribute.
 */

/** The entry-day covers the second pass can legally read (spec §2.3, PD-349). */
export type MidnightPhEntryCover = {
  kind: 'work' | 'rest' | 'public_holiday'
  seconds: number
}

/** Structurally identical to the barrel's public `MidnightPhSplitInput` (spec §2.3). */
export type MidnightPhSplitInput = {
  firstPass: FirstPassResult
  roster: MidnightPhEntryCover
  phSeconds: number
  nonPhSeconds: number
  defaultSource: MidnightSplitSource
  multipliers: ResolvedMultipliers
}

/** Structurally identical to the barrel's public `MidnightPhSplitResult`. */
export type MidnightPhSplitResult = {
  firstPass: FirstPassResult
  overtimeFirst: BucketDistribution
  basicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

/** Structurally identical to the barrel's public `MidnightPhChoicePayload`. */
export type MidnightPhChoicePayload = {
  firstPass: FirstPassResult
  computedOvertimeFirst: BucketDistribution
  computedBasicFirst: BucketDistribution
  weightedHoursDelta: WeightedHoursDelta
  defaultSource: MidnightSplitSource
}

/** The second pass's shape, declared locally to avoid the barrel cycle. */
export type MidnightPhSecondPassShape = {
  compute(input: MidnightPhSplitInput): MidnightPhSplitResult
  buildChoicePayload(result: MidnightPhSplitResult): MidnightPhChoicePayload
}

/**
 * A defect, never data (spec §2.2/§4): the stored first pass or the physical
 * segments do not add up, or the redistribution would drive a bucket negative. The
 * runner must not persist anything built from an inconsistent input.
 */
export class MidnightPhSplitViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MidnightPhSplitViolation'
  }
}

export function buildMidnightPhSecondPass(): MidnightPhSecondPassShape {
  return {
    compute(input: MidnightPhSplitInput): MidnightPhSplitResult {
      assertSplitInput(input)

      const buckets = input.firstPass.buckets
      const phAllowance = buckets.phAllowance

      if (input.roster.kind === 'rest') {
        // PD-621 — the entry cover remains rest, but each physical PH second leaves
        // that bucket. Neither source order can change this distribution.
        const distribution: BucketDistribution = {
          basic: 0,
          overtime: 0,
          restDay: input.nonPhSeconds,
          holiday: input.phSeconds,
          phAllowance,
        }
        assertContinuity('rest', distribution, input.firstPass.actualSeconds)
        return {
          firstPass: input.firstPass,
          overtimeFirst: distribution,
          basicFirst: { ...distribution },
          weightedHoursDelta: { overtime_first: '0', basic_first: '0' },
          defaultSource: input.defaultSource,
        }
      }

      if (input.roster.kind === 'public_holiday') {
        // PD-349 — the entry day is the PH; classify by physical segment against the
        // carried R. Both bucket_source candidates are identical by construction.
        const holiday = input.phSeconds
        const basic = Math.min(input.nonPhSeconds, input.roster.seconds)
        const overtime = Math.max(input.nonPhSeconds - input.roster.seconds, 0)
        const distribution: BucketDistribution = {
          basic,
          overtime,
          restDay: 0,
          holiday,
          phAllowance,
        }
        assertContinuity('reverse', distribution, input.firstPass.actualSeconds)
        return {
          firstPass: input.firstPass,
          overtimeFirst: distribution,
          basicFirst: { ...distribution },
          weightedHoursDelta: { overtime_first: '0', basic_first: '0' },
          defaultSource: input.defaultSource,
        }
      }

      // Forward — redistribute the stored first pass into holiday in bucket order.
      const overtimeFirst = redistribute(buckets, input.phSeconds, 'overtime_first')
      const basicFirst = redistribute(buckets, input.phSeconds, 'basic_first')
      assertContinuity('overtime_first', overtimeFirst, input.firstPass.actualSeconds)
      assertContinuity('basic_first', basicFirst, input.firstPass.actualSeconds)

      return {
        firstPass: input.firstPass,
        overtimeFirst,
        basicFirst,
        weightedHoursDelta: weightedHoursDelta(input),
        defaultSource: input.defaultSource,
      }
    },

    buildChoicePayload(result: MidnightPhSplitResult): MidnightPhChoicePayload {
      return {
        firstPass: result.firstPass,
        computedOvertimeFirst: result.overtimeFirst,
        computedBasicFirst: result.basicFirst,
        weightedHoursDelta: result.weightedHoursDelta,
        defaultSource: result.defaultSource,
      }
    },
  }
}

/**
 * On a work entry, `move` seconds are drawn into `holiday` in `bucket_source` order (spec §2.3):
 * `overtime_first` consumes overtime then basic, `basic_first` the reverse. An
 * over-draw is a defect (a negative bucket must never be produced) and throws
 * rather than silently clamping.
 */
function redistribute(
  buckets: BucketDistribution,
  move: number,
  source: MidnightSplitSource,
): BucketDistribution {
  let remaining = move
  let basic = buckets.basic
  let overtime = buckets.overtime

  if (source === 'overtime_first') {
    const take = Math.min(remaining, overtime)
    overtime -= take
    remaining -= take
    assertDrawable('basic', remaining, basic)
    basic -= remaining
  } else {
    const take = Math.min(remaining, basic)
    basic -= take
    remaining -= take
    assertDrawable('overtime', remaining, overtime)
    overtime -= remaining
  }

  return {
    basic,
    overtime,
    restDay: buckets.restDay,
    holiday: buckets.holiday + move,
    phAllowance: buckets.phAllowance,
  }
}

/**
 * The classification-side price of the choice (spec §2.3, PRD §5.4.3): the moved
 * hours valued at `(ph_multiplier − ot_multiplier)`, carried per candidate as signed
 * decimal-hours STRINGS — never a JS-float monetary result. `overtime_first` draws the
 * moved hours out of overtime (`+`), `basic_first` out of basic (`−`); the reverse
 * orientation is a physical-segment classification with no redistribution, so both
 * are exactly `'0'`. `Decimal` is the repository's exact-decimal primitive; this
 * module still never touches the dinar.
 */
function weightedHoursDelta(input: MidnightPhSplitInput): WeightedHoursDelta {
  const phMultiplier = new Decimal(input.multipliers.ph?.value ?? '1')
  const otMultiplier = new Decimal(input.multipliers.ot?.value ?? '1')
  const movedHours = new Decimal(input.phSeconds).div(3600)
  const magnitude = movedHours.times(phMultiplier.minus(otMultiplier))

  return {
    overtime_first: decimalHours(magnitude),
    basic_first: decimalHours(magnitude.negated()),
  }
}

/** `'0'` for zero (the gate's exact reverse assertion), otherwise the exact decimal. */
function decimalHours(value: Decimal): string {
  return value.isZero() ? '0' : value.toString()
}

function assertContinuity(name: string, distribution: BucketDistribution, actualSeconds: number): void {
  const sum = distribution.basic + distribution.overtime + distribution.restDay + distribution.holiday
  if (sum !== actualSeconds) {
    throw new MidnightPhSplitViolation(
      `midnight/PH second pass (${name}): basic + overtime + restDay + holiday = ${sum} but ` +
        `actualSeconds = ${actualSeconds} (PRD-INV-1). The split is a defect, never data.`,
    )
  }
}

function assertDrawable(bucket: 'basic' | 'overtime', remaining: number, available: number): void {
  if (remaining > available) {
    throw new MidnightPhSplitViolation(
      `midnight/PH second pass: ${remaining}s remain to draw but only ${available}s are in ` +
        `${bucket} — the redistribution would drive the bucket negative (spec §2.3).`,
    )
  }
}

function assertSplitInput(input: MidnightPhSplitInput): void {
  assertSeconds('actualSeconds', input.firstPass.actualSeconds)
  assertSeconds('basic', input.firstPass.buckets.basic)
  assertSeconds('overtime', input.firstPass.buckets.overtime)
  assertSeconds('restDay', input.firstPass.buckets.restDay)
  assertSeconds('holiday', input.firstPass.buckets.holiday)
  assertSeconds('phAllowance', input.firstPass.buckets.phAllowance)
  assertSeconds('phSeconds', input.phSeconds)
  assertSeconds('nonPhSeconds', input.nonPhSeconds)
  assertSeconds('roster.seconds', input.roster.seconds)

  const actual = input.firstPass.actualSeconds
  assertContinuity('first pass', input.firstPass.buckets, actual)

  if (input.phSeconds + input.nonPhSeconds !== actual) {
    throw new MidnightPhSplitViolation(
      `midnight/PH second pass: phSeconds + nonPhSeconds = ` +
        `${input.phSeconds + input.nonPhSeconds} but the first pass actualSeconds = ${actual} ` +
        `— the physical segments must partition the day (spec §2.3).`,
    )
  }

  if (input.roster.kind === 'rest' ? input.roster.seconds !== 0 : input.roster.seconds <= 0) {
    throw new MidnightPhSplitViolation(
      `midnight/PH second pass: the entry cover carries ${input.roster.seconds}s — ` +
        `work/public_holiday covers carry positive seconds (PD-349), rest carries zero (PD-621).`,
    )
  }
}

function assertSeconds(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MidnightPhSplitViolation(
      `midnight/PH second pass: ${name} is ${value} — every duration must be a non-negative ` +
        `integer number of seconds (CONVENTIONS §3).`,
    )
  }
}
