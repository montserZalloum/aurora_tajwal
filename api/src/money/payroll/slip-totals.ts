import { Money, moneyString } from '@tajwal/contracts'
import type { Tx } from '../../platform/db/tx.js'

/**
 * PD-397 — ONE rule for a slip's totals, used by every writer that touches its lines (the
 * run, T09's فروقات components, T14's transfers, T16's overrides):
 *
 *   gross      = Σ amount of the earning lines
 *   deductions = Σ |amount| of the deduction lines
 *   net        = gross − deductions
 *
 * over ALL the slip's lines, payable or not: a transferred source line stays on the slip
 * (`payable = false`, visible) and its move is carried by the `transfer_out` line stored
 * as −Σ (spec §2.15's «−hours / −amount»), so counting both nets the slip DOWN by Σ once.
 * `ss_employer_display` is display-only (spec §2.9) and enters nothing. A
 * `settlement_component` follows its A-6 category's sign (a negative category is a
 * deduction of |amount|). Money only — no float ever meets a total.
 */
export const DEDUCTION_LINE_TYPES: ReadonlySet<string> = new Set([
  'advance_repayment',
  'penalty',
  'ss_employee',
  'income_tax',
  'eos_accrual',
  'difference_negative',
  'transfer_out',
  'carried_negative_net',
])

export const DISPLAY_LINE_TYPES: ReadonlySet<string> = new Set(['ss_employer_display'])

export type SlipTotals = { gross: string; deductions: string; net: string }

/** Missing database projections are server bugs, never nullable money or user input. */
export function readPayslipMoney(row: Record<string, unknown>, field: keyof SlipTotals): string {
  const parsed = moneyString.safeParse(row[field])
  if (!parsed.success) throw new Error(`invalid payslip money projection: ${field}`)
  return parsed.data
}

export type TotalledLine = {
  lineType: string
  amount: string
  /** The settlement category's sign for a `settlement_component` line; null otherwise. */
  categorySign?: number | null
}

export function slipTotalsOf(lines: readonly TotalledLine[]): SlipTotals {
  const earnings: Money[] = []
  const deductions: Money[] = []
  for (const line of lines) {
    if (DISPLAY_LINE_TYPES.has(line.lineType)) continue
    const amount = Money.of(line.amount, 4)
    if (line.lineType === 'settlement_component') {
      if (line.categorySign !== null && line.categorySign !== undefined && line.categorySign < 0) {
        deductions.push(amount.abs())
      } else {
        earnings.push(amount)
      }
      continue
    }
    if (DEDUCTION_LINE_TYPES.has(line.lineType)) deductions.push(amount.abs())
    else earnings.push(amount)
  }
  const gross = Money.sum(earnings, 4)
  const deductionTotal = Money.sum(deductions, 4)
  return {
    gross: gross.toString(),
    deductions: deductionTotal.toString(),
    net: gross.sub(deductionTotal).toString(),
  }
}

/** Reads the slip's lines and returns its totals under the one rule (no write). */
export async function readSlipTotals(tx: Pick<Tx, 'query'>, payslipId: string): Promise<SlipTotals> {
  const { rows } = await tx.query<{ line_type: string; amount: string; sign: number | null }>(
    `SELECT l.line_type, l.amount::text AS amount, c.sign
       FROM payslip_line l
       LEFT JOIN settlement_category c ON c.id = l.settlement_category_id
      WHERE l.payslip_id = $1
      ORDER BY l.sequence`,
    [payslipId],
  )
  return slipTotalsOf(
    rows.map((row) => ({ lineType: row.line_type, amount: row.amount, categorySign: row.sign })),
  )
}

/** Re-derives and WRITES the slip's totals under the one rule. */
export async function rederiveSlipTotals(tx: Pick<Tx, 'query'>, payslipId: string): Promise<SlipTotals> {
  const totals = await readSlipTotals(tx, payslipId)
  await tx.query(
    `UPDATE payslip SET gross = $2::numeric, deductions = $3::numeric, net = $4::numeric WHERE id = $1`,
    [payslipId, totals.gross, totals.deductions, totals.net],
  )
  return totals
}
