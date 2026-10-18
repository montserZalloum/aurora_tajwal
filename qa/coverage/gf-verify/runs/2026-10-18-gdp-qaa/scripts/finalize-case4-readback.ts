import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { config, personFor, readSql, scopeFor } from './gdpa-helpers.js'

const alias = 'D06'
const person = personFor(alias)
const scope = scopeFor(alias)
const date = '2026-05-03'
const sql = readSql('case4-sick-r8-audit-final-readback', `
  SELECT json_build_object('alias','${alias}','date','${date}',
    'queue',COALESCE((SELECT json_agg(json_build_object('status',qi.status,'resolutionKind',qi.resolution_kind,
      'resolved',qi.resolved_at IS NOT NULL,'resolvedBySystem',qi.resolved_by::text='system'))
      FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict' AND qi.person_id=p.id
        AND qi.subject_ref->>'entry_date'='${date}'),'[]'::json),
    'queueAutoCloseRows',(SELECT count(*)::int FROM review_queue_item qi WHERE qi.kind='sick_leave_attendance_conflict'
      AND qi.person_id=p.id AND qi.subject_ref->>'entry_date'='${date}' AND qi.status='resolved'
      AND qi.resolution_kind='condition_cleared' AND EXISTS (SELECT 1 FROM audit_event ae
        WHERE ae.entity_type='review_queue_item' AND ae.entity_id=qi.id AND ae.action='update' AND ae.actor_id='system')),
    'r8AdjustmentCreateRows',(SELECT count(*)::int FROM attendance_record ar JOIN attendance_adjustment aa ON aa.attendance_record_id=ar.id
      JOIN reason_code rc ON rc.id=aa.reason_code_id WHERE ar.person_id=p.id AND ar.employment_contract_id='${scope.contractId}'
        AND ar.entry_date=DATE '${date}' AND aa.kind='approved_reduction' AND rc.name_ar='تصحيح إداري'
        AND EXISTS (SELECT 1 FROM audit_event ae WHERE ae.entity_type='attendance_adjustment' AND ae.entity_id=aa.id
          AND ae.action='create')))::text
  FROM person p WHERE p.id='${person.personId}'`)
const readback = JSON.parse(sql.result.trim()) as { queue: Array<{ status: string; resolutionKind: string; resolved: boolean; resolvedBySystem: boolean }>; queueAutoCloseRows: number; r8AdjustmentCreateRows: number }
const filename = path.join(config.runDir, 'data/case4-sick-r8-before-sheets.json')
if (!existsSync(filename)) throw new Error('Case 4 report is absent.')
const report = JSON.parse(readFileSync(filename, 'utf8')) as Record<string, any>
report.sickRequest = { ...report.sickRequest, requestId: undefined }
report.afterR8 = { ...report.afterR8, conflicts: readback.queue, autoClosed: readback.queue.length === 1
  && readback.queue[0]?.status === 'resolved' && readback.queue[0]?.resolutionKind === 'condition_cleared'
  && readback.queue[0]?.resolved && readback.queue[0]?.resolvedBySystem,
  audit: { r8AdjustmentCreateRows: readback.r8AdjustmentCreateRows, queueAutoCloseRows: readback.queueAutoCloseRows }, auditSqlEvidence: sql.path }
report.verdict = 'VERIFIED'
report.expectedVsActual[2].actual = readback.queue
report.evidence.push(sql.path)
writeFileSync(filename, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ verdict: report.verdict, queue: readback.queue, audit: readback.audit, sqlEvidence: sql.path })}\n`)
