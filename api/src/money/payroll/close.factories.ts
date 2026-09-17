import type {
  AccountingPeriodService,
  PayrollSettingsService,
  PeriodMatrixQuery,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T15 owes this file — versions freeze, close propose/approve, blocking kinds,
 * gate-from, reopen (spec §1.1, §2.17; BR-19; PD-353; tasks.md T15).
 *
 * The close is per department per calendar month (`accounting_period_department_month`).
 * Blocking items are listed BY KIND WITH OWNER (A-19); the proposer is never the approver
 * (`accounting_period_segregation` + the grid). `ot_authorization_gate_from` lives on
 * `legal_entity` (PD-353), not on `payroll_setting`.
 *
 * This lane also owns T15's `accounting_period` `PeriodLock` and fills the
 * `accountingPeriodLock` registry the barrel exposes.
 *
 * Routes `PayrollPeriodModule` will register: `GET /payroll/periods?site=&from=&to=`,
 * `POST /payroll/periods/{id}/propose-close`, `…/approve-close`, `…/reopen`,
 * `GET /payroll/settings`, `PUT /payroll/settings`.
 */

export function createAccountingPeriodService(): AccountingPeriodService {
  return owedBy('AccountingPeriodService', 'P5-T15')
}

export function createPayrollSettingsService(): PayrollSettingsService {
  return owedBy('PayrollSettingsService', 'P5-T15')
}

export function createPeriodMatrixQuery(): PeriodMatrixQuery {
  return owedBy('PeriodMatrixQuery', 'P5-T15')
}
