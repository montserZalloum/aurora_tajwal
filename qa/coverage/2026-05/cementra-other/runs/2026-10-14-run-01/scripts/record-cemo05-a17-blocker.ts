import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

type ContractDay = { contract: string; salary_row: number; actual_hours: string | null; roster_hours: string | null }
type Employee = { alias: string; expected_classification_by_day: Array<{ date: string; contracts: ContractDay[] }> }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo05_202605' || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 A-17 blocker readback requires the guarded working DB and ports 3610/4783.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: Employee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; name: string }; department: { id: string; name: string }; legalEntityId: string }
  persons: Array<{ id: string; alias: string; name: string }>
  contracts: Array<{ id: string; alias: string; contractKey: string; salaryRow: number; contractRole: string }>
}
const personByAlias = new Map(world.persons.map(row => [row.alias, row]))
const contractByRow = new Map(world.contracts.map(row => [`${row.alias}:${row.salaryRow}`, row]))
const plan = expected.employees.flatMap(employee => employee.expected_classification_by_day.flatMap(day => day.contracts.flatMap(contractDay => {
  const actual = contractDay.actual_hours === null ? null : Number(contractDay.actual_hours)
  const roster = contractDay.roster_hours === null ? null : Number(contractDay.roster_hours)
  if (actual === null || roster === null || actual <= roster) return []
  const contract = contractByRow.get(`${employee.alias}:${contractDay.salary_row}`)
  const person = personByAlias.get(employee.alias)
  if (!contract || !person) throw new HarnessError('CONFIGURATION', `OT-AUTH plan row is absent from the CEMO05 world: ${employee.alias}/${contractDay.salary_row}.`)
  return [{ alias: employee.alias, personId: person.id, contractId: contract.id, contractKey: contract.contractKey,
    contractRole: contract.contractRole, salaryRow: contractDay.salary_row, date: day.date,
    hours: (actual - roster).toFixed(2), sourceCell: `SALARY row ${contractDay.salary_row} ${day.date}` }]
})))
const expectedHours = plan.reduce((sum, row) => sum + Number(row.hours), 0)
if (plan.length !== 51 || expectedHours !== 402) throw new HarnessError('CONFIGURATION', `Expected OT-AUTH plan differs: ${plan.length} rows / ${expectedHours}h.`)
const q = (value: string) => value.replaceAll("'", "''")
const siteId = q(world.scope.site.id)
const legalEntityId = q(world.scope.legalEntityId)
const reasonName = q('تفويض OT-AUTH — Cementra Other May 2026 QA')
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'siteOpenOtQueueCount',(SELECT count(*)::int FROM review_queue_item
      WHERE site_id='${siteId}' AND period=to_char(DATE '2026-05-01','YYYY-MM') AND kind='unauthorised_overtime' AND status='open'),
    'otReasonCodeCount',(SELECT count(*)::int FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonName}' AND retired_at IS NULL),
    'otAuthorizationCount',(SELECT count(*)::int FROM overtime_authorization oa JOIN reason_code rc ON rc.id=oa.reason_code_id
      WHERE rc.domain='overtime_authorization' AND rc.name_ar='${reasonName}' AND oa.scope_kind='person_day'
        AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'),
    'qaDepartmentHead',(SELECT json_build_object('login',ua.login,'realm',ua.realm,'status',ua.status,'legalEntityId',ua.legal_entity_id,
      'scopes',COALESCE((SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref) ORDER BY ds.scope_kind)
        FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE
          AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE)),'[]'::json)) FROM user_account ua
      WHERE ua.login='QA-CEMO05-DEPARTMENT-HEAD' AND ua.legal_entity_id='${legalEntityId}'),
    'qaSupervisor',(SELECT json_build_object('login',ua.login,'realm',ua.realm,'status',ua.status,'legalEntityId',ua.legal_entity_id,
      'scopes',COALESCE((SELECT json_agg(json_build_object('kind',ds.scope_kind,'ref',ds.scope_ref) ORDER BY ds.scope_kind)
        FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE
          AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE)),'[]'::json)) FROM user_account ua
      WHERE ua.login='QA-CEMO05-SUPERVISOR' AND ua.legal_entity_id='${legalEntityId}')
  )::text
`, { name: 'stage2-cemo05-a17-requester-scope-blocker-readback', config })
const readback = JSON.parse(raw.result.trim()) as {
  database: string; siteOpenOtQueueCount: number; otReasonCodeCount: number; otAuthorizationCount: number
  qaDepartmentHead: { login: string; realm: string; legalEntityId: string; scopes: Array<{ kind: string; ref: string }> }
  qaSupervisor: { login: string; realm: string; legalEntityId: string; scopes: Array<{ kind: string; ref: string }> }
}
const headHasEntityScope = readback.qaDepartmentHead?.scopes.some(scope => scope.kind === 'legal_entity' && scope.ref === legalEntityId) ?? false
const supervisorHasEntityScope = readback.qaSupervisor?.scopes.some(scope => scope.kind === 'legal_entity' && scope.ref === legalEntityId) ?? false
if (readback.database !== config.expectedDb || readback.siteOpenOtQueueCount !== 51 || readback.otReasonCodeCount !== 1
  || readback.otAuthorizationCount !== 0 || headHasEntityScope || !supervisorHasEntityScope) {
  throw new HarnessError('DATABASE', `A-17 blocker readback did not match the observed scoped-role state: ${JSON.stringify(readback)}.`)
}
const blocker = {
  code: 'G-75-A17-REQUESTER-OPTIONS', classification: 'product candidate / role-scope interoperability', proposedGap: 'G-75',
  actor: 'QA-CEMO05-DEPARTMENT-HEAD (department_head; G-29 department-only composite scope)',
  requester: 'QA-CEMO05-SUPERVISOR (active staff; legal_entity plus department scopes)',
  attempt: 'A-17 createPersonDayAuthorization reached the requester select and timed out because the requester id was absent from the option list. The failure occurs before submit, so no POST and no overtime_authorization row were created.',
  verifiedCause: 'A-17 requester-options calls scopedStaffRequesterAccountQuery on ua.legal_entity_id; scoped() fails closed when the actor has no legal_entity data_scope. The G-29 department_head composite is intentionally department-only; the active QA supervisor is a staff requester in the same legal entity but is not visible in that query.',
  existingGapCheck: 'No A-17 requester-scope gap is listed in qa/coverage/GAPS.md; propose G-75 for owner review. No manual A-13 scope grant was made.',
}
const report = {
  database: config.expectedDb, period: '2026-05', convention: 'OT-AUTH exact workbook-derived contract-day excess; one person-day authorization for each positive contract-day excess.',
  expectedCount: plan.length, expectedHours, createdCount: 0, skippedMatchingCount: 0, authorizations: [], valid: false,
  plans: plan, blocker, readback, sqlEvidence: raw.path,
  actionAttempt: { actor: blocker.actor, requester: blocker.requester, result: 'BLOCKED before POST', classification: 'G-75 candidate' },
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cemo05-overtime-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: plan.length, expectedHours, createdCount: 0,
  openOtQueueCount: readback.siteOpenOtQueueCount, headHasEntityScope, supervisorHasEntityScope, blocker: blocker.code, sqlEvidence: raw.path })}\n`)
