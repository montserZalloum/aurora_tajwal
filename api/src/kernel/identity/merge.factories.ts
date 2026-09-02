import type { MergeService, MoverRegistry } from './index.js'

/** P1-T08's factories. See `contract.factories.ts` for why they are not in `index.ts`. */
export function createMergeService(): MergeService {
  throw new Error('P1-T08 has not run: merge is declared but not implemented')
}

/** The process-wide registry every `Mover` registers into at import time. */
export function moverRegistry(): MoverRegistry {
  throw new Error('P1-T08 has not run: the mover registry is declared but not implemented')
}
