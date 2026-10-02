import type { GeneratedDay } from '@tajwal/contracts'

/**
 * Turns one `cycle_definition` row into `pattern_day` rows for a date range at one crew
 * offset. The pure walk (`expandCycle`, the PD-73 boundary-day shape, the crew-offset
 * maths) lives in `packages/contracts/src/rostering/cycle-expansion.ts` so R-2's 28-day
 * preview runs the same code; this file re-exports it under the generator's own names and
 * keeps the one step that needs a calendar, `applyHolidayCalendar`.
 */
export {
  cycleAddDays as addDays,
  cycleDaysBetween as daysBetween,
  cycleEachDate as eachDate,
  expandCycle,
} from '@tajwal/contracts'
export type { CycleSegmentInput, ExpandCycleOptions, GeneratedDay } from '@tajwal/contracts'

/**
 * spec §2.1's last pseudocode line: "apply holiday_calendar: a date that is a holiday
 * becomes (date, public_holiday, the same seconds)" — the step `expandCycle` above does
 * not do, because it has no calendar to consult (`generator/yearly-plan.ts` loads
 * `holiday`/`holiday_calendar` for the range and passes the resulting date set in here).
 *
 * PD-66, exactly: a holiday converts a `work` day only. `seconds`, `shift_type_id` and the
 * boundary flags never move — only `day_kind` — the same predicate
 * `calendar-support.ts#convertPatternDaysToHoliday` applies to the retroactive path, so a
 * day generated straight into an already-populated calendar and a day converted after the
 * fact land in the identical shape.
 */
export function applyHolidayCalendar(
  days: readonly GeneratedDay[],
  holidayDates: ReadonlySet<string>,
): GeneratedDay[] {
  if (holidayDates.size === 0) return [...days]
  return days.map((day) =>
    day.day_kind === 'work' && holidayDates.has(day.date) ? { ...day, day_kind: 'public_holiday' } : day,
  )
}
