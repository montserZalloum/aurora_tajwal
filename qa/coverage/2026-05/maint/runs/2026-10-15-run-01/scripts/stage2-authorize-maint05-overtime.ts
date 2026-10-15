import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type SourceEntry = { alias: string; date: string; hours: string; pay_classification: string; reason?: string; source?: string }
type DbAuthorization = { id: string; personId: string; date: string; toDate: string; hours: string; status: string; reasonCodeId: string;
  hasDocument: boolean; requester: string | null; authorizer: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 A-17 authorization requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const source = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  overtime_authorizations: SourceEntry[]; overtime_authorization_totals: { items: number; hours: string }
}
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { legalEntity: { id: string }; site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; nameAr: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string }>
}
const queue = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-queue-read.json'), 'utf8')) as {
  database: string; items: Array<{ id: string; kind: string; entryDate: string; alias: string | null; evidence?: Record<string, unknown> }>
}
const full = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-maint05-import-full.json'), 'utf8')) as { database: string; valid: boolean }
if (full.database !== config.expectedDb || !full.valid || queue.database !== config.expectedDb) {
  throw new HarnessError('CONFIGURATION', 'OT-AUTH requires the verified full import and the single saved T-7 checkpoint.')
}
if (source.overtime_authorizations.length !== 494 || source.overtime_authorization_totals.items !== 494
  || source.overtime_authorization_totals.hours !== '1444') {
  throw new HarnessError('CONFIGURATION', 'MAINT05 OT-AUTH inputs differ from the accepted REF sidecar totals.')
}

const personByAlias = new Map(world.persons.map(row => [row.alias, row]))
const contractByAlias = new Map(world.contracts.map(row => [row.alias, row]))
const plan = source.overtime_authorizations.map(row => {
  const person = personByAlias.get(row.alias)
  const contract = contractByAlias.get(row.alias)
  if (!person || !contract) throw new HarnessError('CONFIGURATION', `OT-AUTH sidecar row does not resolve to a MAINT05 contract: ${row.alias}/${row.date}.`)
  return { alias: row.alias, personId: person.id, personName: person.nameAr, jobNumber: person.jobNumber,
    contractId: contract.id, attendanceType: contract.attendanceType, date: row.date,
    hours: Number(row.hours).toFixed(2), sourceHours: row.hours, payClassification: row.pay_classification, source: row.source ?? null }
})
const planCents = plan.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
const phPlan = plan.filter(row => row.payClassification === 'public_holiday_work')
const phCents = phPlan.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
if (planCents !== 144400 || new Set(plan.map(row => `${row.personId}:${row.date}`)).size !== 494
  || phPlan.length !== 63 || phCents !== 17700) {
  throw new HarnessError('CONFIGURATION', `CONVENTION OT-AUTH sidecar differs from 494 unique rows / 1,444 h, including 177 PH-classified hours: ${JSON.stringify({ rows: plan.length, cents: planCents, phRows: phPlan.length, phCents })}.`)
}
const queueOt = queue.items.filter(row => row.kind === 'unauthorised_overtime')
const queueOtKeys = new Set(queueOt.map(row => `${row.alias}:${row.entryDate}`))
const notRendered = plan.filter(row => !queueOtKeys.has(`${row.alias}:${row.date}`))
const notRenderedHours = notRendered.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
if (queueOt.some(row => !plan.some(expected => expected.alias === row.alias && expected.date === row.entryDate))
  || notRendered.length !== 63 || notRenderedHours !== 17700 || notRendered.some(row => row.payClassification !== 'public_holiday_work')) {
  throw new HarnessError('DATABASE', `Queue/A-17 mapping differs from the saved checkpoint: ${JSON.stringify({ queueRows: queueOt.length, notRenderedRows: notRendered.length, notRenderedCents: notRenderedHours })}.`)
}

const reasonName = 'تشغيل/صيانة طارئة'
const authorizerLogin = 'U-140'
const requesterLogin = 'QA-MAINT05-SUPERVISOR'
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const personIdsSql = [...new Set(plan.map(row => row.personId))].map(q).join(',')
const sourceKeysSql = [...new Set(plan.map(row => row.date))].map(date => `DATE ${q(date)}`).join(',')
const preflightRaw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'reason', (SELECT json_build_object('id',rc.id,'domain',rc.domain,'nameAr',rc.name_ar,'nameEn',rc.name_en,
      'requiresNote',rc.requires_note,'requiresApproval',rc.requires_approval)
      FROM reason_code rc WHERE rc.domain='overtime_authorization' AND rc.name_ar=${q(reasonName)} AND rc.retired_at IS NULL ORDER BY rc.created_at DESC LIMIT 1),
    'requester',(SELECT json_build_object('id',u.id,'login',u.login,'status',u.status) FROM user_account u WHERE u.login=${q(requesterLogin)} LIMIT 1),
    'authorizer',(SELECT json_build_object('id',u.id,'login',u.login,'status',u.status) FROM user_account u WHERE u.login=${q(authorizerLogin)} LIMIT 1),
    'existing',COALESCE((SELECT json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
      'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
      'requester',requester.login,'authorizer',authorizer.login)
      ORDER BY oa.from_date,oa.scope_ref) FROM overtime_authorization oa
      LEFT JOIN user_account requester ON requester.id=oa.requested_by LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
      WHERE oa.scope_kind='person_day' AND oa.scope_ref IN (${personIdsSql}) AND oa.from_date IN (${sourceKeysSql})), '[]'::json)
  )::text
`, { name: 'stage2-maint05-a17-ot-auth-preflight', config })
const preflight = JSON.parse(preflightRaw.result.trim()) as {
  database: string; reason: { id: string; domain: string; nameAr: string; requiresNote: boolean } | null
  requester: { id: string; login: string; status: string } | null; authorizer: { id: string; login: string; status: string } | null
  existing: DbAuthorization[]
}
if (preflight.database !== config.expectedDb || !preflight.reason || preflight.reason.domain !== 'overtime_authorization'
  || preflight.reason.nameAr !== reasonName || !preflight.reason.requiresNote
  || preflight.requester?.login !== requesterLogin || preflight.requester.status !== 'active'
  || preflight.authorizer?.login !== authorizerLogin || preflight.authorizer.status !== 'active') {
  throw new HarnessError('DATABASE', `A-21 reason or scoped A-17 actors did not read back as expected: ${JSON.stringify({ reason: preflight.reason, requester: preflight.requester, authorizer: preflight.authorizer })}.`)
}
const planByKey = new Map(plan.map(row => [`${row.personId}:${row.date}`, row]))
const priorByKey = new Map<string, DbAuthorization>()
for (const row of preflight.existing) {
  const key = `${row.personId}:${row.date}`
  const expected = planByKey.get(key)
  if (!expected || priorByKey.has(key) || Number(row.hours) !== Number(expected.hours) || row.toDate !== expected.date
    || row.status !== 'authorised' || row.reasonCodeId !== preflight.reason.id || !row.hasDocument
    || row.requester !== requesterLogin || row.authorizer !== authorizerLogin) {
    throw new HarnessError('DATABASE', `Existing A-17 person-day row conflicts with OT-AUTH for ${expected?.alias ?? key}: ${JSON.stringify(row)}.`)
  }
  priorByKey.set(key, row)
}

const attachmentPath = path.join(runDir, 'data/stage2-maint05-overtime-authorization-qa.pdf')
const outPath = path.join(runDir, 'data/stage2-maint05-overtime-authorizations.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
const created: Array<Record<string, unknown>> = []
const skipped = [...priorByKey.entries()].map(([key, row]) => ({ key, ...row, reason: 'matching retry-safe authorization already present' }))
let failure: Record<string, unknown> | null = null
const checkpoint = (complete: boolean) => writeFileSync(outPath, `${JSON.stringify({ database: config.expectedDb, complete,
  planRows: plan.length, planHours: '1444', reason: preflight.reason, requester: preflight.requester, authorizer: preflight.authorizer,
  createdDuringExecution: created, matchingExisting: skipped, failure }, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const authorizerContext = await createContext(browser, { config, userId: authorizerLogin })
try {
  const page = await loginAs(authorizerContext, authorizerLogin, config)
  const pending = plan.filter(row => !priorByKey.has(`${row.personId}:${row.date}`))
  for (const [index, row] of pending.entries()) {
    const result = await a17.createPersonDayAuthorization(page, {
      siteName: world.scope.site.nameAr, departmentName: world.scope.department.nameAr, personAlias: row.personName,
      date: row.date, hoursCeiling: row.hours, reasonText: reasonName, requesterId: preflight.requester.id,
      note: `CONVENTION OT-AUTH; ${row.alias} ${row.date}; ${row.hours}h exact REF sidecar excess; synthetic QA fixture only.`,
      attachmentPath,
    }, index === 0 || index === pending.length - 1
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-a17-maint05-first-ot-authorization' : 'stage2-a17-maint05-last-ot-authorization' }
      : { config })
    if (result.status < 200 || result.status >= 300 || !result.id || result.scopeKind !== 'person_day'
      || Number(result.hoursCeiling) !== Number(row.hours) || result.fromDate !== row.date || result.toDate !== row.date
      || result.requestedBy !== preflight.requester.id) {
      throw new ProductError('API_NON_2XX', `A-17 exact OT-AUTH failed for ${row.alias}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    created.push({ ...row, ...result, requesterLogin, authorizerLogin })
    if ((created.length + skipped.length) % 10 === 0 || index === pending.length - 1) {
      checkpoint(false)
      process.stdout.write(`${JSON.stringify({ progress: created.length + skipped.length, total: plan.length, alias: row.alias, date: row.date })}\n`)
    }
  }
} catch (error) {
  failure = { errorName: error instanceof Error ? error.name : 'UnknownError',
    errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
    message: error instanceof Error ? error.message : String(error) }
} finally {
  await closeContext(authorizerContext)
  await browser.close()
}

const reasonId = preflight.reason.id
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'rows',COALESCE(json_agg(json_build_object('id',oa.id,'personId',oa.scope_ref,'date',oa.from_date::text,'toDate',oa.to_date::text,
      'hours',oa.hours_ceiling::text,'status',oa.status,'reasonCodeId',oa.reason_code_id,'hasDocument',oa.document_key IS NOT NULL,
      'requester',requester.login,'authorizer',authorizer.login)
      ORDER BY oa.from_date,oa.scope_ref),'[]'::json))::text
  FROM overtime_authorization oa LEFT JOIN user_account requester ON requester.id=oa.requested_by
    LEFT JOIN user_account authorizer ON authorizer.id=oa.authorised_by
  WHERE oa.reason_code_id=${q(reasonId)} AND oa.scope_kind='person_day'
    AND oa.scope_ref IN (${personIdsSql}) AND oa.from_date IN (${sourceKeysSql})
`, { name: 'stage2-maint05-a17-ot-auth-final-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; rows: DbAuthorization[] }
const actualByKey = new Map(after.rows.map(row => [`${row.personId}:${row.date}`, row]))
const mismatches = plan.flatMap(row => {
  const actual = actualByKey.get(`${row.personId}:${row.date}`)
  return !actual || actual.toDate !== row.date || Number(actual.hours) !== Number(row.hours) || actual.status !== 'authorised'
    || actual.reasonCodeId !== reasonId || !actual.hasDocument || actual.requester !== requesterLogin || actual.authorizer !== authorizerLogin
    ? [{ alias: row.alias, date: row.date, expectedHours: row.hours, actual: actual ?? null }] : []
})
const actualCents = after.rows.reduce((sum, row) => sum + Math.round(Number(row.hours) * 100), 0)
const report = { database: config.expectedDb, convention: 'CONVENTION OT-AUTH: exactly one A-17 person-day authorization per REF row, with exact 1,444 h total; PH-classified work remains PH for pay classification.',
  actors: { requester: requesterLogin, authorizer: authorizerLogin }, reason: preflight.reason, attachment: 'data/stage2-maint05-overtime-authorization-qa.pdf',
  expectedCount: 494, expectedHours: '1444', publicHolidayClassified: { count: phPlan.length, hours: (phCents / 100).toFixed(2) },
  visibleUnauthorizedOvertimeQueueRows: queueOt.length, visibleUnauthorizedOvertimeQueueHours: (queueOt.reduce((sum, row) => sum + Number(row.evidence?.unauthorised_seconds ?? 0), 0) / 3600).toFixed(2),
  sidecarRowsNotEmittedAsUnauthorizedOvertime: notRendered.length, sidecarHoursNotEmittedAsUnauthorizedOvertime: (notRenderedHours / 100).toFixed(2),
  reasonReadback: preflight.reason, requesterReadback: preflight.requester, authorizerReadback: preflight.authorizer,
  createdDuringExecution: created.length, matchingExistingAtStart: skipped.length, authorizationCount: after.rows.length,
  totalAuthorized: (actualCents / 100).toFixed(2), authorizations: after.rows, mismatches, failure,
  valid: after.database === config.expectedDb && !failure && after.rows.length === 494 && actualCents === 144400 && !mismatches.length,
  sqlEvidence: [preflightRaw.path, afterRaw.path] }
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: 494, createdCount: created.length,
  matchingExistingCount: skipped.length, authorizationCount: after.rows.length, totalAuthorized: report.totalAuthorized,
  publicHolidayClassified: report.publicHolidayClassified, failure, valid: report.valid })}\n`)
if (!report.valid) throw new HarnessError('DATABASE', `A-17 authorization readback does not equal 494 rows / 1,444 h: ${JSON.stringify({ count: after.rows.length, total: report.totalAuthorized, mismatchCount: mismatches.length, failure })}.`)
