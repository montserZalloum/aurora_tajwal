import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type PlannedRow = { alias: string; personId: string; contractId: string; date: string; hours: number; salaryRow: number }
type AuthRow = { id: string; personId: string; date: string; toDate: string; hours: string; status: string; reasonCodeId: string; hasDocument: boolean; requester: string | null; authorizer: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 A-17 authorization requires tajwal_qa_cem05_202605 and ports 3600/4773.')
}
const runDir = config.runDir
const planFile = path.join(runDir, 'data/stage2-cem05-overtime-plan.json')
const planReadback = JSON.parse(readFileSync(planFile, 'utf8')) as { plan: PlannedRow[]; expectedCount: number; expectedHours: number }
const plan = planReadback.plan
const byScope = new Map(plan.map(row => [`${row.personId}:${row.date}`, row]))
if (plan.length !== 530 || plan.reduce((sum, row) => sum + row.hours, 0) !== 4335 || planReadback.expectedCount !== 530 || planReadback.expectedHours !== 4335) {
  throw new HarnessError('CONFIGURATION', `A-17 plan must be 530 M01–M60 person-days / 4335h; received ${plan.length} / ${plan.reduce((sum, row) => sum + row.hours, 0)}.`)
}
const attachmentPath = path.join(runDir, 'data/stage2-cem05-overtime-authorization-qa.pdf')
if (!existsSync(attachmentPath)) throw new HarnessError('CONFIGURATION', 'Generate the labelled synthetic QA A-17 PDF first.')

const reasonName = 'تفويض العمل الإضافي وفق OT-AUTH — Cementra May 2026 coverage'
const esc = (value: string) => value.replaceAll("'", "''")
const existingReasonText = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${esc(reasonName)}' AND retired_at IS NULL
`, { name: 'stage2-cem05-a21-existing-ot-reason', config }).result.trim()
const existingReasons = JSON.parse(existingReasonText) as Array<Record<string, unknown>>
if (existingReasons.length > 1) throw new HarnessError('DATABASE', `Duplicate active CEM05 OT-AUTH reasons: ${JSON.stringify(existingReasons)}.`)

const browser = await launchBrowser(config)
const created: Array<Record<string, unknown>> = []
const skipped: Array<Record<string, unknown>> = []
let reason: Record<string, unknown> | null = null
try {
  if (!existingReasons.length) {
    const adminContext = await createContext(browser, { config, userId: 'U-152' })
    try {
      const admin = await loginAs(adminContext, 'U-152', config)
      const response = await a21.addReasonCode(admin, {
        domain: 'overtime_authorization', nameAr: reasonName,
        nameEn: 'Cementra May 2026 synthetic OT-AUTH', requiresNote: true,
      }, { config, evidence: 'shot', evidenceKey: 'stage2-a21-cem05-ot-reason' })
      if (response.status < 200 || response.status >= 300) throw new ProductError('API_NON_2XX', `A-21 OT reason returned HTTP ${response.status}.`, { status: response.status })
    } finally { await closeContext(adminContext) }
  }
  const reasonText = readonlyQuery(`
    SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)::text
    FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${esc(reasonName)}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1
  `, { name: 'stage2-cem05-a21-ot-reason-readback', config }).result.trim()
  if (!reasonText) throw new HarnessError('DATABASE', 'A-21 created no active CEM05 OT-AUTH reason code.')
  reason = JSON.parse(reasonText) as Record<string, unknown>
  if (reason.domain !== 'overtime_authorization' || reason.nameAr !== reasonName || reason.requiresNote !== true) {
    throw new HarnessError('DATABASE', `A-21 reason readback mismatch: ${JSON.stringify(reason)}.`)
  }
  const requesterText = readonlyQuery(`SELECT id FROM user_account WHERE login='U-121' AND status='active' LIMIT 1`, { name: 'stage2-cem05-a17-requester', config }).result.trim()
  const requesterId = requesterText.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
  if (!requesterId) throw new HarnessError('DATABASE', 'Active U-121 site-supervisor requester was not found.')

  const predicate = plan.map(row => `(scope_ref='${esc(row.personId)}' AND from_date=DATE '${row.date}' AND to_date=DATE '${row.date}')`).join(' OR ')
  const beforeText = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
      'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
      'requester',rq.login,'authorizer',az.login) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
    FROM overtime_authorization oa LEFT JOIN user_account rq ON rq.id=oa.requested_by LEFT JOIN user_account az ON az.id=oa.authorised_by
    WHERE oa.scope_kind='person_day' AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01' AND (${predicate})
  `, { name: 'stage2-cem05-a17-existing-person-days', config }).result.trim()
  const beforeRows = JSON.parse(beforeText) as AuthRow[]
  for (const row of beforeRows) {
    const expected = byScope.get(`${row.personId}:${row.date}`)
    if (!expected || Number(row.hours) !== expected.hours || row.status !== 'authorised' || row.reasonCodeId !== String(reason.id)
      || row.requester !== 'U-121' || row.authorizer !== 'U-112' || row.hasDocument !== true) {
      throw new HarnessError('DATABASE', `Existing A-17 row conflicts with exact CEM05 OT-AUTH convention: ${JSON.stringify(row)}.`)
    }
    skipped.push({ ...expected, ...row, reason: 'matching retry-safe A-17 authorization already present' })
  }

  const context = await createContext(browser, { config, userId: 'U-112' })
  try {
    const page = await loginAs(context, 'U-112', config)
    for (const [index, row] of plan.entries()) {
      if (skipped.some(existing => (existing as { personId?: string }).personId === row.personId && (existing as { date?: string }).date === row.date)) continue
      const action = await a17.createPersonDayAuthorization(page, {
        siteName: 'سمنترا — الراجحي', departmentName: 'الراجحي', personAlias: row.alias,
        date: row.date, hoursCeiling: row.hours.toFixed(2), reasonText: reasonName, requesterId,
        note: `CONVENTION OT-AUTH; ${row.alias} ${row.date}; ${row.hours}h; SALARY row ${row.salaryRow}; synthetic QA coverage input only.`,
        attachmentPath,
      }, index === 0 || index === plan.length - 1
        ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-a17-cem05-first-ot-auth' : 'stage2-a17-cem05-last-ot-auth' }
        : { config })
      if (action.status < 200 || action.status >= 300 || !action.id || action.scopeKind !== 'person_day'
        || Number(action.hoursCeiling) !== row.hours || action.fromDate !== row.date || action.toDate !== row.date) {
        throw new ProductError('API_NON_2XX', `A-17 failed for ${row.alias} ${row.date}: ${JSON.stringify(action)}.`, { status: action.status })
      }
      created.push({ ...row, ...action, requesterLogin: 'U-121', authorizerLogin: 'U-112' })
      if ((created.length + skipped.length) % 10 === 0 || created.length + skipped.length === plan.length) {
        const progress = { database: config.expectedDb, expectedCount: plan.length, expectedHours: 4335, createdCount: created.length, skippedMatchingCount: skipped.length, reason, created, skipped }
        mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
        writeFileSync(path.join(runDir, 'data/stage2-cem05-ot-auth-progress.json'), `${JSON.stringify(progress, null, 2)}\n`, { mode: 0o600 })
      }
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const finalText = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
    'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
    'requester',rq.login,'authorizer',az.login) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
  FROM overtime_authorization oa LEFT JOIN user_account rq ON rq.id=oa.requested_by LEFT JOIN user_account az ON az.id=oa.authorised_by
  WHERE oa.reason_code_id='${esc(String(reason.id))}' AND oa.scope_kind='person_day'
    AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'
`, { name: 'stage2-cem05-a17-ot-final-readback', config }).result.trim()
const authorizationReadback = JSON.parse(finalText) as AuthRow[]
const mismatches = authorizationReadback.filter(row => {
  const expected = byScope.get(`${row.personId}:${row.date}`)
  return !expected || Number(row.hours) !== expected.hours || row.status !== 'authorised' || row.requester !== 'U-121'
    || row.authorizer !== 'U-112' || row.hasDocument !== true || row.toDate !== row.date
})
if (created.length + skipped.length !== 530 || authorizationReadback.length !== 530 || mismatches.length
  || authorizationReadback.reduce((sum, row) => sum + Number(row.hours), 0) !== 4335) {
  throw new HarnessError('DATABASE', `CEM05 A-17 final readback mismatch: ${JSON.stringify({ created: created.length, skipped: skipped.length, rows: authorizationReadback.length, hours: authorizationReadback.reduce((sum, row) => sum + Number(row.hours), 0), mismatches: mismatches.slice(0, 8) })}.`)
}
const report = { database: config.expectedDb, period: '2026-05', convention: 'OT-AUTH exact workbook excess hours per person-day, M01–M60; M61 excluded by OR-01.',
  actors: { requester: 'U-121 site supervisor', authorizer: 'U-112 department head' }, reason, attachment: 'synthetic QA support document only',
  expectedCount: 530, expectedHours: 4335, createdCount: created.length, skippedMatchingCount: skipped.length, created, skipped, authorizationReadback }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cem05-ot-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: report.expectedCount, expectedHours: report.expectedHours, createdCount: report.createdCount, skippedMatchingCount: report.skippedMatchingCount, reason })}\n`)
