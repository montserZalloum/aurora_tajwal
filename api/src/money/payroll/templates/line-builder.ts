import { Dec, truncate } from '@tajwal/contracts'
import type { EvaluatedLine, PayslipLine } from '../index.js'

/**
 * INV-6's FIRST truncation site, and the only call to the single truncation function in
 * `api/src/money/payroll` (PD-355, migration 0504's
 * `payslip_line_amount_is_truncated_exact` CHECK: `amount = trunc(exact_amount, 4)`).
 *
 * The line keeps its full-precision `exactAmount` for the corpus diff (§6.4) and gains
 * the 4-dp `amount` the schema stores. TRUNC toward zero, never ROUND — the customer's
 * corpus cuts, and matching it is what keeps the parallel run's difference bucket (d)
 * empty.
 */
/**
 * The storage scale of `exact_amount` (`NUMERIC(40,20)`, 0504). A value beyond 20 dp is
 * CUT to the scale toward zero here — never rounded by the database on insert, whose
 * half-up carry could reach the 4th place and break the CHECK (`43.137499999…9996`
 * stored as `43.1375` beside an `amount` of `43.1374` — the corpus harness found it).
 * The cut keeps INV-6's direction; the 4-dp `amount` is then the declared site's.
 */
const EXACT_SCALE = 20

export function toPayslipLine(evaluated: EvaluatedLine): PayslipLine {
  const exact = new Dec(evaluated.exactAmount).toDecimalPlaces(EXACT_SCALE, Dec.ROUND_DOWN)
  const amount = truncate(exact, 4)
  return { ...evaluated, exactAmount: exact.toString(), amount: amount.toString() }
}

/** Every line through the builder, `sequence` assigned in line order. */
export function toPayslipLines(lines: readonly EvaluatedLine[]): PayslipLine[] {
  return lines.map((line, index) => toPayslipLine({ ...line, sequence: index + 1 }))
}
