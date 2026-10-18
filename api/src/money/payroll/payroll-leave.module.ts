import { Module } from '@nestjs/common'
import {
  LeaveBalanceController,
  LeaveCorrectionController,
  LeaveRequestController,
  LeaveTypeController,
} from './payroll-leave.controller.js'

/**
 * P5-T08 — the leave HTTP surface (`money/payroll`).
 *
 * Routes this lane registers (spec §4): `GET /leave-types`, `POST /leave-types`,
 * `PUT /leave-types/{id}`, `GET /leave-balances?person=&as_of=`,
 * `POST /leave-balances/opening`, `POST /leave-requests`,
 * `POST /leave-requests/{id}/approve`, `POST /leave-requests/{id}/reject`,
 * `POST /leave-requests/{id}/cancel`.
 *
 * The factories it imports from `./index.js`: `createLeaveTypeService`,
 * `createLeaveRequestService`, `createLeaveBalanceService`, `createLeavePayCalculator`.
 */
@Module({
  controllers: [LeaveTypeController, LeaveBalanceController, LeaveRequestController, LeaveCorrectionController],
})
export class PayrollLeaveModule {}
