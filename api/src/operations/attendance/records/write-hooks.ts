import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'

/**
 * The attendance side of P4-FIX-12a (spec §2.9): every attendance record WRITE and
 * ADJUSTMENT is a classification trigger. The writers call this registry inside their own
 * transaction, after the record and its payable trace are written, and the classification
 * module registers the one consumer at boot — so no writer imports
 * `operations/classification` (the allowed direction is classification → attendance, the
 * same boundary `operations/rostering`'s drain keeps, PD-335).
 *
 * WHY NOT THE BATCH IMPORT. `records/record-upsert.ts` / `records/attribution.service.ts`
 * upsert an imported device file — thousands of records in one statement. That path is
 * classified by a scoped `POST /classification/run`, never per record: a per-record hook
 * there would open one `classification_run` per punch and is the «an import is not a grid
 * edit» distinction spec §2.9 draws. The five interactive/replay writers below are the
 * whole subscription set.
 *
 * `legalEntityId` travels on the event rather than being re-derived by the consumer: the
 * writers already resolved it (the online channel from the session, the offline replay from
 * the device), and a consumer that re-read it could only disagree with the row it is
 * classifying.
 */
export type AttendanceRecordWriteEvent = {
  /** The writer's own transaction — the hook joins it, never opens one. */
  tx: Tx
  legalEntityId: string
  attendanceRecordIds: readonly string[]
  ctx: WriteContext
}

export const attendanceRecordWriteHooks = createHookRegistry<AttendanceRecordWriteEvent>(
  'attendance_record_write',
)
