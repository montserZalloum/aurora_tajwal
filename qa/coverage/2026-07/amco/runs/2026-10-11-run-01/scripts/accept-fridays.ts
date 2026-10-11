import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t1 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type ExpectedDay = { date: string; workbook: { total: string } }
type ExpectedEmployee = { alias: string; days: ExpectedDay[] }
type Assignment = { alias: string; person_id: string; contract_id: string; department_code: string }
type ExistingAcceptance = { person_id: string; entry_date: string; accepted_by: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO Friday-rest acceptance requires the guarded working DB and ports 3560/4733.')
}
const runDir = config.runDir
const expected = JSON.parse(readFileSync(path.join(runDir, 'calc/expected.json'), 'utf8')) as { employees: ExpectedEmployee[] }
const roster = JSON.parse(readFileSync(path.join(runDir, 'data/roster.json'), 'utf8')) as { assignments: Assignment[] }
const assignmentByAlias = new Map(roster.assignments.map(row => [row.alias, row]))
const aliasByPersonId = new Map(roster.assignments.map(row => [row.person_id, row.alias]))
const contractVersions = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('person_id',ec.person_id,'contract_id',ec.id,
    'effective_from',ec.effective_from::text,'effective_to',ec.effective_to::text,'department_code',d.code)
    ORDER BY ec.person_id,ec.effective_from),'[]'::json)
  FROM employment_contract ec JOIN department d ON d.id=ec.department_id
  WHERE ec.person_id IN (${roster.assignments.map(row => `'${row.person_id.replaceAll("'", "''")}'`).join(',')})
    AND ec.effective_from < DATE '2026-08-01'
    AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-01')
`, { name: 'amco-friday-current-contract-versions', config }).result.trim()) as Array<{
  person_id: string; contract_id: string; effective_from: string; effective_to: string | null; department_code: string
}>
const contractsByPerson = new Map<string, typeof contractVersions>()
for (const contract of contractVersions) {
  contractsByPerson.set(contract.person_id, [...(contractsByPerson.get(contract.person_id) ?? []), contract])
}
const fridayDays = expected.employees.flatMap(employee => employee.days
  .filter(day => new Date(`${day.date}T00:00:00Z`).getUTCDay() === 5 && Number(day.workbook.total) > 0)
  .map(day => ({ alias: employee.alias, date: day.date })))
if (fridayDays.length !== 177) throw new Error(`Expected 177 workbook Friday work rows; found ${fridayDays.length}.`)

const departmentRowsRaw = readonlyQuery(`
  SELECT COALESCE(json_object_agg(code, name_ar), '{}'::json)
    FROM department WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-friday-department-labels', config }).result.trim()
const departmentNames = JSON.parse(departmentRowsRaw) as Record<string, string>
const siteName = readonlyQuery(`SELECT name_ar FROM site WHERE code='AMCO-HK-SITE'`, { name: 'amco-friday-site-label', config }).result.trim()
if (!siteName || ['AMCO-D-EXP', 'AMCO-D-HK', 'AMCO-D-SV'].some(code => !departmentNames[code])) {
  throw new Error('AMCO Friday-rest acceptance could not resolve the stage-1 site/departments.')
}

const sqlAccepted = (): Array<ExistingAcceptance & { alias: string }> => {
  const raw = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('person_id',ar.person_id,'entry_date',ar.entry_date,'accepted_by',ua.login)
             ORDER BY ar.person_id,ar.entry_date),'[]'::json)
      FROM attendance_record ar
      JOIN person p ON p.id=ar.person_id
      LEFT JOIN user_account ua ON ua.id=ar.out_of_roster_accepted_by
     WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
       AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
       AND EXTRACT(DOW FROM ar.entry_date)=5 AND ar.out_of_roster
  `, { name: 'amco-friday-acceptance-current', config }).result.trim()
  return (JSON.parse(raw) as ExistingAcceptance[]).map(row => ({ ...row, alias: aliasByPersonId.get(row.person_id) ?? '' }))
}

const alreadyAccepted = new Map(sqlAccepted().map(row => [`${row.alias}|${String(row.entry_date).slice(0, 10)}`, row.accepted_by]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const uiOperations: Array<{ alias: string; date: string; departmentCode: string; httpStatus: number }> = []
const priorAccepted: string[] = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const item of fridayDays) {
    const assignment = assignmentByAlias.get(item.alias)
    if (!assignment) throw new Error(`No roster contract/dept mapping for ${item.alias}.`)
    const contract = contractsByPerson.get(assignment.person_id)?.find(row => row.effective_from <= item.date
      && (row.effective_to === null || item.date < row.effective_to))
    if (!contract || contract.department_code !== assignment.department_code) {
      throw new Error(`No current E-3 contract for ${item.alias} ${item.date} in ${assignment.department_code}.`)
    }
    const key = `${item.alias}|${item.date}`
    const priorActor = alreadyAccepted.get(key)
    if (priorActor) {
      if (priorActor !== 'U-121') throw new Error(`Friday acceptance ${key} was already recorded by ${priorActor}, not the owning U-121 role.`)
      priorAccepted.push(key)
      continue
    }
    const result = await t1.acceptOutOfRosterViaDailySheet(page, {
      personId: assignment.person_id,
      contractId: contract.contract_id,
      date: item.date,
      siteName,
      departmentName: departmentNames[assignment.department_code]!,
      departmentCode: assignment.department_code,
    }, { config })
    if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || result.contractId !== contract.contract_id) {
      throw new Error(`T-2 Friday acceptance failed for ${key}: ${JSON.stringify({ status: result.status, acceptedVisible: result.acceptedVisible, contractId: result.contractId })}`)
    }
    uiOperations.push({ alias: item.alias, date: item.date, departmentCode: assignment.department_code, contractId: contract.contract_id, httpStatus: result.status })
    if (uiOperations.length % 25 === 0) process.stdout.write(`AMCO Friday accept progress ${uiOperations.length}/177 UI writes (plus ${priorAccepted.length} previously smoke-accepted)\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = new Map(sqlAccepted().map(row => [`${row.alias}|${String(row.entry_date).slice(0, 10)}`, row.accepted_by]))
const missing = fridayDays.filter(item => after.get(`${item.alias}|${item.date}`) !== 'U-121')
if (missing.length) throw new Error(`T-2 read-only SQL found ${missing.length} Friday work records not accepted by U-121; sample=${JSON.stringify(missing.slice(0, 5))}`)
const output = {
  actor: 'U-121/site supervisor',
  sourceRows: fridayDays.length,
  uiOperationCount: uiOperations.length + priorAccepted.length,
  newlyAcceptedThroughUi: uiOperations.length,
  alreadyAcceptedByUiSmoke: priorAccepted,
  restDayAcceptancePath: '@tajwal/e2e/actions t1.acceptOutOfRosterViaDailySheet on T-2',
  actionResultCounts: { http200: uiOperations.filter(item => item.httpStatus === 200).length },
  sqlConfirmedByOwningRole: fridayDays.length - missing.length,
  remainingUnaccepted: missing.length,
  rows: fridayDays.map(item => ({ ...item, accepted_by: after.get(`${item.alias}|${item.date}`) ?? null })),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/friday-rest-acceptances.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ sourceRows: output.sourceRows, uiOperationCount: output.uiOperationCount, newlyAcceptedThroughUi: output.newlyAcceptedThroughUi, alreadyAcceptedByUiSmoke: output.alreadyAcceptedByUiSmoke.length, sqlConfirmedByOwningRole: output.sqlConfirmedByOwningRole, remainingUnaccepted: output.remainingUnaccepted })}\n`)
