import type { MobilizationService } from './index.js'
import { PgMobilizationService } from './mobilization.service.js'

/** P1-T10b's factory. See `./index.ts`'s factory note for why it lives here. */
export function createMobilizationService(): MobilizationService {
  return new PgMobilizationService()
}
