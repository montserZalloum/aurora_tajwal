import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 department-period authorization requires the guarded DB and ports 3650/4823.')
}
const runDir = config.runDir
const outPath = path.join(runDir, 'data/stage3-a17-department-period.json')
const markerPath = path.join(runDir, 'data/stage3-a17-department-period-attempt.json')
if (existsSync(outPath) || existsSync(markerPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 A-17 one-shot guard refused: evidence or attempt marker already exists.')

const world = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(runDir, 'system/world.json'), 'utf8')) as {
  stage1aSetupReadback: {
    organization: { legalEntity: { id: string }; site: { id: string; name: string }; department: { id: string; name: string } }
    accounts: Array<{ id: string; login: string; roles: Array<{ code: string }>; scopes: Array<{ kind: string; ref: string }> }>
  }
}
const ot = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorizations: Array<{ alias: string; entry_date?: string; date?: string; hours: string }>
}
const organization = world.stage1aSetupReadback.organization
const auth = world.stage1aSetupReadback.accounts.find(account => account.login === 'QA-SHUT0405-PM')
const requester = world.stage1aSetupReadback.accounts.find(account => account.login === 'QA-SHUT0405-SUPERVISOR')
const reasonName = 'ساعات شت داون فوق 12'
const expectedHours = ot.overtime_authorizations.reduce((sum, row) => sum + Number(row.hours), 0)
if (ot.overtime_authorizations.length !== 31 || expectedHours !== 136.5 || !auth?.roles.some(role => role.code === 'project_manager')
  || !auth.scopes.some(scope => scope.kind === 'legal_entity' && scope.ref === organization.legalEntity.id)
  || !requester?.roles.some(role => role.code === 'site_supervisor')) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 stage 3 A-17 requires the REF 31-item total and the scoped PM/supervisor actors.')
}
const q = (value: string) => "'" + value.replaceAll("'", "''") + "'"
const sql = [
  "SELECT json_build_object('database',current_database(),",
  "'reason',(SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note)",
  "FROM reason_code WHERE domain='overtime_authorization' AND name_ar=" + q(reasonName) + " AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1),",
  "'requester',(SELECT json_build_object('id',id,'login',login,'status',status) FROM user_account WHERE login='QA-SHUT0405-SUPERVISOR' LIMIT 1),",
  "'authorizer',(SELECT json_build_object('id',id,'login',login,'status',status) FROM user_account WHERE login='QA-SHUT0405-PM' LIMIT 1),",
  "'existing',COALESCE((SELECT json_agg(json_build_object('id',id,'scopeKind',scope_kind,'scopeRef',scope_ref,",
  "'departmentId',department_id,'fromDate',from_date::text,'toDate',to_date::text,'hours',hours_ceiling::text,'status',status,",
  "'reasonCodeId',reason_code_id,'hasDocument',document_key IS NOT NULL,'requester',requested_by,'authorizer',authorised_by))",
  "FROM overtime_authorization WHERE scope_kind='department_period' AND scope_ref=" + q(organization.department.id) +
  " AND from_date=DATE '2026-04-13' AND to_date=DATE '2026-05-17'), '[]'::json))::text",
].join(' ')
const beforeRaw = readonlyQuery(sql, { name: 'stage3-shut0405-a17-department-period-preflight', config })
const before = JSON.parse(beforeRaw.result.trim()) as {
  database: string; reason: { id: string; domain: string; nameAr: string; requiresNote: boolean } | null
  requester: { id: string; login: string; status: string } | null; authorizer: { id: string; login: string; status: string } | null
  existing: Array<{ id: string; scopeKind: string; scopeRef: string; departmentId: string; fromDate: string; toDate: string; hours: string; status: string; reasonCodeId: string; hasDocument: boolean; requester: string; authorizer: string }>
}
if (before.database !== config.expectedDb || !before.reason || before.reason.domain !== 'overtime_authorization'
  || before.reason.nameAr !== reasonName || !before.reason.requiresNote || before.requester?.status !== 'active'
  || before.authorizer?.status !== 'active') {
  throw new HarnessError('DATABASE', 'SHUT0405 stage 3 A-17 reason or scoped users failed readback.')
}
if (before.existing.length) throw new HarnessError('DATABASE', 'SHUT0405 stage 3 A-17 department-period scope already exists; inspect before any second write.')

mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, JSON.stringify({ database: config.expectedDb, scopeKind: 'department_period', siteId: organization.site.id,
  departmentId: organization.department.id, fromDate: '2026-04-13', toDate: '2026-05-17', hoursCeiling: '136.5', state: 'attempting' }, null, 2) + '\n', { mode: 0o600 })

const attachmentPath = path.join(runDir, 'data/stage2-shut0405-overtime-authorization-qa.pdf')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PM' })
let result: Record<string, unknown> | null = null
let failure: string | null = null
try {
  const page = await loginAs(context, 'QA-SHUT0405-PM', config)
  result = await a17.createDepartmentPeriodAuthorization(page, {
    siteName: organization.site.name,
    departmentName: organization.department.name,
    fromDate: '2026-04-13',
    toDate: '2026-05-17',
    hoursCeiling: '136.5',
    reasonText: reasonName,
    requesterId: before.requester.id,
    note: 'CONVENTION OT-AUTH; department-period coverage for the exact 31 REF OT person-dates totaling 136.5 h; synthetic QA evidence.',
    attachmentPath,
  }, { config, evidence: 'shot', evidenceKey: 'stage3-a17-shut0405-department-period' }) as unknown as Record<string, unknown>
} catch (error) {
  failure = error instanceof Error ? error.message : String(error)
} finally {
  await closeContext(context)
  await browser.close()
}

const afterSql = [
  "SELECT json_build_object('database',current_database(),",
  "'rows',COALESCE((SELECT json_agg(json_build_object('id',oa.id,'scopeKind',oa.scope_kind,'scopeRef',oa.scope_ref,",
  "'departmentId',oa.department_id,'fromDate',oa.from_date::text,'toDate',oa.to_date::text,'hours',oa.hours_ceiling::text,'status',oa.status,",
  "'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,'requester',requester.login,'authorizer',authorizer.login))",
  "FROM overtime_authorization oa LEFT JOIN user_account requester ON requester.id=oa.requested_by",
  "LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by WHERE oa.scope_kind='department_period'",
  "AND oa.scope_ref=" + q(organization.department.id) + " AND oa.from_date=DATE '2026-04-13' AND oa.to_date=DATE '2026-05-17'), '[]'::json))::text",
].join(' ')
const afterRaw = readonlyQuery(afterSql, { name: 'stage3-shut0405-a17-department-period-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; rows: Array<Record<string, unknown>> }
const row = after.rows[0] as Record<string, any> | undefined
const valid = after.database === config.expectedDb && !failure && result?.status === 201 && result.scopeKind === 'department_period'
  && Number(result.hoursCeiling) === 136.5 && result.fromDate === '2026-04-13' && result.toDate === '2026-05-17'
  && after.rows.length === 1 && row?.status === 'authorised' && row?.scopeRef === organization.department.id
  && row?.departmentId === organization.department.id
  && Number(row?.hours) === 136.5 && row?.reasonCodeId === before.reason.id && row?.hasDocument === true
  && row?.requester === 'QA-SHUT0405-SUPERVISOR' && row?.authorizer === 'QA-SHUT0405-PM'
const report = { database: config.expectedDb, convention: 'CONVENTION OT-AUTH', scopeKind: 'department_period',
  actor: 'QA-SHUT0405-PM', requester: 'QA-SHUT0405-SUPERVISOR', reason: before.reason, site: organization.site,
  department: organization.department, fromDate: '2026-04-13', toDate: '2026-05-17', expectedPersonDates: ot.overtime_authorizations.length,
  expectedHours: '136.5', attachment: 'data/stage2-shut0405-overtime-authorization-qa.pdf', requestResponse: result,
  failure, readback: after.rows, valid, sqlEvidence: [beforeRaw.path, afterRaw.path] }
writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
process.stdout.write(JSON.stringify({ database: report.database, scopeKind: report.scopeKind, expectedHours: report.expectedHours,
  requestResponse: report.requestResponse, failure, valid }) + '\n')
if (!valid) throw new HarnessError('DATABASE', 'SHUT0405 stage 3 A-17 department-period result did not match the required readback.')
