import type {
  DisbursementService,
  DocumentService,
  ObjectStore,
  OcrAssist,
  OnboardingService,
  UnresolvedBadgeService,
} from './index.js'

/** P1-T10a's factories. See `./index.ts`'s factory note for why they live here. */

export function createOnboardingService(_deps: {
  objects: ObjectStore
  ocr: OcrAssist
}): OnboardingService {
  throw new Error('P1-T10a has not run: field onboarding is declared but not implemented')
}

/**
 * The stub provider: the fields the E-7 prototype shows, with confidences, and no network
 * call. It is the ONLY implementation phase 1 ships, and the interface in `./index.ts` is
 * what a real provider will later satisfy.
 */
export function createStubOcrAssist(): OcrAssist {
  throw new Error('P1-T10a has not run: the OCR stub is declared but not implemented')
}

export function createDocumentService(_deps: { objects: ObjectStore }): DocumentService {
  throw new Error('P1-T10a has not run: person documents are declared but not implemented')
}

export function createDisbursementService(): DisbursementService {
  throw new Error('P1-T10a has not run: disbursement profiles are declared but not implemented')
}

export function createUnresolvedBadgeService(): UnresolvedBadgeService {
  throw new Error(
    'P1-T10a has not run: unresolved badge sightings are declared but not implemented',
  )
}
