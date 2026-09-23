import { Hours, type ClassificationSourceParameters } from '@tajwal/contracts'

type CheckoutBandCrossCheckShape = {
  check(
    day: { in_at: string; out_at: string; actual_seconds: number; entry_date: string },
    params: ClassificationSourceParameters,
  ): {
    computed_overtime_seconds: number
    band_overtime_seconds: number
    agrees: boolean
    cross_checkable: boolean
  }
}

export class CheckoutBandClockFormatError extends Error {
  constructor(value: string) {
    super(`checkout band cross-check requires a local HH:MM time: ${value}`)
    this.name = 'CheckoutBandClockFormatError'
  }
}

export class CheckoutBandRegularHoursRequiredError extends Error {
  constructor() {
    super('checkout band cross-check requires regular_hours')
    this.name = 'CheckoutBandRegularHoursRequiredError'
  }
}

export class CheckoutBandDateFormatError extends Error {
  constructor(value: string) {
    super(`checkout band cross-check requires a date: ${value}`)
    this.name = 'CheckoutBandDateFormatError'
  }
}

/**
 * R-18's read-only comparison. `regular_hours` is the priced quantity; checkout and
 * night bands explain a disagreement for the consolidation card and never change it.
 */
export const checkoutBandCrossCheck: CheckoutBandCrossCheckShape = {
  check(day, params) {
    if (params.regular_hours === null) {
      throw new CheckoutBandRegularHoursRequiredError()
    }
    const regularSeconds = Hours.fromDecimalHours(params.regular_hours).seconds
    const basicSeconds = Math.min(day.actual_seconds, regularSeconds)
    const weekday = isoWeekday(day.entry_date)
    const isHolidayWeekday = params.weekday_as_holiday.includes(weekday)
    const computedOvertimeSeconds = isHolidayWeekday ? 0 : day.actual_seconds - basicSeconds

    if (!day.in_at || !day.out_at) {
      return {
        computed_overtime_seconds: computedOvertimeSeconds,
        band_overtime_seconds: 0,
        agrees: false,
        cross_checkable: false,
      }
    }

    const inMinutes = clockMinutes(day.in_at)
    const outMinutes = clockMinutes(day.out_at)
    const bandOvertimeSeconds = isHolidayWeekday
      ? 0
      : bandSeconds(inMinutes, outMinutes, day.actual_seconds, params)

    return {
      computed_overtime_seconds: computedOvertimeSeconds,
      band_overtime_seconds: bandOvertimeSeconds,
      agrees: computedOvertimeSeconds === bandOvertimeSeconds,
      cross_checkable: true,
    }
  },
}

function bandSeconds(
  inMinutes: number,
  outMinutes: number,
  actualSeconds: number,
  params: ClassificationSourceParameters,
): number {
  for (const band of params.night_bands) {
    const from = clockMinutes(band.from)
    const to = clockMinutes(band.to)
    const matches = inMinutes >= from && outMinutes <= to
    if (matches) return Math.min(Hours.fromDecimalHours(band.ot_hours).seconds, actualSeconds)
  }

  let selected: string | null = null
  for (const band of params.checkout_bands) {
    if (outMinutes >= clockMinutes(band.at)) selected = band.ot_hours
  }
  return selected === null ? 0 : Math.min(Hours.fromDecimalHours(selected).seconds, actualSeconds)
}

function clockMinutes(value: string): number {
  const match = /^(?:[01]\d|2[0-3]):[0-5]\d$/.exec(value)
  if (!match) throw new CheckoutBandClockFormatError(value)
  const hour = value.slice(0, 2)
  const minute = value.slice(3, 5)
  return digitsToInteger(hour) * 60 + digitsToInteger(minute)
}

function digitsToInteger(value: string): number {
  let result = 0
  for (const character of value) result = result * 10 + character.charCodeAt(0) - 48
  return result
}

function isoWeekday(value: string): number {
  const parsed = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) throw new CheckoutBandDateFormatError(value)
  const weekday = parsed.getUTCDay()
  return weekday === 0 ? 7 : weekday
}
