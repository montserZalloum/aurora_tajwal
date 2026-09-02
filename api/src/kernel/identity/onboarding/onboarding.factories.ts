import { PgDisbursementService } from './disbursement.service.js'
import { PgDocumentService } from './document.service.js'
import type {
  DisbursementService,
  DocumentService,
  ObjectStore,
  OcrAssist,
  OnboardingService,
  UnresolvedBadgeService,
} from './index.js'
import { createStubOcr } from './onboarding.ocr.js'
import { PgOnboardingService } from './onboarding.service.js'
import { PgUnresolvedBadgeService } from './unresolved-badge.service.js'

/** P1-T10a's factories. See `./index.ts`'s factory note for why they live here. */

export function createOnboardingService(deps: {
  objects: ObjectStore
  ocr: OcrAssist
}): OnboardingService {
  return new PgOnboardingService(deps)
}

/**
 * The stub provider: the fields the E-7 prototype shows, with confidences, and no network
 * call. It is the ONLY implementation phase 1 ships, and the interface in `./index.ts` is
 * what a real provider will later satisfy.
 */
export function createStubOcrAssist(): OcrAssist {
  return createStubOcr()
}

export function createDocumentService(deps: { objects: ObjectStore }): DocumentService {
  return new PgDocumentService(deps)
}

export function createDisbursementService(): DisbursementService {
  return new PgDisbursementService()
}

export function createUnresolvedBadgeService(): UnresolvedBadgeService {
  return new PgUnresolvedBadgeService()
}
