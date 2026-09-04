import type { GridService, PasteService, SuggestService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T11 owns this file: the T-1 grid, manual from-to entry, the paste diff and المقترح. */

export function createGridService(): GridService {
  return owedBy('GridService', 'P3-T11')
}

export function createPasteService(): PasteService {
  return owedBy('PasteService', 'P3-T11')
}

export function createSuggestService(): SuggestService {
  return owedBy('SuggestService', 'P3-T11')
}
