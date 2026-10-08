import { Money } from '@tajwal/contracts'
import type { QueueRecheck } from '../../../operations/attendance/index.js'
import type { ScopeContext } from '../../../kernel/iam/index.js'
import { today } from '../../../platform/time.js'
import { createAdvanceReconciliationService } from '../advances/reconciliation.js'
import { stringOf } from './current-runs.js'

/** The whole-entity scope the background read runs under (`roster-mismatch-trigger.ts`'s shape). */
function entityScope(legalEntityId: string): ScopeContext {
  return {
    principal: {
      userAccountId: 'system:queue-recheck',
      realm: 'staff',
      roles: [],
      permissions: [],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: today(),
  }
}

/**
 * `advance_reconciliation_gap` (spec §2.12, INV-9, case H3; `advances/reconciliation.ts`):
 * Σ withheld on slips ≠ Σ vouchered for the cycle label. Subject `{pay_cycle_id}` — the label the
 * reconciliation was asked for (a real cycle, a `YYYY-MM`, or an opaque label).
 *
 * CLEARED when the SAME service, run read-only (`raiseQueueItems: false`) over the whole entity
 * for that label, reports a zero gap. The service's own sums — never a second copy.
 */
export const advanceReconciliationGapRecheck: QueueRecheck = async (items) => {
  const cleared: { id: string; note: string }[] = []
  for (const item of items) {
    const cycle = stringOf(item.subject_ref.pay_cycle_id)
    if (!cycle) continue
    const result = await createAdvanceReconciliationService().reconcile(entityScope(item.legal_entity_id), cycle, {
      raiseQueueItems: false,
    })
    if (!Money.of(result.gap, 4).isZero()) continue
    cleared.push({
      id: item.id,
      note:
        `تطابقت تسوية السلف للدورة ${cycle}: المقتطع ${result.withheld_total} = ` +
        `المصروف بسندات ${result.vouchered_total} (الفرق صفر)`,
    })
  }
  return cleared
}
