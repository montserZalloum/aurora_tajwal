import { owedBy } from './not-implemented.js'
import type { BillingLineService, BillingRunService } from './index.js'

/**
 * P7-T09 — the billing run (spec §2.1) and the billing-line read/write surface (B-1).
 *
 * Routes `BillingRunModule` registers: `POST /billing/runs`, `GET /billing/runs/{id}`,
 * `GET /billing/lines`, `GET /billing/lines/{id}`, `GET /traces/{trace_id}`,
 * `PUT /billing/lines/{id}/billable`, `PUT /billing/lines/{id}/title-override`.
 *
 * Until the lane lands, each factory THROWS and names the task that owes it.
 */

export function createBillingRunService(): BillingRunService {
  return owedBy('BillingRunService', 'P7-T09')
}

export function createBillingLineService(): BillingLineService {
  return owedBy('BillingLineService', 'P7-T09')
}
