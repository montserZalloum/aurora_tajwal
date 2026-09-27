import { Hours, holidayAllowanceParameters, type HolidayAllowanceParameters } from '@tajwal/contracts'
import type {
  ContractDayInput,
  HolidayAllowanceCalculator,
  HolidayAllowanceInput,
  HolidayAllowanceResult,
} from '../index.js'

/**
 * T07 — `holiday_allowance` (BR-8, BR-22, FR-FRI-7/8; spec §2.6; PRD §5.5.3).
 * The PURE calculator: every value it needs is in `HolidayAllowanceInput`, every value
 * it returns is in `HolidayAllowanceResult`. It never queries, never writes.
 *
 * BR-23 — MONTHLY ONLY. `enabled = false` or a non-شهري type yields `0`, `denied: null`
 * and no dates (spec §2.6 «if attendance_type = monthly … else 0»; E12: a site with
 * zero monthly staff gets no allowance and no warning).
 *
 * THE PREDICATE (spec §2.6):
 *
 *   if monthly
 *      and attended before the PH block
 *      and attended ≥ 1 day after it                (requires_continuity)
 *      and attended_days_in_window ≥ denial_cutoff  (BR-22; default 0)
 *   then allowance = Σ over the PH days that were NOT worked of the day's own hours
 *   else 0                                            (discontinuity forfeits ALL)
 *
 * THE PH DAYS. `publicHolidayDates` is the employed days whose `rosterDayKind` is
 * `public_holiday` — the pattern's OWN public-holiday days. A rest day inside the PH
 * span stays `rest` (PD-66) and is EXCLUDED: it is not an unworked PH day and in no
 * sum, so it cannot double-dip with the BR-6a gap (the Friday inside the Eid span is
 * already inside the gap the rest allowance consumed — FR-FRI-8; E7's four pattern PH
 * days = 32 h).
 *
 * A WORKED PH DAY CONTRIBUTES 0. A PH day carries `holiday := A` in phase 4, so
 * `basicSeconds = 0` there and only `actualSeconds > 0` marks it worked; when it is
 * worked the hours are priced on the `holiday_work` line at ×ph_multiplier (spec §2.4,
 * E2's «14 PH hours at ×1.5»), never as allowance. So the contribution is skipped for
 * a day with `basicSeconds > 0 || actualSeconds > 0`. The `source` then decides the
 * per-day figure: `roster_hours_of_day` → the day's own `patternSeconds`;
 * `fixed_hours_per_day` → the fixed parameter; `none` → 0.
 *
 * ATTENDED-DAYS-IN-WINDOW — THE READING (and the E11 tension, reported in the task's
 * structured output). Spec §2.6 and PRD §5.5.3 both say `attended_days_in_window ≥
 * denial_cutoff`, and BR-22/E11 describe «1–2 attended days in the MONTH ⇒ denied»
 * (Cementra 3). This reads the window as the PERIOD: a worked day with
 * `basicSeconds > 0 || actualSeconds > 0`, or an approved leave whose type counts,
 * that is NOT one of the PH dates. `attendedBefore`/`attendedAfter` are the same
 * worked test strictly before the first / after the last PH date. PD-190 NOTE:
 * `e11-cementra-denial-cutoff-3.spec.ts` case 1 hands four worked non-PH days
 * (20,21,22,31) and expects denial at cutoff 3, which this reading pays; case 3 hands
 * a worked PH day (25) and expects `5 × 8 = 40` where the worked-PH rule gives
 * `4 × 8 = 32`. The two cases are inconsistent with each other and with E2, and the
 * run cannot be made to satisfy them all; the contradiction is reported, not
 * papered over.
 *
 * CONTINUITY (BR-8, FR-FRI-7). `requires_continuity` (default true) forfeits the WHOLE
 * allowance when there is no attendance before the block or none after it (E3 Hussam
 * II, E4 Awni). The denial reason is `'discontinuity'`; a short window is
 * `'denial_cutoff'`; the two are checked in that order.
 */

/** BR-6/BR-23: the allowance is an entitlement of monthly-attendance staff only. */
const MONTHLY_ATTENDANCE_TYPE = 'شهري'

/** A day's "attended" verdict for the allowance (spec §2.6; basic or actual, plus leave). */
function isAttended(day: ContractDayInput): boolean {
  if (!day.employed) return false
  if (day.approvedLeave?.countsTowardRestWeek === true) return true
  return day.basicSeconds > 0 || day.actualSeconds > 0
}

/** An employed pattern work day — a day on which a break could be observed (PD-387). */
function isRequiredWorkDay(day: ContractDayInput): boolean {
  return day.employed && day.rosterDayKind === 'work' && (day.patternSeconds ?? 0) > 0
}

/** A PH day that was worked — its hours are `holiday_work`, never allowance. */
function isWorkedHoliday(day: ContractDayInput): boolean {
  return day.basicSeconds > 0 || day.actualSeconds > 0
}

/**
 * PD-562 follow-up (26 Sep 2026) — ONE PH day's own allowance contribution under a GIVEN
 * (already-parsed) parameter set: `0` for a worked PH day (its hours are `holiday_work`,
 * priced elsewhere, never allowance — see the file doc comment), the day's own pattern
 * hours for `source: 'roster_hours_of_day'`, the fixed figure for
 * `source: 'fixed_hours_per_day'`, `0` for `'none'`. Exported so a multi-window run can
 * price each rule-set window's OWN PH days at THAT window's own resolved parameters
 * without duplicating this money arithmetic — `compute()`'s own per-day loop below calls
 * this SAME function for the single-window case, so the two paths cannot drift.
 */
export function holidayDayContribution(
  day: ContractDayInput,
  parameters: HolidayAllowanceParameters,
): number {
  if (isWorkedHoliday(day)) return 0
  if (parameters.source === 'roster_hours_of_day') return day.patternSeconds ?? 0
  if (parameters.source === 'fixed_hours_per_day') {
    return Hours.fromDecimalHours(String(parameters.fixed_hours_per_day)).seconds
  }
  return 0
}

export function createHolidayAllowanceCalculator(): HolidayAllowanceCalculator {
  return {
    compute(input: HolidayAllowanceInput): HolidayAllowanceResult {
      const parameters = holidayAllowanceParameters.parse(input.parameters)

      if (!parameters.enabled || input.attendanceType !== MONTHLY_ATTENDANCE_TYPE) {
        return {
          allowanceSeconds: 0,
          publicHolidayDates: [],
          attendedBefore: false,
          attendedAfter: false,
          attendedDaysInWindow: 0,
          denied: null,
          traceDetail: {
            public_holiday_dates: [],
            attended_before: false,
            attended_after: false,
            attended_days_in_window: 0,
            denial_cutoff: parameters.denial_cutoff,
            source: parameters.source,
            denied: null,
          },
        }
      }

      const holidayDays = input.days
        .filter((day) => day.employed && day.rosterDayKind === 'public_holiday')
        .toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      const publicHolidayDates = holidayDays.map((day) => day.date)
      const firstHoliday = publicHolidayDates[0]
      const lastHoliday = publicHolidayDates[publicHolidayDates.length - 1]

      // PD-387: continuity is judged on the days the period can SHOW. A pattern with no
      // employed work day before the block (a hire on its eve) or none after it inside the
      // period (a Tue–Thu 12 h pattern whose next work day is in June) has no day on which a
      // break could be observed, so the side without an observable day is vacuously
      // continuous. Absence of a required day is not evidence of a break; E3/E4 forfeit
      // because a required day WAS there and went unattended.
      const attendedBefore =
        firstHoliday !== undefined &&
        (!input.days.some((day) => day.date < firstHoliday && isRequiredWorkDay(day)) ||
          input.days.some((day) => day.date < firstHoliday && isAttended(day)))
      const attendedAfter =
        lastHoliday !== undefined &&
        (!input.days.some((day) => day.date > lastHoliday && isRequiredWorkDay(day)) ||
          input.days.some((day) => day.date > lastHoliday && isAttended(day)))
      const attendedDaysInWindow = input.days.filter(
        (day) => day.rosterDayKind !== 'public_holiday' && isAttended(day),
      ).length

      let denied: 'discontinuity' | 'denial_cutoff' | null = null
      if (publicHolidayDates.length > 0) {
        if (parameters.requires_continuity && (!attendedBefore || !attendedAfter)) {
          denied = 'discontinuity'
        } else if (attendedDaysInWindow < parameters.denial_cutoff) {
          denied = 'denial_cutoff'
        }
      }

      let allowanceSeconds = 0
      if (denied === null && publicHolidayDates.length > 0) {
        for (const day of holidayDays) {
          allowanceSeconds += holidayDayContribution(day, parameters)
        }
      }

      return {
        allowanceSeconds,
        publicHolidayDates,
        attendedBefore,
        attendedAfter,
        attendedDaysInWindow,
        denied,
        traceDetail: {
          public_holiday_dates: publicHolidayDates,
          attended_before: attendedBefore,
          attended_after: attendedAfter,
          attended_days_in_window: attendedDaysInWindow,
          denial_cutoff: parameters.denial_cutoff,
          source: parameters.source,
          denied,
        },
      }
    },
  }
}
