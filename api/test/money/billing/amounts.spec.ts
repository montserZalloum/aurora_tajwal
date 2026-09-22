import { describe, expect, it } from 'vitest'
import { grandTotal, lineAmount, taxAmount } from '../../../src/money/billing/amounts.js'

/**
 * Phase 7, P7-T02b — the ONE billing money file (R-6, PD-17 amended). Every assertion is
 * a STRING: money never becomes a JS number (INV-5). Truncation is TOWARD ZERO, never
 * rounding (INV-6) — the corpus's own TRUNC.
 *
 * Golden numbers are the plan's own worked cases (CONVENTIONS §5: a golden comes from the
 * corpus or the spec, never from the implementation):
 *   · 8 h × 2.5000 = 20.0000                       (the price-list scale)
 *   · 1 s × 3.125 — a non-terminating exact, truncated at 4 dp
 *   · 600 ÷ 248-style rate × 8 h                    (the K2 rate family)
 *   · −1.23456789 → −1.2345                         (a signed correction Δ)
 *   · 16 % of 12485.5000 = 1997.6800                (DD-10 tax)
 *   · 10.0005 + 0.0004 = 10.0009 → 10.000 at 3 dp   (never rounded)
 */

describe('phase 7 · lineAmount (R-6, PD-354/355)', () => {
  it('8 h × 2.5000 = 20.0000', () => {
    const { exactAmount, amount } = lineAmount({ quantitySeconds: 28800, unitRate: '2.5000' })
    expect(exactAmount).toBe('20')
    expect(amount).toBe('20.0000')
  })

  it('1 s × 3.125 is a non-terminating exact, truncated at 4 dp', () => {
    const { exactAmount, amount } = lineAmount({ quantitySeconds: 1, unitRate: '3.125' })
    expect(exactAmount).toBe('0.00086805555555555555')
    expect(amount).toBe('0.0008')
  })

  it('a 600 ÷ 248-style rate × 8 h truncates at 4 dp', () => {
    const { exactAmount, amount } = lineAmount({
      quantitySeconds: 28800,
      unitRate: '2.41935483870967741935',
    })
    expect(exactAmount).toBe('19.3548387096774193548')
    expect(amount).toBe('19.3548')
  })

  it('a decimal-quantity (month/unit) line multiplies quantity × rate', () => {
    expect(lineAmount({ quantity: '1.0000', unitRate: '1500.0000' }).amount).toBe('1500.0000')
  })

  it('a NEGATIVE adjustment truncates TOWARD ZERO, like Postgres trunc()', () => {
    const { exactAmount, amount } = lineAmount({ quantity: '-1', unitRate: '1.23456789' })
    expect(exactAmount).toBe('-1.23456789')
    expect(amount).toBe('-1.2345')
    expect(lineAmount({ quantity: '-1', unitRate: '1.99999999' }).amount).toBe('-1.9999')
  })

  it('requires exactly one quantity — neither, and both, are refused', () => {
    expect(() => lineAmount({ unitRate: '2.5000' })).toThrow(RangeError)
    expect(() => lineAmount({ quantitySeconds: 3600, quantity: '1', unitRate: '2.5000' })).toThrow(RangeError)
  })
})

describe('phase 7 · taxAmount (R-6)', () => {
  it('16 % of 12485.5000 = 1997.6800', () => {
    expect(taxAmount('12485.5000', '0.1600')).toBe('1997.6800')
  })

  it('a non-terminating tax truncates at 4 dp, never rounds', () => {
    expect(taxAmount('1.0000', '0.3333')).toBe('0.3333')
    expect(taxAmount('1.0000', '0.66666')).toBe('0.6666')
  })
})

describe('phase 7 · grandTotal (DD-10, R-6)', () => {
  it('total + tax at the 3-dp document scale', () => {
    expect(grandTotal('12485.5000', '1997.6800')).toBe('14483.180')
  })

  it('x.xxx9 stays x.xxx — truncated, never rounded', () => {
    expect(grandTotal('10.0005', '0.0004')).toBe('10.000')
    expect(grandTotal('0.0009', '0')).toBe('0.000')
  })
})
