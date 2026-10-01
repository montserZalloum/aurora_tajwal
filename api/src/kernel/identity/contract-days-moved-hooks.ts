import { createHookRegistry } from '../../platform/hooks.js'
import type { Tx } from '../../platform/db/tx.js'

export type ContractDaysMovedEvent = {
  tx: Tx
  legalEntityId: string
  attendanceRecordIds: readonly string[]
  sheetKeys: readonly { departmentId: string; sheetDate: string }[]
}

/** Kernel-owned seam: identity re-keys dated days; higher layers may observe the move. */
export const contractDaysMovedHooks = createHookRegistry<ContractDaysMovedEvent>(
  'contract_days_moved',
)
