import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Person = { alias: string; personId: string; jobNumber: string; source: { attendanceType: string; patternCode: string }; contract: { contractId: string; attendanceType: string } }
type Attendance = {
  id: string; personId: string; contractId: string; date: string; deviceSeconds: number; payableSeconds: number
  outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null; voidedByReattribution: boolean
}

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 PH acceptance requires the guarded working DB and ports 3600/4773.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }; persons: Person[]
}
const phDates = ['2026-05-25', '2026-05-26', '2026-05-30']
const datePredicate = phDates.map(date => `DATE '${date}'`).join(',')
const siteId = world.siteDepartment.siteId.replaceAll("'", "''")
const readAttendance = (name: string) => {
  const raw = readonlyQuery(`
    SELECT json_build_object('database',current_database(),
      'records',COALESCE(json_agg(json_build_object('id',ar.id,'personId',ar.person_id,'contractId',ar.employment_contract_id,
        'date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
        'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedAt',ar.out_of_roster_accepted_at,
        'voidedByReattribution',ar.voided_by_reattribution) ORDER BY ar.entry_date,p.master_job_number),'[]'::json))::text
    FROM attendance_record ar JOIN person p ON p.id=ar.person_id
    WHERE ar.site_id='${siteId}' AND ar.entry_date IN (${datePredicate}) AND NOT ar.voided_by_reattribution
  `, { name, config }).result.trim()
  return JSON.parse(raw) as { database: string; records: Attendance[] }
}

const people = new Map(world.persons.map(person => [person.personId, person]))
const before = readAttendance('stage3-cem05-ph-attendance-before')
if (before.database !== config.expectedDb || before.records.length !== 72) {
  throw new HarnessError('DATABASE', `Expected the 72 Cementra PH-date attendance rows in the restored import: ${before.database}/${before.records.length}.`)
}
const plan = before.records.map(row => {
  const person = people.get(row.personId)
  if (!person || person.contract.contractId !== row.contractId) {
    throw new HarnessError('DATABASE', `PH attendance does not map to the accepted one-contract world: ${JSON.stringify(row)}.`)
  }
  if (!phDates.includes(row.date) || row.deviceSeconds <= 0 || !row.outOfRoster || row.payableSeconds !== 0 || row.acceptedBy || row.acceptedAt) {
    throw new HarnessError('DATABASE', `PH-date attendance was not the expected unaccepted zero-pay input: ${JSON.stringify({ alias: person.alias, row })}.`)
  }
  if (!['M', 'K'].includes(person.source.patternCode)) {
    throw new HarnessError('CONFIGURATION', `PH-date acceptance found an unexpected pattern for ${person.alias}: ${person.source.patternCode}.`)
  }
  return { ...row, alias: person.alias, jobNumber: person.jobNumber, attendanceType: person.contract.attendanceType, patternCode: person.source.patternCode }
})
const counts = Object.fromEntries(phDates.map(date => [date, plan.filter(row => row.date === date).length]))
if (Object.values(counts).reduce((sum, count) => sum + count, 0) !== 72) throw new HarnessError('CONFIGURATION', `PH-date row totals changed: ${JSON.stringify(counts)}.`)
const supervisorText = readonlyQuery(`SELECT id FROM user_account WHERE login='U-121' AND status='active' LIMIT 1`, { name: 'stage3-cem05-ph-site-supervisor', config }).result.trim()
const supervisorId = supervisorText.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!supervisorId) throw new HarnessError('DATABASE', 'Active CEM05 T-2 owning-role supervisor U-121 was not found.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const accepted: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const [index, row] of plan.entries()) {
    const person = people.get(row.personId)!
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId: row.personId, contractId: row.contractId, date: row.date,
      siteName: world.scope.site, departmentName: world.scope.department,
    }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage3-t2-cem05-ph-first-acceptance' }
      : index === plan.length - 1
        ? { config, evidence: 'shot', evidenceKey: 'stage3-t2-cem05-ph-last-acceptance' }
        : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-2 PH acceptance failed for ${row.alias}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ alias: row.alias, jobNumber: row.jobNumber, date: row.date, attendanceType: row.attendanceType,
      patternCode: row.patternCode, deviceSeconds: row.deviceSeconds, actor: 'U-121/site supervisor', status: result.status,
      acceptedVisible: result.acceptedVisible, contractId: result.contractId })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readAttendance('stage3-cem05-ph-attendance-after')
const afterById = new Map(after.records.map(row => [row.id, row]))
const mismatches = plan.flatMap(input => {
  const current = afterById.get(input.id)
  if (!current || current.payableSeconds !== current.deviceSeconds || !current.acceptedBy || !current.acceptedAt) {
    return [{ alias: input.alias, date: input.date, expectedDeviceSeconds: input.deviceSeconds, current }]
  }
  if (current.acceptedBy !== supervisorId) return [{ alias: input.alias, date: input.date, reason: 'accepting actor mismatch', current }]
  return []
})
if (after.database !== config.expectedDb || after.records.length !== 72 || mismatches.length) {
  throw new HarnessError('DATABASE', `CEM05 PH-date acceptance readback mismatch: rows=${after.records.length}, mismatches=${JSON.stringify(mismatches.slice(0, 10))}.`)
}
const byPattern = Object.fromEntries(['M', 'K'].map(pattern => [pattern, {
  rows: accepted.filter(row => row.patternCode === pattern).length,
  aliases: [...new Set(accepted.filter(row => row.patternCode === pattern).map(row => row.alias))].length,
  payableSeconds: after.records.filter(row => people.get(row.personId)?.source.patternCode === pattern).reduce((sum, row) => sum + row.payableSeconds, 0),
}]))
const output = {
  database: config.expectedDb, actor: 'U-121 / site supervisor; owning T-2 acceptance role',
  source: 'Imported workbook attendance on Independence Day and Eid work dates; three dates explicitly named by the owner ruling.',
  path: 'T-2 daily-sheet row → accept out-of-roster work (shared t2.acceptOutOfRosterViaDailySheet).',
  expectedCount: 72, acceptedCount: accepted.length, dateCounts: counts, byPattern,
  queueText: 'The T-2 readiness readback named the 25/26/30 May blockers as out_of_roster_not_accepted; use the screen-provided accept-out-of-roster control.',
  accepted, readback: after.records, remainingZeroPayRows: after.records.filter(row => phDates.includes(row.date) && row.payableSeconds === 0),
  sqlEvidence: [before, after], classification: 'Accepted M work remains holiday-classified by the calendar; accepted K work is daily-wage attendance on those PH-overlay dates. The later payroll/readback determines whether K receives a PH premium.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage3-cem05-ph-acceptances.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, expected: output.expectedCount, accepted: output.acceptedCount, dateCounts: counts, byPattern, remainingZeroPayRows: output.remainingZeroPayRows.length })}\n`)
