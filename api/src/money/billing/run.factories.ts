import type { BillingLineService, BillingRunService } from './index.js'
import { createBillingLineService as buildBillingLineService } from './run/line-service.js'
import { createBillingRunService as buildBillingRunService } from './run/service.js'

/**
 * P7-T09 — the billing run (spec §2.1) and the billing-line read/write surface (B-1).
 *
 * Routes `BillingRunModule` registers: `POST /billing/runs`, `GET /billing/runs/{id}`,
 * `GET /billing/lines`, `GET /billing/lines/{id}`,
 * `PUT /billing/lines/{id}/billable`, `PUT /billing/lines/{id}/title-override`.
 * The shared kernel TraceController owns `GET /traces/{trace_id}`.
 */

export function createBillingRunService(): BillingRunService {
  return buildBillingRunService()
}

export function createBillingLineService(): BillingLineService {
  return buildBillingLineService()
}

export { BILLING_RUN_QUEUE, registerBillingRunJob } from './run/job.js'
