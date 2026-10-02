import {
  attendanceSheetChangeHooks,
  attendanceRecordWriteHooks,
  publishAttendanceSheetChange,
  type AttendanceRecordWriteEvent,
} from '../../../operations/attendance/index.js'
import {
  flipHooks,
  rosterDaysChangedHooks,
  type FlipReopenEvent,
  type RosterDaysChangedEvent,
} from '../../../operations/rostering/index.js'
import { contractDaysMovedHooks } from '../../../kernel/identity/index.js'
import { registerPgWorkflowEditAuthority } from '../edit-authority.js'
import { recheckSheets } from '../sheet-recheck.js'

async function recordKeys(event: {
  tx: AttendanceRecordWriteEvent['tx']
  legalEntityId: string
  attendanceRecordIds?: readonly string[]
}): Promise<Array<{ departmentId: string; sheetDate: string }>> {
  if (!event.attendanceRecordIds?.length) return []
  const { rows } = await event.tx.query<{ department_id: string; sheet_date: string }>(
    `SELECT DISTINCT department_id, entry_date::text AS sheet_date
       FROM attendance_record
      WHERE legal_entity_id = $1 AND id = ANY($2::text[]) AND department_id IS NOT NULL`,
    [event.legalEntityId, event.attendanceRecordIds],
  )
  return rows.map((row) => ({ departmentId: row.department_id, sheetDate: row.sheet_date }))
}

async function keysForContractDates(event: FlipReopenEvent | RosterDaysChangedEvent) {
  if (event.dates.length === 0) return []
  const { rows } = await event.tx.query<{ department_id: string; sheet_date: string }>(
    `SELECT DISTINCT ar.department_id, ar.entry_date::text AS sheet_date
       FROM attendance_record ar
      WHERE ar.legal_entity_id = $1 AND ar.employment_contract_id = $2
        AND ar.entry_date = ANY($3::date[]) AND ar.department_id IS NOT NULL`,
    [event.legalEntityId, event.contractId, event.dates],
  )
  return rows.map((row) => ({ departmentId: row.department_id, sheetDate: row.sheet_date }))
}

export function registerEditReopenSubscriptions(): void {
  registerPgWorkflowEditAuthority()

  attendanceSheetChangeHooks.register('workflow_recheck_sheet_after_write', async (event) => {
    const keys = new Map<string, { departmentId: string; sheetDate: string }>()
    const recordSheetKeys = event.sheetChanges ? [] : await recordKeys(event)
    for (const key of [...(event.sheetKeys ?? []), ...recordSheetKeys]) {
      keys.set(`${key.departmentId}|${key.sheetDate}`, key)
    }
    await recheckSheets(event.tx, [...keys.values()], {
      legalEntityId: event.legalEntityId,
      actorId: event.actorId,
      source: event.source,
      reasonCodeId: event.reasonCodeId,
      reasonCodeIds: event.reasonCodeIds,
      workflowEdit: event.workflowEdit,
      sheetCauses: event.sheetChanges?.map(({ sheetKey, cause }) => ({
        ...sheetKey,
        cause: {
          actorId: cause.actorId,
          source: cause.source,
          reasonCodeId: cause.reasonCodeId,
          reasonCodeIds: cause.reasonCodeIds,
          workflowEdit: cause.workflowEdit,
        },
      })),
    })
  })

  attendanceRecordWriteHooks.register('workflow_reopen_on_edit', async (event: AttendanceRecordWriteEvent) => {
    await publishAttendanceSheetChange({
      tx: event.tx,
      legalEntityId: event.legalEntityId,
      attendanceRecordIds: event.attendanceRecordIds,
      actorId: event.ctx.actorId,
      source: event.ctx.actorId ? 'user' : 'job',
      reasonCodeId: event.adjustment?.reasonCodeId ?? event.reasonCodeId ?? null,
      workflowEdit: event.workflowEdit ?? null,
    })
  })
  flipHooks.register('workflow_reopen_on_flip', async (event) => {
    await publishAttendanceSheetChange({
      tx: event.tx,
      legalEntityId: event.legalEntityId,
      sheetKeys: await keysForContractDates(event),
      actorId: event.actorId,
      source: 'user',
    })
  })
  rosterDaysChangedHooks.register('workflow_reopen_on_roster_days', async (event) => {
    await publishAttendanceSheetChange({
      tx: event.tx,
      legalEntityId: event.legalEntityId,
      sheetKeys: await keysForContractDates(event),
      actorId: event.actorId,
      source: 'user',
    })
  })
  contractDaysMovedHooks.register('workflow_recheck_contract_days_moved', async (event) => {
    await publishAttendanceSheetChange({
      tx: event.tx,
      legalEntityId: event.legalEntityId,
      attendanceRecordIds: event.attendanceRecordIds,
      sheetKeys: event.sheetKeys,
      actorId: null,
      source: 'job',
    })
  })
}
