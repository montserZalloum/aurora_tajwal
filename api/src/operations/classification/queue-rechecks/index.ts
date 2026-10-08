import type { MeasuredQueueKind } from '@tajwal/contracts'
import { registerQueueRechecks, type QueueRecheck } from '../../attendance/index.js'
import { classificationMissingRecheck } from './classification-missing.js'
import { crossContractOverlapRecheck } from './cross-contract-overlap.js'
import { over16hPersonDayRecheck, over24hPersonDayRecheck } from './person-day-alerts.js'
import { unauthorisedOvertimeRecheck } from './unauthorised-overtime.js'

/**
 * The classification module's re-check per `measured` queue kind it owns
 * (`QUEUE_KIND_LIFECYCLE`). A new such kind does not compile until it has its entry here.
 */
const CLASSIFICATION_QUEUE_RECHECKS = {
  over_16h_person_day: over16hPersonDayRecheck,
  over_24h_person_day: over24hPersonDayRecheck,
  unauthorised_overtime: unauthorisedOvertimeRecheck,
  classification_missing: classificationMissingRecheck,
  cross_contract_overlap: crossContractOverlapRecheck,
} as const satisfies { readonly [K in MeasuredQueueKind<'classification'>]: QueueRecheck }

export function registerClassificationQueueRechecks(): void {
  registerQueueRechecks('classification', CLASSIFICATION_QUEUE_RECHECKS)
}
