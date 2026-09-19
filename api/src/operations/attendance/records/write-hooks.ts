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
  /**
   * ADDITIVE (P6-T04, FR-ROS-6/spec §2.2/§2.4). Set ONLY by `manual-entry.service.ts`'s
   * `adjust()` (`PUT /attendance/{id}`): the write is a phase-3 EDIT of an EXISTING
   * record's `payable_seconds`/`device_seconds`/`manual_*`/`source_flag`, distinct from a
   * create (`manualEntry`, `POST /attendance/manual`) or an out-of-roster acceptance
   * (`acceptOutOfRoster`), neither of which touches those columns. Carries the
   * adjustment's reason code so a downstream subscriber (`surfaces/workflow/
   * subscriptions/edits.ts`) can attribute a client-item reopen to it
   * (`client_approval.last_reason_code_id`) and record it on the `approval_action` row.
   * `undefined` for every other writer.
   */
  adjustment?: { reasonCodeId: string | null }
}

export const attendanceRecordWriteHooks = createHookRegistry<AttendanceRecordWriteEvent>(
  'attendance_record_write',
)
