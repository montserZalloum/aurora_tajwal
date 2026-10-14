import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17, a21 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type ContractDay = { contract: string; salary_row: number; actual_hours: string | null; roster_hours: string | null }
type Employee = { alias: string; name: string; expected_classification_by_day: Array<{ date: string; contracts: ContractDay[] }> }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cemo05_202605' || config.apiPort !== 3610 || config.appPort !== 4783) {
  throw new HarnessError('CONFIGURATION', 'CEMO05 A-17 authorizations require the guarded working DB and API/app ports 3610/4783.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: Employee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { name: string }; department: { name: string } }
  persons: Array<{ id: string; alias: string; name: string }>
  contracts: Array<{ id: string; alias: string; contractKey: string; salaryRow: number; contractRole: string }>
}
const queueRead = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-cemo05-queue-read.json'), 'utf8')) as {
  database: string; items: Array<{ id: string; kind: string; period: string; alias: string | null; contractId: string | null; entryDate: string; evidence?: Record<string, unknown> }>
}
if (queueRead.database !== config.expectedDb) throw new HarnessError('CONFIGURATION', 'OT-AUTH requires the single post-import T-7 queue checkpoint.')
const personByAlias = new Map(world.persons.map(row => [row.alias, row]))
const contractByRow = new Map(world.contracts.map(row => [`${row.alias}:${row.salaryRow}`, row]))
const plan = expected.employees.flatMap(employee => employee.expected_classification_by_day.flatMap(day => day.contracts.flatMap(contractDay => {
  const actual = contractDay.actual_hours === null ? null : Number(contractDay.actual_hours)
  const roster = contractDay.roster_hours === null ? null : Number(contractDay.roster_hours)
  if (actual === null || roster === null || actual <= roster) return []
  const contract = contractByRow.get(`${employee.alias}:${contractDay.salary_row}`)
  const person = personByAlias.get(employee.alias)
  if (!contract || !person || contract.contractRole !== (contractDay.contract === 'P' ? 'primary' : 'second')) {
    throw new HarnessError('CONFIGURATION', `Expected contract excess does not resolve to the CEMO05 world: ${employee.alias}/${contractDay.salary_row}/${contractDay.contract}.`)
  }
  return [{ alias: employee.alias, personId: person.id, personName: person.name, contractId: contract.id, contractKey: contract.contractKey,
    salaryRow: contractDay.salary_row, contract: contractDay.contract, date: day.date, hours: (actual - roster).toFixed(2),
    sourceCell: `SALARY row ${contractDay.salary_row} ${day.date}` }]
})))
const totalHours = plan.reduce((sum, row) => sum + Number(row.hours), 0)
if (plan.length !== 51 || totalHours !== 402 || new Set(plan.map(row => `${row.personId}:${row.date}`)).size !== plan.length) {
  throw new HarnessError('CONFIGURATION', `CONVENTION OT-AUTH requires 51 distinct person-days / 402h of exact contract excess, got ${plan.length}/${totalHours}.`)
}
const queueItems = queueRead.items.filter(item => item.kind === 'unauthorised_overtime' && item.period === '2026-05')
const byKey = new Map(queueItems.map(item => [`${item.alias}:${item.contractId}:${item.entryDate}`, item]))
const unmatched = plan.filter(row => !byKey.has(`${row.alias}:${row.contractId}:${row.date}`))
const wrongSeconds = plan.map(row => ({ row, item: byKey.get(`${row.alias}:${row.contractId}:${row.date}`) }))
  .filter(({ row, item }) => !item || Number(item.evidence?.unauthorised_seconds ?? item.evidence?.unauthorized_seconds) !== Number(row.hours) * 3600)
if (queueItems.length !== 51 || unmatched.length || wrongSeconds.length) {
  throw new HarnessError('CONFIGURATION', `Exact OT-AUTH plan does not match the single T-7 readback: ${JSON.stringify({ queueCount: queueItems.length, unmatched: unmatched.slice(0, 5), wrongSeconds: wrongSeconds.slice(0, 5) })}.`)
}
const attachmentPath = path.join(runDir, 'data/stage2-cemo05-overtime-authorization-qa.pdf')
if (!await import('node:fs').then(({ existsSync }) => existsSync(attachmentPath))) {
  throw new HarnessError('CONFIGURATION', 'Create the labelled synthetic OT-AUTH attachment before the A-17 authorizations.')
}
const reasonName = 'تفويض OT-AUTH — Cementra Other May 2026 QA'
const reasonSql = reasonName.replaceAll("'", "''")
const existingRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)),'[]'::json)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonSql}' AND retired_at IS NULL
`, { name: 'stage2-cemo05-a21-existing-ot-auth-reason', config }).result.trim()
const existing = JSON.parse(existingRaw) as Array<Record<string, unknown>>
if (existing.length > 1) throw new HarnessError('DATABASE', `Duplicate active OT-AUTH reason rows: ${JSON.stringify(existing)}.`)
const browser = await launchBrowser(config)
let reason: Record<string, unknown>
const created: Array<Record<string, unknown>> = []
try {
  if (!existing.length) {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const page = await loginAs(admin, 'U-152', config)
      const result = await a21.addReasonCode(page, { domain: 'overtime_authorization', nameAr: reasonName,
        nameEn: 'Cementra Other May 2026 synthetic OT-AUTH', requiresNote: true }, { config, evidence: 'shot', evidenceKey: 'stage2-a21-cemo05-ot-auth-reason' })
      if (result.status < 200 || result.status >= 300) throw new ProductError('API_NON_2XX', `A-21 reason creation returned HTTP ${result.status}.`, { status: result.status })
    } finally { await closeContext(admin) }
  }
  const reasonRaw = readonlyQuery(`
    SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'requiresNote',requires_note,'requiresApproval',requires_approval)::text
    FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonSql}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1
  `, { name: 'stage2-cemo05-a21-ot-auth-reason-readback', config }).result.trim()
  if (!reasonRaw) throw new HarnessError('DATABASE', 'A-21 OT-AUTH reason has no active readback.')
  reason = JSON.parse(reasonRaw) as Record<string, unknown>
  if (reason.domain !== 'overtime_authorization' || reason.nameAr !== reasonName || reason.requiresNote !== true) {
    throw new HarnessError('DATABASE', `OT-AUTH reason readback differs: ${JSON.stringify(reason)}.`)
  }
const requesterLogin = 'QA-CEMO05-SUPERVISOR'
const authorizerLogin = 'QA-CEMO05-DEPARTMENT-HEAD'
const skipped: Array<Record<string, unknown>> = []
const requesterResult = readonlyQuery(`SELECT id FROM user_account WHERE login='${requesterLogin}' AND status='active' LIMIT 1`,
    { name: 'stage2-cemo05-a17-requester', config }).result.trim()
  const requesterId = requesterResult.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
  if (!requesterId) throw new HarnessError('DATABASE', `Scoped OT requester ${requesterLogin} is not active.`)
  const context = await createContext(browser, { config, userId: authorizerLogin })
  try {
    const page = await loginAs(context, authorizerLogin, config)
    for (const [index, row] of plan.entries()) {
      const priorRaw = readonlyQuery(`
        SELECT json_build_object('id',oa.id,'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id)
        FROM overtime_authorization oa WHERE oa.scope_kind='person_day' AND oa.scope_ref='${row.personId}'
          AND oa.from_date=DATE '${row.date}' AND oa.to_date=DATE '${row.date}'
        ORDER BY oa.created_at DESC LIMIT 1
      `, { name: `stage2-cemo05-a17-existing-${row.alias}-${row.date}`, config }).result.trim()
      if (priorRaw) {
        const prior = JSON.parse(priorRaw) as Record<string, unknown>
        if (Number(prior.hours) !== Number(row.hours) || prior.status !== 'authorised' || prior.reasonCodeId !== reason.id) {
          throw new HarnessError('DATABASE', `Existing A-17 row conflicts with OT-AUTH for ${row.alias}/${row.date}: ${JSON.stringify(prior)}.`)
        }
        skipped.push({ ...row, ...prior, reason: 'matching retry-safe authorization already present' })
        continue
      }
      const result = await a17.createPersonDayAuthorization(page, {
        siteName: world.scope.site.name, departmentName: world.scope.department.name, personAlias: row.personName,
        date: row.date, hoursCeiling: row.hours, reasonText: reasonName, requesterId,
        note: `CONVENTION OT-AUTH; ${row.alias} ${row.contract} ${row.date}; ${row.hours}h excess for SALARY row ${row.salaryRow}; synthetic QA fixture only.`,
        attachmentPath,
      }, index === 0 ? { config, evidence: 'shot', evidenceKey: 'stage2-a17-cemo05-first-ot-authorization' } : { config })
      if (result.status < 200 || result.status >= 300 || !result.id || result.scopeKind !== 'person_day'
        || Number(result.hoursCeiling) !== Number(row.hours) || result.fromDate !== row.date || result.toDate !== row.date) {
        throw new ProductError('API_NON_2XX', `A-17 exact OT-AUTH failed for ${row.alias}/${row.contract}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
      }
      created.push({ ...row, ...result, requesterLogin, authorizerLogin })
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const reasonId = String(reason.id).replaceAll("'", "''")
const authRowsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
    'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
    'requester',requester.login,'authorizer',authorizer.login) ORDER BY oa.from_date,oa.scope_ref),'[]'::json)::text
  FROM overtime_authorization oa LEFT JOIN user_account requester ON requester.id=oa.requested_by
    LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
  WHERE oa.reason_code_id='${reasonId}' AND oa.scope_kind='person_day'
    AND oa.from_date>=DATE '2026-05-01' AND oa.from_date<DATE '2026-06-01'
`, { name: 'stage2-cemo05-a17-final-ot-auth-readback', config }).result.trim()
const authorizations = JSON.parse(authRowsRaw) as Array<Record<string, any>>
const totalAuthorized = authorizations.reduce((sum, row) => sum + Number(row.hours), 0)
const valid = created.length + skipped.length === 51 && authorizations.length === 51 && totalAuthorized === 402
  && authorizations.every(row => row.status === 'authorised' && row.requester === 'QA-CEMO05-SUPERVISOR'
    && row.authorizer === 'QA-CEMO05-DEPARTMENT-HEAD' && row.hasDocument)
const report = { database: config.expectedDb, period: '2026-05', convention: 'OT-AUTH: one person-day authorization per exact workbook-derived contract-day excess; 402h total.',
  actor: 'QA-CEMO05-SUPERVISOR requester; QA-CEMO05-DEPARTMENT-HEAD authorizer; both scoped owning roles.',
  administrativeReasonActor: 'U-152 / A-21 reason-code administrator', reason, attachment: 'data/stage2-cemo05-overtime-authorization-qa.pdf',
  expectedCount: plan.length, expectedHours: totalHours, createdCount: created.length, skippedMatchingCount: skipped.length,
  plans: plan, created, skipped, authorizations, totalAuthorized, valid,
  sqlEvidence: [authRowsRaw.path] }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-cemo05-overtime-authorizations.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: plan.length, createdCount: created.length, skippedMatchingCount: skipped.length, expectedHours: totalHours,
  authorizationCount: authorizations.length, totalAuthorized, valid, sqlEvidence: authRowsRaw.path })}\n`)
if (!valid) throw new HarnessError('DATABASE', `A-17 authorization readback does not equal 51 rows / 402h: ${JSON.stringify({ count: authorizations.length, totalAuthorized })}.`)
