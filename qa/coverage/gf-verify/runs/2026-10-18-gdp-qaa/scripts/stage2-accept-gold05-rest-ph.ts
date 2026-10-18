import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'
import { saveShot } from './gdpa-helpers.js'

type SidecarEntry = { alias: string; date: string; hours: string; expected_classification?: string }
type Attendance = {
  id: string; personId: string; contractId: string; date: string; deviceSeconds: number; payableSeconds: number
  outOfRoster: boolean; acceptedBy: string | null; acceptedByLogin: string | null; acceptedAt: string | null
  voidedByReattribution: boolean; attendanceType: string; rosterDayKind: string | null
}

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gdpa_gold05_imp' || config.apiPort !== 3761 || config.appPort !== 4961) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 T-2 acceptance requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const sourceDir = path.resolve(config.worktree, 'qa/coverage/2026-05/golden/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(sourceDir, 'system/world.json'), 'utf8')) as {
  scope: { site: { id: string; nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ id: string; alias: string; jobNumber: string }>
  contracts: Array<{ id: string; alias: string; attendanceType: string }>
}
const input = JSON.parse(readFileSync(path.join(sourceDir, '../../punches/ot-and-acceptances.json'), 'utf8')) as {
  rest_day_work_acceptances: SidecarEntry[]; rest_day_work_total_hours: string
  public_holiday_work_acceptances: SidecarEntry[]; public_holiday_work_total_hours: string
  g64_k_ph_calendar_overlay_dates: Array<SidecarEntry & { cash_delta_if_g64_overlay_applied_jod?: string; cash_basis?: string }>
  g64_k_ph_overlay_hours_total: string
}
const phDates = ['2026-05-25', '2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']
const dailyAliases = new Set(['D11', 'D12', 'D13'])
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const contractByAlias = new Map(world.contracts.map(contract => [contract.alias, contract]))
const personById = new Map(world.persons.map(person => [person.id, person]))
const contractById = new Map(world.contracts.map(contract => [contract.id, contract]))
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const dates = [...new Set([...phDates, ...input.rest_day_work_acceptances.map(row => row.date),
  ...input.public_holiday_work_acceptances.map(row => row.date), ...input.g64_k_ph_calendar_overlay_dates.map(row => row.date)])].sort()
const dateList = dates.map(date => `DATE ${q(date)}`).join(',')
const siteId = world.scope.site.id.replaceAll("'", "''")
const deptId = world.scope.department.id.replaceAll("'", "''")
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
  WHERE ar.site_id='${siteId}' AND ar.department_id='${deptId}' AND ar.entry_date IN (${dateList})
    AND NOT ar.voided_by_reattribution AND ar.device_seconds>0
`, { name: 'stage2-gold05-rest-ph-acceptance-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; records: Attendance[] }
if (before.database !== config.expectedDb) throw new HarnessError('DATABASE', `Acceptance preflight connected to ${before.database}.`)
const liveRecords = before.records
const recordByKey = new Map(liveRecords.map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const personFor = (alias: string) => {
  const person = personByAlias.get(alias)
  const contract = contractByAlias.get(alias)
  if (!person || !contract) throw new HarnessError('CONFIGURATION', `Acceptance source alias is absent from world: ${alias}.`)
  return { person, contract }
}
const makeTarget = (entry: SidecarEntry, kind: 'rest_day_work' | 'public_holiday_work', expectedRosterKind?: 'rest' | 'public_holiday' | 'work') => {
  const { person, contract } = personFor(entry.alias)
  const row = recordByKey.get(`${person.id}:${contract.id}:${entry.date}`)
  const expectedSeconds = Math.round(Number(entry.hours) * 3600)
  const patternDayKind = row?.rosterDayKind ?? null
  const expectedKind = expectedRosterKind ?? (kind === 'public_holiday_work' ? 'public_holiday' : 'rest')
  if (!row || row.deviceSeconds !== expectedSeconds || patternDayKind !== expectedKind) {
    throw new HarnessError('DATABASE', `GOLD05 ${kind} source attendance differs from its accepted person/contract/day-class input: ${JSON.stringify({ entry, row: row ?? null, patternDayKind })}.`)
  }
  if (!row.outOfRoster || (!row.acceptedBy && row.payableSeconds !== 0)
    || (row.acceptedBy && (row.acceptedByLogin !== 'QA-GOLD05-SUPERVISOR' || row.payableSeconds !== expectedSeconds))) {
    throw new HarnessError('DATABASE', `GOLD05 ${kind} was not an unaccepted zero-pay row or the exact scoped-supervisor acceptance: ${JSON.stringify({ entry, row })}.`)
  }
  return { ...row, alias: entry.alias, jobNumber: person.jobNumber, acceptanceKind: kind, expectedHours: entry.hours, patternDayKind,
    source: 'punches/ot-and-acceptances.json', ruling: kind === 'rest_day_work' ? 'GOLD05 rest-day acceptance input' : 'GOLD05 M/S1 PH-date acceptance input' }
}
const restPlan = input.rest_day_work_acceptances.map(entry => makeTarget(entry, 'rest_day_work'))
const shiftPhPlan = input.public_holiday_work_acceptances.map(entry => makeTarget(entry, 'public_holiday_work'))
const kPhPlan = input.g64_k_ph_calendar_overlay_dates.map(entry => {
  if (!dailyAliases.has(entry.alias) || !phDates.includes(entry.date)) throw new HarnessError('CONFIGURATION', `G-64 source row is outside the K holiday overlay: ${JSON.stringify(entry)}.`)
  const target = makeTarget(entry, 'public_holiday_work', 'work')
  if (target.attendanceType !== 'يوميات') throw new HarnessError('DATABASE', `G-64 target is not daily wage: ${JSON.stringify(target)}.`)
  return { ...target, source: 'punches/ot-and-acceptances.json G-64 list', existingGap: 'G-64',
    ruling: 'G-64: A-8 legal-entity calendar overlays PH 25–30 May onto K; accept each listed positive K work date.' }
})
const targets = [...restPlan, ...shiftPhPlan, ...kPhPlan]
const expectedRestCents = restPlan.reduce((sum, row) => sum + Number(row.deviceSeconds), 0)
const expectedPhCents = shiftPhPlan.reduce((sum, row) => sum + Number(row.deviceSeconds), 0)
if (restPlan.length !== 16 || expectedRestCents !== Math.round(165 * 3600)
  || shiftPhPlan.length !== 22 || expectedPhCents !== Math.round(285 * 3600)
  || kPhPlan.length !== 12 || kPhPlan.reduce((sum,row) => sum + Number(row.deviceSeconds),0) !== Math.round(153 * 3600)
  || input.rest_day_work_total_hours !== '165.0' || input.public_holiday_work_total_hours !== '285.0' || input.g64_k_ph_overlay_hours_total !== '153'
  || new Set(targets.map(row => `${row.personId}:${row.contractId}:${row.date}`)).size !== targets.length) {
  throw new HarnessError('CONFIGURATION', `GOLD05 acceptance sidecar totals changed: rest=${restPlan.length}/${expectedRestCents / 3600}h, shift PH=${shiftPhPlan.length}/${expectedPhCents / 3600}h, K-G64=${kPhPlan.length}.`)
}
if (!kPhPlan.length) throw new HarnessError('DATABASE', 'No positive K work was found on the 25–30 May G-64 PH overlay dates.')
const supervisorLogin = 'QA-GOLD05-SUPERVISOR'
const supervisorIdRaw = readonlyQuery(`SELECT id FROM user_account WHERE login=${q(supervisorLogin)} AND status='active' LIMIT 1`,
  { name: 'stage2-gold05-rest-ph-supervisor', config }).result.trim()
const supervisorId = supervisorIdRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!supervisorId) throw new HarnessError('DATABASE', `Active scoped owning-role supervisor ${supervisorLogin} was not found.`)

const outputPath = path.join(runDir, 'data/stage2-gold05-rest-ph-acceptances.json')
const planReport = { database: config.expectedDb, checkpoint: 'before acceptance', sqlEvidence: beforeRaw.path,
  counts: { rest: restPlan.length, shiftPh: shiftPhPlan.length, kG64: kPhPlan.length, total: targets.length },
  hours: { rest: (expectedRestCents / 3600).toFixed(2), shiftPh: (expectedPhCents / 3600).toFixed(2), kG64: (kPhPlan.reduce((sum, row) => sum + row.deviceSeconds, 0) / 3600).toFixed(2) },
  targets }
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(planReport, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: supervisorLogin })
const accepted: Array<Record<string, unknown>> = []
const alreadyAccepted = targets.filter(row => row.acceptedBy).map(row => ({ alias: row.alias, date: row.date, acceptanceKind: row.acceptanceKind,
  attendanceId: row.id, acceptedBy: row.acceptedByLogin, acceptedAt: row.acceptedAt, source: row.source, ruling: row.ruling }))
try {
  const page = await loginAs(context, supervisorLogin, config)
  const pending = targets.filter(row => !row.acceptedBy)
  for (const [index, row] of pending.entries()) {
    const person = personById.get(row.personId)!
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId: row.personId, contractId: row.contractId, date: row.date,
      siteName: world.scope.site.nameAr, departmentName: world.scope.department.nameAr,
    }, { config })
    if (index === 0 || index === pending.length - 1) await saveShot(page, row.alias, index === 0
      ? 'stage2-t2-gold05-first-rest-ph-acceptance' : 'stage2-t2-gold05-last-rest-ph-acceptance')
    if (result.status < 200 || result.status >= 300 || result.contractId !== row.contractId) {
      throw new ProductError('API_NON_2XX', `T-2 ${row.acceptanceKind} acceptance failed for ${row.alias}/${row.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ alias: row.alias, jobNumber: person.jobNumber, date: row.date, acceptanceKind: row.acceptanceKind,
      hours: row.expectedHours, attendanceId: row.id, attendanceType: row.attendanceType, source: row.source, ruling: row.ruling,
      actor: supervisorLogin, status: result.status, acceptedVisible: result.acceptedVisible, contractId: result.contractId })
  }
} finally { await closeContext(context); await browser.close() }

const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'records',COALESCE(json_agg(json_build_object('id',ar.id,'personId',p.id,'contractId',ec.id,'date',ar.entry_date::text,
      'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,'outOfRoster',ar.out_of_roster,
      'acceptedBy',ar.out_of_roster_accepted_by,'acceptedByLogin',accepted.login,'acceptedAt',ar.out_of_roster_accepted_at,
      'voidedByReattribution',ar.voided_by_reattribution,'attendanceType',ec.attendance_type,'rosterDayKind',dc.roster_day_kind)
      ORDER BY p.master_job_number,ar.entry_date),'[]'::json))::text
  FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN employment_contract ec ON ec.id=ar.employment_contract_id
    LEFT JOIN user_account accepted ON accepted.id=ar.out_of_roster_accepted_by
    LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
  WHERE ar.site_id='${siteId}' AND ar.department_id='${deptId}' AND ar.entry_date IN (${dateList})
    AND NOT ar.voided_by_reattribution AND ar.device_seconds>0
`, { name: 'stage2-gold05-rest-ph-acceptance-after', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; records: Attendance[] }
const afterByKey = new Map(after.records.map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const mismatches = targets.flatMap(target => {
  const current = afterByKey.get(`${target.personId}:${target.contractId}:${target.date}`)
  return !current || current.deviceSeconds !== target.deviceSeconds || current.payableSeconds !== current.deviceSeconds
    || !current.outOfRoster || current.acceptedBy !== supervisorId || current.acceptedByLogin !== supervisorLogin || !current.acceptedAt
    ? [{ alias: target.alias, date: target.date, expectedSeconds: target.deviceSeconds, current: current ?? null }] : []
})
if (after.database !== config.expectedDb || mismatches.length) {
  throw new HarnessError('DATABASE', `GOLD05 acceptance readback mismatch: ${JSON.stringify(mismatches.slice(0, 10))}.`)
}
const acceptedRows = targets.map(target => {
  const current = afterByKey.get(`${target.personId}:${target.contractId}:${target.date}`)!
  return { alias: target.alias, date: target.date, acceptanceKind: target.acceptanceKind, hours: target.expectedHours,
    attendanceId: current.id, attendanceType: current.attendanceType, dayClass: current.rosterDayKind ?? target.patternDayKind,
    deviceSeconds: current.deviceSeconds, payableSeconds: current.payableSeconds, acceptedBy: current.acceptedByLogin,
    acceptedAt: current.acceptedAt, source: target.source, ruling: target.ruling }
})
const report = { ...planReport, checkpoint: 'accepted and read back', actor: 'QA-GOLD05-SUPERVISOR / scoped site supervisor',
  expectedCount: targets.length, acceptedThisExecution: accepted.length, alreadyAcceptedAtStart: alreadyAccepted.length,
  created: accepted, alreadyAccepted, readback: acceptedRows,
  acceptedCount: acceptedRows.length,
  acceptedHours: { rest: (restPlan.reduce((sum, row) => sum + Number(row.deviceSeconds), 0) / 3600).toFixed(2),
    shiftPh: (shiftPhPlan.reduce((sum, row) => sum + Number(row.deviceSeconds), 0) / 3600).toFixed(2),
    kG64: (kPhPlan.reduce((sum, row) => sum + Number(row.deviceSeconds), 0) / 3600).toFixed(2) },
  sqlEvidence: [beforeRaw.path, afterRaw.path], valid: acceptedRows.length === targets.length && !mismatches.length }
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, counts: report.counts, acceptedCount: report.acceptedCount,
  acceptedHours: report.acceptedHours, mismatches: mismatches.length, valid: report.valid })}\n`)
if (!report.valid) throw new HarnessError('DATABASE', `GOLD05 acceptance verification failed after T-2 writes.`)
