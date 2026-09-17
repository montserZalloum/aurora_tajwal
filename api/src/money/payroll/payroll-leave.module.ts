import { Module } from '@nestjs/common'

/**
 * P5-T08 — the leave HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `GET /leave-types`, `POST /leave-types`,
 * `PUT /leave-types/{id}`, `GET /leave-balances?person=&as_of=`,
 * `POST /leave-balances/opening`, `POST /leave-requests`,
 * `POST /leave-requests/{id}/approve`, `POST /leave-requests/{id}/reject`,
 * `POST /leave-requests/{id}/cancel`.
 *
 * Factories it imports from `./index.js`: `createLeaveTypeService`,
 * `createLeaveRequestService`, `createLeaveBalanceService`, `createLeavePayCalculator`.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollLeaveModule {}
