import {
  attendanceRecordDetailSchema,
  type AdjustmentKind,
  type AttendanceRecordDetailResponse,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../../kernel/audit/index.js'
import { project, type ScopeContext } from '../../../kernel/iam/index.js'
import { appPool } from '../../../platform/db/pool.js'
import { scopedByLegalEntity } from './grid-support.js'

type RecordRow = {
  id: string
  version: number
  entry_date: string
  device_seconds: number
  payable_seconds: number
}

type AdjustmentRow = {
  id: string
  kind: AdjustmentKind
  from_seconds: number
  to_seconds: number
  reason_code_ar: string | null
  note: string | null
  actor_name_ar: string | null
  at: Date
}

/** A read of the stored ledger. PayableService.payable() is a writer (it can add grace,
 * update payable_seconds and audit the recompute), so it cannot serve GET history. */
export async function readAttendanceRecordDetail(
  recordId: string,
  ctx: ScopeContext,
): Promise<AttendanceRecordDetailResponse> {
  const recordQuery = scopedByLegalEntity({
    text: `SELECT ar.id, ar.version, ar.entry_date::text AS entry_date,
                  ar.device_seconds, ar.payable_seconds
             FROM attendance_record ar
            WHERE ar.id = $1`,
    values: [recordId],
  }, ctx, 'ar.legal_entity_id')
  const { rows: records } = await appPool().query<RecordRow>(recordQuery.text, recordQuery.values)
  const record = records[0]
  if (!record) throw new Error(`attendance_record ${recordId} does not exist`)

  // Append ORDER BY only AFTER scoped() has added its outer WHERE predicate. Its regex
  // must never see a WHERE in a subquery, LATERAL, or comment (CONVENTIONS §3).
  const historyQuery = scopedByLegalEntity({
    text: `SELECT aa.id, aa.kind, aa.from_seconds, aa.to_seconds,
                  rc.name_ar AS reason_code_ar, aa.note,
                  ua.display_name AS actor_name_ar, aa.at
             FROM attendance_adjustment aa
             JOIN attendance_record ar ON ar.id = aa.attendance_record_id
             LEFT JOIN reason_code rc ON rc.id = aa.reason_code_id
                                     AND rc.legal_entity_id = ar.legal_entity_id
             LEFT JOIN user_account ua ON ua.id = aa.actor_id
                                      AND ua.legal_entity_id = ar.legal_entity_id
            WHERE aa.attendance_record_id = $1`,
    values: [recordId],
  }, ctx, 'ar.legal_entity_id')
  const { rows } = await appPool().query<AdjustmentRow>(
    `${historyQuery.text} ORDER BY aa.at, aa.seq, aa.id`,
    historyQuery.values,
  )
  const adjustments = rows.map((row, index) => ({
    attendance_adjustment_id: row.id,
    ordinal: index + 1,
    kind: row.kind,
    from_seconds: { seconds: row.from_seconds },
    to_seconds: { seconds: row.to_seconds },
    ...project('attendance_adjustment', {
      reason_code_ar: row.reason_code_ar,
      note: row.note,
      actor_name_ar: row.actor_name_ar,
    }, ctx),
    at: row.at.toISOString(),
  }))

  const auditId = await createAuditWriter().write({
    actorId: ctx.principal.userAccountId,
    legalEntityId: ctx.principal.legalEntityId,
    actorRole: ctx.principal.roles[0] ?? null,
    realm: ctx.principal.realm,
    entityType: 'attendance_record',
    entityId: recordId,
    action: 'read',
    before: null,
    after: { adjustment_ids: rows.map((row) => row.id) },
    reason: null,
    reasonCodeId: null,
    ip: null,
    station: null,
    requestId: null,
  })

  return attendanceRecordDetailSchema.parse({
    record: {
      id: record.id,
      version: record.version,
      entry_date: record.entry_date,
      ...project('attendance_record', {
        device_seconds: { seconds: record.device_seconds },
        payable_seconds: { seconds: record.payable_seconds },
      }, ctx),
    },
    adjustments,
    trace_id: auditId,
  })
}
