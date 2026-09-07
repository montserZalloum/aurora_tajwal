import type { PasteService } from './index.js'
import { createPasteServiceImpl } from './grid/paste.service.js'

/** P3-T11c owns this file: the paste diff/apply surface. */

export function createPasteService(): PasteService {
  return createPasteServiceImpl()
}
