/**
 * R-28 / spec §2.8.  The payroll classification is persisted once, but a billing
 * roster can change the regular/OT boundary for a roster-comparison work day.  Keeping
 * this pure makes the writer and profitability's special-period calculation use the
 * same integer-second split.
 */

export type BillingFaceSplitDay = {
  actual_seconds: number
  roster_seconds: number | null
  roster_day_kind: 'work' | 'rest' | 'public_holiday' | 'unassigned'
  holiday_seconds: number
  rest_day_seconds: number
  basic_seconds: number
  authorised_overtime_seconds: number
  unauthorised_overtime_seconds: number
  classification_source: 'roster_comparison' | 'checkout_threshold' | 'calendar' | string
}

export type BillingFaceSplit = {
  actual_seconds: number
  regular_seconds: number
  overtime_seconds: number
  overtime_holiday_seconds: number
  held_overtime_seconds: number
  split: boolean
}

function unchanged(day: BillingFaceSplitDay): BillingFaceSplit {
  return {
    actual_seconds: day.actual_seconds,
    regular_seconds: day.basic_seconds,
    overtime_seconds: day.authorised_overtime_seconds,
    overtime_holiday_seconds: day.holiday_seconds + day.rest_day_seconds,
    held_overtime_seconds: day.unauthorised_overtime_seconds,
    split: false,
  }
}

/** Apply the billing-face roster only where R-28 permits a re-split. */
export function billingFaceSplit(
  day: BillingFaceSplitDay,
  billingRosterSeconds: number | null,
): BillingFaceSplit {
  const original = unchanged(day)
  if (
    day.classification_source !== 'roster_comparison' ||
    day.roster_day_kind !== 'work' ||
    day.holiday_seconds !== 0 ||
    day.rest_day_seconds !== 0 ||
    billingRosterSeconds === null ||
    day.roster_seconds === billingRosterSeconds
  ) {
    return original
  }

  const totalWorkedSeconds =
    day.basic_seconds + day.authorised_overtime_seconds + day.unauthorised_overtime_seconds
  const regularSeconds = Math.min(totalWorkedSeconds, billingRosterSeconds)
  const overtimeSeconds = totalWorkedSeconds - regularSeconds
  const heldOvertimeSeconds = Math.min(day.unauthorised_overtime_seconds, overtimeSeconds)

  return {
    actual_seconds: day.actual_seconds,
    regular_seconds: regularSeconds,
    overtime_seconds: overtimeSeconds - heldOvertimeSeconds,
    overtime_holiday_seconds: 0,
    held_overtime_seconds: heldOvertimeSeconds,
    split: true,
  }
}
