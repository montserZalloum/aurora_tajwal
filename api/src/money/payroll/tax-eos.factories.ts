import type { EosService, IncomeTaxBracketService, IncomeTaxCalculator } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P5-T12 owes this file — income tax + EOS templates (spec §1.6, §2.10, §2.11;
 * DD-5/DD-6; tasks.md T12).
 *
 * An EMPTY bracket set for a period HALTS the tax line into
 * `review_queue(tax_brackets_missing)`; nothing is paid untaxed by default. EOS is
 * accrued from `person.hire_date` (NOT NULL), so a row without a service basis cannot
 * exist. `confirmed = false` marks the seeded values unconfirmed, not the mechanism.
 *
 * Routes `PayrollSsTaxModule` will register: `GET /tax-brackets?as_of=`, `PUT /tax-brackets`,
 * `GET /eos/{person_id}?as_of=`, `POST /eos/{person_id}/terminate`.
 */

export function createIncomeTaxCalculator(): IncomeTaxCalculator {
  return owedBy('IncomeTaxCalculator', 'P5-T12')
}

export function createIncomeTaxBracketService(): IncomeTaxBracketService {
  return owedBy('IncomeTaxBracketService', 'P5-T12')
}

export function createEosService(): EosService {
  return owedBy('EosService', 'P5-T12')
}
