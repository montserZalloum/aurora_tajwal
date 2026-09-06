import { PgCleaningEngine } from './cleaning/cleaning.engine.js'
import type { CleaningEngine, PairingService, ResolutionService } from './index.js'
import { PgPairingService } from './pairing.service.js'
import { PgResolutionService } from './resolution.service.js'

/** P3-T07 owns this file: entry-day resolution, the declared cleaning rules, and pairing. */

export function createResolutionService(): ResolutionService {
  return new PgResolutionService()
}

export function createCleaningEngine(): CleaningEngine {
  return new PgCleaningEngine()
}

export function createPairingService(): PairingService {
  return new PgPairingService()
}
