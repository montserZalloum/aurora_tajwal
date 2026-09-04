import type { QueueService } from './index.js'
import { owedBy } from './not-implemented.js'

/**
 * P3-T09 owns this file: the review queue's actions and its SLA.
 *
 * `escalateOverdueQueueItems` is NOT here. It is a free function on the barrel, like
 * `refreshRosteringProjection` in phase 2, because a pg-boss cron has no controller to
 * inject a service into — it is called with a transaction and a date and nothing else.
 */

export function createQueueService(): QueueService {
  return owedBy('QueueService', 'P3-T09')
}
