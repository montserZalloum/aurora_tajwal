import { createPgChainService } from './chain.service.js'
import type { ChainService } from './index.js'

/**
 * P6-T03 — chain resolution, the subject state machine and the single act/reject
 * path (`tasks.md` wave 1). Landed: returns `PgChainService`
 * (`chain.service.ts`), resolved FRESH inside every handler — the barrel's own
 * factory-seam idiom (`chain.service.ts` itself holds no module-level state).
 */
export function createChainService(): ChainService {
  return createPgChainService()
}
