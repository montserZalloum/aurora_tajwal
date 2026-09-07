import type { SuggestService } from './index.js'
import { createSuggestServiceImpl } from './grid/suggest.service.js'

/** P3-T11c owns this file: المقترح, a thin wrapper over `operations/rostering`'s
 *  `rosterDays()`/`suggestedSeconds()` (PD-118) — never a fourth walk. */

export function createSuggestService(): SuggestService {
  return createSuggestServiceImpl()
}
