import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a10, c1, classification, p2, p4, r3, r5, t1, t2, t16 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_gd_g54_jpmc07_browser3'
if (config.expectedDb !== expectedDb || config.apiPort !== 3745 || config.appPort !== 4945) {
  throw new HarnessError('CONFIGURATION', 'G-54 browser verification requires the guarded migrated JPMC clone and ports 3745/4945.')
}

const runDir = config.runDir
for (const folder of ['scripts', 'screenshots', 'traces', 'data', 'sql', 'snapshots']) {
  mkdirSync(path.join(runDir, folder), { recursive: true, mode: 0o700 })
}
const writeJson = (file: string, value: unknown) => writeFileSync(path.join(runDir, file), `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

function privateSelect(sql: string): Record<string, any> {
  if (!/^\s*SELECT\b/i.test(sql) || sql.includes(';')) throw new HarnessError('CONFIGURATION', 'Private fixture lookup accepts one SELECT only.')
  const output = execFileSync('psql', [process.env.DATABASE_URL!, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    encoding: 'utf8',
    env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
  }).trim()
  const jsonLine = output.split(/\r?\n/).find(line => line.startsWith('{'))
  if (!jsonLine) throw new HarnessError('DATABASE', 'Private fixture lookup did not return its guarded JSON row.')
  return JSON.parse(jsonLine) as Record<string, any>
}

function sourceJobNumber(alias: string): string {
  const sourcePath = path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json')
  const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as any
  const rows: any[] = Array.isArray(source) ? source : source.people ?? source.rows ?? []
  const match = rows.find(row => row.alias === alias)
  const jobNumber = String(match?.jobNumber ?? match?.masterJobNumber ?? match?.master_job_number ?? '')
  if (!/^\d{5}$/.test(jobNumber)) throw new HarnessError('CONFIGURATION', 'The registered synthetic worker alias did not resolve to its five-digit fixture key.')
  return jobNumber
}

const targetJob = sourceJobNumber('J01')
const controlJob = sourceJobNumber('J03')
const siteName = 'الأبيض'
const departmentName = 'Belt JPMC'
const clientLogin = 'qa-jpmc-clientrep'
const date = '2026-07-31'
const period = '2026-07'
const patternCode = 'G54-DERIVED-J01-20260731'

const preflightSql = [
  'SELECT json_build_object(',
  "'database',current_database(),",
  "'site',(SELECT json_build_object('id',s.id,'name',s.name_ar,'client',(SELECT c.name_ar FROM client c WHERE c.id=s.client_id)) FROM site s WHERE s.name_ar=" + quote(siteName) + ' AND s.archived_at IS NULL ORDER BY s.id LIMIT 1),',
  "'department',(SELECT json_build_object('id',d.id,'name',d.name_ar) FROM department d JOIN site s ON s.id=d.site_id WHERE s.name_ar=" + quote(siteName) + ' AND d.name_ar=' + quote(departmentName) + ' ORDER BY d.id LIMIT 1),',
  "'target',(SELECT json_build_object('id',p.id,'jobNo',p.master_job_number,'name',p.name_ar,'contractId',ec.id,'attendanceType',ec.attendance_type,'payRateKind',ec.pay_rate_kind,'payRate',ec.pay_rate::text,'assignmentId',pa.id,'patternId',rp.id,'patternCode',rp.code,'validFrom',to_char(pa.valid_from,'YYYY-MM-DD'),'validTo',CASE WHEN pa.valid_to IS NULL THEN NULL ELSE to_char(pa.valid_to,'YYYY-MM-DD') END,'rosterDayKind',pd.day_kind,'existingWorkShift',(SELECT st.name_ar FROM pattern_day work_day JOIN shift_type st ON st.id=work_day.shift_type_id WHERE work_day.roster_pattern_id=rp.id AND work_day.day_kind='work' ORDER BY work_day.date LIMIT 1)) FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id JOIN pattern_assignment pa ON pa.employment_contract_id=ec.id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date=DATE " + quote(date) + ' WHERE p.master_job_number=' + quote(targetJob) + ' AND ec.site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' AND archived_at IS NULL ORDER BY id LIMIT 1) AND ec.attendance_type=\'يوميات\' AND ec.pay_rate_kind=\'daily\' AND pa.valid_from<=DATE ' + quote(date) + ' AND (pa.valid_to IS NULL OR pa.valid_to>=DATE ' + quote(date) + ') ORDER BY ec.effective_from DESC LIMIT 1),',
  "'control',(SELECT json_build_object('id',p.id,'jobNo',p.master_job_number,'name',p.name_ar,'contractId',ec.id,'attendanceType',ec.attendance_type,'payRateKind',ec.pay_rate_kind,'payRate',ec.pay_rate::text,'assignmentId',pa.id,'patternCode',rp.code,'validFrom',to_char(pa.valid_from,'YYYY-MM-DD'),'rosterDayKind',pd.day_kind) FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id JOIN pattern_assignment pa ON pa.employment_contract_id=ec.id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id LEFT JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date=DATE " + quote(date) + ' WHERE p.master_job_number=' + quote(controlJob) + ' AND ec.site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' AND archived_at IS NULL ORDER BY id LIMIT 1) AND ec.attendance_type=\'يوميات\' AND ec.pay_rate_kind=\'daily\' AND pa.valid_from<=DATE ' + quote(date) + ' AND (pa.valid_to IS NULL OR pa.valid_to>=DATE ' + quote(date) + ') ORDER BY ec.effective_from DESC LIMIT 1),',
  "'rule',(SELECT json_build_object('id',r.id,'ruleSetId',rs.id,'ruleSetStatus',rs.status,'ruleSetKind',rs.kind,'priority',r.priority,'parameters',r.parameters,'templateVersion',rt.template_version) FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule_set rs ON rs.id=sp.rule_set_id JOIN rule r ON r.rule_set_id=rs.id JOIN rule_template rt ON rt.id=r.template_id WHERE s.name_ar=" + quote(siteName) + " AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id),jsonb_build_object('op','eq','attr','attendance_type','value','يوميات'))) ORDER BY r.priority DESC LIMIT 1),",
  "'userNames',(SELECT COALESCE(json_agg(display_name),'[]'::json) FROM user_account WHERE login IN ('U-104','U-112','U-121','U-133','U-140'," + quote(clientLogin) + '))',
  ')::text',
].join(' ')

const preflight = privateSelect(preflightSql)
if (preflight.database !== expectedDb || !preflight.site || !preflight.department || !preflight.target || !preflight.control || !preflight.rule) {
  throw new HarnessError('DATABASE', 'The migrated JPMC clone is missing the expected site, daily-wage people, roster, or A-10 rule.')
}
if (preflight.target.rosterDayKind !== 'work' || preflight.control.rosterDayKind !== 'work'
  || preflight.target.attendanceType !== 'يوميات' || preflight.target.payRateKind !== 'daily'
  || preflight.control.attendanceType !== 'يوميات' || preflight.control.payRateKind !== 'daily'
  || preflight.target.patternCode !== 'JPMC-2026-07-K') {
  throw new HarnessError('DATABASE', 'The target/control precondition differs from the documented JPMC July daily-wage fixture.')
}
const privateIds = new Set<string>()
const sensitive = new Set<string>()
function collect(value: unknown, key = ''): void {
  if (typeof value === 'string') {
    if (/(?:^|_)id$/i.test(key) || /(?:person|contract|pattern|site|department|rule|sheet|run|approval|record).*id/i.test(key)) privateIds.add(value)
    return
  }
  if (Array.isArray(value)) { for (const item of value) collect(item, key); return }
  if (value && typeof value === 'object') {
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) collect(child, childKey)
  }
}
collect(preflight.site)
collect(preflight.department)
collect(preflight.target)
collect(preflight.control)
collect(preflight.rule)
for (const value of [preflight.target.name, preflight.control.name, ...(preflight.userNames ?? []), targetJob, controlJob]) {
  if (typeof value === 'string' && value.length >= 4) sensitive.add(value)
}
for (const id of privateIds) if (id.length >= 8) sensitive.add(id)

const safePreflight = {
  database: expectedDb,
  sourceSnapshot: 'tajwal_qa_jpmc_202607_snap_world',
  migration: '1292',
  site: siteName,
  department: departmentName,
  date,
  target: { alias: 'J01', attendanceType: preflight.target.attendanceType, payRateKind: preflight.target.payRateKind, rosterDayKindBefore: preflight.target.rosterDayKind },
  control: { alias: 'J03', attendanceType: preflight.control.attendanceType, payRateKind: preflight.control.payRateKind, rosterDayKind: preflight.control.rosterDayKind },
  originalRule: { kind: 'rest_day_multiplier', templateVersion: preflight.rule.templateVersion, ruleSetStatus: preflight.rule.ruleSetStatus },
  derivedChange: 'One J01 roster assignment interval changes on 31 July to a one-day pattern with a rest day; J03 remains unchanged.',
}
writeJson('data/g54-preflight.json', safePreflight)

const sidebarPrivacyCss = 'aside > div:last-child{visibility:hidden!important} footer > div:first-child > span:first-child{visibility:hidden!important}'
const tableIdentityPrivacyCss = `${sidebarPrivacyCss} main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}`
const p4IdentityPrivacyCss = `${sidebarPrivacyCss} [data-testid="p4-person-search-input"],[data-testid="person-picker-input"]{color:transparent!important;text-shadow:none!important} [data-testid="p4-person-search-option"]{visibility:hidden!important}`
async function addSafeScreenshotStyle(page: import('playwright-core').Page, mode: 'sidebar' | 'tables' | 'p4'): Promise<void> {
  const css = mode === 'tables' ? tableIdentityPrivacyCss : mode === 'p4' ? p4IdentityPrivacyCss : sidebarPrivacyCss
  await page.addStyleTag({ content: css })
}
async function captureSafeScreenshot(page: import('playwright-core').Page, file: string, mode: 'sidebar' | 'tables' | 'p4'): Promise<void> {
  await addSafeScreenshotStyle(page, mode)
  await page.evaluate(`(tokens) => {
    const replacePrivate = value => {
      let safe = value
      for (const token of tokens) if (token) safe = safe.replaceAll(token, '[REDACTED]')
      return safe
        .replace(/(?<![A-Za-z0-9-])\\d{5,20}(?![A-Za-z0-9-])/g, '[ID]')
        .replace(/\\b[0-9A-HJKMNP-TV-Z]{24,32}\\b/gi, '[ID]')
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node = null
    while ((node = walker.nextNode())) {
      const current = node.nodeValue ?? ''
      const safe = replacePrivate(current)
      if (safe !== current) node.nodeValue = safe
    }
    for (const field of document.querySelectorAll('input,textarea')) {
      if (replacePrivate(field.value) !== field.value) field.value = '[REDACTED]'
    }
  }`, [...sensitive].sort((a, b) => b.length - a.length))
  const target = path.join(runDir, 'screenshots', `${file}.png`)
  await page.screenshot({ path: target, animations: 'disabled', fullPage: true, timeout: 15_000 })
  chmodSync(target, 0o600)
}
function errorSummary(error: unknown, stage: string): Record<string, unknown> {
  const err = error instanceof Error ? error : new Error(String(error))
  const redact = (value: string) => {
    let message = value
    for (const identifier of [...sensitive].sort((a, b) => b.length - a.length)) message = message.replaceAll(identifier, '[REDACTED]')
    return message.replace(/\b[0-9]{5,20}\b/g, '[REDACTED_NUMBER]').replace(/\b[0-9A-HJKMNP-TV-Z]{24,32}\b/gi, '[REDACTED_ID]')
  }
  const message = redact(err.message)
  const cause = err.cause instanceof Error ? { name: err.cause.name, message: redact(err.cause.message) } : undefined
  const productError = error instanceof ProductError ? error : null
  const harnessError = error instanceof HarnessError ? error : null
  const payload = productError?.payload && typeof productError.payload === 'object' ? productError.payload as Record<string, unknown> : {}
  return {
    stage,
    class: harnessError ? 'harness' : productError ? 'product' : 'environment',
    errorName: err.name,
    errorKind: harnessError?.kind ?? productError?.kind,
    httpStatus: productError?.status ?? null,
    refusalCode: typeof payload.code === 'string' ? payload.code : typeof payload.error === 'string' ? payload.error : null,
    message,
    cause,
  }
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
const pages = new Map<string, Awaited<ReturnType<typeof loginAs>>>()
async function pageFor(userId: string, external = false) {
  let page = pages.get(userId)
  if (page) return page
  const context = await createContext(browser, { config, userId })
  contexts.push(context)
  if (external) {
    const basePassword = process.env.SEED_DEFAULT_PASSWORD
    if (!basePassword) throw new HarnessError('CONFIGURATION', 'The synthetic client representative password is unavailable.')
    process.env.SEED_DEFAULT_PASSWORD = `${basePassword}-JPMC`
    try { page = await loginAs(context, userId, config, 'external') }
    finally { process.env.SEED_DEFAULT_PASSWORD = basePassword }
  } else page = await loginAs(context, userId, config)
  pages.set(userId, page)
  return page
}

let stage = 'owning-role login'
let failure: Record<string, unknown> | null = null
let traceStarted = false
const tracePath = path.join(runDir, 'traces/g54-p2-to-p4-money-path.zip')
let payrollSummary: Record<string, unknown> | null = null
let readback: Record<string, any> | null = null
let sqlEvidence: string | null = null
let journeyVerdict = 'BLOCKED'
let classificationResult: Record<string, unknown> | null = null
const artifacts: string[] = []

try {
  const hr = await pageFor('U-133')
  const planner = await pageFor('U-140')
  const payroll = await pageFor('U-104')
  const preparer = await pageFor('U-121')

stage = 'R-3 create DERIVED rest pattern'
  const patternResult = await r3.createPattern(planner, {
    period, site: siteName, department: departmentName, code: patternCode,
    name: 'G-54 DERIVED J01 rest-day verification', nameEn: 'G-54 DERIVED J01 rest-day verification',
    periodKind: 'date_range', from: date, to: date,
  }, { config })
  collect(patternResult)
  if (patternResult.status < 200 || patternResult.status >= 300) throw new ProductError('API_NON_2XX', 'R-3 pattern creation did not succeed.', { status: patternResult.status, payload: patternResult.json })
  const patternId = String((patternResult.json as Record<string, unknown>).id ?? (patternResult.json as Record<string, unknown>).pattern_id ?? '')
  if (!patternId) throw new HarnessError('AUTOMATION', 'R-3 created a pattern without exposing its private key to the scenario.')
  const restDayWrite = await r3.editPatternDay(planner, { period, site: siteName, pattern: patternCode, date }, { config })
  collect(restDayWrite)
  if (restDayWrite.status !== 200) throw new ProductError('API_NON_2XX', 'R-3 could not set the DERIVED rest day.', { status: restDayWrite.status, payload: restDayWrite.json })
  stage = 'R-5 split J01 roster assignment'
  const split = await r5.splitAssignment(planner, {
    person: targetJob, contractId: String(preflight.target.contractId), pattern: String(preflight.target.patternCode),
    validFrom: String(preflight.target.validFrom), date, newPattern: patternCode, newPatternId: patternId,
  }, { config })
  collect(split)
  if (split.status !== 200) throw new ProductError('API_NON_2XX', 'R-5 roster split did not succeed.', { status: split.status, payload: split.json })

  stage = 'R-3 verify roster rest day'
  const rosterPage = await r3.readPatternDays(planner, { pattern: patternId, period }, { config })
  await captureSafeScreenshot(planner, 'g54-roster-rest-day', 'tables')
  artifacts.push('screenshots/g54-roster-rest-day.png')
  const rosterDays = rosterPage.days.map((row: any) => ({ date: String(row.date).slice(0, 10), dayKind: row.day_kind ?? row.dayKind, seconds: Number(row.seconds ?? 0) }))
  const restDay = rosterDays.find((row: any) => row.date === date && row.dayKind === 'rest')
  if (!restDay) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'R-3 did not read back the expected DERIVED rest day.')
  }
  stage = 'R-5 verify roster assignment through UI'
  const assignmentRows = await r5.readAssignments(planner, { config })
  await captureSafeScreenshot(planner, 'g54-roster-assignment', 'tables')
  artifacts.push('screenshots/g54-roster-assignment.png')
  const assignedRow = assignmentRows.find(row => row.key === String(preflight.target.contractId))
  if (!assignedRow || !assignedRow.text.includes(patternCode)) throw new ProductError('UI_FEEDBACK_MISMATCH', 'R-5 did not show the target contract on the DERIVED pattern.')

  stage = 'A-10 configure daily-wage flat rest rate'
  const ruleEdit = await a10.editRule(payroll, {
    ruleId: String(preflight.rule.id), ruleSetId: String(preflight.rule.ruleSetId),
    kind: 'rest_day_multiplier', template: 'default · v2', priority: Number(preflight.rule.priority),
    targeting: { conditions: [
      { attribute: 'site', operator: 'eq', value: String(preflight.site.id) },
      { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
    ] },
    parameters: { enabled: true, variant: 'flat_per_hour', multiplier: '0.5714', flat_hourly: '1.0000' },
    notes: 'G-54 browser verification: daily-wage rest work uses the written 1.0000 JOD/hour rate.',
  }, { config })
  collect(ruleEdit)
  artifacts.push('screenshots/g54-a10-flat-rest-rule.png')
  if (ruleEdit.status < 200 || ruleEdit.status >= 300) throw new ProductError('API_NON_2XX', 'A-10 did not save the flat daily-wage rest rule.', { status: ruleEdit.status, payload: ruleEdit.json })
  const savedRule = await a10.readRuleEditor(payroll, { ruleSetId: String(preflight.rule.ruleSetId), ruleId: String(preflight.rule.id) }, { config })
  writeJson('data/g54-a10-ui-readback.json', {
    kind: savedRule.kind,
    priority: Number(savedRule.priority),
    targetingAttributes: (savedRule.targeting.conditions as Array<{ attribute: string }>).map((condition) => condition.attribute),
  })
  if (savedRule.kind !== 'rest_day_multiplier'
      || JSON.stringify((savedRule.targeting.conditions as Array<{ attribute: string }>).map((condition) => condition.attribute)) !== JSON.stringify(['site', 'attendance_type'])) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-10 did not reread the scoped rest-day rule.')
  }
  await captureSafeScreenshot(payroll, 'g54-a10-flat-rest-rule', 'sidebar')

  stage = 'T-1 create rest-day attendance for J01'
  const targetAttendance = await t1.createManualEntry(preparer, {
    alias: targetJob, contractId: String(preflight.target.contractId), date, siteName, departmentName,
    clockIn: '08:00', clockOut: '12:00', reasonCode: 'لم تُسجَّل بصمة',
    note: 'إثبات عمل تجريبي في يوم الراحة — G-54 QA',
  }, { config })
  await captureSafeScreenshot(preparer, 'g54-t1-rest-day-attendance', 'tables')
  collect(targetAttendance)
  artifacts.push('screenshots/g54-t1-rest-day-attendance.png')
  if (targetAttendance.status < 200 || targetAttendance.status >= 300) throw new ProductError('API_NON_2XX', 'T-1 did not record the target manual attendance.', { status: targetAttendance.status, payload: targetAttendance.json })

  stage = 'T-1 create ordinary-work control attendance for J03'
  const controlAttendance = await t1.createManualEntry(preparer, {
    alias: controlJob, contractId: String(preflight.control.contractId), date, siteName, departmentName,
    clockIn: '08:00', clockOut: '16:00', reasonCode: 'لم تُسجَّل بصمة',
    note: 'ضبط يوم عمل عادي — G-54 QA',
  }, { config })
  collect(controlAttendance)
  if (controlAttendance.status < 200 || controlAttendance.status >= 300) throw new ProductError('API_NON_2XX', 'T-1 did not record the control attendance.', { status: controlAttendance.status, payload: controlAttendance.json })

  stage = 'T-2 accept out-of-roster rest work for J01'
  const outOfRosterAcceptance = await t2.acceptOutOfRosterViaDailySheet(preparer, {
    date, siteName, departmentName, worker: targetJob, contractId: String(preflight.target.contractId),
  }, { config })
  collect(outOfRosterAcceptance)
  if (outOfRosterAcceptance.status < 200 || outOfRosterAcceptance.status >= 300) {
    throw new ProductError('API_NON_2XX', 'T-2 did not accept the recorded rest-day work.', { status: outOfRosterAcceptance.status, payload: outOfRosterAcceptance.json })
  }
  writeJson('data/g54-t2-acceptance.json', { status: outOfRosterAcceptance.status, acceptedVisible: outOfRosterAcceptance.acceptedVisible })
  await captureSafeScreenshot(preparer, 'g54-t2-rest-day-accepted', 'tables')
  artifacts.push('screenshots/g54-t2-rest-day-accepted.png')

  stage = 'classification run for JPMC department and July'
  classificationResult = await classification.runClassificationScope(payroll, {
    departmentName, departmentId: String(preflight.department.id), period,
  }, { config })
  writeJson('data/g54-classification-summary.json', {
    runStatus: classificationResult.runStatus,
    recordCount: classificationResult.recordCount,
    changedCount: classificationResult.changedCount,
    unchangedCount: classificationResult.unchangedCount,
    haltedCount: classificationResult.haltedCount,
    coverageStatus: classificationResult.coverageStatus,
    coverageRecords: classificationResult.coverageRecords,
    coverageClassified: classificationResult.coverageClassified,
    coverageMissing: classificationResult.coverageMissing,
    coverageStale: classificationResult.coverageStale,
    coverageHalted: classificationResult.coverageHalted,
  })
  if (!['complete', 'completed'].includes(classificationResult.runStatus) || classificationResult.haltedCount !== 0) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The scoped classification run did not complete cleanly for the two person-days.')
  }

  const scope = { date, site: siteName, department: departmentName }
  stage = 'T-2 prepare daily sheet'
  const prepared = await t2.materialiseDailySheetFromT2(preparer, scope, { config })
  if (!prepared.signEnabled || prepared.status !== 'open') throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 did not expose a signable open daily sheet.')
  stage = 'T-2 submit sheet to approval chain'
  const submitted = await t2.signAndSend(preparer, { ...scope, route: 'final' }, { config })
  collect(submitted)
  stage = 'T-16 department-head approval'
  const headApproval = await t16.approve(await pageFor('U-112'), { date, client: String(preflight.site.client), site: siteName, department: departmentName, route: 'final' }, { config })
  collect(headApproval)
  stage = 'T-16 HR approval'
  const hrApproval = await t16.approve(hr, { date, client: String(preflight.site.client), site: siteName, department: departmentName, route: 'final' }, { config })
  collect(hrApproval)
  stage = 'C-1 client representative final approval'
  const clientPage = await pageFor(clientLogin, true)
  const clientApproval = await c1.approveSheet(clientPage, {
    date, department: departmentName,
    departmentId: String(preflight.department.id), route: 'final',
  }, { config })
  collect(clientApproval)

  stage = 'P-2 compute and P-4 verify payslips'
  await payroll.context().tracing.startChunk({ title: 'G-54 P-2 compute through P-4 rest-day line' })
  traceStarted = true
  const payrollRun = await p2.runPayroll(payroll, { month: period, scope: String(preflight.department.id), stage: 'audit' }, { config })
  collect(payrollRun)
  const targetSlip = await p4.readPayslip(payroll, { person: targetJob, month: period }, { config })
  await captureSafeScreenshot(payroll, 'g54-p4-target-payslip', 'p4')
  collect(targetSlip)
  artifacts.push('screenshots/g54-p4-target-payslip.png')
  const controlSlip = await p4.readPayslip(payroll, { person: controlJob, month: period }, { config })
  collect(controlSlip)
  const summarizeSlipLine = (line: any) => {
    const amount = String(line.amount).trim()
    const rawRate = String(line.rate ?? '').trim()
    const unitRate = amount && rawRate.endsWith(amount) ? rawRate.slice(0, -amount.length) : rawRate
    const quantitySeconds = String(line.quantity ?? '').replaceAll(',', '')
    return {
      type: String(line.text).split('عدد:')[0]?.trim() || String(line.type),
      quantitySeconds,
      quantityHours: (Number(quantitySeconds) / 3600).toFixed(4),
      unitRate,
      amount,
    }
  }
  const targetLines = targetSlip.lines.map(summarizeSlipLine)
  const controlLines = controlSlip.lines.map(summarizeSlipLine)
  const parseDecimal = (value: unknown) => {
    if (value === null || value === undefined) return Number.NaN
    return Number(String(value).replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))).replace(/٬/g, '').replace(/٫/g, '.').replace(/,/g, '').replace(/[^0-9.-]/g, ''))
  }
  const uiRestLine = targetSlip.lines.find((line: any) => /راحة|rest.?day/i.test(`${line.type} ${line.text}`)
    || (Math.abs(parseDecimal(line.quantity) - 4) < 0.0001 && Math.abs(parseDecimal(line.rate) - 1) < 0.0001 && Math.abs(parseDecimal(line.amount) - 4) < 0.0001))
  if (uiRestLine?.id) {
    stage = 'P-4 capture rest-day line explanation'
    await p4.readLineTrace(payroll, { person: targetJob, month: period, line: String(uiRestLine.id) }, {
      config, evidence: 'shot', evidenceKey: 'g54-p4-rest-day-line',
    })
    artifacts.push('screenshots/g54-p4-rest-day-line.png')
  }
  await payroll.context().tracing.stopChunk({ path: tracePath })
  traceStarted = false
  sanitizeTraceArchive(tracePath, { identifiers: [...sensitive, ...privateIds] })
  artifacts.push('traces/g54-p2-to-p4-money-path.zip')

  payrollSummary = {
    runStatus: String(payrollRun.status),
    runSequence: Number(payrollRun.sequence),
    haltCount: Array.isArray(payrollRun.halts) ? payrollRun.halts.length : null,
    target: { alias: 'J01', lines: targetLines },
    control: { alias: 'J03', lines: controlLines },
    uiRestLineFound: Boolean(uiRestLine),
    oracle: { writtenRule: 'PD-745 / A-10 rest_day_multiplier v2 flat_per_hour', hours: 4, flatRateJodPerHour: '1.0000', expectedRestDayWorkJod: '4.0000' },
  }
  writeJson('data/g54-p2-p4-ui-readback.json', payrollSummary)
  if (!uiRestLine) throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-4 did not expose the expected rest-day line in the target payslip.')
  if (String(payrollRun.status).includes('محجوب') || (Array.isArray(payrollRun.halts) && payrollRun.halts.length > 0)) {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'P-2 completed with one or more payroll blockers.')
  }
} catch (error) {
  failure = errorSummary(error, stage)
} finally {
  if (traceStarted) {
    try {
      const payrollPage = pages.get('U-104')
      if (payrollPage) {
        await payrollPage.context().tracing.stopChunk({ path: tracePath })
        sanitizeTraceArchive(tracePath, { identifiers: [...sensitive, ...privateIds] })
        artifacts.push('traces/g54-p2-to-p4-money-path.zip')
      }
    } catch (traceError) {
      if (!failure) failure = errorSummary(traceError, 'sanitize P-2 to P-4 trace')
    }
  }
  for (const context of contexts.reverse()) await closeContext(context)
  await browser.close()
}

const finalSql = [
  'SELECT json_build_object(',
  "'database',current_database(),",
  "'date'," + quote(date) + ',',
  "'roster',(SELECT COALESCE(json_agg(json_build_object('alias',CASE WHEN p.master_job_number=" + quote(targetJob) + " THEN 'J01' ELSE 'J03' END,'dayKind',pd.day_kind,'rosterHours',pd.seconds::numeric/3600,'patternCode',rp.code) ORDER BY p.master_job_number),'[]'::json) FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id JOIN pattern_day pd ON pd.roster_pattern_id=rp.id AND pd.date=DATE " + quote(date) + ' WHERE p.master_job_number IN (' + quote(targetJob) + ',' + quote(controlJob) + ') AND pa.valid_from<=DATE ' + quote(date) + ' AND (pa.valid_to IS NULL OR pa.valid_to>=DATE ' + quote(date) + ')),',
  "'attendance',(SELECT COALESCE(json_agg(json_build_object('alias',CASE WHEN p.master_job_number=" + quote(targetJob) + " THEN 'J01' ELSE 'J03' END,'hours',ar.payable_seconds::numeric/3600,'source',ar.source_flag) ORDER BY p.master_job_number),'[]'::json) FROM attendance_record ar JOIN person p ON p.id=ar.person_id WHERE p.master_job_number IN ('" + targetJob + "','" + controlJob + "') AND ar.entry_date=DATE " + quote(date) + ' AND ar.voided_by_reattribution IS NULL),',
  "'classification',(SELECT COALESCE(json_agg(json_build_object('alias',CASE WHEN p.master_job_number=" + quote(targetJob) + " THEN 'J01' ELSE 'J03' END,'actualHours',dc.actual_seconds::numeric/3600,'basicHours',dc.basic_seconds::numeric/3600,'restHours',dc.rest_day_seconds::numeric/3600,'rosterDayKind',dc.roster_day_kind) ORDER BY p.master_job_number),'[]'::json) FROM day_classification dc JOIN attendance_record ar ON ar.id=dc.attendance_record_id JOIN person p ON p.id=ar.person_id WHERE p.master_job_number IN ('" + targetJob + "','" + controlJob + "') AND ar.entry_date=DATE " + quote(date) + '),',
  "'rule',(SELECT json_build_object('kind',r.kind,'ruleSetStatus',rs.status,'templateVersion',rt.template_version,'variant',r.parameters->>'variant','flatHourly',r.parameters->>'flat_hourly','enabled',r.parameters->>'enabled') FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule_set rs ON rs.id=sp.rule_set_id JOIN rule r ON r.rule_set_id=rs.id JOIN rule_template rt ON rt.id=r.template_id WHERE s.name_ar=" + quote(siteName) + " AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',s.id),jsonb_build_object('op','eq','attr','attendance_type','value','يوميات'))) ORDER BY r.priority DESC LIMIT 1),",
  "'classificationRun',(SELECT json_build_object('status',cr.status,'recordCount',cr.record_count,'haltedCount',cr.halted_count) FROM classification_run cr WHERE cr.scope_kind='department' AND cr.period=" + quote(period) + ' AND cr.scope_ref=(SELECT id FROM department WHERE name_ar=' + quote(departmentName) + ' AND site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + " ORDER BY id LIMIT 1)) ORDER BY cr.started_at DESC LIMIT 1),",
  "'dailySheet',(SELECT json_build_object('status',ds.status,'approvalState',ai.state,'actionCount',(SELECT count(*)::int FROM approval_action aa WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id)) FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id WHERE ds.sheet_date=DATE " + quote(date) + ' AND ds.department_id=(SELECT id FROM department WHERE name_ar=' + quote(departmentName) + ' AND site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' ORDER BY id LIMIT 1)) ORDER BY ds.created_at DESC LIMIT 1),',
  "'payrollRuns',(SELECT COALESCE(json_agg(json_build_object('sequence',pr.sequence,'status',pr.status,'versionKind',pr.version_kind) ORDER BY pr.sequence),'[]'::json) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id WHERE ap.year_month=" + quote(period) + ' AND ap.department_id=(SELECT id FROM department WHERE name_ar=' + quote(departmentName) + ' AND site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' ORDER BY id LIMIT 1)),',
  "'payslipLines',(SELECT COALESCE(json_agg(json_build_object('alias',CASE WHEN p.master_job_number=" + quote(targetJob) + " THEN 'J01' ELSE 'J03' END,'lineType',l.line_type,'quantityHours',l.quantity_seconds::numeric/3600,'unitRate',l.unit_rate::text,'amount',l.amount::text,'exactAmount',l.exact_amount::text,'attendanceLinkedToTestDay',l.attendance_record_id IN (SELECT ar.id FROM attendance_record ar WHERE ar.person_id=p.id AND ar.entry_date=DATE " + quote(date) + ')) ORDER BY p.master_job_number,l.line_type),\'[]\'::json) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN payslip ps ON ps.payroll_run_id=pr.id JOIN person p ON p.id=ps.person_id JOIN payslip_line l ON l.payslip_id=ps.id WHERE ap.year_month=' + quote(period) + ' AND ap.department_id=(SELECT id FROM department WHERE name_ar=' + quote(departmentName) + ' AND site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' ORDER BY id LIMIT 1)) AND pr.sequence=(SELECT max(pr2.sequence) FROM payroll_run pr2 WHERE pr2.accounting_period_id=ap.id) AND p.master_job_number IN (' + quote(targetJob) + ',' + quote(controlJob) + ')),' ,
  "'approvalSteps',(SELECT COALESCE(json_agg(json_build_object('decision',aa.decision) ORDER BY aa.at),'[]'::json) FROM daily_sheet ds JOIN approval_action aa ON aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id WHERE ds.sheet_date=DATE " + quote(date) + ' AND ds.department_id=(SELECT id FROM department WHERE name_ar=' + quote(departmentName) + ' AND site_id=(SELECT id FROM site WHERE name_ar=' + quote(siteName) + ' ORDER BY id LIMIT 1)))',
  ')::text',
].join(' ')

try {
  const sqlResult = readonlyQuery(finalSql, { name: 'g54-final-browser-money-readback', config })
  readback = JSON.parse(sqlResult.result.trim()) as Record<string, any>
  sqlEvidence = path.relative(runDir, sqlResult.path).split(path.sep).join('/')
  writeJson('data/g54-final-readback.json', { ...readback, sqlEvidence })
  const targetClassification = (readback.classification ?? []).find((row: any) => row.alias === 'J01')
  const controlClassification = (readback.classification ?? []).find((row: any) => row.alias === 'J03')
  const targetRestLine = (readback.payslipLines ?? []).find((row: any) => row.alias === 'J01' && row.lineType === 'rest_day_work')
  const controlRestLines = (readback.payslipLines ?? []).filter((row: any) => row.alias === 'J03' && row.lineType === 'rest_day_work')
  const targetRoster = (readback.roster ?? []).find((row: any) => row.alias === 'J01')
  const controlRoster = (readback.roster ?? []).find((row: any) => row.alias === 'J03')
  const targetAttendanceRead = (readback.attendance ?? []).find((row: any) => row.alias === 'J01')
  const controlAttendanceRead = (readback.attendance ?? []).find((row: any) => row.alias === 'J03')
  const rule = readback.rule ?? {}
  const approvalsComplete = ['completed', 'complete'].includes(String(readback.dailySheet?.approvalState))
  const amount = targetRestLine ? Number(targetRestLine.amount) : Number.NaN
  const passed = !failure
    && readback.database === expectedDb
    && targetRoster?.dayKind === 'rest'
    && controlRoster?.dayKind === 'work'
    && Number(targetAttendanceRead?.hours) === 4
    && Number(controlAttendanceRead?.hours) === 8
    && Number(targetClassification?.actualHours) === 4
    && Number(targetClassification?.basicHours) === 0
    && Number(targetClassification?.restHours) === 4
    && Number(controlClassification?.basicHours) === 8
    && Number(controlClassification?.restHours) === 0
    && rule.kind === 'rest_day_multiplier' && Number(rule.templateVersion) === 2
    && rule.variant === 'flat_per_hour' && rule.flatHourly === '1.0000'
    && targetRestLine && Number(targetRestLine.quantityHours) === 4
    && Number(targetRestLine.unitRate) === 1 && amount === 4
    && String(targetRestLine.exactAmount ?? '').startsWith('4.0000')
    && controlRestLines.length === 0
    && ['complete', 'completed'].includes(String(readback.classificationRun?.status))
    && Number(readback.classificationRun?.haltedCount) === 0
    && approvalsComplete
    && (readback.payrollRuns ?? []).some((row: any) => ['complete', 'completed'].includes(row.status))
  journeyVerdict = passed ? 'VERIFIED' : failure ? 'BLOCKED' : 'FAILED'
  const failureClass = failure?.class ?? (passed ? null : 'product')
  writeJson('data/g54-verdict.json', {
    gap: 'G-54', verdict: journeyVerdict, class: failureClass,
    oracle: { source: 'PD-745 and A-10 rest_day_multiplier v2 text', formula: '4.0000 hours × 1.0000 JOD/hour', expectedJod: '4.0000' },
    checks: {
      targetRosterRest: targetRoster?.dayKind === 'rest',
      targetAttendanceFourHours: Number(targetAttendanceRead?.hours) === 4,
      targetClassificationBasicUnaffected: Number(targetClassification?.basicHours) === 0 && Number(targetClassification?.restHours) === 4,
      targetP4RestDayLineExact: Boolean(targetRestLine && Number(targetRestLine.quantityHours) === 4 && Number(targetRestLine.unitRate) === 1 && amount === 4 && String(targetRestLine.exactAmount ?? '').startsWith('4.0000')),
      controlDayHasNoRestWork: controlRestLines.length === 0 && Number(controlClassification?.basicHours) === 8 && Number(controlClassification?.restHours) === 0,
      approvalChainCompleted: approvalsComplete,
      payrollRunCompleted: (readback.payrollRuns ?? []).some((row: any) => ['complete', 'completed'].includes(row.status)),
    },
    failure,
    actionsAddedOrChanged: ['tools/e2e/actions/a9.ts::dryRun — wait for the A-9 month-picker select before choosing its value'],
    actionsUsed: ['r3.createPattern', 'r3.editPatternDay', 'r3.readPatternDays', 'r5.splitAssignment', 'r5.readAssignments', 'a10.editRule', 'a10.readRuleEditor', 't1.createManualEntry', 't2.acceptOutOfRosterViaDailySheet', 'classification.runClassificationScope', 't2.materialiseDailySheetFromT2', 't2.signAndSend', 't16.approve', 'c1.approveSheet', 'p2.runPayroll', 'p4.readPayslip', 'p4.readLineTrace'],
    artifacts: [...new Set([...artifacts, ...(sqlEvidence ? [sqlEvidence] : [])])],
  })
} catch (error) {
  if (!failure) failure = errorSummary(error, 'final read-only SQL verification')
  journeyVerdict = 'BLOCKED'
  writeJson('data/g54-verdict.json', { gap: 'G-54', verdict: journeyVerdict, class: failure.class, failure, actionsAddedOrChanged: ['tools/e2e/actions/a9.ts::dryRun — wait for the A-9 month-picker select before choosing its value'], artifacts })
}

writeFileSync(path.join(runDir, 'journey-log.md'), [
  '# G-54 browser journey',
  '',
  '| Case | Data | Browser result | Oracle | Verdict | Evidence |',
  '|---|---|---|---|---|---|',
  `| G-54 DERIVED JPMC July daily-wage rest day | J01 roster changed for 31 July; J03 is the unchanged work-day control | ${failure ? 'Stopped at ' + String(failure.stage) : 'T-1 attendance → T-2 acceptance → classification → sheet approvals → P-2 → P-4'} | 4.0000 h × 1.0000 JOD/h = 4.0000 JOD; basic remains separate | ${journeyVerdict}${failure ? ' (' + failure.class + ')' : ''} | ${[...new Set([...artifacts, ...(sqlEvidence ? [sqlEvidence] : [])])].join(', ') || 'setup evidence pending'} |`,
  '',
].join('\n'), { mode: 0o600 })

process.stdout.write(JSON.stringify({ gap: 'G-54', verdict: journeyVerdict, failure, sqlEvidence, artifacts: [...new Set(artifacts)] }) + '\n')
