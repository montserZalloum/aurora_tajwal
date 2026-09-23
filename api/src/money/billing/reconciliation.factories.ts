import type { ReconciliationClassifier } from './index.js'
import { createReconciliationClassifierImpl } from './reconciliation/classifier.js'

/** P7-T12 — the read-only parallel-statement classifier. */
export function createReconciliationClassifier(): ReconciliationClassifier {
  return createReconciliationClassifierImpl()
}
