import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type ExpectedDay = { date: string; classification: { system_by_written_rule: { rest_day: string } } }
type ExpectedEmployee = { alias: string; site: string[]; days: ExpectedDay[] }
type RegisteredPerson = { alias: string; jobNumber: string }
type HomeSiteConvention = { alias: string; site: string }
type AttendanceRow = { id: string; personId: string; alias: string; date: string; siteName: string; contractId: string; outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null; payableSeconds: number }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'JPMC T-2 rest-day acceptance requires the guarded working DB and 3580/4753 stack.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: ExpectedEmployee[] }
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const homeSiteConventions = JSON.parse(readFileSync(path.join(runDir, 'data/world-setup-readback.json'), 'utf8')) as { siteConventions: HomeSiteConvention[] }
const homeSiteByAlias = new Map(homeSiteConventions.siteConventions.map(({ alias, site }) => [alias, site]))
const selectedAliases = new Set(['J02', 'J07', 'J08', 'J09', 'J10', 'J21'])
const jobByAlias = new Map(registered.map((person) => [person.alias, person.jobNumber]))
const siteName = (employee: ExpectedEmployee) => {
  const site = homeSiteByAlias.get(employee.alias)
  if (site !== 'الأبيض' && site !== 'الشيدية') {
    throw new HarnessError('CONFIGURATION', `No resolved JPMC home-site convention for ${employee.alias}.`)
  }
  return site
}
const plans = expected.employees.filter((employee) => selectedAliases.has(employee.alias)).flatMap((employee) => employee.days.flatMap((day) => {
  const hours = Number(day.classification.system_by_written_rule.rest_day)
  return hours > 0 ? [{ alias: employee.alias, jobNumber: jobByAlias.get(employee.alias), personName: `موظف ضمان ${employee.alias}`, siteName: siteName(employee), departmentName: 'Belt JPMC', date: day.date, hours: hours.toFixed(2) }] : []
}))
if (plans.length !== 21 || new Set(plans.map((plan) => plan.alias)).size !== 6 || plans.some((plan) => !plan.jobNumber)) {
  throw new HarnessError('CONFIGURATION', `JPMC REF expected exactly 21 off-pattern worked person-days for the six OT-AUTH aliases; got ${plans.length}.`)
}
const personIds = registered.map((person) => `'${person.jobNumber.replace(/'/g, "''")}'`).join(',')
const personAliasByJob = new Map(registered.map((person) => [person.jobNumber, person.alias]))
const personRecordsRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',p.id,'jobNumber',p.master_job_number) ORDER BY p.master_job_number),'[]'::json)::text
  FROM person p WHERE p.master_job_number IN (${personIds})
`, { name: 'jpmc-t2-rest-person-readback', config }).result.trim()
const personRecords = JSON.parse(personRecordsRaw) as Array<{ id: string; jobNumber: string }>
const personIdByJob = new Map(personRecords.map((person) => [person.jobNumber, person.id]))
if (personRecords.length !== 27 || plans.some((plan) => !personIdByJob.has(plan.jobNumber!))) throw new HarnessError('DATABASE', `JPMC T-2 person readback expected all 27 registered people, got ${personRecords.length}.`)
const supervisorId = readonlyQuery(`SELECT id FROM user_account WHERE login='U-121' AND status='active' LIMIT 1`, { name: 'jpmc-t2-rest-site-supervisor-id', config }).result.trim()
if (!supervisorId) throw new HarnessError('DATABASE', 'Active U-121 site supervisor account was not found.')
const filters = plans.map((plan) => `(${personIdByJob.has(plan.jobNumber!) ? `ar.person_id='${personIdByJob.get(plan.jobNumber!)}'` : 'FALSE'} AND ar.entry_date=DATE '${plan.date}')`).join(' OR ')
const beforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',ar.id,'personId',ar.person_id,'jobNumber',p.master_job_number,
    'name',p.name_ar,'date',ar.entry_date::text,'siteName',s.name_ar,'contractId',ar.employment_contract_id,
    'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedAt',ar.out_of_roster_accepted_at,
    'payableSeconds',ar.payable_seconds) ORDER BY ar.entry_date,p.master_job_number),'[]'::json)::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN site s ON s.id=ar.site_id
  WHERE ${filters}
`, { name: 'jpmc-t2-rest-attendance-before', config }).result.trim()
const beforeRows = JSON.parse(beforeRaw) as AttendanceRow[]
if (beforeRows.length !== plans.length || beforeRows.some((row) => !row.outOfRoster || row.payableSeconds !== 0)) {
  throw new HarnessError('DATABASE', `JPMC rest-day acceptance preflight requires 21 unaccepted out-of-roster records with zero currently payable seconds: ${JSON.stringify({ rows: beforeRows.length, outOfRoster: beforeRows.filter((row) => row.outOfRoster).length, alreadyPayable: beforeRows.filter((row) => row.payableSeconds !== 0).length })}.`)
}
const beforeByKey = new Map(beforeRows.map((row) => [`${row.personId}:${row.date}`, row]))

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const accepted: Array<Record<string, unknown>> = []
const alreadyAccepted: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const [index, plan] of plans.entries()) {
    const personId = personIdByJob.get(plan.jobNumber!)!
    const row = beforeByKey.get(`${personId}:${plan.date}`)
    if (!row) throw new HarnessError('DATABASE', `No attendance readback for ${plan.alias} ${plan.date}.`)
    if (row.acceptedBy) {
      alreadyAccepted.push({ alias: plan.alias, date: plan.date, attendanceId: row.id, acceptedBy: row.acceptedBy, acceptedAt: row.acceptedAt })
      continue
    }
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId,
      date: plan.date,
      siteName: plan.siteName,
      departmentName: plan.departmentName,
      contractId: row.contractId,
    }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage1-t2-jpmc-first-rest-acceptance' }
      : index === plans.length - 1
        ? { config, evidence: 'shot', evidenceKey: 'stage1-t2-jpmc-last-rest-acceptance' }
        : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-2 JPMC out-of-roster acceptance failed for ${plan.alias} ${plan.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ alias: plan.alias, date: plan.date, hours: plan.hours, attendanceId: row.id, contractId: row.contractId, siteName: plan.siteName, status: result.status, acceptedVisible: result.acceptedVisible, actor: 'U-121' })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',ar.id,'personId',ar.person_id,'jobNumber',p.master_job_number,
    'name',p.name_ar,'date',ar.entry_date::text,'siteName',s.name_ar,'outOfRoster',ar.out_of_roster,
    'acceptedBy',ar.out_of_roster_accepted_by,'acceptedAt',ar.out_of_roster_accepted_at,'payableSeconds',ar.payable_seconds)
    ORDER BY ar.entry_date,p.master_job_number),'[]'::json)::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN site s ON s.id=ar.site_id
  WHERE ${filters}
`, { name: 'jpmc-t2-rest-attendance-after', config }).result.trim()
const afterRows = JSON.parse(afterRaw) as AttendanceRow[]
const planByKey = new Map(plans.map((plan) => [`${personIdByJob.get(plan.jobNumber!)}:${plan.date}`, plan]))
const wrongPayable = afterRows.filter((row) => {
  const plan = planByKey.get(`${row.personId}:${row.date}`)
  return !plan || row.payableSeconds !== Number(plan.hours) * 3600
})
if (afterRows.length !== plans.length || afterRows.some((row) => !row.outOfRoster || row.acceptedBy !== supervisorId || !row.acceptedAt) || wrongPayable.length) {
  throw new HarnessError('DATABASE', `T-2 JPMC rest-day SQL readback is incomplete or payable hours differ from REF: ${JSON.stringify({ rows: afterRows.length, accepted: afterRows.filter((row) => !!row.acceptedBy).length, wrongPayable: wrongPayable.map((row) => ({ jobNumber: row.jobNumber, date: row.date, payableSeconds: row.payableSeconds, expectedSeconds: (Number(planByKey.get(`${row.personId}:${row.date}`)?.hours) || 0) * 3600 })) })}.`)
}
const output = {
  database: config.expectedDb,
  actor: 'U-121/site supervisor; owning role',
  sourceConvention: 'Accepted only the REF-listed off-pattern worked dates; SALARY pattern remains the schedule authority, including J02/J07 Roster disagreements.',
  expectedCount: plans.length,
  acceptedCount: accepted.length,
  alreadyAcceptedCount: alreadyAccepted.length,
  expectedHours: plans.reduce((sum, plan) => sum + Number(plan.hours), 0),
  accepted,
  alreadyAccepted,
  databaseReadback: afterRows.map((row) => ({ ...row, alias: personAliasByJob.get(row.jobNumber) ?? null })),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage1-t2-jpmc-rest-day-acceptances.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS T-2 JPMC rest-day acceptances ${JSON.stringify({ database: output.database, expected: output.expectedCount, accepted: output.acceptedCount, alreadyAccepted: output.alreadyAcceptedCount, hours: output.expectedHours })}\n`)
