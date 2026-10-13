import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type Attendance = { id: string; personId: string; contractId: string; date: string; deviceSeconds: number; payableSeconds: number; outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null; voidedByReattribution: boolean }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 T-2 rest acceptance requires tajwal_qa_cem05_202605 and ports 3600/4773.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; personId: string; contract: { contractId: string } }>
}
const source = [
  ['M33', '2026-05-01', 8], ['M13', '2026-05-15', 16], ['M23', '2026-05-15', 8], ['M33', '2026-05-15', 8],
  ['M35', '2026-05-15', 16], ['M33', '2026-05-22', 16], ['M35', '2026-05-22', 16], ['M38', '2026-05-22', 16],
] as const
const byAlias = new Map(world.persons.map(person => [person.alias, person]))
const plan = source.map(([alias, date, hours]) => {
  const person = byAlias.get(alias)
  if (!person) throw new HarnessError('CONFIGURATION', `Rest-day source ${alias} is absent from the accepted 60-person world.`)
  return { alias, personId: person.personId, contractId: person.contract.contractId, date, hours, source: 'punches/README.md § Source off-pattern work' }
})
const rowPredicate = plan.map(row => `(person_id='${row.personId.replaceAll("'", "''")}' AND employment_contract_id='${row.contractId.replaceAll("'", "''")}' AND entry_date=DATE '${row.date}')`).join(' OR ')
const readAttendance = (name: string) => {
  const raw = readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('id',id,'personId',person_id,'contractId',employment_contract_id,
      'date',entry_date::text,'deviceSeconds',device_seconds,'payableSeconds',payable_seconds,'outOfRoster',out_of_roster,
      'acceptedBy',out_of_roster_accepted_by,'acceptedAt',out_of_roster_accepted_at,'voidedByReattribution',voided_by_reattribution)
      ORDER BY entry_date,person_id),'[]'::json)::text
    FROM attendance_record WHERE site_id='${world.siteDepartment.siteId.replaceAll("'", "''")}' AND (${rowPredicate})
  `, { name, config })
  return { rows: JSON.parse(raw.result.trim()) as Attendance[], sqlEvidence: raw.path }
}
const before = readAttendance('stage3-cem05-rest-day-before')
const beforeByKey = new Map(before.rows.filter(row => !row.voidedByReattribution).map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const supervisorRaw = readonlyQuery(`SELECT id FROM user_account WHERE login='U-121' AND status='active' LIMIT 1`, { name: 'stage3-cem05-rest-supervisor', config }).result.trim()
const supervisorId = supervisorRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!supervisorId) throw new HarnessError('DATABASE', 'Active U-121 site supervisor was not found.')
for (const row of plan) {
  const attendance = beforeByKey.get(`${row.personId}:${row.contractId}:${row.date}`)
  if (!attendance || attendance.deviceSeconds !== row.hours * 3600 || !attendance.outOfRoster || attendance.payableSeconds !== 0) {
    throw new HarnessError('DATABASE', `Rest-day source row does not match one unaccepted CEM05 out-of-roster attendance record: ${JSON.stringify({ plan: row, attendance: attendance ?? null })}.`)
  }
  if (attendance.acceptedBy && (attendance.acceptedBy !== supervisorId || attendance.payableSeconds !== row.hours * 3600)) {
    throw new HarnessError('DATABASE', `Existing rest-day acceptance differs from the exact U-121 convention: ${JSON.stringify({ plan: row, attendance })}.`)
  }
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const accepted: Array<Record<string, unknown>> = []
const alreadyAccepted: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const [index, row] of plan.entries()) {
    const attendance = beforeByKey.get(`${row.personId}:${row.contractId}:${row.date}`)!
    if (attendance.acceptedBy) {
      alreadyAccepted.push({ ...row, attendanceId: attendance.id, acceptedBy: 'U-121', acceptedAt: attendance.acceptedAt })
      continue
    }
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId: row.personId, date: row.date, siteName: world.scope.site, departmentName: world.scope.department, contractId: row.contractId,
    }, index === 0 || index === plan.length - 1
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage3-t2-cem05-first-rest-acceptance' : 'stage3-t2-cem05-last-rest-acceptance' }
      : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-2 rest acceptance failed for ${row.alias} ${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ ...row, attendanceId: attendance.id, actor: 'U-121/site supervisor', status: result.status, acceptedVisible: result.acceptedVisible })
  }
} finally { await closeContext(context); await browser.close() }
const after = readAttendance('stage3-cem05-rest-day-after')
const afterByKey = new Map(after.rows.filter(row => !row.voidedByReattribution).map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const mismatches = plan.flatMap(row => {
  const attendance = afterByKey.get(`${row.personId}:${row.contractId}:${row.date}`)
  return !attendance || attendance.deviceSeconds !== row.hours * 3600 || !attendance.outOfRoster || attendance.payableSeconds !== row.hours * 3600
    || attendance.acceptedBy !== supervisorId || !attendance.acceptedAt ? [{ plan: row, attendance: attendance ?? null }] : []
})
if (plan.length !== 8 || plan.reduce((sum, row) => sum + row.hours, 0) !== 104 || after.rows.length !== 8 || mismatches.length) {
  throw new HarnessError('DATABASE', `CEM05 T-2 rest readback expected 8 cells / 104h; mismatches=${JSON.stringify(mismatches)}.`)
}
const report = { database: config.expectedDb, convention: 'Exactly the eight M rest-day source cells, each accepted by owning site-supervisor role U-121.',
  expectedCount: 8, expectedHours: 104, createdCount: accepted.length, alreadyAcceptedCount: alreadyAccepted.length, accepted, alreadyAccepted, plan, databaseReadback: after.rows,
  sqlEvidence: [before.sqlEvidence, after.sqlEvidence] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cem05-rest-day-acceptances.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, expectedCount: report.expectedCount, expectedHours: report.expectedHours, createdCount: report.createdCount, alreadyAcceptedCount: report.alreadyAcceptedCount, mismatches: mismatches.length })}\n`)
