import type { PasteService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T11c owns this file: the paste diff/apply surface. */

export function createPasteService(): PasteService {
  return owedBy('PasteService', 'P3-T11c')
}
