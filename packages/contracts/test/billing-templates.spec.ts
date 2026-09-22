import { describe, expect, it } from 'vitest'
import {
  TEMPLATE_CURRENT_VERSION,
  billingOtParameters,
  billingRecognitionParameters,
  classificationSourceParameters,
  correctionPolicyParameters,
} from '../src/rules/templates/index.js'

/**
 * Phase 7, P7-T02a — the four billing rule templates' phase-7 versions, and the
 * shapes they pin (spec §2.4, §2.7, §2.8; R-4).
 *
 * Guardrail 1: every parameter carries a default, so `parse({})` yields the shipped
 * value for each — including the ones that only matter under one `source` /
 * `public_holiday` branch (`night_bands`, `regular_hours`, `work_class`), because a
 * default that is absent is a value nobody chose. PD-358: a rule authored against the
 * superseded version still parses under the new schema, its stored keys kept and the
 * new keys filled from their defaults.
 *
 * Every decimal is a STRING (INV-5): a JS number for hours (`ot_hours: 2`) is refused
 * exactly like a malformed "HH:MM" clock or a bad yyyy-MM-dd date.
 */

describe('phase 7 · classification_source v3 ships the spec §2.4 defaults', () => {
  it('parse({}) yields every default', () => {
    expect(classificationSourceParameters.parse({})).toEqual({
      enabled: true,
      source: 'roster_comparison',
      standard_day_hours: null,
      checkout_bands: [],
      night_bands: [],
      regular_hours: null,
      calendar_base: 'roster_comparison',
      date_overrides: [],
      partial_hour_unit: '0.1',
      time_parsing: 'hh:mm',
      weekday_as_holiday: [],
    })
  })

  it('pins the checkout band element shape', () => {
    const parsed = classificationSourceParameters.parse({
      source: 'checkout_threshold',
      checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
    })
    expect(parsed.checkout_bands).toEqual([{ at: '19:00', ot_hours: '2.0000' }])
  })

  it('pins the night band and date override element shapes', () => {
    const parsed = classificationSourceParameters.parse({
      source: 'checkout_threshold',
      night_bands: [{ from: '20:00', to: '07:00', ot_hours: '2.0000' }],
    })
    expect(parsed.night_bands).toEqual([{ from: '20:00', to: '07:00', ot_hours: '2.0000' }])

    const calendar = classificationSourceParameters.parse({
      source: 'calendar',
      calendar_base: 'flat',
      date_overrides: [{ date: '2026-07-03', hour_class: 'overtime_holiday' }],
    })
    expect(calendar.calendar_base).toBe('flat')
    expect(calendar.date_overrides).toEqual([
      { date: '2026-07-03', hour_class: 'overtime_holiday' },
    ])
  })

  it('rejects a malformed band, date or decimal (INV-5)', () => {
    // An impossible clock time.
    expect(
      classificationSourceParameters.safeParse({
        checkout_bands: [{ at: '25:00', ot_hours: '2.0000' }],
      }).success,
    ).toBe(false)
    // A JS number where a decimal STRING is required (INV-5).
    expect(
      classificationSourceParameters.safeParse({
        checkout_bands: [{ at: '19:00', ot_hours: 2 }],
      }).success,
    ).toBe(false)
    // An unpadded clock time.
    expect(
      classificationSourceParameters.safeParse({
        night_bands: [{ from: '20:00', to: '7:00', ot_hours: '2.0000' }],
      }).success,
    ).toBe(false)
    // A date that is not yyyy-MM-dd.
    expect(
      classificationSourceParameters.safeParse({
        date_overrides: [{ date: '03-07-2026', hour_class: 'overtime' }],
      }).success,
    ).toBe(false)
    // An hour class outside the calendar's three.
    expect(
      classificationSourceParameters.safeParse({
        date_overrides: [{ date: '2026-07-03', hour_class: 'holiday' }],
      }).success,
    ).toBe(false)
    // A number for the hourly decimal parameters.
    expect(classificationSourceParameters.safeParse({ regular_hours: 8 }).success).toBe(false)
    expect(classificationSourceParameters.safeParse({ partial_hour_unit: 0.1 }).success).toBe(false)
    // Anything but the literal `hh:mm` parsing flag.
    expect(classificationSourceParameters.safeParse({ time_parsing: 'h:mm' }).success).toBe(false)
  })

  it('still accepts the payload shapes that were valid before the pin', () => {
    // The pre-phase-4 shape.
    expect(
      classificationSourceParameters.parse({ enabled: true, source: 'roster_comparison' }),
    ).toMatchObject({ enabled: true, source: 'roster_comparison' })
    // The phase-4 (v2) shape, which the frozen v2 template stored.
    expect(
      classificationSourceParameters.parse({
        enabled: true,
        source: 'checkout_threshold',
        standard_day_hours: '10.0000',
        checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
        weekday_as_holiday: [5],
      }),
    ).toMatchObject({
      standard_day_hours: '10.0000',
      checkout_bands: [{ at: '19:00', ot_hours: '2.0000' }],
      weekday_as_holiday: [5],
    })
  })

  it('refuses a key no version declares (strictObject)', () => {
    expect(classificationSourceParameters.safeParse({ holiday_weekdays: [5] }).success).toBe(false)
  })
})

describe('phase 7 · billing_ot v2', () => {
  it('parse({}) keeps the v1 default and admits by_checkout_time', () => {
    expect(billingOtParameters.parse({})).toEqual({
      enabled: true,
      source: 'from_classification',
    })
    expect(billingOtParameters.parse({ source: 'by_checkout_time' }).source).toBe('by_checkout_time')
  })

  it('the v1-shaped payload stays valid; an unknown source is refused', () => {
    expect(billingOtParameters.parse({ enabled: true, source: 'from_classification' })).toEqual({
      enabled: true,
      source: 'from_classification',
    })
    expect(billingOtParameters.safeParse({ source: 'by_clock' }).success).toBe(false)
  })
})

describe('phase 7 · billing_recognition v2', () => {
  it('parse({}) yields every default', () => {
    expect(billingRecognitionParameters.parse({})).toEqual({
      enabled: true,
      public_holiday: 'recognised',
      work_class: null,
      bill_unworked: false,
    })
  })

  it('admits special with its two parameters, and refuses a bad class or type', () => {
    expect(
      billingRecognitionParameters.parse({
        public_holiday: 'special',
        work_class: 'overtime_holiday',
        bill_unworked: true,
      }),
    ).toEqual({
      enabled: true,
      public_holiday: 'special',
      work_class: 'overtime_holiday',
      bill_unworked: true,
    })
    expect(billingRecognitionParameters.safeParse({ work_class: 'regular' }).success).toBe(false)
    expect(billingRecognitionParameters.safeParse({ bill_unworked: 'yes' }).success).toBe(false)
    expect(billingRecognitionParameters.safeParse({ public_holiday: 'unknown' }).success).toBe(false)
  })

  it('the v1-shaped payload stays valid', () => {
    expect(
      billingRecognitionParameters.parse({ enabled: true, public_holiday: 'not_recognised' }),
    ).toEqual({ enabled: true, public_holiday: 'not_recognised', work_class: null, bill_unworked: false })
  })
})

describe('phase 7 · correction_policy v2', () => {
  it('parse({}) defaults to next_period_adjustment (DD-18)', () => {
    expect(correctionPolicyParameters.parse({})).toEqual({
      enabled: true,
      policy: 'next_period_adjustment',
    })
  })

  it('admits the two correction paths, refuses anything else', () => {
    expect(correctionPolicyParameters.parse({ policy: 'credit_note' }).policy).toBe('credit_note')
    expect(correctionPolicyParameters.parse({ policy: 'client_choice' }).policy).toBe('client_choice')
    expect(correctionPolicyParameters.safeParse({ policy: 'void_invoice' }).success).toBe(false)
  })

  it('the v1-shaped payload stays valid', () => {
    expect(
      correctionPolicyParameters.parse({ enabled: true, policy: 'next_period_adjustment' }),
    ).toEqual({ enabled: true, policy: 'next_period_adjustment' })
  })
})

describe('phase 7 · the four templates are at their phase-7 versions', () => {
  it('bumps classification_source to v3 and the billing kinds to v2', () => {
    expect(TEMPLATE_CURRENT_VERSION.classification_source).toBe(3)
    expect(TEMPLATE_CURRENT_VERSION.billing_ot).toBe(2)
    expect(TEMPLATE_CURRENT_VERSION.billing_recognition).toBe(2)
    expect(TEMPLATE_CURRENT_VERSION.correction_policy).toBe(2)
  })
})
