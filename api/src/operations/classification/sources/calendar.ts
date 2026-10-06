import { Hours, type Buckets, type ClassificationSourceParameters, type DayInput } from '@tajwal/contracts'
import { rosterComparisonSource } from './roster-comparison.js'

/** The calendar source shape, local to the source registry to avoid a barrel cycle. */
type CalendarSource = {
  readonly key: 'calendar'
  firstPass(input: DayInput, params: ClassificationSourceParameters): Buckets
}

/**
 * Calendar classification applies an explicit date override before the declared weekday
 * rule. Ordinary days use the configured base; `flat` uses the declared standard day and
 * falls back to the phase-4 no-standard-day identity when that value is absent. Pure and
 * integer-seconds only (phase-7 spec §2.4; PD-697's no-rounding default is applied upstream).
 */
export const calendarSource: CalendarSource = {
  key: 'calendar',
  firstPass(input, params) {
    const override = params.date_overrides.find((entry) => entry.date === input.entryDate)
    if (override) return bucketsForHourClass(override.hour_class, input.actualSeconds)

    if (params.weekday_as_holiday.includes(input.weekday)) {
      return buckets({ holiday: input.actualSeconds })
    }

    const effectiveInput = withParameterStandardDay(input, params)
    if (params.calendar_base === 'flat' && effectiveInput.standardDaySeconds !== null) {
      const basic = Math.min(effectiveInput.actualSeconds, effectiveInput.standardDaySeconds)
      return buckets({ basic, overtime: effectiveInput.actualSeconds - basic })
    }
    if (params.calendar_base === 'flat' || params.calendar_base === 'roster_comparison') {
      return rosterComparisonSource.firstPass(effectiveInput, params)
    }
    throw new Error(`calendar source does not support base '${String(params.calendar_base)}'`)
  },
}

function withParameterStandardDay(input: DayInput, params: ClassificationSourceParameters): DayInput {
  if (input.standardDaySeconds !== null || params.standard_day_hours === null) return input
  return { ...input, standardDaySeconds: Hours.fromDecimalHours(params.standard_day_hours).seconds }
}

function bucketsForHourClass(
  hourClass: 'overtime_holiday' | 'overtime' | 'regular',
  actual: number,
): Buckets {
  switch (hourClass) {
    case 'regular':
      return buckets({ basic: actual })
    case 'overtime':
      return buckets({ overtime: actual })
    case 'overtime_holiday':
      return buckets({ holiday: actual })
  }
}

function buckets(overrides: Partial<Buckets>): Buckets {
  return { basic: 0, overtime: 0, restDay: 0, holiday: 0, phAllowance: 0, ...overrides }
}
