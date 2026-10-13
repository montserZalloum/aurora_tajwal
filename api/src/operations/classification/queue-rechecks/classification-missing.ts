import { refreshMeasuredQueueEvidence } from '../../attendance/queues/evidence.js'
import type { QueueRecheck } from '../../attendance/index.js'
import { measureClassificationCoverageSubject } from '../coverage-reconcile.js'
import { subjectString } from './support.js'

/**
 * `classification_missing` re-check. `reconcileClassificationCoverage` closes the item when a
 * classification run (or the coverage sweep, which visits only scopes that still HAVE a gap)
 * reaches its subject; a gap that vanishes without a run — the record reattributed away, the
 * contract ended, every gap row's contract-day no longer in force — leaves the item open and
 * blocking the close. This reads the subject's live coverage through the reconciler's own
 * reader (`measureClassificationCoverageSubject`): department-month (`department_id`) or
 * contract-month (`contract_id`) subjects alike; missing + stale = 0 clears it.
 */
export const classificationMissingRecheck: QueueRecheck = async (items, tx) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const period = subjectString(item.subject_ref, 'period')
    const departmentId = subjectString(item.subject_ref, 'department_id')
    const contractId = subjectString(item.subject_ref, 'contract_id')
    if (!period || (!departmentId && !contractId)) continue
    const measured = await measureClassificationCoverageSubject(tx, {
      legalEntityId: item.legal_entity_id,
      departmentId,
      contractId: departmentId ? null : contractId,
      period,
    })
    if (!measured) continue
    const { coverage } = measured
    if (coverage.missing + coverage.stale > 0) {
      await refreshMeasuredQueueEvidence(tx, [{ legal_entity_id: item.legal_entity_id,
        kind: 'classification_missing', subject_ref: item.subject_ref,
        evidence: { missing: coverage.missing, stale: coverage.stale, halted: coverage.halted } }])
      continue
    }
    cleared.push({
      id: item.id,
      note:
        `أُغلق تلقائياً — اكتمل تصنيف شهر ${period}: ${coverage.classified} من ${coverage.records} ` +
        'سجلاً مصنّفة، ولا سجلات ناقصة أو قديمة التصنيف',
    })
  }
  return cleared
}
