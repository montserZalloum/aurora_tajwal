import type { DeclarationService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P2-T08 owns this file: the client roster declaration, its mapping and the variance. */

export function createDeclarationService(): DeclarationService {
  return owedBy('DeclarationService', 'P2-T08')
}
