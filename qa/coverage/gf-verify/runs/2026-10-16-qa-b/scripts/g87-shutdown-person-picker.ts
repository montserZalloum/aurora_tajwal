import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
const database = 'tajwal_qa_gfvb_shutdown'
if (config.expectedDb !== database || config.apiPort !== 3742 || config.appPort !== 4942) {
  throw new HarnessError('CONFIGURATION', 'G-87 requires the guarded Shutdown clone on lane B ports.')
}

const originalRun = path.join(config.worktree, 'qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const world = JSON.parse(readFileSync(path.join(originalRun, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; nameAr: string; masterJobNumber: string }>
  contractVersions: Array<{ alias: string; contract: { id: string; effective_from: string; effective_to: string | null; site_id: string; department_id: string } }>
  stage1aSetupReadback: { device: { siteName: string }; organization: { department: { name: string } } }
}
const person = world.people.find(row => row.alias === 'S009')
const historicalContract = world.contractVersions.find(row => row.alias === 'S009')?.contract
if (!person || !historicalContract || !historicalContract.effective_to || historicalContract.effective_to >= '2026-10-16') {
  throw new HarnessError('CONFIGURATION', 'The original Shutdown fixture does not identify S009 as a site contract ended before today.')
}

const siteName = world.stage1aSetupReadback.device.siteName
const departmentName = world.stage1aSetupReadback.organization.department.name
const date = '2026-04-27'
const hoursCeiling = '4.00'
const authorizerLogin = 'QA-GFVB-SHUTDOWN-DEPARTMENT-HEAD'
const requesterLogin = 'QA-GFVB-SHUTDOWN-SUPERVISOR'
const reasonName = 'ساعات شت داون فوق 12'
const attachmentPath = path.join(originalRun, 'data/stage2-shut0405-overtime-authorization-qa.pdf')
if (!existsSync(attachmentPath)) throw new HarnessError('CONFIGURATION', 'Shutdown synthetic A-17 attachment is missing.')

const read = (sql: string, name: string) => readonlyQuery(sql, { name: `g87-shutdown-${name}`, config }).result.trim()
const parse = <T>(raw: string): T => JSON.parse(raw || 'null') as T
const before = parse<Record<string, any>>(read(`SELECT json_build_object(
  'database',current_database(),
  'target',(SELECT json_build_object('personId',ec.person_id,'contractId',ec.id,'jobNumber',p.master_job_number,
    'siteId',ec.site_id,'departmentId',ec.department_id,'effectiveFrom',ec.effective_from::text,
    'effectiveTo',ec.effective_to::text,'overlapsWindow',ec.effective_from<=DATE '${date}'
      AND (ec.effective_to IS NULL OR ec.effective_to>=DATE '${date}'))
    FROM employment_contract ec JOIN person p ON p.id=ec.person_id
    WHERE ec.id='${historicalContract.id}'),
  'actors',(SELECT json_agg(json_build_object('id',ua.id,'login',ua.login,'status',ua.status,'roles',coalesce((
      SELECT json_agg(r.code ORDER BY r.code) FROM user_role ur JOIN role r ON r.id=ur.role_id
      WHERE ur.user_account_id=ua.id AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>CURRENT_DATE)
        AND ur.withdrawn_at IS NULL),'[]'::json),'scopes',coalesce((
      SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref) ORDER BY ds.scope_kind,ds.scope_ref)
      FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.valid_from<=CURRENT_DATE
        AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE) AND ds.withdrawn_at IS NULL),'[]'::json)) ORDER BY ua.login)
    FROM user_account ua WHERE ua.login IN ('${authorizerLogin}','${requesterLogin}') AND ua.status='active'),
  'reason',(SELECT json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'requiresNote',rc.requires_note)
    FROM reason_code rc WHERE rc.domain='overtime_authorization' AND rc.name_ar='${reasonName}' AND rc.retired_at IS NULL
    ORDER BY rc.created_at DESC LIMIT 1),
  'existing',(SELECT count(*)::int FROM overtime_authorization oa WHERE oa.scope_kind='person_day'
    AND oa.scope_ref='${person.personId}' AND oa.from_date=DATE '${date}')
)::text`, 'preflight'))

const authorizer = before.actors?.find((row: Record<string, any>) => row.login === authorizerLogin)
const requester = before.actors?.find((row: Record<string, any>) => row.login === requesterLogin)
const departmentOnlyAuthorizer = authorizer?.scopes?.some((row: Record<string, string>) => row.kind === 'department' && row.ref === historicalContract.department_id)
  && !authorizer.scopes.some((row: Record<string, string>) => ['legal_entity', 'client', 'site'].includes(row.kind))
if (before.database !== database || before.target?.personId !== person.personId
  || before.target?.siteId !== historicalContract.site_id || before.target?.departmentId !== historicalContract.department_id
  || before.target?.effectiveTo !== historicalContract.effective_to || before.target?.overlapsWindow !== true
  || before.existing !== 0 || before.actors?.length !== 2 || !before.reason
  || before.reason.domain !== 'overtime_authorization' || before.reason.nameAr !== reasonName
  || !authorizer?.roles?.includes('department_head') || !departmentOnlyAuthorizer
  || !requester?.roles?.includes('site_supervisor')
  || !requester.scopes?.some((row: Record<string, string>) => row.kind === 'department' && row.ref === historicalContract.department_id)) {
  throw new HarnessError('DATABASE', `G-87 preflight differed from the historical Shutdown fixture: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
let authorization: Record<string, unknown>
const context = await createContext(browser, { config, userId: authorizerLogin })
try {
  const page = await loginAs(context, authorizerLogin, config)
  const result = await a17.createPersonDayAuthorization(page, {
    siteName,
    departmentName,
    personAlias: person.alias,
    date,
    hoursCeiling,
    reasonText: reasonName,
    requesterId: String(requester.id),
    note: 'Synthetic Shutdown QA: S009 worked 16 h beyond the 12 h threshold on 2026-04-27; the site contract ended 2026-05-18.',
    attachmentPath,
  }, { config, evidence: 'full', evidenceKey: 'g87-shutdown-historic-person-picker' })
  if (result.status < 200 || result.status >= 300 || !result.id || result.scopeKind !== 'person_day'
    || result.fromDate !== date || result.toDate !== date || Number(result.hoursCeiling) !== 4
    || result.requestedBy !== requester.id || result.authorisedBy !== authorizer.id) {
    throw new ProductError('API_NON_2XX', `A-17 historic person-day authorization differed: ${JSON.stringify(result)}.`, { status: result.status })
  }
  authorization = result as unknown as Record<string, unknown>
} finally {
  await closeContext(context)
  await browser.close()
}

const after = parse<Record<string, any>>(read(`SELECT json_build_object('database',current_database(),'id',oa.id,
  'scopeKind',oa.scope_kind,'scopeRef',oa.scope_ref,'departmentId',oa.department_id,'fromDate',oa.from_date::text,
  'toDate',oa.to_date::text,'hoursCeiling',oa.hours_ceiling::text,'status',oa.status,'reasonId',oa.reason_code_id,
  'hasDocument',oa.document_key IS NOT NULL,'requester',requester.login,'authorizer',authorizer.login,
  'historicalContract',(SELECT json_build_object('id',ec.id,'effectiveFrom',ec.effective_from::text,
    'effectiveTo',ec.effective_to::text,'liveToday',ec.effective_to IS NULL OR ec.effective_to>=CURRENT_DATE)
    FROM employment_contract ec WHERE ec.id='${historicalContract.id}'))::text
  FROM overtime_authorization oa JOIN user_account requester ON requester.id=oa.requested_by
    JOIN user_account authorizer ON authorizer.id=oa.authorised_by WHERE oa.id='${String(authorization.id)}'`, 'authorization-readback'))
const valid = after.database === database && after.scopeKind === 'person_day' && after.scopeRef === person.personId
  && after.departmentId === historicalContract.department_id && after.fromDate === date && after.toDate === date
  && Number(after.hoursCeiling) === 4 && after.status === 'authorised' && after.reasonId === before.reason.id
  && after.hasDocument === true && after.requester === requesterLogin && after.authorizer === authorizerLogin
  && after.historicalContract?.effectiveTo === historicalContract.effective_to
  && after.historicalContract?.liveToday === false

const report = {
  database,
  gap: 'G-87',
  actor: authorizerLogin,
  requester: requesterLogin,
  authorizerRole: 'department_head / department-scoped',
  selectedAlias: person.alias,
  selectedDisplay: person.nameAr,
  historicalContract: { id: historicalContract.id, effectiveFrom: historicalContract.effective_from, effectiveTo: historicalContract.effective_to, siteName, departmentName },
  authorizationWindow: { from: date, to: date, hoursCeiling, expectedOvertimeHours: '4.00' },
  pickerWindowWasSetBeforePersonSelection: true,
  authorization,
  readback: after,
  valid,
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/g87-shutdown-person-picker.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`G-87 historic A-17 person picker ${JSON.stringify({ database, valid, alias: person.alias, effectiveTo: historicalContract.effective_to, date, authorization: after })}\n`)
if (!valid) throw new HarnessError('DATABASE', `G-87 final SQL read-back differed: ${JSON.stringify(after)}.`)
