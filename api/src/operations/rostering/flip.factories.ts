import type { FlipService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T10 owns this file: the flip preview, the confirm and the transition-day rules. */

export function createFlipService(): FlipService {
  return owedBy('FlipService', 'P2-T10')
}
