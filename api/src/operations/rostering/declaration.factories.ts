import type { DeclarationService } from './index.js'
import { PgDeclarationService } from './declaration.service.js'

/** P2-T08 owns this file: the client roster declaration, its mapping and the variance. */

export function createDeclarationService(): DeclarationService {
  return new PgDeclarationService()
}
