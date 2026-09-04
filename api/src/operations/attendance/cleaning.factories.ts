import type { CleaningEngine, PairingService, ResolutionService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T07 owns this file: entry-day resolution, the declared cleaning rules, and pairing. */

export function createResolutionService(): ResolutionService {
  return owedBy('ResolutionService', 'P3-T07')
}

export function createCleaningEngine(): CleaningEngine {
  return owedBy('CleaningEngine', 'P3-T07')
}

export function createPairingService(): PairingService {
  return owedBy('PairingService', 'P3-T07')
}
