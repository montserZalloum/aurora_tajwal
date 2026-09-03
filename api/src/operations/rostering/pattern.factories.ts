import type { PatternService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T05 owns this file: the pattern registry, BR-14 identity and the dedup finder. */

export function createPatternService(): PatternService {
  return owedBy('PatternService', 'P2-T05')
}
