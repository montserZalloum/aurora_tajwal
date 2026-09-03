import { Decimal } from 'decimal.js'

/**
 * Money and Hours (INV-5, INV-6, BR-13).
 *
 * The rule this file exists to make unbreakable: **no JavaScript number ever
 * touches an amount or a duration.** `0.1 + 0.2` is the reason the previous
 * system's payroll had cells nobody could explain, and a float that is wrong in
 * the fifteenth decimal becomes wrong in the second after nine hundred additions.
 *
 * Three properties, each enforced somewhere other than in review:
 *
 *   1. `Money` wraps a Decimal and has **no `toNumber()`**. There is no supported
 *      way back to a float, so nothing downstream can accidentally take one.
 *   2. Construction is **exact**. `Money.of("1.23456")` throws; it does not quietly
 *      truncate. Silent truncation at construction is how a rounding policy ends up
 *      being "wherever a value happened to be parsed".
 *   3. Truncation happens in exactly one function, `truncate()`, at declared scales.
 *      INV-6 requires every truncation point to be stated; a test counts the call
 *      sites in `api/src` against an allowed list, and `pnpm lint:money` fails on
 *      bare arithmetic, `Math.round`, `.toFixed()`, `Number()` and `parseFloat()`
 *      applied to these types.
 *
 * TRUNCATION IS TOWARD ZERO, NEVER ROUNDING. `0.99999 → 0.9999` and
 * `-0.12345 → -0.1234`. The customer's corpus truncates; matching it is what makes
 * the phase-5 parallel run's difference bucket (d) empty.
 *
 * P0-T03 fixes this contract and its tests. P0-T05 implements it.
 */

/** decimal.js configured for this project: enough precision that a ratio never loses a cent. */
export const Dec = Decimal.clone({
  precision: 40,
  toExpNeg: -40,
  toExpPos: 40,
  // Division is the only operation that can produce an unbounded expansion
  // (600 ÷ 248 × …). 40 significant digits, truncated once at the end.
  rounding: Decimal.ROUND_DOWN,
})

export type DecimalValue = Decimal

/**
 * Scales money is ever stated at.
 *   4 — the working scale: payslip_line.amount, billing_line.amount, NUMERIC(18,4).
 *   2 — settlement.net_payable, NUMERIC(18,2).
 *   3 — the JOD currency scale for an invoice grand_total (PD-17, phase 7).
 * Widened from the phase-0 spec's `4 | 2` so phase 7 does not need a second
 * truncation function; PD-17 requires exactly these two billing points.
 */
export type MoneyScale = 2 | 3 | 4

/** The maximum number of decimals `Money.of` accepts. More is a caller bug, not a rounding event. */
export const MONEY_MAX_DECIMALS = 4

/** The working scale of every amount that does not declare otherwise. */
const DEFAULT_SCALE: MoneyScale = 4

/**
 * An exact decimal string and nothing else: no exponent notation, no whitespace,
 * no `NaN`/`Infinity` — those are floats wearing a costume.
 */
const EXACT_DECIMAL = /^-?\d+(?:\.(\d+))?$/

/**
 * Normalises a factor/divisor into this project's Decimal clone. A foreign
 * `Decimal` (another clone, another config) is re-parsed through its exact
 * string form so its rounding configuration never leaks into ours.
 */
function toDec(value: DecimalValue | string): DecimalValue {
  return new Dec(typeof value === 'string' ? value : value.toString())
}

export class Money {
  /** The exact value. Never a float, never rounded on the way in. */
  readonly value: DecimalValue
  /** The scale this amount is *stated* at — what `toString()` renders. */
  readonly scale: MoneyScale

  private constructor(value: DecimalValue, scale: MoneyScale) {
    this.value = value
    this.scale = scale
  }

  /**
   * Parses an exact decimal string (or copies a Money). Rejects anything with more
   * than four decimals, anything non-finite, and — deliberately — a JS number:
   * by the time a float reaches here the damage is already done.
   */
  static of(value: string | Money, scale?: MoneyScale): Money {
    if (value instanceof Money) {
      return new Money(value.value, scale ?? value.scale)
    }
    if (typeof value !== 'string') {
      throw new TypeError(
        'Money.of: a JavaScript number is not accepted — parse the exact decimal string instead (INV-5)',
      )
    }
    const match = EXACT_DECIMAL.exec(value)
    if (!match) {
      throw new RangeError(`Money.of: ${JSON.stringify(value)} is not an exact decimal string`)
    }
    const decimals = match[1]?.length ?? 0
    const statedScale = scale ?? DEFAULT_SCALE
    if (decimals > MONEY_MAX_DECIMALS) {
      throw new RangeError(
        `Money.of: ${JSON.stringify(value)} has ${decimals} decimals; construction is exact (BR-13) — ` +
          'if this value is a computed result, bring it to a declared scale with truncate()',
      )
    }
    if (decimals > statedScale) {
      throw new RangeError(
        `Money.of: ${JSON.stringify(value)} has more decimals than its stated scale ${statedScale} — ` +
          'restate the scale through truncate(), never at construction',
      )
    }
    return new Money(new Dec(value), statedScale)
  }

  static zero(scale: MoneyScale = DEFAULT_SCALE): Money {
    return new Money(new Dec(0), scale)
  }

  /** Sums exactly. An empty list is zero, not an error — an employee with no lines earns nothing. */
  static sum(amounts: readonly Money[], scale?: MoneyScale): Money {
    let total = new Dec(0)
    for (const amount of amounts) total = total.add(amount.value)
    return new Money(total, scale ?? amounts[0]?.scale ?? DEFAULT_SCALE)
  }

  add(other: Money): Money {
    return new Money(this.value.add(other.value), this.scale)
  }

  sub(other: Money): Money {
    return new Money(this.value.sub(other.value), this.scale)
  }

  /** Multiplies by a dimensionless factor (a multiplier, a ratio, a count of hours). */
  mul(factor: DecimalValue | string): Money {
    return new Money(this.value.mul(toDec(factor)), this.scale)
  }

  /** Divides by a dimensionless divisor. Full precision; truncate() states the scale. */
  div(divisor: DecimalValue | string): Money {
    const d = toDec(divisor)
    if (d.isZero()) {
      throw new RangeError('Money.div: divisor is zero')
    }
    return new Money(this.value.div(d), this.scale)
  }

  neg(): Money {
    return new Money(this.value.neg(), this.scale)
  }

  abs(): Money {
    return new Money(this.value.abs(), this.scale)
  }

  cmp(other: Money): -1 | 0 | 1 {
    return this.value.comparedTo(other.value) as -1 | 0 | 1
  }

  eq(other: Money): boolean {
    return this.value.equals(other.value)
  }

  isZero(): boolean {
    return this.value.isZero()
  }

  isNegative(): boolean {
    return this.value.isNegative()
  }

  /**
   * The amount at its declared scale, zero-padded: `"576.9230"`, `"576.92"`.
   *
   * A value carrying MORE decimals than its scale is an intermediate result — the
   * output of a `div`, mid-formula — and it has no display form. Rendering it would
   * mean cutting it here, and a display method that cuts is a second truncation
   * point, which is the one thing INV-6 says must not exist. So it throws, naming
   * `truncate()`.
   *
   * That is deliberately loud: `toJSON()` goes through here, so an untruncated
   * amount in a response fails at serialisation with a message that says what to do,
   * rather than reaching the client as a plausible number nobody will question.
   */
  toString(): string {
    const rendered = this.value.toString()
    const negative = rendered.startsWith('-')
    const digits = negative ? rendered.slice(1) : rendered
    const dot = digits.indexOf('.')
    const int = dot === -1 ? digits : digits.slice(0, dot)
    const frac = dot === -1 ? '' : digits.slice(dot + 1)
    if (frac.length > this.scale) {
      throw new RangeError(
        `Money.toString: ${rendered} carries ${frac.length} decimals at scale ${this.scale}. ` +
          'This is an intermediate result; bring it to a declared scale with truncate() (INV-6).',
      )
    }
    return `${negative ? '-' : ''}${int}.${frac.padEnd(this.scale, '0')}`
  }

  /** Money crosses the wire as a string. Never as a number (CONVENTIONS §6). */
  toJSON(): string {
    return this.toString()
  }

  // There is deliberately no toNumber(). See the file header; inv-05 asserts its absence.
}

/** Durations are integer seconds in the database; hours exist only as this type at the edge. */
export class Hours {
  readonly seconds: number

  private constructor(seconds: number) {
    this.seconds = seconds
  }

  /** Rejects non-integers: a fractional second is a unit error somewhere upstream. */
  static fromSeconds(seconds: number): Hours {
    if (!Number.isInteger(seconds)) {
      throw new RangeError(`Hours.fromSeconds: ${seconds} is not an integer number of seconds`)
    }
    return new Hours(seconds)
  }

  /** Parses `"8"`, `"7.5"` — decimal hours — into whole seconds, exactly. */
  static fromDecimalHours(hours: string | DecimalValue): Hours {
    const seconds = toDec(hours).mul(3600)
    if (!seconds.isInteger()) {
      throw new RangeError(
        `Hours.fromDecimalHours: ${JSON.stringify(hours.toString())} is not a whole number of seconds`,
      )
    }
    if (seconds.abs().greaterThan(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError('Hours.fromDecimalHours: exceeds the safe integer range')
    }
    return new Hours(seconds.toNumber())
  }

  static zero(): Hours {
    return new Hours(0)
  }

  static sum(hours: readonly Hours[]): Hours {
    let total = 0
    for (const h of hours) total += h.seconds
    return new Hours(total)
  }

  add(other: Hours): Hours {
    return new Hours(this.seconds + other.seconds)
  }

  sub(other: Hours): Hours {
    return new Hours(this.seconds - other.seconds)
  }

  cmp(other: Hours): -1 | 0 | 1 {
    if (this.seconds < other.seconds) return -1
    if (this.seconds > other.seconds) return 1
    return 0
  }

  isZero(): boolean {
    return this.seconds === 0
  }

  isNegative(): boolean {
    return this.seconds < 0
  }

  /**
   * Scales a duration by a ratio, truncating toward zero to whole seconds.
   *
   * The one arithmetic a special period needs (FR-ROS-5a, phase 2): a Ramadan window
   * at ×0.75 turns a twelve-hour day into nine and an eight-hour day into six, which
   * are the only two mappings the corpus confirms. It lives here rather than in the
   * rostering module for the reason `truncate()` does — a duration that gets shortened
   * in one place gets shortened one way, and `seconds * 0.75` on the raw number is the
   * escape INV-5 exists to close (`.seconds` is a plain integer and `lint:money` cannot
   * see through it).
   *
   * Toward zero, never rounding: the same direction as `truncate()` and as the
   * customer's own TRUNC. A ratio that does not divide evenly loses the fraction of a
   * second rather than gaining one.
   */
  scale(ratio: string | DecimalValue): Hours {
    const scaled = new Dec(this.seconds).mul(toDec(ratio))
    if (!scaled.isFinite()) {
      throw new RangeError('Hours.scale: the ratio must produce a finite duration')
    }
    const whole = scaled.toDecimalPlaces(0, Decimal.ROUND_DOWN)
    if (whole.abs().greaterThan(Number.MAX_SAFE_INTEGER)) {
      throw new RangeError('Hours.scale: exceeds the safe integer range')
    }
    return new Hours(whole.toNumber())
  }

  /** A Decimal, not a number — this feeds rate × hours. */
  toDecimalHours(): DecimalValue {
    return new Dec(this.seconds).div(3600)
  }

  /** Hours cross the wire as their seconds, so no client can re-derive them wrongly. */
  toJSON(): { seconds: number } {
    return { seconds: this.seconds }
  }
}

/**
 * The single truncation function (INV-6). Truncates toward zero — never rounds.
 *
 * Every call site is a declared truncation point in the money model, and there are
 * few: phase 5's `payslip_line.amount` (4) and `settlement.net_payable` (2), phase
 * 7's `billing_line.amount` (4) and invoice `grand_total` (3, PD-17). A gate test
 * counts them against that list, so a new one has to be argued for rather than
 * merged.
 */
export function truncate(value: DecimalValue | Money, scale: MoneyScale): Money {
  const dec = value instanceof Money ? value.value : toDec(value)
  if (!dec.isFinite()) {
    throw new RangeError('truncate: value must be finite')
  }
  // ROUND_DOWN is decimal.js's toward-zero mode: 0.99999 → 0.9999, -0.12345 → -0.1234.
  const truncated = dec.toDecimalPlaces(scale, Decimal.ROUND_DOWN)
  // Back in through Money.of: the result re-enters through the same exactness
  // gate as every other Money — at `scale` decimals it always passes.
  return Money.of(truncated.toString(), scale)
}
