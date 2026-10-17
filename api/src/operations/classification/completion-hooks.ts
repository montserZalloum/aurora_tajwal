import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/** Classification has reflected attendance changes in `day_classification` in this transaction. */
export type ClassificationCompletionEvent = {
  tx: Tx
  legalEntityId: string
  attendanceRecordIds: readonly string[]
  ctx: WriteContext
}

/** Payroll-owned measured rechecks run after the durable classifier finishes its output. */
export const classificationCompletionHooks = createHookRegistry<ClassificationCompletionEvent>(
  'classification_completion',
)
