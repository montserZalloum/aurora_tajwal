import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a17 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type ExpectedDay = {
  date: string
  classification: { system_by_written_rule: { overtime: string; sources: { actual?: { cell?: string } } } }
}
type ExpectedEmployee = { alias: string; site: string[]; days: ExpectedDay[] }
type RegisteredPerson = { alias: string; jobNumber: string }
type HomeSiteConvention = { alias: string; site: string }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC A-17 overtime setup requires the guarded working DB and 3580/4753 stack.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: ExpectedEmployee[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const homeSiteConventions = JSON.parse(readFileSync(path.join(runDir, 'data/world-setup-readback.json'), 'utf8')) as { siteConventions: HomeSiteConvention[] }
const homeSiteByAlias = new Map(homeSiteConventions.siteConventions.map(({ alias, site }) => [alias, site]))
const employeeByAlias = new Map(expected.employees.map((employee) => [employee.alias, employee]))
const jobByAlias = new Map(registered.map((person) => [person.alias, person.jobNumber]))
const siteName = (employee: ExpectedEmployee) => {
  const site = homeSiteByAlias.get(employee.alias)
  if (site !== 'الأبيض' && site !== 'الشيدية') {
    throw new HarnessError('CONFIGURATION', `No resolved JPMC home-site convention for ${employee.alias}.`)
  }
  return site
}
const reasonName = 'تفويض ساعات إضافية حسب قاعدة OT-AUTH (JPMC QA)'
const authorizationNote = (alias: string, date: string, hours: string, sourceCell: string | undefined) =>
  `CONVENTION OT-AUTH; ${alias} ${date}; ${hours}h from ${sourceCell ? `SALARY!${sourceCell}` : 'the workbook expected calculation'}; synthetic QA only, not client evidence.`

const plans = expected.employees.flatMap((employee) => employee.days.flatMap((day) => {
  const rawHours = Number(day.classification.system_by_written_rule.overtime)
  if (!Number.isFinite(rawHours) || rawHours <= 0) return []
  const jobNumber = jobByAlias.get(employee.alias)
  if (!jobNumber) throw new HarnessError('CONFIGURATION', `No registered job number for ${employee.alias}.`)
  return [{
    alias: employee.alias,
    jobNumber,
    personName: `موظف ضمان ${employee.alias}`,
    siteName: siteName(employee),
    departmentName: 'Belt JPMC',
    date: day.date,
    hours: rawHours.toFixed(2),
    sourceCell: day.classification.system_by_written_rule.sources.actual?.cell,
  }]
}))
if (plans.length !== 649 || plans.reduce((sum, plan) => sum + Number(plan.hours), 0) !== 2031.5) {
  throw new HarnessError('CONFIGURATION', `OT-AUTH fixture expected 649 person-days / 2,031.50 hours; got ${plans.length} / ${plans.reduce((sum, plan) => sum + Number(plan.hours), 0)}.`)
}
const requestedLimit = Number(process.env.JPMC_OT_AUTH_LIMIT ?? '0')
if (!Number.isInteger(requestedLimit) || requestedLimit < 0) throw new HarnessError('CONFIGURATION', 'JPMC_OT_AUTH_LIMIT must be a non-negative whole number.')
const processingPlans = requestedLimit ? plans.slice(0, requestedLimit) : plans
const jobNumbersSql = registered.map((person) => `'${person.jobNumber.replace(/'/g, "''")}'`).join(',')
const peopleRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',p.id,'name',p.name_ar,'jobNumber',p.master_job_number) ORDER BY p.master_job_number),'[]'::json)::text
  FROM person p WHERE p.master_job_number IN (${jobNumbersSql})
`, { name: 'jpmc-a17-ot-people-readback', config }).result.trim()
const people = JSON.parse(peopleRaw) as Array<{ id: string; name: string; jobNumber: string }>
const personIdByJob = new Map(people.map((person) => [person.jobNumber, person.id]))
if (people.length !== 27 || plans.some((plan) => !personIdByJob.has(plan.jobNumber))) {
  throw new HarnessError('DATABASE', `A-17 source roster/job-number join is incomplete: ${people.length} persons.`)
}
const requesterRaw = readonlyQuery(`SELECT id FROM user_account WHERE login='U-140' AND status='active' LIMIT 1`, { name: 'jpmc-a17-ot-requester', config }).result.trim()
const requesterId = requesterRaw.split(/\r?\n/).map((value) => value.trim()).filter(Boolean).at(-1)
if (!requesterId) throw new HarnessError('DATABASE', 'Active U-140 requester account was not found.')
const reasonRaw = readonlyQuery(`
  SELECT json_build_object('id',id,'domain',domain,'nameAr',name_ar,'nameEn',name_en,'requiresNote',requires_note,'requiresApproval',requires_approval)::text
  FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${reasonName.replace(/'/g, "''")}' AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1
`, { name: 'jpmc-a21-ot-auth-reason-readback', config }).result.trim()
const reasonCodeReadback = reasonRaw ? JSON.parse(reasonRaw) as Record<string, unknown> : null
if (!reasonCodeReadback || reasonCodeReadback.domain !== 'overtime_authorization' || reasonCodeReadback.nameAr !== reasonName || reasonCodeReadback.requiresNote !== true) {
  throw new HarnessError('DATABASE', `A-21 JPMC OT reason readback mismatch: ${JSON.stringify(reasonCodeReadback)}`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-112' })
const authorizations: Array<Record<string, unknown>> = []
const skipped: Array<Record<string, unknown>> = []
let firstQueueCheck: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'U-112', config)

  for (const [index, plan] of processingPlans.entries()) {
    const personId = personIdByJob.get(plan.jobNumber)!
    const existingRaw = readonlyQuery(`
      SELECT json_build_object('id',id,'hours',hours_ceiling::text,'status',status,'reasonCodeId',reason_code_id)::text
      FROM overtime_authorization WHERE scope_kind='person_day' AND scope_ref='${personId}'
        AND from_date=DATE '${plan.date}' AND to_date=DATE '${plan.date}' AND status='authorised'
      ORDER BY authorised_at DESC LIMIT 1
    `, { name: `jpmc-a17-existing-${plan.alias}-${plan.date}`, config }).result.trim()
    if (existingRaw) {
      const existing = JSON.parse(existingRaw) as { id: string; hours: string; status: string; reasonCodeId: string }
      if (Number(existing.hours) !== Number(plan.hours) || existing.reasonCodeId !== String(reasonCodeReadback.id)) {
        throw new HarnessError('DATABASE', `Existing A-17 authorization conflicts with OT-AUTH for ${plan.alias} ${plan.date}: ${JSON.stringify(existing)}.`)
      }
      skipped.push({ ...plan, id: existing.id, status: existing.status, reason: 'matching idempotent authorization already present' })
      continue
    }
    const created = await a17.createPersonDayAuthorization(page, {
      siteName: plan.siteName,
      departmentName: plan.departmentName,
      personAlias: plan.personName,
      date: plan.date,
      hoursCeiling: plan.hours,
      reasonText: reasonName,
      requesterId,
      note: authorizationNote(plan.alias, plan.date, plan.hours, plan.sourceCell),
      attachmentPath: path.join(runDir, 'data/stage1-jpmc-overtime-qa-authorization.pdf'),
    }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage1-a17-jpmc-first-ot-authorization' }
      : { config })
    if (created.status < 200 || created.status >= 300 || !created.id || created.scopeKind !== 'person_day' || Number(created.hoursCeiling) !== Number(plan.hours)) {
      throw new ProductError('API_NON_2XX', `A-17 JPMC OT authorization failed for ${plan.alias} ${plan.date}: ${JSON.stringify(created)}.`, { status: created.status })
    }
    authorizations.push({ ...plan, ...created, requesterId, requester: 'U-140', authorizer: 'U-112' })
    if (!firstQueueCheck) {
      const queueRaw = readonlyQuery(`
        SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status,'resolution_kind',resolution_kind,'resolution_ref',resolution_ref,'evidence',evidence) ORDER BY kind),'[]'::json)::text
        FROM review_queue_item WHERE kind='unauthorised_overtime' AND period='2026-07'
          AND person_id='${personId}' AND subject_ref->>'entry_date'='${plan.date}'
      `, { name: 'jpmc-a17-first-queue-reconcile', config }).result.trim()
      firstQueueCheck = { alias: plan.alias, date: plan.date, hours: plan.hours, rows: JSON.parse(queueRaw) }
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const reasonCodeId = String(reasonCodeReadback.id)
const authReadbackRaw = readonlyQuery(`
  SELECT json_build_object('count',count(*)::int,'totalHours',COALESCE(sum(hours_ceiling),0)::numeric(12,2)::text,
    'distinctPeople',count(DISTINCT scope_ref)::int,'allPersonDays',bool_and(scope_kind='person_day' AND from_date=to_date),
    'allAuthorized',bool_and(status='authorised'),'allDistinctRequesterAuthoriser',bool_and(requested_by<>authorised_by),
    'firstDate',min(from_date)::text,'lastDate',max(from_date)::text)
  FROM overtime_authorization WHERE reason_code_id='${reasonCodeId}' AND from_date >= DATE '2026-07-01' AND from_date <= DATE '2026-07-31'
`, { name: 'jpmc-a17-ot-authorization-final-readback', config }).result.trim()
const authReadback = JSON.parse(authReadbackRaw) as Record<string, unknown>
const expectedProcessed = processingPlans.length
if (Number(authReadback.count) < expectedProcessed) throw new HarnessError('DATABASE', `A-17 OT authorization readback count ${authReadback.count} is below processed ${expectedProcessed}.`)
const outcome = {
  database: config.expectedDb,
  actor: 'U-112/department head authoriser; owning role with the two JPMC site and department scopes',
  requester: 'U-140/project manager; distinct from authoriser',
  convention: 'OT-AUTH: one person-day A-17 authorization for each non-zero workbook-derived system overtime amount; no other hours authorized.',
  attachment: 'data/stage1-jpmc-overtime-qa-authorization.pdf (synthetic QA fixture; not customer evidence)',
  reasonCode: reasonCodeReadback,
  expected: { personDays: plans.length, totalHours: 2031.5, histogram: Object.fromEntries([...new Set(plans.map((plan) => plan.hours))].sort((a,b) => Number(a)-Number(b)).map((hours) => [hours, plans.filter((plan) => plan.hours === hours).length])) },
  processedLimit: requestedLimit || null,
  createdCount: authorizations.length,
  skippedMatchingCount: skipped.length,
  authorizations,
  skipped,
  firstQueueCheck,
  databaseReadback: authReadback,
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
const outputFile = requestedLimit ? 'stage1-a17-jpmc-ot-authorizations-probe.json' : 'stage1-a17-jpmc-ot-authorizations.json'
writeFileSync(path.join(runDir, 'data', outputFile), `${JSON.stringify(outcome, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS A-17 JPMC OT ${JSON.stringify({ database: config.expectedDb, processed: authorizations.length + skipped.length, created: authorizations.length, skipped: skipped.length, totalExpected: plans.length, totalHours: authReadback.totalHours, firstQueueCheck, outputFile })}\n`)
