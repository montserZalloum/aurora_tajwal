import { Dec, truncate, type DecimalValue } from '@tajwal/contracts'

/**
 * PD-17 AS AMENDED BY R-6 — the ONE billing money file. Every truncation in
 * `api/src/money/billing` lives here, in exactly FIVE textual calls to the package's
 * single truncation function:
 *
 *   1. `lineAmount`    — `billing_line.amount = truncate(exact_amount, 4)` (scale 4),
 *                        mirroring `payslip_line` (PD-354/355, migration 0703's
 *                        `billing_line_amount_is_truncated_exact`).
 *   2. `taxAmount`     — `invoice.tax = truncate(total × tax_rate, 4)` (scale 4).
 *   3. `grandTotal`    — `invoice.grand_total = truncate(total + tax, 3)` (scale 3, the
 *                        JOD document scale, DD-10).
 *   4. `costAmount`    — non-labour usage cost is a stored 4-dp money amount, so its
 *                        quantity × cost-rate product is truncated here before summing.
 *   5. `ratioPct`      — coverage's ratio is stored in `NUMERIC(8,4)`; truncate the
 *                        exact ratio here so PostgreSQL cannot round it up.
 *
 * WHY THE EXACT PRODUCT IS KEPT (`exact_amount NUMERIC(40,20)`). PostgreSQL rounds
 * HALF-UP on insert into `NUMERIC(18,4)` — the defect the phase-5 corpus harness caught
 * (`money/payroll/templates/line-builder.ts:14-19`): a value that should truncate down is
 * carried UP to the fourth place and then disagrees with the 4-dp amount beside it. So the
 * full-precision product is stored exactly (cut to 20 dp toward zero, never rounded by the
 * database) and `amount` is its declared truncation. The same shape as `line-builder.ts`,
 * one scale down for the document figure.
 *
 * TRUNCATION IS TOWARD ZERO, NEVER ROUNDING (INV-6): a NEGATIVE adjustment — a correction's
 * signed Δq — truncates toward zero exactly as PostgreSQL's `trunc()` does
 * (`-1.23456789 → -1.2345`).
 *
 * Snapshot figures that are products of seconds × rates (`special_month_gap`,
 * `roster_variance`, `coverage_gap`, `gap_value`, `ot_cover_margin`) are stored EXACT as
 * `NUMERIC(40,20)` and are NOT truncated here (R-6); `non_labor_usage` stores no amount —
 * its billing line does.
 */

/** The storage scale of `exact_amount` (`NUMERIC(40,20)`, 0703). */
const EXACT_SCALE = 20

/** What `lineAmount` needs: integer seconds for an hour line, or a decimal quantity. */
export type LineAmountInput = {
  /** For `uom = 'hour'`: the line's integer seconds (0703:88-90). */
  quantitySeconds?: number | null
  /** For `uom = 'month' | 'unit'`: the decimal quantity (0703:91-92). */
  quantity?: string | null
  /** The resolved sale rate, a decimal string (`unit_rate NUMERIC(40,20)`). */
  unitRate: string
}

/** The full-precision product and its declared 4-dp truncation. */
export type LineAmount = {
  exactAmount: string
  amount: string
}

/**
 * `exact = (quantitySeconds ÷ 3600 | quantity) × unitRate` at full precision; `amount` is
 * its truncation toward zero at scale 4. A negative input (an adjustment) truncates toward
 * zero, never away.
 */
export function lineAmount(input: LineAmountInput): LineAmount {
  const rate = new Dec(input.unitRate)
  const hasSeconds = input.quantitySeconds !== undefined && input.quantitySeconds !== null
  const hasQuantity = input.quantity !== undefined && input.quantity !== null
  // 0703's billing_line_quantity_shape: exactly one of the two is set, chosen by uom. A caller
  // passing both would otherwise be priced silently from the seconds.
  if (hasSeconds && hasQuantity) {
    throw new RangeError('lineAmount: pass quantitySeconds OR quantity, not both')
  }
  let exact: DecimalValue
  if (input.quantitySeconds !== undefined && input.quantitySeconds !== null) {
    exact = new Dec(input.quantitySeconds).div(3600).mul(rate)
  } else if (input.quantity !== undefined && input.quantity !== null) {
    exact = new Dec(input.quantity).mul(rate)
  } else {
    throw new RangeError('lineAmount: one of quantitySeconds or quantity is required')
  }
  const exactAmount = exact.toDecimalPlaces(EXACT_SCALE, Dec.ROUND_DOWN)
  const amount = truncate(exactAmount, 4)
  return { exactAmount: exactAmount.toString(), amount: amount.toString() }
}

/**
 * A non-labour usage amount is a billing amount, even though it has no billing
 * line yet. Keep its product in this module so it follows the same toward-zero
 * 4-dp rule as a line amount (R-29).
 */
export function costAmount(quantity: string, rate: string): string {
  return truncate(new Dec(quantity).mul(new Dec(rate)), 4).toString()
}

/**
 * Coverage is stored as a ratio in the unit declared by 0708, not as a
 * percentage multiplied by 100. It is still truncated in the one billing
 * amounts module so PostgreSQL cannot round the NUMERIC(8,4) value up.
 */
export function ratioPct(numerator: string | number, denominator: string | number): string {
  const denominatorDec = new Dec(denominator)
  if (denominatorDec.isZero()) throw new RangeError('ratioPct: denominator must not be zero')
  return truncate(new Dec(numerator).div(denominatorDec), 4).toString()
}

/** `tax = truncate(total × taxRate, 4)` — INV-6's billing tax site (R-6). */
export function taxAmount(total: string, taxRate: string): string {
  return truncate(new Dec(total).mul(new Dec(taxRate)), 4).toString()
}

/** `grand_total = truncate(total + tax, 3)` — the currency scale (JOD 3 dp, DD-10, R-6). */
export function grandTotal(total: string, tax: string): string {
  return truncate(new Dec(total).add(new Dec(tax)), 3).toString()
}
