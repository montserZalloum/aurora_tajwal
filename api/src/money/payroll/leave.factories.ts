import type {
  LeaveBalanceService,
  LeavePayCalculator,
  LeaveRequestService,
  LeaveTypeService,
} from './index.js'
import { createLeaveBalanceService as createBalances } from './leave/balances.service.js'
import { createLeavePayCalculator as createPayCalculator } from './leave/pay.calculator.js'
import { createLeaveRequestService as createRequests } from './leave/requests.service.js'
import { createLeaveTypeService as createTypes } from './leave/types.service.js'
import { createLeaveCorrectionService as createCorrections } from './leave/corrections.service.js'
import type { LeaveCorrectionServiceOptions } from './leave/corrections.service.js'

/**
 * P5-T08 — the leave engine: types, tiers, window, balances in days, requests, pay; the
 * `leave_policy` template (spec §1.4, §2.7; BR-10a/BR-10b; tasks.md T08).
 *
 * Routes `PayrollLeaveModule` registers: `GET /leave-types`, `POST /leave-types`,
 * `PUT /leave-types/{id}`, `GET /leave-balances?person=&as_of=`,
 * `POST /leave-balances/opening`, `POST /leave-requests`,
 * `POST /leave-requests/{id}/approve`, `…/reject`, `…/cancel`.
 */

export function createLeaveTypeService(): LeaveTypeService {
  return createTypes()
}

export function createLeaveRequestService(): LeaveRequestService {
  return createRequests()
}

export function createLeaveBalanceService(): LeaveBalanceService {
  return createBalances()
}

export function createLeaveCorrectionService(options?: LeaveCorrectionServiceOptions) {
  return createCorrections(options)
}

export function createLeavePayCalculator(): LeavePayCalculator {
  return createPayCalculator()
}
