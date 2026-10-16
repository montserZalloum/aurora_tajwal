import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_cemo05' || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-75 A-17 requires the guarded CEMO05 clone on lane B ports.')
}
const sourceRun = path.resolve(config.runDir, '../../../2026-05/cementra-other/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceRun, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { id: string; name: string } }
  persons: Array<{ id: string; alias: string; name: string; jobNumber: string }>
}
const person = world.persons.find(row => row.alias === 'O02')
if (!person) throw new HarnessError('CONFIGURATION', 'G-75 workbook person O02 is absent from the synthetic May fixture.')
const siteName = world.scope.site.name
const departmentName = world.scope.department.name
const date = '2026-05-23'
const hoursCeiling = '2.00'
const authorizerLogin = 'QA-GFVB-CEMO05-DEPARTMENT-HEAD'
const requesterLogin = 'QA-GFVB-CEMO05-SUPERVISOR'
const reasonName = 'تفويض G-75 QA — Cementra Other May 2026'
const reasonEn = 'Cementra Other May 2026 synthetic G-75'
const attachmentPath = path.join(config.runDir, 'data/g75-a17-qa-attachment.pdf')
if (!existsSync(attachmentPath)) throw new HarnessError('CONFIGURATION', 'G-75 supporting document fixture is missing.')
const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g75-a17-${name}`, config }).result.trim()
const json = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const before = json<Record<string, any>>(read(`SELECT json_build_object(
  'database',current_database(),
  'target',(SELECT json_build_object('personId',ec.person_id,'contractId',ec.id,'jobNumber',p.master_job_number,
    'siteId',ec.site_id,'departmentId',ec.department_id,'code',ec.device_work_code,'effectiveFrom',ec.effective_from::text,
    'effectiveTo',ec.effective_to::text) FROM employment_contract ec JOIN person p ON p.id=ec.person_id
    WHERE p.id='${person.id}' AND ec.device_work_code='CEMO-S' AND ec.effective_from<=DATE '${date}'
      AND (ec.effective_to IS NULL OR ec.effective_to>DATE '${date}') ORDER BY ec.effective_from DESC LIMIT 1),
  'actors',(SELECT json_agg(json_build_object('id',ua.id,'login',ua.login,'roles',coalesce((SELECT json_agg(r.code ORDER BY r.code)
    FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=ua.id AND ur.valid_from<=CURRENT_DATE
      AND (ur.valid_to IS NULL OR ur.valid_to>CURRENT_DATE) AND ur.withdrawn_at IS NULL),'[]'::json),
    'scopes',coalesce((SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref)
      ORDER BY ds.scope_kind,ds.scope_ref) FROM data_scope ds WHERE ds.user_account_id=ua.id
      AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE) AND ds.withdrawn_at IS NULL),'[]'::json))
    ORDER BY ua.login) FROM user_account ua WHERE ua.login IN ('${authorizerLogin}','${requesterLogin}') AND ua.status='active'),
  'existing',(SELECT count(*)::int FROM overtime_authorization oa WHERE oa.scope_kind='person_day'
    AND oa.scope_ref='${person.id}' AND oa.from_date=DATE '${date}' AND oa.status='authorised')
)::text`, 'setup'))
if (before.database !== config.expectedDb || before.target?.code !== 'CEMO-S' || before.target?.departmentId !== world.scope.department.id
  || before.existing !== 0 || before.actors?.length !== 2) {
  throw new HarnessError('DATABASE', `G-75 A-17 preflight differed from the selected synthetic person-day: ${JSON.stringify(before)}.`)
}
const authActor = before.actors.find((row: Record<string, any>) => row.login === authorizerLogin)
const requestActor = before.actors.find((row: Record<string, any>) => row.login === requesterLogin)
if (!authActor?.roles?.includes('department_head') || !authActor.scopes?.some((row: Record<string, string>) => row.kind === 'department' && row.ref === before.target.departmentId)
  || authActor.scopes.some((row: Record<string, string>) => row.kind === 'legal_entity' || row.kind === 'client' || row.kind === 'site')
  || !requestActor?.roles?.includes('site_supervisor') || !requestActor.scopes?.some((row: Record<string, string>) => row.kind === 'department' && row.ref === before.target.departmentId)) {
  throw new HarnessError('CONFIGURATION', `G-75 actors are not a department-only head and a department-scoped requester: ${JSON.stringify(before.actors)}.`)
}

const existingReason = json<Array<Record<string, unknown>>>(read(`SELECT coalesce(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,
  'nameEn',name_en,'requiresNote',requires_note,'requiresApproval',requires_approval)),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonName}' AND retired_at IS NULL`, 'reason-existing'))
if (existingReason.length > 1) throw new HarnessError('DATABASE', 'G-75 QA reason has duplicate active rows.')
const browser = await launchBrowser(config)
let reason: Record<string, unknown>
let authorization: Record<string, unknown>
try {
  if (!existingReason.length) {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const created = await a21.addReasonCode(adminPage, { domain: 'overtime_authorization', nameAr: reasonName,
        nameEn: reasonEn, requiresNote: true }, { config, evidence: 'shot', evidenceKey: 'g75-a21-ot-reason' })
      if (created.status < 200 || created.status >= 300) {
        throw new ProductError('API_NON_2XX', `A-21 reason creation returned HTTP ${created.status}.`, { status: created.status })
      }
    } finally { await closeContext(admin) }
  }
  const reasonRow = json<Record<string, unknown>>(read(`SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,
    'nameEn',name_en,'requiresNote',requires_note,'requiresApproval',requires_approval)::text FROM reason_code
    WHERE domain='overtime_authorization' AND name_ar='${reasonName}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`, 'reason-readback'))
  if (reasonRow.domain !== 'overtime_authorization' || reasonRow.nameAr !== reasonName || reasonRow.requiresNote !== true) {
    throw new HarnessError('DATABASE', `G-75 A-21 reason readback differs: ${JSON.stringify(reasonRow)}.`)
  }
  reason = reasonRow

  const context = await createContext(browser, { config, userId: authorizerLogin })
  try {
    const page = await loginAs(context, authorizerLogin, config)
    const response = await a17.createPersonDayAuthorization(page, {
      siteName, departmentName, personAlias: person.name, date, hoursCeiling, reasonText: reasonName,
      requesterId: String(requestActor.id),
      note: 'G-75 synthetic QA: O02 May 23 has 18 workbook hours; 16 are basic (8h P + 8h S), and the 2h excess is authorized here.',
      attachmentPath,
    }, { config, evidence: 'full', evidenceKey: 'g75-a17-department-head-authorization' })
    if (response.status < 200 || response.status >= 300 || !response.id || response.scopeKind !== 'person_day'
      || Number(response.hoursCeiling) !== 2 || response.fromDate !== date || response.toDate !== date) {
      throw new ProductError('API_NON_2XX', `A-17 department-head authorization differed: ${JSON.stringify(response)}.`, { status: response.status })
    }
    authorization = response as unknown as Record<string, unknown>
  } finally { await closeContext(context) }
} finally { await browser.close() }

const after = json<Record<string, any>>(read(`SELECT json_build_object('database',current_database(),'id',oa.id,
  'scopeKind',oa.scope_kind,'scopeRef',oa.scope_ref,'departmentId',oa.department_id,'fromDate',oa.from_date::text,
  'toDate',oa.to_date::text,'hoursCeiling',oa.hours_ceiling::text,'consumedSeconds',oa.consumed_seconds,'status',oa.status,
  'reasonId',oa.reason_code_id,'reasonName',(SELECT name_ar FROM reason_code WHERE id=oa.reason_code_id),
  'hasDocument',oa.document_key IS NOT NULL,'requester',requester.login,'authorizer',authorizer.login,
  'departmentScope', (SELECT json_build_object('departmentId',d.id,'name',d.name_ar,'siteId',d.site_id)
    FROM department d WHERE d.id=oa.department_id))::text
  FROM overtime_authorization oa JOIN user_account requester ON requester.id=oa.requested_by
    JOIN user_account authorizer ON authorizer.id=oa.authorised_by WHERE oa.id='${String(authorization.id)}'`, 'authorization-readback'))
const valid = after.database === config.expectedDb && after.scopeKind === 'person_day' && after.scopeRef === person.id
  && after.departmentId === before.target.departmentId && after.fromDate === date && after.toDate === date
  && Number(after.hoursCeiling) === 2 && after.status === 'authorised' && after.reasonId === reason.id
  && after.hasDocument === true && after.requester === requesterLogin && after.authorizer === authorizerLogin
const report = { database: config.expectedDb, gap: 'G-75', actor: authorizerLogin, requester: requesterLogin,
  roleScopePreflight: before.actors, personAlias: person.alias, jobNumber: person.jobNumber, selectedContractCode: 'CEMO-S',
  selectedDay: date, workbookOracle: { totalHours: '18', basicHours: '16', expectedOvertime: '2', basis: 'SALARY row 30' },
  reason, authorization, readback: after, valid,
  notes: 'A-17 was submitted by a department_head account with only this department data scope; requester was the separately scoped site_supervisor. No contract code was amended.' }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g75-a17-department-head.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-75 A-17 ${JSON.stringify({ database: config.expectedDb, valid, authorization: after })}\n`)
if (!valid) throw new HarnessError('DATABASE', `G-75 A-17 database readback differs from the person-day oracle: ${JSON.stringify(after)}.`)
