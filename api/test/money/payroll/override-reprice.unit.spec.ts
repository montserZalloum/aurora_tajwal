import { describe, expect, it } from 'vitest'
import { reprice } from '../../../src/money/payroll/overrides/service.js'

/**
 * `P5-FIX-05` (c) — an hours override re-prices the line in HOURS (T27-H §5.2).
 *
 * `unit_rate` is the PER-HOUR rate (PD-355, FIX-05 a). The re-pricer had multiplied it by
 * the new SECONDS — jpmc's 27 h overtime override came out as `97200 × 2.4193… = 235161.29`
 * (the file: 81.65) — and dropped the premium multiplier the line's exact carried.
 *
 * Two shapes of hour line, two re-pricings:
 *   · a PREMIUM line (overtime, rest_day_work, holiday_work) is a pure product
 *     `hours × unit_rate × multiplier`; the multiplier lives only in the exact, so the new
 *     exact is the old one scaled by the hours ratio (a zero-hour line falls back to
 *     `hours × unit_rate`);
 *   · every other hour line (a monthly basic that folds the rest entitlement in, PD-364;
 *     a leave line) moves by `Δhours × unit_rate` — the override spec's own «208 → 210 =
 *     +4.8387» (override-apply-blocked-after-close.spec.ts:73).
 */
describe('reprice · an hours override is priced in hours on the per-hour unit_rate', () => {
  const OT_UNIT = '2.41935483870967741935' // 600 ÷ 248

  it('overtime 20 h → 27 h keeps the ×1.25: 60.4838… × 27/20 = 81.6532…', () => {
    const out = reprice(
      {
        line_type: 'overtime',
        hour_class: 'overtime',
        quantity_seconds: 20 * 3600,
        quantity: null,
        unit_rate: OT_UNIT,
        exact_amount: '60.48387096774193548375',
        amount: '60.4839',
      },
      '27.0000',
    )
    expect(out.quantitySeconds).toBe(27 * 3600)
    expect(out.exact.slice(0, 10), '27 × 600/248 × 1.25').toBe('81.6532258')
  })

  it('a zero-hour premium line → 4 h is hours × unit_rate: 9.6774…', () => {
    const out = reprice(
      { line_type: 'holiday_work', hour_class: 'holiday', quantity_seconds: 0, quantity: null, unit_rate: OT_UNIT, exact_amount: '0', amount: '0.0000' },
      '4.0000',
    )
    expect(out.exact.slice(0, 9)).toBe('9.6774193')
  })

  it('a monthly basic 208 h → 210 h moves by Δhours × unit_rate: 600 + 2 × 600/248 = 604.8387…', () => {
    const out = reprice(
      { line_type: 'basic', hour_class: 'basic', quantity_seconds: 208 * 3600, quantity: null, unit_rate: OT_UNIT, exact_amount: '600', amount: '600.0000' },
      '210.0000',
    )
    expect(out.quantitySeconds).toBe(210 * 3600)
    expect(out.exact.slice(0, 10)).toBe('604.838709')
  })

  it('a NON-hour line with a quantity (allowance_general: quantity = the worked ratio, unit_rate = the amount) applies the value as its new exact — 25 stays 25, never 25 × 25 (FIX-07 a)', () => {
    const out = reprice(
      { line_type: 'allowance_general', hour_class: null, quantity_seconds: null, quantity: '0.67', unit_rate: '25', exact_amount: '16.93548387096774193548', amount: '16.9355' },
      '25.0000',
    )
    expect(out.exact).toBe('25')
    expect(out.quantitySeconds).toBeNull()
    expect(out.quantity, 'the ratio is an explanation the override does not rewrite').toBe('0.67')
  })

  it('an hour line without a unit rate (the informational unauthorised OT) keeps its exact', () => {
    const out = reprice(
      { line_type: 'overtime', hour_class: 'unauthorised_overtime', quantity_seconds: 4 * 3600, quantity: null, unit_rate: null, exact_amount: '0', amount: '0.0000' },
      '6.0000',
    )
    expect(out.quantitySeconds).toBe(6 * 3600)
    expect(out.exact).toBe('0')
  })

  it('refuses a manual override that would turn a whole advance instalment into a partial deduction', () => {
    expect(() => reprice(
      {
        line_type: 'advance_repayment',
        hour_class: null,
        quantity_seconds: null,
        quantity: '1.00',
        unit_rate: null,
        exact_amount: '50.0000',
        amount: '50.0000',
      },
      '30.0000',
    )).toThrow(/advance instalments must be recovered in full/)
  })
})
