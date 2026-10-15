import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

type SidecarEntry = { alias: string; date: string; hours: string; expected_classification?: string }
type Attendance = { id: string; personId: string; contractId: string; date: string; deviceSeconds: number; payableSeconds: number;
  outOfRoster: boolean; acceptedBy: string | null; acceptedByLogin: string | null; acceptedAt: string | null;
  voidedByReattribution: boolean; attendanceType: string; rosterDayKind: string | null }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_maint05_202605' || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 T-2 acceptance requires the guarded working DB and API/app ports 3640/4813.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world2.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string }>
}
const input = JSON.parse(readFileSync(path.join(runDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  rest_day_work_acceptances: SidecarEntry[]; rest_day_work_acceptance_totals: { items: number; hours: string }
  public_holiday_work_acceptances: SidecarEntry[]; public_holiday_work_acceptance_totals: { items: number; hours: string }
}
const acceptedPhDates = new Set(['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30'])
if (input.rest_day_work_acceptances.length !== 24 || input.rest_day_work_acceptance_totals.items !== 24
  || input.rest_day_work_acceptance_totals.hours !== '242' || input.public_holiday_work_acceptances.length !== 133
  || input.public_holiday_work_acceptance_totals.items !== 133 || input.public_holiday_work_acceptance_totals.hours !== '1215.5') {
  throw new HarnessError('CONFIGURATION', 'MAINT05 T-2 inputs differ from the accepted REF rest/PH sidecar totals.')
}
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const contractByAlias = new Map(world.contracts.map(contract => [contract.alias, contract]))
const personById = new Map(world.persons.map(person => [person.id, person]))
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const siteId = world.scope.site.id.replaceAll("'", "''")
const departmentId = world.scope.department.id.replaceAll("'", "''")
const restInput = input.rest_day_work_acceptances.map(row => ({ ...row, acceptanceKind: 'rest_day_work' as const }))
const phInput = input.public_holiday_work_acceptances.map(row => ({ ...row, acceptanceKind: 'public_holiday_work' as const }))
const sourceRows = [...restInput, ...phInput]
const keys = sourceRows.map(row => `${row.alias}:${row.date}`)
if (new Set(keys).size !== sourceRows.length || phInput.some(row => !acceptedPhDates.has(row.date))) {
  throw new HarnessError('CONFIGURATION', 'MAINT05 rest/PH plan must be unique and every PH date must be 25–30 May.')
}
const dates = [...new Set(sourceRows.map(row => row.date))].sort()
const dateList = dates.map(date => `DATE ${q(date)}`).join(',')
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('id',ar.id,'personId',p.id,'alias',p.master_job_number,
      'contractId',ec.id,'date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
      'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedByLogin',accepted.login,
      'acceptedAt',ar.out_of_roster_accepted_at,'voidedByReattribution',ar.voided_by_reattribution,
      'attendanceType',ec.attendance_type,'rosterDayKind',dc.roster_day_kind)
      ORDER BY p.master_job_number,ar.entry_date),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN user_account accepted ON accepted.id=ar.out_of_roster_accepted_by
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}' AND ar.entry_date IN (${dateList})
    AND NOT ar.voided_by_reattribution AND ar.device_seconds>0
`, { name: 'stage2-maint05-rest-ph-acceptance-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; records: Attendance[] }
if (before.database !== config.expectedDb) throw new HarnessError('DATABASE', `T-2 acceptance preflight connected to ${before.database}.`)
const recordByKey = new Map(before.records.map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const plans = sourceRows.map(entry => {
  const person = personByAlias.get(entry.alias)
  const contract = contractByAlias.get(entry.alias)
  if (!person || !contract) throw new HarnessError('CONFIGURATION', `T-2 acceptance source alias is absent from world: ${entry.alias}.`)
  const row = recordByKey.get(`${person.id}:${contract.id}:${entry.date}`)
  const expectedSeconds = Math.round(Number(entry.hours) * 3600)
  const expectedDayClass = entry.acceptanceKind === 'public_holiday_work' ? 'public_holiday' : 'rest'
  if (!row || row.deviceSeconds !== expectedSeconds || row.rosterDayKind !== expectedDayClass) {
    throw new HarnessError('DATABASE', `T-2 source attendance differs from REF person/contract/day-class input: ${JSON.stringify({ entry, row: row ?? null, expectedDayClass })}.`)
  }
  if (!row.outOfRoster || (!row.acceptedBy && row.payableSeconds !== 0)
    || (row.acceptedBy && (row.acceptedByLogin !== 'QA-MAINT05-SUPERVISOR' || row.payableSeconds !== expectedSeconds))) {
    throw new HarnessError('DATABASE', `T-2 row was not an unaccepted zero-pay record or the exact supervisor acceptance: ${JSON.stringify({ entry, row })}.`)
  }
  return { ...row, alias: entry.alias, jobNumber: person.jobNumber, acceptanceKind: entry.acceptanceKind,
    expectedHours: entry.hours, expectedSeconds, expectedDayClass, source: 'punches/ot-and-acceptances.json' }
})
const restPlan = plans.filter(row => row.acceptanceKind === 'rest_day_work')
const phPlan = plans.filter(row => row.acceptanceKind === 'public_holiday_work')
const restSeconds = restPlan.reduce((sum, row) => sum + row.deviceSeconds, 0)
const phSeconds = phPlan.reduce((sum, row) => sum + row.deviceSeconds, 0)
if (restSeconds !== 242 * 3600 || phSeconds !== 1215.5 * 3600) {
  throw new HarnessError('CONFIGURATION', `MAINT05 T-2 seconds totals differ: rest=${restSeconds / 3600}, PH=${phSeconds / 3600}.`)
}
const supervisorLogin = 'QA-MAINT05-SUPERVISOR'
const supervisorIdRaw = readonlyQuery(`SELECT id FROM user_account WHERE login=${q(supervisorLogin)} AND status='active' LIMIT 1`,
  { name: 'stage2-maint05-t2-supervisor', config }).result.trim()
const supervisorId = supervisorIdRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!supervisorId) throw new HarnessError('DATABASE', `Active owning-role supervisor ${supervisorLogin} was not found.`)

const outputPath = path.join(runDir, 'data/stage2-maint05-rest-ph-acceptances.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: supervisorLogin })
const accepted: Array<Record<string, unknown>> = []
const alreadyAccepted = plans.filter(row => row.acceptedBy).map(row => ({ alias: row.alias, date: row.date,
  acceptanceKind: row.acceptanceKind, attendanceId: row.id, acceptedBy: row.acceptedByLogin, acceptedAt: row.acceptedAt }))
let failure: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, supervisorLogin, config)
  const pending = plans.filter(row => !row.acceptedBy)
  for (const [index, row] of pending.entries()) {
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId: row.personId, contractId: row.contractId, date: row.date,
      siteName: world.scope.site.nameAr, departmentName: world.scope.department.nameAr,
    }, index === 0 || index === pending.length - 1
      ? { config, evidence: 'shot', evidenceKey: index === 0 ? 'stage2-t2-maint05-first-rest-ph-acceptance' : 'stage2-t2-maint05-last-rest-ph-acceptance' }
      : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-2 ${row.acceptanceKind} acceptance failed for ${row.alias}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ alias: row.alias, jobNumber: row.jobNumber, date: row.date, acceptanceKind: row.acceptanceKind,
      hours: row.expectedHours, attendanceId: row.id, source: row.source, actor: supervisorLogin,
      status: result.status, acceptedVisible: result.acceptedVisible, contractId: result.contractId })
    if ((accepted.length + alreadyAccepted.length) % 10 === 0 || index === pending.length - 1) {
      process.stdout.write(`${JSON.stringify({ progress: accepted.length + alreadyAccepted.length, total: plans.length, alias: row.alias, date: row.date })}\n`)
    }
  }
} catch (error) {
  failure = { errorName: error instanceof Error ? error.name : 'UnknownError',
    errorKind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
    message: error instanceof Error ? error.message : String(error) }
} finally { await closeContext(context); await browser.close() }

const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('id',ar.id,'personId',p.id,'alias',p.master_job_number,
      'contractId',ec.id,'date',ar.entry_date::text,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
      'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedByLogin',accepted.login,
      'acceptedAt',ar.out_of_roster_accepted_at,'voidedByReattribution',ar.voided_by_reattribution,
      'attendanceType',ec.attendance_type,'rosterDayKind',dc.roster_day_kind)
      ORDER BY p.master_job_number,ar.entry_date),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN user_account accepted ON accepted.id=ar.out_of_roster_accepted_by
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${departmentId}' AND ar.entry_date IN (${dateList})
    AND NOT ar.voided_by_reattribution AND ar.device_seconds>0
`, { name: 'stage2-maint05-rest-ph-acceptance-after', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; records: Attendance[] }
const afterByKey = new Map(after.records.map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const mismatches = plans.flatMap(target => {
  const current = afterByKey.get(`${target.personId}:${target.contractId}:${target.date}`)
  return !current || current.deviceSeconds !== target.deviceSeconds || current.payableSeconds !== current.deviceSeconds
    || !current.outOfRoster || current.acceptedBy !== supervisorId || current.acceptedByLogin !== supervisorLogin || !current.acceptedAt
    ? [{ alias: target.alias, date: target.date, expectedSeconds: target.deviceSeconds, current: current ?? null }] : []
})
const acceptedRows = plans.map(target => {
  const current = afterByKey.get(`${target.personId}:${target.contractId}:${target.date}`)!
  return { alias: target.alias, date: target.date, acceptanceKind: target.acceptanceKind, hours: target.expectedHours,
    attendanceId: current.id, attendanceType: current.attendanceType, dayClass: current.rosterDayKind,
    deviceSeconds: current.deviceSeconds, payableSeconds: current.payableSeconds, acceptedBy: current.acceptedByLogin, acceptedAt: current.acceptedAt }
})
const report = { database: config.expectedDb, checkpoint: 'accepted and read back', actor: `${supervisorLogin} / scoped site supervisor`,
  convention: 'T-2 acceptances for the 24 REF rest-day dates (242 h) and 133 PH dates (1,215.5 h).',
  counts: { rest: restPlan.length, publicHoliday: phPlan.length, total: plans.length },
  hours: { rest: (restSeconds / 3600).toFixed(2), publicHoliday: (phSeconds / 3600).toFixed(2) },
  acceptedThisExecution: accepted.length, alreadyAcceptedAtStart: alreadyAccepted.length, acceptedCount: acceptedRows.length,
  acceptedHours: { rest: (restSeconds / 3600).toFixed(2), publicHoliday: (phSeconds / 3600).toFixed(2) },
  created: accepted, alreadyAccepted, readback: acceptedRows, mismatches, failure,
  sqlEvidence: [beforeRaw.path, afterRaw.path], valid: after.database === config.expectedDb && acceptedRows.length === 157 && !mismatches.length && !failure }
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, counts: report.counts, acceptedCount: report.acceptedCount,
  acceptedHours: report.acceptedHours, acceptedThisExecution: accepted.length, mismatches: mismatches.length, failure, valid: report.valid })}\n`)
if (!report.valid) throw new HarnessError('DATABASE', `MAINT05 T-2 acceptance verification failed: ${JSON.stringify({ counts: report.counts, mismatches: mismatches.length, failure })}.`)
