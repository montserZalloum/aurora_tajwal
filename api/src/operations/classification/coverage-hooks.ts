import { createHookRegistry } from '../../platform/hooks.js'
import type { Tx } from '../../platform/db/tx.js'

/**
 * PD-542 — the classification-owned event for a department-month gap becoming visible.
 * Classification never imports workflow; notification consumers register at workflow boot
 * and receive the queue row id inside the transaction that opened it.
 */
export type ClassificationCoverageOpenedEvent = {
  tx: Tx
  legalEntityId: string
  departmentId: string
  period: string
  itemId: string
}

export const classificationCoverageHooks = createHookRegistry<ClassificationCoverageOpenedEvent>(
  'classificationCoverageHooks',
)
