import { owedBy } from './not-implemented.js'
import type { QuotationService } from './index.js'

/**
 * P7-T08 — quotations: the lifecycle and the accept-after-preview that writes
 * `price_list_item` rows (spec §1.3, §2.11).
 *
 * Until the lane lands, the factory THROWS and names the task that owes it.
 */

export function createQuotationService(): QuotationService {
  return owedBy('QuotationService', 'P7-T08')
}
