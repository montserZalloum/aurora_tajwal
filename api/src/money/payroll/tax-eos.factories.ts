import type { EosService, IncomeTaxBracketService, IncomeTaxCalculator } from './index.js'
import { createIncomeTaxBracketService as createBracketService } from './tax/brackets.service.js'
import { createIncomeTaxCalculator as createCalculator } from './tax/calculator.js'
import { createEosService as createEos } from './eos/service.js'

/**
 * P5-T12 — income tax + EOS templates (spec §1.6, §2.10, §2.11; DD-5/DD-6; tasks.md T12).
 *
 * An EMPTY bracket set for a period HALTS the tax line into
 * `review_queue(tax_brackets_missing)`; nothing is paid untaxed by default. EOS is
 * accrued from `person.hire_date` (NOT NULL), so a row without a service basis cannot
 * exist. `confirmed = false` marks the seeded values unconfirmed, not the mechanism.
 *
 * Routes `PayrollSsTaxModule` registers: `GET /tax-brackets?as_of=`, `PUT /tax-brackets`,
 * `GET /eos/{person_id}?as_of=`, `POST /eos/{person_id}/terminate`.
 */

export function createIncomeTaxCalculator(): IncomeTaxCalculator {
  return createCalculator()
}

export function createIncomeTaxBracketService(): IncomeTaxBracketService {
  return createBracketService()
}

export function createEosService(): EosService {
  return createEos()
}
