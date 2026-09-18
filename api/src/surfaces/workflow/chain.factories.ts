import type { ChainService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P6-T03 — chain resolution, the subject state machine and the single act/reject
 * path (`tasks.md` wave 1). Throws until that lane lands (CONVENTIONS §1, this
 * barrel's own factory-seam idiom — resolved fresh inside every handler, never at
 * module load time, so `createTestApp()` keeps compiling for every other lane's
 * specs in the meantime).
 */
export function createChainService(): ChainService {
  return {
    resolve: () => owedBy('ChainService.resolve', 'P6-T03'),
    list: () => owedBy('ChainService.list', 'P6-T03'),
    get: () => owedBy('ChainService.get', 'P6-T03'),
    create: () => owedBy('ChainService.create', 'P6-T03'),
    fork: () => owedBy('ChainService.fork', 'P6-T03'),
    updateStation: () => owedBy('ChainService.updateStation', 'P6-T03'),
  }
}
