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
 *   then allowance = Σ over EVERY recognised PH day (WORKED OR NOT) of the day's own hours
 *   else 0                                            (discontinuity forfeits ALL)
 *
 * THE PH DAYS. `publicHolidayDates` is the employed days whose `rosterDayKind` is
 * `public_holiday` — the pattern's OWN public-holiday days. A rest day inside the PH
 * span stays `rest` (PD-66) and is EXCLUDED: it is not a PH pattern day and enters no
 * sum, so it cannot double-dip with the BR-6a gap (the Friday inside the Eid span is
 * already inside the gap the rest allowance consumed — FR-FRI-8; E7's four pattern PH
 * days = 32 h).
 *
 * A WORKED PH DAY IS PAID TWICE BY DESIGN (PRD §5.5.3; owner ruling 27 Sep 2026). The
 * allowance is an entitlement of the DAY, not of idleness: it is paid on EVERY recognised
 * PH day, INCLUDING one the person worked, subject only to the BR-8/BR-22 attendance
 * conditions above. So a PH day carries `holiday := A` in phase 4 (its `basicSeconds` is 0)
 * and its worked hours are ALSO priced on the `holiday_work` line at ×ph_multiplier (spec
 * §2.4; E2's «48 h Eid lump + 14 Eid hours ×1.5», requirements.md:523) — once as allowance
 * ×1 inside basic, once as the worked hours at the premium. The `source` decides the per-day
 * figure: `roster_hours_of_day` → the day's own `patternSeconds`; `fixed_hours_per_day` →
 * the fixed parameter; `none` → 0.
 *
 * AND THE PH HOURS ARE COUNTED ONCE, NOT TWICE. The BR-6a gap stays on the PH-INCLUSIVE
 * roster (`rest_proration`, PRD-INV-22): `gap = MAX(0, N·C − R)` with `R` including the PH
 * days. The customer's «نسبة جمع» is `248 − المطلوب`, and المطلوب already excludes PH days —
 * so it is `gap + Σh`. Adding this `Σh` allowance to a gap computed from المطلوب would
 * count the PH hours twice (cap → 248 + Σh); reading the gap from `R` and then adding `Σh`
 * lands on `MAX(R, N·C)` — exactly the nominal at full attendance on every pattern length
 * (PRD §5.5.3's algebra). Never change the gap to «248 − المطلوب» beside this allowance.
 *
 * ATTENDED-DAYS-IN-WINDOW — THE READING (PD-190, resolved 27 Sep 2026). Spec §2.6 and
 * PRD §5.5.3 both say `attended_days_in_window ≥ denial_cutoff`, and BR-22/E11 describe
 * «1–2 attended days in the MONTH ⇒ denied» (Cementra 3). This reads the window as the
 * PERIOD: a worked day with `basicSeconds > 0 || actualSeconds > 0`, or an approved leave
 * whose type counts, that is NOT one of the PH dates. `attendedBefore`/`attendedAfter` are
 * the same worked test strictly before the first / after the last PH date. The PD-190
 * tension with `e11-cementra-denial-cutoff-3.spec.ts` case 3 (a worked PH day (25) expected
 * `5 × 8 = 40`) is now MOOT: the owner ruling pays that worked day's own hours, so the case
 * and the calculator agree — the worked PH day is not an attended day for the cutoff (it is
 * the allowance's subject) but it is paid in the sum.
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

/**
 * PD-562 follow-up (26 Sep 2026) — ONE PH day's own allowance contribution under a GIVEN
 * (already-parsed) parameter set: the day's own pattern hours for
 * `source: 'roster_hours_of_day'`, the fixed figure for `source: 'fixed_hours_per_day'`,
 * `0` for `'none'`. A WORKED PH day contributes its hours too (never 0) — the allowance is
 * an entitlement of the day, and the worked hours are priced SEPARATELY on `holiday_work`
 * (file doc comment, owner ruling 27 Sep 2026). Exported so a multi-window run can price
 * each rule-set window's OWN PH days at THAT window's own resolved parameters without
 * duplicating this money arithmetic — `compute()`'s own per-day loop below calls this SAME
 * function for the single-window case, so the two paths cannot drift.
 */
export function holidayDayContribution(
  day: ContractDayInput,
  parameters: HolidayAllowanceParameters,
): number {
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
