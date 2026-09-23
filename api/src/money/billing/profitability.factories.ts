import type { CoverageService, ProfitabilityService } from './index.js'
import { createCoverageServiceImpl, createProfitabilityServiceImpl } from './profitability/service.js'

/**
 * P7-T11 — profitability and the coverage-commitment snapshot (spec §2.9, §2.10, §2.12).
 *
 * Routes `BillingProfitabilityModule` registers: `GET /profitability`,
 * `POST /profitability/compute`, `GET /coverage-commitment`.
 *
 * The implementation is shared with the pg-boss worker so synchronous callers and jobs
 * complete against the same snapshot transaction.
 */

export function createProfitabilityService(): ProfitabilityService {
  return createProfitabilityServiceImpl()
}

export function createCoverageService(): CoverageService {
  return createCoverageServiceImpl()
}

export {
  PROFITABILITY_QUEUE,
  createProfitabilityComputeJobHandler,
  registerProfitabilityJob,
} from './profitability/job.js'
export type { ProfitabilityJobData } from './profitability/job.js'
