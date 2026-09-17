import { Module } from '@nestjs/common'
import { PayrollComponentController } from './payroll-component.controller.js'

/**
 * P5-T09 — the settlement-component HTTP surface (`money/payroll`).
 *
 * Routes this lane registers (spec §4): `POST /settlement-components`,
 * `PUT /settlement-components/{id}`.
 *
 * Factories it imports from `./index.js`: `createSettlementComponentService` (P-7's typed,
 * signed فروقات). The allowance and rate-split lines have no route of their own; they are
 * written into the slip by the run.
 */
@Module({ controllers: [PayrollComponentController] })
export class PayrollComponentModule {}
