import type {
  LeaveBalanceService,
  LeavePayCalculator,
  LeaveRequestService,
  LeaveTypeService,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T08 owes this file — the leave engine: types, tiers, window, balances in days,
 * requests, pay; the `leave_policy` template (spec §1.4, §2.7; BR-10a/BR-10b; tasks.md T08).
 *
 * Routes `PayrollLeaveModule` will register: `GET /leave-types`, `POST /leave-types`,
 * `PUT /leave-types/{id}`, `GET /leave-balances?person=&as_of=`,
 * `POST /leave-balances/opening`, `POST /leave-requests`,
 * `POST /leave-requests/{id}/approve`, `…/reject`, `…/cancel`.
 */

export function createLeaveTypeService(): LeaveTypeService {
  return owedBy('LeaveTypeService', 'P5-T08')
}

export function createLeaveRequestService(): LeaveRequestService {
  return owedBy('LeaveRequestService', 'P5-T08')
}

export function createLeaveBalanceService(): LeaveBalanceService {
  return owedBy('LeaveBalanceService', 'P5-T08')
}

export function createLeavePayCalculator(): LeavePayCalculator {
  return owedBy('LeavePayCalculator', 'P5-T08')
}
