import type { WriteContext } from '../../../platform/db/repository.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createHookRegistry } from '../../../platform/hooks.js'
import type { WorkflowEditAudit } from './sheet-change-hooks.js'

/**
 * The attendance side of P4-FIX-12a (spec §2.9): every attendance record WRITE and
 * ADJUSTMENT is a classification trigger. The writers call this registry inside their own
 * transaction, after the record and its payable trace are written, and the classification
 * module registers the one consumer at boot — so no writer imports
 * `operations/classification` (the allowed direction is classification → attendance, the
 * same boundary `operations/rostering`'s drain keeps, PD-335).
 *
 * WHY NOT THE BATCH IMPORT. The device-import pipeline attributes and pays its records after
 * the batch transaction commits, then writes one `classification_request` per affected
 * (department or contract, month) through `ingestion/classification-requests.ts`. The
 * classification module consumes that registry and drains the table into a scoped
 * `runWithTrigger('import', ...)` run. It never opens a run per punch, and the import does
 * not call `/classification/run` itself. This registry remains for the interactive/replay
 * writers below, whose record-level changes share their own transaction.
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
   * adjustment's reason code for the phase-4 sheet-level change reconciliation seam
   * (`PD-658`). P1 keeps this event metadata without changing approval state or writing
   * attendance `client_approval` rows. `undefined` for every other writer.
   */
  adjustment?: { reasonCodeId: string | null }
  reasonCodeId?: string | null
  /** Present when the edit used PD-654's returned-holder authority. */
  workflowEdit?: WorkflowEditAudit | null
}

export const attendanceRecordWriteHooks = createHookRegistry<AttendanceRecordWriteEvent>(
  'attendance_record_write',
)
