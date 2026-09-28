import { ulid } from 'ulid'
import {
  attendanceRecordWriteHooks,
  type AttendanceRecordWriteEvent,
} from '../../../operations/attendance/index.js'
import {
  flipHooks,
  rosterDaysChangedHooks,
  type FlipReopenEvent,
  type RosterDaysChangedEvent,
} from '../../../operations/rostering/index.js'
import type { Tx } from '../../../platform/db/tx.js'
import { createApprovalService, createClientApprovalService } from '../index.js'

/**
 * P6-T04 — the reopen-on-edit subscriptions (FR-ROS-6, spec §2.2's state-machine bullet
 * "approved --reopen (roster flip FR-ROS-6, or a phase-3 adjustment after approval)-->
 * reopened → submit → in_chain @ first station", and §2.2's last bullet, §2.4 ¶4).
 *
 * Two triggers, ONE reaction (`reopenTouchedRecord` below):
 *   - a phase-3 adjustment (`manual-entry.service.ts`'s `adjust()`, `PUT /attendance/{id}`)
 *     — `operations/attendance`'s `attendanceRecordWriteHooks`, gated on the ADDITIVE
 *     `event.adjustment` field (`write-hooks.ts`'s own doc comment: set only by `adjust()`).
 *   - a phase-2 roster flip (`flip/confirm.ts`) — `operations/rostering`'s NEW `flipHooks`
 *     (`flip/reopen-hooks.ts`), a registry separate from `ApprovalReopenSource` (pinned to
 *     `NoApprovals` by a landed phase-2 gate — that file's own header says why).
 *
 * Registers ON both registries — never the other way around (CONVENTIONS §1: the arrow is
 * workflow → attendance/rostering). Called once, at boot, by `WorkflowModule.onModuleInit`
 * — name-keyed per registry, so a second `AppModule` construction (`createTestApp()` per
 * spec file) REPLACES this consumer rather than duplicating it (`notifications/
 * subscriptions.ts`'s own precedent, PD-335).
 */

const ADJUSTMENT_REASON = 'adjustment'
const FLIP_REASON = 'flip'

/**
 * (a) `ClientApprovalService.reopenOnEdit` runs UNCONDITIONALLY — the client item is
 * independent of the record's own chain position (§2.4's parallel gate: a client item can
 * already be `approved` while the record itself still sits `in_chain` at HR). (b) only when
 * the record's OWN status is `approved` does it re-enter the internal chain: `reopen()`
 * (approved → reopened) then `submit()` (reopened → in_chain @ first station, spec §2.2's
 * own two-arrow path) — a record still `in_chain`/`captured` is left exactly where it is
 * (FR-ROS-6: "re-open only the touched approved days"). Neither `reopen()` nor `submit()`
 * writes an `approval_action` row (both are cross-module ENTRY POINTS, not station
 * actions — `approval.service.ts`'s own bodies) — AD-3 still wants the reopen on the
 * record's timeline, so this function writes it directly, `station_id`/`to_station_id` =
 * wherever `submit()` actually landed the subject.
 */
async function reopenTouchedRecord(
  tx: Tx,
  recordId: string,
  reasonCodeId: string | null,
  actorId: string,
  reason: string,
): Promise<void> {
  await createClientApprovalService().reopenOnEdit(recordId, reasonCodeId, tx)

  const { rows } = await tx.query<{ status: string }>(
    'SELECT status FROM attendance_record WHERE id = $1',
    [recordId],
  )
  if (rows[0]?.status !== 'approved') return

  const approvals = createApprovalService()
  await approvals.reopen([recordId], reason, tx)
  await approvals.submit(
    [recordId],
    { actorId, actorRole: '', realm: 'staff', requestId: `workflow-reopen-on-edit:${recordId}` },
    tx,
  )

  const { rows: afterRows } = await tx.query<{
    current_station_id: string | null
    payable_seconds: number
  }>('SELECT current_station_id, payable_seconds FROM attendance_record WHERE id = $1', [recordId])
  const after = afterRows[0]
  // No station to land on (an unresolved chain) means `submit()` threw and this line never
  // runs — `current_station_id IS NULL` here would mean the record did not actually move,
  // which `attendance_record_station_matches_status` (0602) already treats as `captured`,
  // never `approved`/`in_chain` — nothing sensible to record.
  if (!after?.current_station_id) return

  await tx.query(
    `INSERT INTO approval_action
       (id, subject_kind, subject_ref, station_id, actor_id, decision, reason_code_id, at,
        from_station_id, to_station_id, subject_hours_snapshot)
     VALUES ($1, 'attendance_record', $2, $3, $4, 'reopen', $5, now(), NULL, $3, $6)`,
    [ulid(), recordId, after.current_station_id, actorId, reasonCodeId, after.payable_seconds],
  )
}

async function onAttendanceRecordWrite(event: AttendanceRecordWriteEvent): Promise<void> {
  if (!event.adjustment) return // a create or an out-of-roster acceptance — not an edit
  for (const recordId of event.attendanceRecordIds) {
    await reopenTouchedRecord(
      event.tx,
      recordId,
      event.adjustment.reasonCodeId,
      event.ctx.actorId,
      ADJUSTMENT_REASON,
    )
  }
}

async function onFlip(event: FlipReopenEvent): Promise<void> {
  const from = event.dates.toSorted()[0]
  if (from === undefined) return
  // FR-ROS-6 names no reason code on the roster-flip path (`ClientApprovalService
  // .reopenOnEdit`'s own doc comment, `index.ts`) — every EXISTING record for this
  // contract on/after the earliest touched date is a candidate; `reopenTouchedRecord`'s
  // own `status = 'approved'` gate (and `ClientApprovalService.reopenOnEdit`'s own
  // `state IN ('approved', 'rejected')` gate) leaves everything else untouched.
  const { rows } = await event.tx.query<{ id: string }>(
    `SELECT id FROM attendance_record WHERE employment_contract_id = $1 AND entry_date >= $2::date`,
    [event.contractId, from],
  )
  for (const row of rows) {
    await reopenTouchedRecord(event.tx, row.id, null, event.actorId, FLIP_REASON)
  }
}

/**
 * 0745 — a coverage exception approved or revoked (or an assignment edit) changed the
 * effective roster of EXACTLY these dates. Unlike the flip's open-ended «from», only records
 * on those entry dates are touched; `reopenTouchedRecord`'s own `approved` gate still leaves
 * every record not yet approved exactly where it is.
 */
async function onRosterDaysChanged(event: RosterDaysChangedEvent): Promise<void> {
  if (event.dates.length === 0) return
  const { rows } = await event.tx.query<{ id: string }>(
    `SELECT id FROM attendance_record
      WHERE employment_contract_id = $1 AND entry_date = ANY($2::date[])
      ORDER BY entry_date, id`,
    [event.contractId, [...event.dates]],
  )
  for (const row of rows) {
    await reopenTouchedRecord(event.tx, row.id, null, event.actorId, event.reason)
  }
}

export function registerEditReopenSubscriptions(): void {
  attendanceRecordWriteHooks.register('workflow_reopen_on_edit', onAttendanceRecordWrite)
  flipHooks.register('workflow_reopen_on_flip', onFlip)
  rosterDaysChangedHooks.register('workflow_reopen_on_roster_days', onRosterDaysChanged)
}
