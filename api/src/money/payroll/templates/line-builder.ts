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
export function toPayslipLine(evaluated: EvaluatedLine): PayslipLine {
  const amount = truncate(new Dec(evaluated.exactAmount), 4)
  return { ...evaluated, amount: amount.toString() }
}

/** Every line through the builder, `sequence` assigned in line order. */
export function toPayslipLines(lines: readonly EvaluatedLine[]): PayslipLine[] {
  return lines.map((line, index) => toPayslipLine({ ...line, sequence: index + 1 }))
}
