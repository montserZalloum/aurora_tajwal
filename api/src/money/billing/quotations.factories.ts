import type { QuotationService } from './index.js'
import { PgQuotationService } from './quotations/service.js'

/**
 * P7-T08 — quotations: the lifecycle and the accept-after-preview that writes
 * `price_list_item` rows (spec §1.3, §2.11).
 *
 * The concrete service stays behind this factory so the billing barrel remains the
 * only public construction seam.
 */

export function createQuotationService(): QuotationService {
  return new PgQuotationService()
}
