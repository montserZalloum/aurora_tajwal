import type { PatternService } from './index.js'
import { PgPatternService } from './pattern.service.js'

/** P2-T05 owns this file: the pattern registry, BR-14 identity and the dedup finder. */

export function createPatternService(): PatternService {
  return new PgPatternService()
}
