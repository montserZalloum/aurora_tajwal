import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) throw new HarnessError('CEM05 A-17 readback requires guarded main DB and 3600/4773.')
const planDoc = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cem05-overtime-plan.json'), 'utf8')) as { plan: Array<{ alias: string; personId: string; contractId: string; date: string; hours: number; salaryRow: number }>; expectedCount: number; expectedHours: number }
if (planDoc.plan.length !== 530 || planDoc.expectedHours !== 4335) throw new HarnessError('CONFIGURATION', 'CEM05 OT authorization readback expected the accepted 530-row / 4335-hour plan.')
const planByScope = new Map(planDoc.plan.map(row => [`${row.personId}:${row.date}`, row]))
const reasonName = "تفويض العمل الإضافي وفق OT-AUTH — Cementra May 2026 coverage"
const esc = (value: string) => value.replaceAll("'", "''")
const reasonText = readonlyQuery(`SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${esc(reasonName)}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`,
{ name: 'stage2-cem05-a17-reason-readback-recovery', config }).result.trim()
if (!reasonText) throw new HarnessError('DATABASE', 'CEM05 OT-AUTH reason was not active for readback.')
const reason = JSON.parse(reasonText) as { id: string; domain: string; nameAr: string; requiresNote: boolean }
const raw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
    'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
    'requester',rq.login,'authorizer',az.login) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
  FROM overtime_authorization oa LEFT JOIN user_account rq ON rq.id=oa.requested_by LEFT JOIN user_account az ON az.id=oa.authorised_by
  WHERE oa.reason_code_id='${esc(reason.id)}' AND oa.scope_kind='person_day' AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'
`, { name: 'stage2-cem05-a17-final-readback-recovery', config })
const rows = JSON.parse(raw.result.trim()) as Array<{ id: string; personId: string; date: string; toDate: string; hours: string; status: string; reasonCodeId: string; hasDocument: boolean; requester: string | null; authorizer: string | null }>
const actualScopes = new Set(rows.map(row => `${row.personId}:${row.date}`))
const missing = planDoc.plan.filter(row => !actualScopes.has(`${row.personId}:${row.date}`))
const mismatches = rows.flatMap(row => {
  const expected = planByScope.get(`${row.personId}:${row.date}`)
  return !expected || Number(row.hours) !== expected.hours || row.toDate !== row.date || row.status !== 'authorised'
    || row.reasonCodeId !== reason.id || row.requester !== 'U-121' || row.authorizer !== 'U-112' || !row.hasDocument
    ? [{ alias: expected?.alias ?? null, expected: expected ?? null, actual: row }] : []
})
const authorizedHours = rows.reduce((sum, row) => sum + Number(row.hours), 0)
if (reason.domain !== 'overtime_authorization' || reason.nameAr !== reasonName || reason.requiresNote !== true
  || rows.length !== 530 || missing.length || mismatches.length || authorizedHours !== 4335) {
  throw new HarnessError('DATABASE', `Read-only CEM05 A-17 reconciliation failed: ${JSON.stringify({ rows: rows.length, missing: missing.slice(0, 5), mismatches: mismatches.slice(0, 5), authorizedHours })}.`)
}
const authorizationReadback = rows.map(row => ({ ...row, ...planByScope.get(`${row.personId}:${row.date}`) }))
const report = { database: config.expectedDb, period: '2026-05', convention: 'OT-AUTH exact workbook positive overtime per person-day; M61 excluded by OR-01.',
  actors: { requester: 'U-121 site supervisor', authorizer: 'U-112 department head' }, reason,
  attachment: 'Synthetic QA support PDF; not client evidence.', expectedCount: 530, expectedHours: 4335, createdCount: 530,
  skippedMatchingCount: 0, authorizationReadback, verification: { missing: missing.length, mismatches: mismatches.length, authorizedHours },
  sourceQueuePlan: { queueRows: planDoc.queueRows, queueMatchedRows: planDoc.queueMatchedRows, queueMatchedHours: planDoc.queueMatchedHours,
    workbookExcessDaysNotInUnauthorizedQueue: planDoc.workbookExcessDaysNotInUnauthorizedQueue }, sqlEvidence: [raw.path] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-ot-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, reason, expectedCount: report.expectedCount, createdCount: report.createdCount, authorizedHours, verification: report.verification, sqlEvidence: raw.path })}\n`)
