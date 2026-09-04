import type { AlertsService, AttributionService, PayableService } from './index.js'
import { owedBy } from './not-implemented.js'

/** P3-T08 owns this file: attribution, the record upsert, the payable layer and the alerts. */

export function createAttributionService(): AttributionService {
  return owedBy('AttributionService', 'P3-T08')
}

export function createPayableService(): PayableService {
  return owedBy('PayableService', 'P3-T08')
}

export function createAlertsService(): AlertsService {
  return owedBy('AlertsService', 'P3-T08')
}
