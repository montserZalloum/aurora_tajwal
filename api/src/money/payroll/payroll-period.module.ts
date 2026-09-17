import { Module } from '@nestjs/common'
import { setPeriodLock } from '../../operations/classification/index.js'
import { accountingPeriodLock, createAccountingPeriodLock } from './index.js'
import { PayrollPeriodController } from './payroll-period.controller.js'

/**
 * P5-T15 — the accounting period / settings HTTP surface (`money/payroll`).
 *
 * Routes this lane registers (spec §4): `GET /payroll/periods?site=&from=&to=`,
 * `POST /payroll/periods/{id}/propose-close`, `POST /payroll/periods/{id}/approve-close`,
 * `POST /payroll/periods/{id}/reopen`, `GET /payroll/settings`, `PUT /payroll/settings`.
 *
 * Factories it imports from `./index.js`: `createAccountingPeriodService`,
 * `createPayrollSettingsService`, `createPeriodMatrixQuery`. T15 also owns the
 * `accounting_period` `PeriodLock` and fills the barrel's `accountingPeriodLock` registry.
 *
 * PD-374/P4-FIX-12b — AT BOOT, ONCE PER PROCESS, the constructor installs the real
 * `accounting_period` lock on BOTH the payroll barrel's registry and classification's
 * process-level `setPeriodLock`, so the runner, the trigger dispatcher and the attendance
 * write hook all report `locked_skipped` for a closed month. The registry is keyed by the
 * installed lock, so the second `AppModule` construction `createTestApp()` performs per
 * spec file REPLACES this registration rather than stacking a duplicate.
 */
@Module({ controllers: [PayrollPeriodController] })
export class PayrollPeriodModule {
  constructor() {
    const lock = createAccountingPeriodLock()
    accountingPeriodLock.install(lock)
    setPeriodLock(lock)
  }
}
