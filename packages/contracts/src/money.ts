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
  static of(_value: string | Money, _scale?: MoneyScale): Money {
    throw new Error('Money.of is implemented by P0-T05')
  }

  static zero(_scale?: MoneyScale): Money {
    throw new Error('Money.zero is implemented by P0-T05')
  }

  /** Sums exactly. An empty list is zero, not an error — an employee with no lines earns nothing. */
  static sum(_amounts: readonly Money[], _scale?: MoneyScale): Money {
    throw new Error('Money.sum is implemented by P0-T05')
  }

  add(_other: Money): Money {
    throw new Error('Money.add is implemented by P0-T05')
  }

  sub(_other: Money): Money {
    throw new Error('Money.sub is implemented by P0-T05')
  }

  /** Multiplies by a dimensionless factor (a multiplier, a ratio, a count of hours). */
  mul(_factor: DecimalValue | string): Money {
    throw new Error('Money.mul is implemented by P0-T05')
  }

  /** Divides by a dimensionless divisor. Full precision; truncate() states the scale. */
  div(_divisor: DecimalValue | string): Money {
    throw new Error('Money.div is implemented by P0-T05')
  }

  neg(): Money {
    throw new Error('Money.neg is implemented by P0-T05')
  }

  abs(): Money {
    throw new Error('Money.abs is implemented by P0-T05')
  }

  cmp(_other: Money): -1 | 0 | 1 {
    throw new Error('Money.cmp is implemented by P0-T05')
  }

  eq(_other: Money): boolean {
    throw new Error('Money.eq is implemented by P0-T05')
  }

  isZero(): boolean {
    throw new Error('Money.isZero is implemented by P0-T05')
  }

  isNegative(): boolean {
    throw new Error('Money.isNegative is implemented by P0-T05')
  }

  /** The amount at its declared scale, zero-padded: `"576.9230"`, `"576.92"`. */
  toString(): string {
    throw new Error('Money.toString is implemented by P0-T05')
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
  static fromSeconds(_seconds: number): Hours {
    throw new Error('Hours.fromSeconds is implemented by P0-T05')
  }

  /** Parses `"8"`, `"7.5"` — decimal hours — into whole seconds, exactly. */
  static fromDecimalHours(_hours: string | DecimalValue): Hours {
    throw new Error('Hours.fromDecimalHours is implemented by P0-T05')
  }

  static zero(): Hours {
    throw new Error('Hours.zero is implemented by P0-T05')
  }

  static sum(_hours: readonly Hours[]): Hours {
    throw new Error('Hours.sum is implemented by P0-T05')
  }

  add(_other: Hours): Hours {
    throw new Error('Hours.add is implemented by P0-T05')
  }

  sub(_other: Hours): Hours {
    throw new Error('Hours.sub is implemented by P0-T05')
  }

  cmp(_other: Hours): -1 | 0 | 1 {
    throw new Error('Hours.cmp is implemented by P0-T05')
  }

  isZero(): boolean {
    throw new Error('Hours.isZero is implemented by P0-T05')
  }

  isNegative(): boolean {
    throw new Error('Hours.isNegative is implemented by P0-T05')
  }

  /** A Decimal, not a number — this feeds rate × hours. */
  toDecimalHours(): DecimalValue {
    throw new Error('Hours.toDecimalHours is implemented by P0-T05')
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
export function truncate(_value: DecimalValue | Money, _scale: MoneyScale): Money {
  throw new Error('truncate is implemented by P0-T05')
}
