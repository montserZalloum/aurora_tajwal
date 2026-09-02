import { describe, expect, it } from 'vitest'
import { Dec, Hours, MONEY_MAX_DECIMALS, Money, truncate } from '../src/money.js'

/**
 * The Money/Hours contract (INV-5, INV-6, BR-13). Written before the
 * implementation (P0-T03); made green by P0-T05.
 *
 * Every golden number here comes from the corpus or from PRD §4.5 — never from
 * what an implementation happened to produce (CONVENTIONS §5).
 */

describe('Money construction is exact', () => {
  it('parses an exact decimal string', () => {
    expect(Money.of('576.9230').toString()).toBe('576.9230')
    expect(Money.of('0').toString()).toBe('0.0000')
    expect(Money.of('-12.5').toString()).toBe('-12.5000')
  })

  it('rejects more decimals than the working scale rather than truncating them', () => {
    // Silent truncation at construction is how a rounding policy becomes
    // "wherever a value happened to be parsed".
    expect(() => Money.of('1.23456')).toThrow()
    expect(() => Money.of('576.92305')).toThrow()
    expect(MONEY_MAX_DECIMALS).toBe(4)
  })

  it('rejects a JavaScript number outright', () => {
    // @ts-expect-error a number must not be constructible into Money
    expect(() => Money.of(576.923)).toThrow()
  })

  it('rejects values that are not finite decimals', () => {
    for (const bad of ['', ' ', 'abc', 'NaN', 'Infinity', '1e5', '1.2.3', '--1']) {
      expect(() => Money.of(bad), `Money.of(${JSON.stringify(bad)})`).toThrow()
    }
  })

  it('has no way back to a float', () => {
    // The absence of toNumber is the whole point: nothing downstream can take one.
    expect('toNumber' in Money.prototype).toBe(false)
    expect(Object.getOwnPropertyNames(Money.prototype)).not.toContain('toNumber')
    expect((Money.of('1') as unknown as Record<string, unknown>).toNumber).toBeUndefined()
  })

  it('serialises as a string, never a number', () => {
    expect(Money.of('576.9230').toJSON()).toBe('576.9230')
    expect(JSON.parse(JSON.stringify({ net: Money.of('576.92', 2) }))).toEqual({ net: '576.92' })
  })
})

describe('Money arithmetic is exact', () => {
  it('adds without float drift', () => {
    expect(Money.of('0.1').add(Money.of('0.2')).toString()).toBe('0.3000')
    // The float answer here is 0.30000000000000004; a thousand of these is a payslip.
    let total = Money.zero()
    for (let i = 0; i < 1000; i++) total = total.add(Money.of('0.1'))
    expect(total.toString()).toBe('100.0000')
  })

  it('subtracts, negates and compares', () => {
    expect(Money.of('10').sub(Money.of('2.5')).toString()).toBe('7.5000')
    expect(Money.of('7.5').neg().toString()).toBe('-7.5000')
    expect(Money.of('-7.5').abs().toString()).toBe('7.5000')
    expect(Money.of('1').cmp(Money.of('2'))).toBe(-1)
    expect(Money.of('2').cmp(Money.of('2'))).toBe(0)
    expect(Money.of('3').cmp(Money.of('2'))).toBe(1)
    expect(Money.of('2.0000').eq(Money.of('2'))).toBe(true)
    expect(Money.of('-0.0001').isNegative()).toBe(true)
    expect(Money.of('0').isZero()).toBe(true)
  })

  it('sums a list, and an empty list is zero', () => {
    expect(Money.sum([Money.of('1.1'), Money.of('2.2'), Money.of('3.3')]).toString()).toBe('6.6000')
    expect(Money.sum([]).toString()).toBe('0.0000')
  })

  it('keeps full precision through multiply and divide until truncation states a scale', () => {
    // PRD §4.5: 600 ÷ 248 × (200 + 40 × 25/26). The ratio must not be truncated
    // mid-flight; only the final line amount is.
    const restRatio = new Dec(25).div(26)
    const hours = new Dec(200).add(new Dec(40).mul(restRatio))
    const line = Money.of('600').div(new Dec(248)).mul(hours)
    expect(truncate(line, 4).toString()).toBe('576.9230')
    expect(truncate(line, 2).toString()).toBe('576.92')
  })
})

describe('truncate is the only truncation, and it never rounds', () => {
  it('truncates toward zero at scale 4', () => {
    expect(truncate(new Dec('0.99999'), 4).toString()).toBe('0.9999')
    expect(truncate(new Dec('-0.12345'), 4).toString()).toBe('-0.1234')
    expect(truncate(new Dec('576.92307692'), 4).toString()).toBe('576.9230')
  })

  it('truncates toward zero at scale 2', () => {
    expect(truncate(new Dec('0.999'), 2).toString()).toBe('0.99')
    expect(truncate(new Dec('-0.129'), 2).toString()).toBe('-0.12')
    expect(truncate(new Dec('576.9230'), 2).toString()).toBe('576.92')
  })

  it('truncates at the JOD currency scale for invoice totals (PD-17)', () => {
    expect(truncate(new Dec('12.3459'), 3).toString()).toBe('12.345')
    expect(truncate(new Dec('-12.3459'), 3).toString()).toBe('-12.345')
  })

  it('accepts a Money as well as a Decimal, and restates its scale', () => {
    expect(truncate(Money.of('576.9230'), 2).toString()).toBe('576.92')
    expect(truncate(Money.of('576.9230'), 2).scale).toBe(2)
  })

  it('is a no-op on a value that already fits', () => {
    expect(truncate(new Dec('5'), 4).toString()).toBe('5.0000')
    expect(truncate(new Dec('5.5'), 2).toString()).toBe('5.50')
  })
})

describe('Hours are integer seconds', () => {
  it('is built from whole seconds', () => {
    expect(Hours.fromSeconds(28_800).seconds).toBe(28_800)
    expect(Hours.zero().seconds).toBe(0)
  })

  it('rejects a fractional second — that is a unit error upstream', () => {
    expect(() => Hours.fromSeconds(1.5)).toThrow()
    expect(() => Hours.fromSeconds(Number.NaN)).toThrow()
    expect(() => Hours.fromSeconds(Number.POSITIVE_INFINITY)).toThrow()
  })

  it('converts decimal hours to seconds exactly', () => {
    expect(Hours.fromDecimalHours('8').seconds).toBe(28_800)
    expect(Hours.fromDecimalHours('7.5').seconds).toBe(27_000)
    expect(Hours.fromDecimalHours('0.25').seconds).toBe(900)
    // 208 hours — the PRD §4.5 roster_hours figure.
    expect(Hours.fromDecimalHours('208').seconds).toBe(748_800)
  })

  it('rejects decimal hours that are not a whole number of seconds', () => {
    expect(() => Hours.fromDecimalHours('0.0000001')).toThrow()
  })

  it('returns a Decimal from toDecimalHours, not a number', () => {
    const decimal = Hours.fromSeconds(27_000).toDecimalHours()
    expect(decimal).toBeInstanceOf(Dec)
    expect(decimal.toString()).toBe('7.5')
    expect(typeof decimal).not.toBe('number')
  })

  it('adds, subtracts, compares and sums', () => {
    expect(Hours.fromSeconds(3600).add(Hours.fromSeconds(1800)).seconds).toBe(5400)
    expect(Hours.fromSeconds(3600).sub(Hours.fromSeconds(1800)).seconds).toBe(1800)
    expect(Hours.fromSeconds(1800).sub(Hours.fromSeconds(3600)).isNegative()).toBe(true)
    expect(Hours.fromSeconds(1).cmp(Hours.fromSeconds(2))).toBe(-1)
    expect(Hours.sum([Hours.fromSeconds(60), Hours.fromSeconds(90)]).seconds).toBe(150)
    expect(Hours.sum([]).isZero()).toBe(true)
  })

  it('serialises as seconds so no client re-derives hours wrongly', () => {
    expect(Hours.fromSeconds(27_000).toJSON()).toEqual({ seconds: 27_000 })
    expect(JSON.parse(JSON.stringify(Hours.fromSeconds(27_000)))).toEqual({ seconds: 27_000 })
  })
})

describe('an intermediate result has no display form', () => {
  it('refuses to render a value carrying more decimals than its scale', () => {
    // 600 / 248 is 2.419354838709677419... — a real intermediate. Rendering it at
    // scale 4 would be a truncation, and truncations happen in exactly one place.
    const intermediate = Money.of('600').div(new Dec(248))
    expect(() => intermediate.toString()).toThrow(/truncate\(\)/)
    expect(() => JSON.stringify({ amount: intermediate })).toThrow(/truncate\(\)/)
    expect(truncate(intermediate, 4).toString()).toBe('2.4193')
  })

  it('still renders a value that already fits, padding to the scale', () => {
    expect(Money.of('600').div(new Dec(2)).toString()).toBe('300.0000')
    expect(Money.of('5').toString()).toBe('5.0000')
  })
})
