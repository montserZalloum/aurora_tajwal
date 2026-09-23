import { describe, expect, it } from 'vitest'
import { AMCO_CHECKOUT_PARAMS } from '../../fixtures/p7/engine-world.js'
import {
  CheckoutBandClockFormatError,
  CheckoutBandRegularHoursRequiredError,
} from '../../../src/money/billing/classification/band-cross-check.js'
import { createCheckoutBandCrossCheck } from '../../../src/money/billing/index.js'

const HOUR = 3600

describe('checkout band cross-check · local signed-sheet clocks', () => {
  it('matches an overnight 20:00→07:00 band', () => {
    const result = createCheckoutBandCrossCheck().check(
      { in_at: '20:00', out_at: '07:00', actual_seconds: 10 * HOUR, entry_date: '2026-07-06' },
      AMCO_CHECKOUT_PARAMS,
    )

    expect(result).toEqual({
      computed_overtime_seconds: 2 * HOUR,
      band_overtime_seconds: 2 * HOUR,
      agrees: true,
      cross_checkable: true,
    })
  })

  it('matches a same-day 09:00→19:00 checkout band', () => {
    const result = createCheckoutBandCrossCheck().check(
      { in_at: '09:00', out_at: '19:00', actual_seconds: 10 * HOUR, entry_date: '2026-07-06' },
      { ...AMCO_CHECKOUT_PARAMS, night_bands: [] },
    )

    expect(result).toEqual({
      computed_overtime_seconds: 2 * HOUR,
      band_overtime_seconds: 2 * HOUR,
      agrees: true,
      cross_checkable: true,
    })
  })

  it('rejects ISO instants because the signed sheet supplies local wall-clock values', () => {
    expect(() =>
      createCheckoutBandCrossCheck().check(
        {
          in_at: '2026-07-06T20:00:00+03:00',
          out_at: '07:00',
          actual_seconds: 10 * HOUR,
          entry_date: '2026-07-06',
        },
        AMCO_CHECKOUT_PARAMS,
      ),
    ).toThrow(CheckoutBandClockFormatError)
  })

  it('returns a non-cross-checkable result when either punch is missing', () => {
    const result = createCheckoutBandCrossCheck().check(
      { in_at: '', out_at: '19:00', actual_seconds: 10 * HOUR, entry_date: '2026-07-06' },
      AMCO_CHECKOUT_PARAMS,
    )

    expect(result).toEqual({
      computed_overtime_seconds: 2 * HOUR,
      band_overtime_seconds: 0,
      agrees: false,
      cross_checkable: false,
    })
  })

  it('names a missing regular_hours parameter', () => {
    expect(() =>
      createCheckoutBandCrossCheck().check(
        { in_at: '09:00', out_at: '19:00', actual_seconds: 10 * HOUR, entry_date: '2026-07-06' },
        { ...AMCO_CHECKOUT_PARAMS, regular_hours: null },
      ),
    ).toThrow(CheckoutBandRegularHoursRequiredError)
  })
})
