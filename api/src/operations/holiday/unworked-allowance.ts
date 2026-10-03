/**
 * The unworked-public-holiday allowance, per date — the ONE rule payroll and billing share.
 *
 * PD-673 R10 («day states, not zero records») and §12.4b. Until cut-over the allowance was
 * reachable only through a classification row: `roster-comparison.ts` gives a `public_holiday`
 * day `phAllowance = actual === 0 ? roster.seconds : 0`, and the comparison source only runs
 * for a day that HAS an `attendance_record`. A zero-hour record was therefore the ONLY way to
 * say «the person did not work the holiday» — the §7 rule read as «a worked-zero day is
 * credited» instead of «a day with no attendance is credited». PD-673 R10 makes the record go
 * away: an unworked holiday is a DAY STATE, and after cut-over no record exists to carry it.
 *
 * So the rule moves out of the record-dependent bucketing and into this pure function, which
 * is written against day state: roster cover, the worked/leave verdict, and the employment
 * window. The two money consumers call it with the same inputs and get the same seconds, which
 * is what makes the payroll aggregate and the billing per-date lines reconcile by construction
 * instead of by a cross-check that happens to agree today.
 *
 * WHAT DID NOT CHANGE. A WORKED holiday is not this function's business: a worked PH carries
 * `holiday := A` and its worked hours are priced on the `holiday_work` line
 * (`templates/holiday-allowance.ts`), so it earns no unworked-holiday line here, exactly as
 * `phAllowance: actual === 0` left it zero. A day the contract is not employed on, a rest day,
 * a leave day and a day with no roster cover are all not the holiday allowance either — the
 * first is not the person's day, the second is `rest_pay`'s subject, the third is `leave_pay`'s
 * and the fourth has no pattern seconds to allow. That is why the predicates below read the
 * roster kind and the employment window rather than the record.
 *
 * THE ROSTER SECONDS ARE THE DAY'S OWN. A recognised PH is a WORK day converted (PRD-INV-22,
 * PD-349), so the day keeps its scheduled seconds and those are what the allowance is worth:
 * nominal, never a slice of what was worked and never a device total.
 *
 * The functions are PURE — no DB, no clock, no rounding (the same discipline
 * `roster-comparison.ts` documents). Reading the roster and the day state is the caller's job,
 * which is why `dayState` is passed in rather than looked up: payroll already has a dated day
 * list from `run/inputs.ts` and billing already has one from the rostering projection, and
 * neither should grow a second walk to satisfy this.
 */

/** The roster cover of one day, as `rostering_day()` reports it for the contract's face. */
export type AllowanceRosterDay = {
  /** `YYYY-MM-DD`. */
  date: string
  /**
   * `pattern_day.day_kind` — `work`, `rest`, `public_holiday`, or null when no pattern day
   * covers the date (an unassigned day, or a day outside the contract's pattern).
   */
  dayKind: string | null
  /** The day's own scheduled seconds; `0` for a rest day (`0200 pattern_day_rest_is_empty`). */
  rosterSeconds: number
}

/** The day's state for the one question this function asks: was it worked, and was it the person's? */
export type AllowanceDayState = {
  /** The contract is live on the date (`effective_from <= date < effective_to`). */
  employed: boolean
  /**
   * An approved absence or leave on the date. A leave day is `leave_pay`'s subject, so the
   * holiday allowance must not also be raised for it — the day is accounted for, not unworked.
   */
  onLeave: boolean
  /**
   * The person worked the day. Read from attendance (payroll's classified days) or from the
   * roster/billing view, never from an hour total that a record merely happens to carry: a
   * worked PH is priced as worked hours, and only an UNWORKED one is an allowance.
   */
  worked: boolean
}

export type UnworkedHolidayAllowance = {
  /** `YYYY-MM-DD` of the holiday. */
  holidayDate: string
  /** The day's own roster seconds — the allowance's worth. */
  allowanceSeconds: number
}

/**
 * ONE date: the unworked-holiday allowance for it, or `null` when the day is not one.
 *
 * The four refusals, each naming the rule that owns the case so a reader never has to guess
 * why a day is missing: not the contract's day (`not_employed`), not a holiday
 * (`not_a_public_holiday`), already accounted for as leave (`on_leave`), or worked
 * (`holiday_worked`).
 */
export function unworkedHolidayAllowance(
  day: AllowanceRosterDay,
  state: AllowanceDayState,
): UnworkedHolidayAllowance | null {
  if (!state.employed) return null
  if (day.dayKind !== 'public_holiday') return null
  if (state.onLeave) return null
  if (state.worked) return null
  // A PH with no scheduled seconds has nothing to allow; `day-input.ts` refuses a PH cover
  // with non-positive seconds as a corrupted read, so a zero here is the absent-row case.
  if (day.rosterSeconds <= 0) return null
  return { holidayDate: day.date, allowanceSeconds: day.rosterSeconds }
}

/** A period's allowances, in date order — the shape both consumers persist. */
export function unworkedHolidayAllowances(
  days: readonly AllowanceRosterDay[],
  stateOf: (day: AllowanceRosterDay) => AllowanceDayState,
): UnworkedHolidayAllowance[] {
  return days
    .map((day) => unworkedHolidayAllowance(day, stateOf(day)))
    .filter((allowance): allowance is UnworkedHolidayAllowance => allowance !== null)
    .toSorted((a, b) => (a.holidayDate < b.holidayDate ? -1 : a.holidayDate > b.holidayDate ? 1 : 0))
}
