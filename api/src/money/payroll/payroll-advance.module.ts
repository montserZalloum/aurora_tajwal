import { Module } from '@nestjs/common'
import { PayrollAdvanceController } from './payroll-advance.controller.js'

/**
 * P5-T11 — the advances HTTP surface (`money/payroll`).
 *
 * Routes this lane registers (spec §4): `POST /advance-windows`, `POST /advances`,
 * `POST /advances/{id}/review`, `POST /advances/{id}/approve`,
 * `POST /advances/{id}/voucher`, `POST /advances/{id}/disburse`,
 * `GET /advances/{id}/installments`, `GET /advances/reconciliation?cycle=`,
 * `POST /advances/{id}/recovery`, `POST /advances/{id}/recovery/stage`,
 * `POST /advances/{id}/recovery/write-off`.
 *
 * Factories it imports from `./index.js`: `createAdvanceService`,
 * `createAdvanceReconciliationService`, `createAdvanceRecoveryService`.
 */
@Module({ controllers: [PayrollAdvanceController] })
export class PayrollAdvanceModule {}
