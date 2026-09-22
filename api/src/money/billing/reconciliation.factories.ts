import { owedBy } from './not-implemented.js'
import type { ReconciliationClassifier } from './index.js'

/**
 * P7-T12 — the parallel-statement reconciliation classifier (FR-BIL-8, spec §2.13). A
 * read-only tool: it never writes billing lines.
 *
 * Until the lane lands, the factory THROWS and names the task that owes it.
 */

export function createReconciliationClassifier(): ReconciliationClassifier {
  return owedBy('ReconciliationClassifier', 'P7-T12')
}
