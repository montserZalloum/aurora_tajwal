import { Module } from '@nestjs/common'

/**
 * P5-T09 — the settlement-component HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `POST /settlement-components`,
 * `PUT /settlement-components/{id}`.
 *
 * Factories it imports from `./index.js`: `createSettlementComponentService` (P-7's typed,
 * signed فروقات). The allowance and rate-split lines have no route of their own; they are
 * written into the slip by the run.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollComponentModule {}
