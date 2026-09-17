import type {
  AllowanceCalculator,
  RateChangeSplitter,
  SettlementComponentService,
} from './index.js'
import { createAllowanceCalculator as createAllowance } from './allowances/calculator.js'
import { createSettlementComponentService as createComponents } from './allowances/components.service.js'
import { createRateChangeSplitter as createSplitter } from './allowances/rate-change.js'

/**
 * P5-T09 — allowances, فروقات components, mid-cycle rate change (spec §2.8, §2.13;
 * DD-4/DD-9/DD-10/DD-14; tasks.md T09).
 *
 * Routes `PayrollComponentModule` registers: `POST /settlement-components`,
 * `PUT /settlement-components/{id}`. The allowance and rate-split lines are written into
 * the slip by the run and read back on `GET /payslips/{id}`.
 *
 * Amounts are signed; the category is an A-6 lookup id, never free text.
 */

export function createAllowanceCalculator(): AllowanceCalculator {
  return createAllowance()
}

export function createSettlementComponentService(): SettlementComponentService {
  return createComponents()
}

export function createRateChangeSplitter(): RateChangeSplitter {
  return createSplitter()
}
