import { describe, expect, it } from 'vitest'
import { toPayslipLine } from '../../../src/money/payroll/templates/line-builder.js'

/**
 * INV-6's first site, and the storage scale beneath it (0504: `exact_amount NUMERIC(40,20)`,
 * `amount = trunc(exact_amount, 4)`).
 *
 * The corpus harness found the carry: a premium priced at `43.13749999…9996` (34 dp) was
 * stored by Postgres as `43.13750000000000000000` (half-up at the 20th place) beside an
 * `amount` of `43.1374`, and the CHECK refused the row. The builder now cuts `exact_amount`
 * to the storage scale TOWARD ZERO before cutting the 4-dp amount, so what the row stores
 * is what the builder saw — and the direction stays INV-6's.
 */
describe('toPayslipLine · the storage scale is cut toward zero, never rounded on insert', () => {
  const line = (exactAmount: string) =>
    toPayslipLine({
      lineType: 'holiday_work',
      hourClass: 'holiday',
      quantitySeconds: 3600,
      quantity: null,
      unitRate: null,
      exactAmount,
      ruleId: null,
      sequence: 1,
    })

  it('a value beyond 20 dp is cut to 20 dp toward zero and the amount follows it', () => {
    const built = line('43.13749999999999999999999999999999999996')
    expect(built.exactAmount, 'the stored exact is the cut, not the database round-up').toBe('43.13749999999999999999')
    expect(built.amount, 'and the CHECK holds: trunc(exact, 4)').toBe('43.1374')
  })

  it('a negative value cuts toward zero on both scales', () => {
    const built = line('-0.123456789012345678901234')
    expect(built.exactAmount).toBe('-0.1234567890123456789')
    expect(built.amount).toBe('-0.1234')
  })

  it('a value already within the scale is untouched', () => {
    const built = line('576.923076923076923076')
    expect(built.exactAmount).toBe('576.923076923076923076')
    expect(built.amount).toBe('576.9230')
  })
})
