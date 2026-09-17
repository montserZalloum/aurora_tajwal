import type { HolidayAllowanceCalculator, RestEntitlementCalculator } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T07 owes this file — rest entitlement + holiday allowance + qualifying day
 * (spec §2.5, §2.6; BR-6a/BR-7/BR-22/BR-23; tasks.md T07).
 *
 * `rest_entitlement` is written by this lane (migration 0505: `gap_seconds >= 0`,
 * `entitled_seconds <= gap_seconds`, PH-inclusive `roster_seconds`). It raises the
 * `roster_exceeds_nominal` and `negative_rest_gap` queue items. Scope: monthly,
 * per contract.
 *
 * Routes this lane serves through `PayrollRunModule`: the rest/holiday lines appear on
 * `GET /payslips/{id}` and `GET /persons/{id}/payslip`. It owns no route of its own.
 */

export function createRestEntitlementCalculator(): RestEntitlementCalculator {
  return owedBy('RestEntitlementCalculator', 'P5-T07')
}

export function createHolidayAllowanceCalculator(): HolidayAllowanceCalculator {
  return owedBy('HolidayAllowanceCalculator', 'P5-T07')
}
