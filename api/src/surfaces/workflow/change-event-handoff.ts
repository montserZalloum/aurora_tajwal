import { ulid } from 'ulid'
import type { Tx } from '../../platform/db/tx.js'
import { buildSheetFingerprint, type SheetSnapshotRow } from './sheet-fingerprint.js'

type SnapshotDbRow = {
  action_id: string
  fingerprint: string
  rows: SheetSnapshotRow[] | string
}

function parseRows(value: SheetSnapshotRow[] | string): SheetSnapshotRow[] {
  const parsed = typeof value === 'string' ? JSON.parse(value) as unknown : value
  if (!Array.isArray(parsed)) throw new Error('approval_sheet_snapshot.rows is not an array')
  return parsed as SheetSnapshotRow[]
}

function rowsDiff(before: readonly SheetSnapshotRow[], after: readonly SheetSnapshotRow[]) {
  const beforeById = new Map(before.map((row) => [row.attendance_record_id, row]))
  const afterById = new Map(after.map((row) => [row.attendance_record_id, row]))
  const ids = [...new Set([...beforeById.keys(), ...afterById.keys()])].sort()
  return ids.flatMap((id) => {
    const beforeRow = beforeById.get(id) ?? null
    const afterRow = afterById.get(id) ?? null
    if (beforeRow && afterRow && buildSheetFingerprint([beforeRow]) === buildSheetFingerprint([afterRow])) return []
    const display = afterRow ?? beforeRow
    return display ? [{
      attendance_record_id: id,
      person_id: display.person_id,
      person_name_ar: display.person_name_ar,
      before: beforeRow,
      after: afterRow,
    }] : []
  })
}

/**
 * Publish one aggregate return-snapshot → send-snapshot diff to the first receiving station.
 * Per-edit events remain audit evidence at the returned station; the next approver sees one
 * hand-off event regardless of which user or job made the corrections.
 */
export async function carryReturnedHolderEdits(
  tx: Tx,
  input: {
    legalEntityId: string
    instanceId: string
    cycle: number
    holderStationId: string
    previousSnapshotActionId: string
    sendSnapshotActionId: string
    nextStationId: string
  },
): Promise<void> {
  const { rows: nextStepRows } = await tx.query<{ entered_by_action_id: string }>(
    `SELECT entered_by_action_id FROM approval_instance_step
      WHERE instance_id = $1 AND station_id = $2 AND popped_at IS NULL
      ORDER BY ordinal DESC LIMIT 1`,
    [input.instanceId, input.nextStationId],
  )
  const nextSnapshotActionId = nextStepRows[0]?.entered_by_action_id
  if (!nextSnapshotActionId) return

  const { rows: snapshotRows } = await tx.query<SnapshotDbRow>(
    `SELECT action_id, fingerprint, rows FROM approval_sheet_snapshot
      WHERE instance_id = $1 AND action_id = ANY($2::text[])`,
    [input.instanceId, [input.previousSnapshotActionId, input.sendSnapshotActionId]],
  )
  const snapshots = new Map(snapshotRows.map((row) => [row.action_id, {
    fingerprint: row.fingerprint,
    rows: parseRows(row.rows),
  }]))
  const returnSnapshot = snapshots.get(input.previousSnapshotActionId)
  const sendSnapshot = snapshots.get(input.sendSnapshotActionId)
  if (!returnSnapshot || !sendSnapshot || returnSnapshot.fingerprint === sendSnapshot.fingerprint) return
  const changed = rowsDiff(returnSnapshot.rows, sendSnapshot.rows)
  if (changed.length === 0) return

  const { rows: existingRows } = await tx.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM approval_instance_event
        WHERE instance_id = $1 AND cycle = $2 AND event_type = 'returned_holder_edit'
          AND details->>'baseline_action_id' = $3
          AND details->>'return_snapshot_action_id' = $4
          AND details->>'send_snapshot_action_id' = $5
     ) AS exists`,
    [input.instanceId, input.cycle, nextSnapshotActionId,
      input.previousSnapshotActionId, input.sendSnapshotActionId],
  )
  if (existingRows[0]?.exists) return

  const { rows: provenanceRows } = await tx.query<{
    actor_id: string | null
    source: 'user' | 'job'
    reason_code_id: string | null
    details: Record<string, unknown>
  }>(
    `SELECT actor_id, source, reason_code_id, details
       FROM approval_instance_event
      WHERE instance_id = $1 AND cycle = $2 AND event_type = 'returned_holder_edit'
        AND details->>'baseline_action_id' = $3
        AND details->>'holder_station_id' = $4
      ORDER BY created_at DESC, id DESC LIMIT 1`,
    [input.instanceId, input.cycle, input.previousSnapshotActionId, input.holderStationId],
  )
  const provenance = provenanceRows[0]
  await tx.query(
    `INSERT INTO approval_instance_event
       (id, legal_entity_id, instance_id, cycle, event_type, actor_id, source, reason_code_id, details)
     VALUES ($1, $2, $3, $4, 'returned_holder_edit', $5, $6, $7, $8::jsonb)`,
    [
      ulid(), input.legalEntityId, input.instanceId, input.cycle,
      provenance?.actor_id ?? null, provenance?.source ?? 'job', provenance?.reason_code_id ?? null,
      JSON.stringify({
        holder_station_id: input.holderStationId,
        baseline_action_id: nextSnapshotActionId,
        previous_baseline_action_id: input.previousSnapshotActionId,
        return_snapshot_action_id: input.previousSnapshotActionId,
        send_snapshot_action_id: input.sendSnapshotActionId,
        before_fingerprint: returnSnapshot.fingerprint,
        after_fingerprint: sendSnapshot.fingerprint,
        reason_ar: 'عُدِّل بعد الإرجاع',
        acting_for_user_id: provenance?.details.acting_for_user_id ?? null,
        rows: changed,
      }),
    ],
  )
}
