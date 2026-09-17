import type {
  AllowanceCalculator,
  RateChangeSplitter,
  SettlementComponentService,
} from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T09 owes this file — allowances, فروقات components, mid-cycle rate change
 * (spec §2.8, §2.13; DD-4/DD-9/DD-10/DD-14; tasks.md T09).
 *
 * Routes `PayrollComponentModule` will register: `POST /settlement-components`,
 * `PUT /settlement-components/{id}`. The allowance and rate-split lines are written into
 * the slip by the run and read back on `GET /payslips/{id}`.
 *
 * Amounts are signed; the category is an A-6 lookup id, never free text.
 */

export function createAllowanceCalculator(): AllowanceCalculator {
  return owedBy('AllowanceCalculator', 'P5-T09')
}

export function createSettlementComponentService(): SettlementComponentService {
  return owedBy('SettlementComponentService', 'P5-T09')
}

export function createRateChangeSplitter(): RateChangeSplitter {
  return owedBy('RateChangeSplitter', 'P5-T09')
}
