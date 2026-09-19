import type { BatchService } from './index.js'
import { createPgBatchService } from './batch.service.js'

/**
 * P6-T05 — approve-all-except-flagged and the station view receipt (`tasks.md`
 * wave 1, spec §2.5). `flagsFor` is PD-457's seam: the five actor-independent
 * flags from the `approval_subject_flag` view, ANDed with the actor-dependent
 * `edited_since_last_view` predicate here — never in the view.
 */
export function createBatchService(): BatchService {
  return createPgBatchService()
}
