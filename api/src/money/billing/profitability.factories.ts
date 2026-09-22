import { owedBy } from './not-implemented.js'
import type { CoverageService, ProfitabilityService } from './index.js'

/**
 * P7-T11 — profitability and the coverage-commitment snapshot (spec §2.9, §2.10, §2.12).
 *
 * Routes `BillingProfitabilityModule` registers: `GET /profitability`,
 * `POST /profitability/compute`, `GET /coverage-commitment`.
 *
 * Until the lane lands, each factory THROWS and names the task that owes it.
 */

export function createProfitabilityService(): ProfitabilityService {
  return owedBy('ProfitabilityService', 'P7-T11')
}

export function createCoverageService(): CoverageService {
  return owedBy('CoverageService', 'P7-T11')
}
