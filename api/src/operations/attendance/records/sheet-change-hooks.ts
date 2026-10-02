import { createHookRegistry } from '../../../platform/hooks.js'
import type { Tx } from '../../../platform/db/tx.js'

export type AttendanceSheetKey = { departmentId: string; sheetDate: string }

export type WorkflowEditAudit = {
  instanceId: string
  cycle: number
  actingForUserId: string | null
}

export type AttendanceSheetChangeCause = {
  legalEntityId: string
  actorId: string | null
  source: 'user' | 'job'
  reasonCodeId?: string | null
  workflowEdit?: WorkflowEditAudit | null
  reasonCodeIds?: readonly string[]
}

export type AttendanceSheetChangeForSheet = {
  sheetKey: AttendanceSheetKey
  attendanceRecordIds: readonly string[]
  cause: AttendanceSheetChangeCause
}

export type AttendanceSheetChangeEvent = AttendanceSheetChangeCause & {
  tx: Tx
  attendanceRecordIds?: readonly string[]
  sheetKeys?: readonly AttendanceSheetKey[]
  /** Per-sheet attribution carried by a coalesced transaction event. */
  sheetChanges?: readonly AttendanceSheetChangeForSheet[]
}

type PendingBatch = {
  depth: number
  cause: AttendanceSheetChangeCause
  events: AttendanceSheetChangeEvent[]
}

/** Workflow is the sole consumer; attendance/classification writers only publish facts. */
export const attendanceSheetChangeHooks = createHookRegistry<AttendanceSheetChangeEvent>(
  'attendance_sheet_change',
)

const pendingByTx = new WeakMap<Tx, PendingBatch>()

export function setAttendanceSheetChangeCause(
  tx: Tx,
  cause: Partial<AttendanceSheetChangeCause>,
): void {
  const batch = pendingByTx.get(tx)
  if (!batch) return
  batch.cause = { ...batch.cause, ...cause }
}

/**
 * Coalesce nested attendance writes into one sheet-level re-check at the end of the
 * caller's logical change batch. The callback still runs before the surrounding
 * transaction commits; a re-check failure rolls the business write back with it.
 */
export async function withAttendanceSheetChangeBatch<T>(
  tx: Tx,
  cause: AttendanceSheetChangeCause,
  work: () => Promise<T>,
): Promise<T> {
  const existing = pendingByTx.get(tx)
  if (existing) {
    existing.depth += 1
    if (cause.actorId && !existing.cause.actorId) existing.cause = { ...existing.cause, ...cause }
    try {
      return await work()
    } finally {
      existing.depth -= 1
    }
  }

  const batch: PendingBatch = { depth: 1, cause, events: [] }
  pendingByTx.set(tx, batch)
  try {
    const result = await work()
    if (batch.events.length > 0) {
      const allRecordIds = [...new Set(batch.events.flatMap((event) => event.attendanceRecordIds ?? []))]
      const keysByRecord = new Map<string, AttendanceSheetKey[]>()
      if (allRecordIds.length > 0) {
        const { rows } = await tx.query<{
          id: string
          department_id: string
          sheet_date: string
        }>(
          `SELECT id, department_id, entry_date::text AS sheet_date
             FROM attendance_record
            WHERE legal_entity_id = $1 AND id = ANY($2::text[]) AND department_id IS NOT NULL`,
          [batch.cause.legalEntityId, allRecordIds],
        )
        for (const row of rows) {
          keysByRecord.set(row.id, [{ departmentId: row.department_id, sheetDate: row.sheet_date }])
        }
      }
      const markerByRecord = new Map<string, WorkflowEditAudit | null>()
      for (const event of batch.events) {
        if (event.workflowEdit === undefined) continue
        for (const recordId of event.attendanceRecordIds ?? []) markerByRecord.set(recordId, event.workflowEdit)
      }
      const grouped = new Map<string, {
        sheetKey: AttendanceSheetKey
        recordIds: Set<string>
        events: AttendanceSheetChangeEvent[]
      }>()
      for (const event of batch.events) {
        const keys = new Map<string, AttendanceSheetKey>()
        for (const key of event.sheetKeys ?? []) keys.set(`${key.departmentId}|${key.sheetDate}`, key)
        for (const recordId of event.attendanceRecordIds ?? []) {
          for (const key of keysByRecord.get(recordId) ?? []) keys.set(`${key.departmentId}|${key.sheetDate}`, key)
        }
        for (const [keyId, key] of keys) {
          let entry = grouped.get(keyId)
          if (!entry) {
            entry = { sheetKey: key, recordIds: new Set(), events: [] }
            grouped.set(keyId, entry)
          }
          entry.events.push(event)
          for (const recordId of event.attendanceRecordIds ?? []) {
            if ((keysByRecord.get(recordId) ?? []).some((recordKey) =>
              `${recordKey.departmentId}|${recordKey.sheetDate}` === keyId)) entry.recordIds.add(recordId)
          }
        }
      }

      const sheetChanges: AttendanceSheetChangeForSheet[] = []
      const allReasonCodeIds = new Set<string>()
      for (const entry of grouped.values()) {
        const markerValues = [...entry.recordIds]
          .filter((recordId) => markerByRecord.has(recordId))
          .map((recordId) => markerByRecord.get(recordId) ?? null)
        const markerKeys = new Set(markerValues.map((marker) => marker
          ? `${marker.instanceId}|${marker.cycle}|${marker.actingForUserId ?? ''}`
          : 'none'))
        const workflowEdit = markerValues.length > 0
          ? markerKeys.size === 1 ? markerValues[0] ?? null : null
          : batch.cause.workflowEdit ?? null
        const reasonCodeIds = [...new Set(entry.events.flatMap((event) => [
          ...(event.reasonCodeId ? [event.reasonCodeId] : []),
          ...(event.reasonCodeIds ?? []),
        ]))]
        if (reasonCodeIds.length === 0) {
          reasonCodeIds.push(...(batch.cause.reasonCodeIds ?? []))
          if (reasonCodeIds.length === 0 && batch.cause.reasonCodeId) reasonCodeIds.push(batch.cause.reasonCodeId)
        }
        const actorId = batch.cause.actorId ?? entry.events.find((event) => event.actorId !== null)?.actorId ?? null
        const sheetCause: AttendanceSheetChangeCause = {
          legalEntityId: batch.cause.legalEntityId,
          actorId,
          source: actorId || batch.cause.source === 'user' ? 'user' : 'job',
          reasonCodeId: reasonCodeIds.length === 1 ? reasonCodeIds[0] ?? null : null,
          reasonCodeIds,
          workflowEdit,
        }
        for (const reasonCodeId of reasonCodeIds) allReasonCodeIds.add(reasonCodeId)
        sheetChanges.push({
          sheetKey: entry.sheetKey,
          attendanceRecordIds: [...entry.recordIds],
          cause: sheetCause,
        })
      }
      if (sheetChanges.length > 0) {
        const actorId = batch.cause.actorId ?? sheetChanges.find((change) => change.cause.actorId !== null)?.cause.actorId ?? null
        const reasonCodeIds = [...allReasonCodeIds]
        await attendanceSheetChangeHooks.run({
          tx,
          legalEntityId: batch.cause.legalEntityId,
          attendanceRecordIds: allRecordIds,
          sheetKeys: sheetChanges.map((change) => change.sheetKey),
          actorId,
          source: actorId || batch.cause.source === 'user' ? 'user' : 'job',
          reasonCodeId: reasonCodeIds.length === 1 ? reasonCodeIds[0] ?? null : null,
          reasonCodeIds,
          workflowEdit: sheetChanges.length === 1 ? sheetChanges[0]?.cause.workflowEdit ?? null : null,
          sheetChanges,
        })
      }
    }
    return result
  } finally {
    pendingByTx.delete(tx)
  }
}

/** Publish now when standalone, or join the current logical attendance write batch. */
export async function publishAttendanceSheetChange(event: AttendanceSheetChangeEvent): Promise<void> {
  const batch = pendingByTx.get(event.tx)
  if (batch) {
    batch.events.push(event)
    return
  }
  await attendanceSheetChangeHooks.run(event)
}
