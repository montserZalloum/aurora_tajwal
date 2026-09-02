import type { MergeService, MoverRegistry } from './index.js'
import { PgMergeService } from './merge/merge.service.js'
import { registry } from './merge/movers.js'

/** P1-T08's factories. See `contract.factories.ts` for why they are not in `index.ts`. */
export function createMergeService(): MergeService {
  return new PgMergeService()
}

/**
 * The process-wide registry every `Mover` registers into at import time. Importing
 * `merge/movers.js` IS the registration (its module body registers phase 1's nine), so
 * «is it registered?» stays one file long and no bootstrap order can leave a table
 * uncovered.
 */
export function moverRegistry(): MoverRegistry {
  return registry()
}
