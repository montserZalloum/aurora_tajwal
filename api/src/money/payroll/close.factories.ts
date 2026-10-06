import type {
  AccountingPeriodService,
  PayrollSettingsService,
  PeriodMatrixQuery,
} from './index.js'
import { createPeriodMatrixQuery as createMatrixQuery } from './close/matrix.query.js'
import { createAccountingPeriodService as createPeriodService } from './close/periods.service.js'
import { createPayrollSettingsService as createSettingsService } from './close/settings.service.js'

/**
 * P5-T15 — versions freeze, close propose/approve, blocking kinds, gate-from, reopen
 * (spec §1.1, §2.17; BR-19; PD-353; tasks.md T15).
 *
 * The close is per department per calendar month (`accounting_period_department_month`).
 * Blocking items are listed BY KIND WITH OWNER (A-19); the proposer is never the approver
 * (`accounting_period_segregation` + the grid). `ot_authorization_gate_from` lives on
 * `legal_entity` (PD-353), not on `payroll_setting`.
 *
 * This lane also owns T15's `accounting_period` `PeriodLock` and fills the
 * `accountingPeriodLock` registry the barrel exposes (`createAccountingPeriodLock`, called
 * at `PayrollPeriodModule` boot).
 *
 * Routes `PayrollPeriodModule` registers: `GET /payroll/periods?site=&from=&to=`,
 * `POST /payroll/periods/{id}/propose-close`, `…/approve-close`, `…/reopen`,
 * `GET /payroll/settings`, `PUT /payroll/settings`.
 */

export { createAccountingPeriodLock } from './close/lock.js'
export { closeWorkflowReadiness } from './close/periods.service.js'

export function createAccountingPeriodService(): AccountingPeriodService {
  return createPeriodService()
}

export function createPayrollSettingsService(): PayrollSettingsService {
  return createSettingsService()
}

export function createPeriodMatrixQuery(): PeriodMatrixQuery {
  return createMatrixQuery()
}
