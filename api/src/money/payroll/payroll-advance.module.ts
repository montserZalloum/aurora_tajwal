import { Module } from '@nestjs/common'

/**
 * P5-T11 — the advances HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `POST /advance-windows`,
 * `POST /advances`, `POST /advances/{id}/review`, `POST /advances/{id}/approve`,
 * `POST /advances/{id}/voucher`, `POST /advances/{id}/disburse`,
 * `GET /advances/reconciliation?cycle=`, `POST /advances/{id}/recovery`,
 * `POST /advances/{id}/recovery/stage`, `POST /advances/{id}/write-off`.
 *
 * Factories it imports from `./index.js`: `createAdvanceService`,
 * `createAdvanceReconciliationService`, `createAdvanceRecoveryService`.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollAdvanceModule {}
