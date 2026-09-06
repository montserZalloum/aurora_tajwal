import { createAttributionService as createAttributionServiceImpl } from './records/attribution.service.js'
import { createAlertsService as createAlertsServiceImpl } from './records/alerts.service.js'
import { createPayableService as createPayableServiceImpl } from './records/payable.service.js'
import type { AlertsService, AttributionService, PayableService } from './index.js'

/** P3-T08 owns this file: attribution, the record upsert, the payable layer and the alerts. */

export function createAttributionService(): AttributionService {
  return createAttributionServiceImpl()
}

export function createPayableService(): PayableService {
  return createPayableServiceImpl()
}

export function createAlertsService(): AlertsService {
  return createAlertsServiceImpl()
}
