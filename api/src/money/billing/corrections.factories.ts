import { owedBy } from './not-implemented.js'
import type { CorrectionDetector, CorrectionService, CreditNoteService } from './index.js'

/**
 * P7-T10 — corrections after issuance: the detector, the B-6 list/routing and credit
 * notes (spec §2.7, §5.7.1a).
 *
 * Routes `BillingCorrectionModule` registers: `GET /billing/corrections`,
 * `POST /billing/corrections/{id}/choose`, `POST /credit-notes/{id}/approve|issue|void`.
 *
 * Until the lane lands, each factory THROWS and names the task that owes it.
 */

export function createCorrectionDetector(): CorrectionDetector {
  return owedBy('CorrectionDetector', 'P7-T10')
}

export function createCorrectionService(): CorrectionService {
  return owedBy('CorrectionService', 'P7-T10')
}

export function createCreditNoteService(): CreditNoteService {
  return owedBy('CreditNoteService', 'P7-T10')
}
