import { Module } from '@nestjs/common'

/**
 * P5-T15 — the accounting period / settings HTTP surface (`money/payroll`).
 *
 * Routes this lane will register (spec §4): `GET /payroll/periods?site=&from=&to=`,
 * `POST /payroll/periods/{id}/propose-close`, `POST /payroll/periods/{id}/approve-close`,
 * `POST /payroll/periods/{id}/reopen`, `GET /payroll/settings`, `PUT /payroll/settings`.
 *
 * Factories it imports from `./index.js`: `createAccountingPeriodService`,
 * `createPayrollSettingsService`, `createPeriodMatrixQuery`. T15 also owns the
 * `accounting_period` `PeriodLock` and fills the barrel's `accountingPeriodLock` registry.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({})
export class PayrollPeriodModule {}
