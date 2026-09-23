import type { CorrectionDetector, CorrectionService, CreditNoteService } from './index.js'
import { createCorrectionDetectorImpl } from './corrections/detector.js'
import { createCorrectionServiceImpl } from './corrections/service.js'
import { createCreditNoteServiceImpl } from './corrections/credit-note.service.js'

/**
 * P7-T10 — corrections after issuance: the detector, the B-6 list/routing and credit
 * notes (spec §2.7, §5.7.1a).
 *
 * Routes `BillingCorrectionModule` registers: `GET /billing/corrections`,
 * `POST /billing/corrections/{id}/choose`, `POST /credit-notes/{id}/approve|issue|void`.
 *
 */

export function createCorrectionDetector(): CorrectionDetector {
  return createCorrectionDetectorImpl()
}

export function createCorrectionService(): CorrectionService {
  return createCorrectionServiceImpl()
}

export function createCreditNoteService(): CreditNoteService {
  return createCreditNoteServiceImpl()
}
