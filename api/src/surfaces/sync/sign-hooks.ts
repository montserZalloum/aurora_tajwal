import type { DailySheetReadinessResponse } from '@tajwal/contracts'
import type { WriteContext } from '../../platform/db/repository.js'
import type { Tx } from '../../platform/db/tx.js'
import { createHookRegistry } from '../../platform/hooks.js'

/**
 * The sign hook lets workflow start one pinned client-chain instance on the signed
 * daily sheet inside the same transaction (PD-650/651/652/656). Attendance records
 * are only projected from that sheet instance. Sync exposes this registry instead
 * of importing the workflow engine, preserving the `sync → workflow` boundary.
 * A missing chain or ambiguous route rolls back the signature with the instance start.
 */
export type DailySheetSignedEvent = {
  legalEntityId: string
  dailySheetId: string
  departmentId: string
  entryDate: string
  attendanceRecordIds: readonly string[]
  /** Selected destinations after the preparer origin. */
  route: readonly string[]
  /** The signer's own context used to authorize the preparer origin. */
  actor: WriteContext
  /** The signer's own transaction — the hook joins it, never opens one. */
  tx: Tx
  /** Readiness proved after the sign drain, in the same transaction as this hook. */
  readiness: DailySheetReadinessResponse
}

export const dailySheetSignedHooks = createHookRegistry<DailySheetSignedEvent, void>('daily_sheet_signed')
