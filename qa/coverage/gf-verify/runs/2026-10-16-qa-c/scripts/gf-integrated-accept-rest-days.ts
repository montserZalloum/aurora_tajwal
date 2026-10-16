import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../tools/e2e/errors.js'

type DayContract = { contract: string; salary_row: number; actual_hours: string | null; roster_hours: string | null }
type RefDay = { date: string; contracts: DayContract[] }
type RefEmployee = { alias: string; expected_classification_by_day: RefDay[] }
type Attendance = { id: string; personId: string; contractId: string; date: string; deviceSeconds: number; payableSeconds: number; outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null; voidedByReattribution: boolean }
type Plan = { alias: string; personId: string; contractId: string; contractKey: string; date: string; hours: number; salaryRow: number }

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'CEMO T-2 rest acceptance requires the guarded gfvc July world on ports 3743/4943.')
}
const runDir = config.runDir
const sourceRunDir = path.resolve(runDir, '../../../2026-07/cementra-other/runs/2026-10-13-run-01')
const expected = JSON.parse(readFileSync(path.join(sourceRunDir, 'calc/expected.json'), 'utf8')) as { employees: RefEmployee[] }
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  persons: Array<{ id: string; alias: string }>
  contracts: Array<{ id: string; alias: string; salaryRow: number; contractKey: string; contractRole: string; siteId: string }>
}
const queueDetails = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-queue-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; alias: string | null; entryDate: string; period: string; status: string }>
}
const c07Result = JSON.parse(readFileSync(path.join(runDir, 'data/g62-e3-work-code-correction.json'), 'utf8')) as {
  readback: { c07WrongOrAmbiguousMatch: number }
}
const c07Gate = { summary: { misattributedSegments: c07Result.readback.c07WrongOrAmbiguousMatch } }
const personByAlias = new Map(world.persons.map(person => [person.alias, person]))
const contractByRow = new Map(world.contracts.map(contract => [`${contract.alias}:${contract.salaryRow}`, contract]))
const plans: Plan[] = expected.employees.flatMap(employee => employee.expected_classification_by_day.flatMap(day => day.contracts.flatMap(source => {
  const hours = source.actual_hours === null ? 0 : Number(source.actual_hours)
  if (hours <= 0 || source.roster_hours !== null) return []
  const person = personByAlias.get(employee.alias)
  const contract = contractByRow.get(`${employee.alias}:${source.salary_row}`)
  if (!person || !contract) throw new HarnessError('CONFIGURATION', `CEMO rest-day plan does not map to a person/contract: ${employee.alias} row ${source.salary_row}.`)
  return [{ alias: employee.alias, personId: person.id, contractId: contract.id, contractKey: contract.contractKey,
    date: day.date, hours, salaryRow: source.salary_row }]
})))
if (plans.length !== 34 || plans.reduce((sum, plan) => sum + plan.hours, 0) !== 288) {
  throw new HarnessError('CONFIGURATION', `CEMO rest convention expects 34 contract Fridays / 288h; got ${plans.length} / ${plans.reduce((sum, row) => sum + row.hours, 0)}.`)
}
const scopePredicate = plans.map(plan => `(person_id='${plan.personId.replaceAll("'", "''")}' AND employment_contract_id='${plan.contractId.replaceAll("'", "''")}' AND entry_date=DATE '${plan.date}')`).join(' OR ')
const beforeRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'personId',person_id,'contractId',employment_contract_id,
    'date',entry_date::text,'deviceSeconds',device_seconds,'payableSeconds',payable_seconds,
    'outOfRoster',out_of_roster,'acceptedBy',out_of_roster_accepted_by,'acceptedAt',out_of_roster_accepted_at,
    'voidedByReattribution',voided_by_reattribution) ORDER BY entry_date,person_id,employment_contract_id),'[]'::json)::text
  FROM attendance_record WHERE site_id='${world.contracts[0]!.siteId.replaceAll("'", "''")}'
    AND entry_date>=DATE '2026-07-01' AND entry_date<DATE '2026-08-01' AND (${scopePredicate})
`, { name: 'stage3-cemo-rest-day-attendance-before', config }).result.trim()
const before = JSON.parse(beforeRaw) as Attendance[]
const attendanceByKey = new Map<string, Attendance[]>()
for (const row of before.filter(row => !row.voidedByReattribution)) {
  const key = `${row.personId}:${row.contractId}:${row.date}`
  attendanceByKey.set(key, [...(attendanceByKey.get(key) ?? []), row])
}
const queuedByAliasDate = new Map<string, string[]>()
for (const item of queueDetails.items.filter(item => item.kind === 'attribution_ambiguous' && item.period === '2026-07' && item.status === 'open')) {
  const key = `${item.alias}:${item.entryDate}`
  queuedByAliasDate.set(key, [...(queuedByAliasDate.get(key) ?? []), item.id])
}
const eligible: Array<{ plan: Plan; attendance: Attendance }> = []
const blocked: Array<Record<string, unknown>> = []
for (const plan of plans) {
  const rows = attendanceByKey.get(`${plan.personId}:${plan.contractId}:${plan.date}`) ?? []
  if (!rows.length) {
    blocked.push({ ...plan, reason: 'no attendance row attributed to this contract; attribution_ambiguous item remains open', queueItemIds: queuedByAliasDate.get(`${plan.alias}:${plan.date}`) ?? [] })
    continue
  }
  if (rows.length !== 1) {
    blocked.push({ ...plan, reason: `expected one attendance row for exact contract-day but read ${rows.length}`, attendanceRows: rows })
    continue
  }
  const row = rows[0]!
  if (row.deviceSeconds !== plan.hours * 3600 || !row.outOfRoster || row.payableSeconds !== 0) {
    blocked.push({ ...plan, reason: 'the day-level record does not match the contract-specific Friday input; not accepted', attendanceRow: row })
    continue
  }
  eligible.push({ plan, attendance: row })
}
if (c07Gate.summary.misattributedSegments !== 0) throw new HarnessError('CONFIGURATION', 'Stage-3 C07 work-code gate must have zero misattributed segments before Friday acceptance.')
if (eligible.length !== plans.length || blocked.length !== 0) {
  throw new HarnessError('DATABASE', `T-2 must be able to accept all 34 source-matching Friday contract rows; eligible=${eligible.length}, blocked=${blocked.length}: ${JSON.stringify(blocked.slice(0, 5))}.`)
}
const supervisorIdRaw = readonlyQuery(`SELECT id FROM user_account WHERE login='U-121' AND status='active' LIMIT 1`, { name: 'stage3-cemo-rest-site-supervisor-id', config }).result.trim()
const supervisorId = supervisorIdRaw.split(/\r?\n/).map(value => value.trim()).filter(Boolean).at(-1)
if (!supervisorId) throw new HarnessError('DATABASE', 'Active CEMO U-121 site supervisor was not found.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const accepted: Array<Record<string, unknown>> = []
const alreadyAccepted: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-121', config)
  for (const [index, { plan, attendance }] of eligible.entries()) {
    if (attendance.acceptedBy) {
      if (attendance.acceptedBy !== supervisorId || attendance.payableSeconds !== plan.hours * 3600) {
        throw new HarnessError('DATABASE', `Existing CEMO rest acceptance differs from U-121 or the input hours: ${JSON.stringify({ plan, attendance })}.`)
      }
      alreadyAccepted.push({ ...plan, attendanceId: attendance.id, acceptedBy: attendance.acceptedBy, acceptedAt: attendance.acceptedAt })
      continue
    }
    const result = await t2.acceptOutOfRosterViaDailySheet(page, {
      personId: plan.personId, date: plan.date, siteName: 'سمنترا — الأقسام الأخرى',
      departmentName: 'الراجحي-اقسام', contractId: plan.contractId,
    }, index === 0
      ? { config, evidence: 'shot', evidenceKey: 'stage3-t2-cemo-first-rest-acceptance' }
      : index === eligible.length - 1
        ? { config, evidence: 'shot', evidenceKey: 'stage3-t2-cemo-last-rest-acceptance' }
        : { config })
    if (result.status < 200 || result.status >= 300 || result.contractId !== plan.contractId) {
      throw new ProductError('API_NON_2XX', `CEMO T-2 rest acceptance failed for ${plan.alias}/${plan.contractKey} ${plan.date}: ${JSON.stringify(result)}.`, { status: result.status })
    }
    accepted.push({ ...plan, attendanceId: attendance.id, actor: 'U-121', status: result.status, acceptedVisible: result.acceptedVisible, contractId: result.contractId })
  }
} finally { await closeContext(context); await browser.close() }
const afterRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'personId',person_id,'contractId',employment_contract_id,
    'date',entry_date::text,'deviceSeconds',device_seconds,'payableSeconds',payable_seconds,
    'outOfRoster',out_of_roster,'acceptedBy',out_of_roster_accepted_by,'acceptedAt',out_of_roster_accepted_at,
    'voidedByReattribution',voided_by_reattribution) ORDER BY entry_date,person_id,employment_contract_id),'[]'::json)::text
  FROM attendance_record WHERE site_id='${world.contracts[0]!.siteId.replaceAll("'", "''")}'
    AND entry_date>=DATE '2026-07-01' AND entry_date<DATE '2026-08-01' AND (${scopePredicate})
`, { name: 'stage3-cemo-rest-day-attendance-after', config }).result.trim()
const after = JSON.parse(afterRaw) as Attendance[]
const afterByKey = new Map(after.filter(row => !row.voidedByReattribution).map(row => [`${row.personId}:${row.contractId}:${row.date}`, row]))
const wrongAfter = eligible.map(({ plan }) => ({ plan, row: afterByKey.get(`${plan.personId}:${plan.contractId}:${plan.date}`) }))
  .filter(({ plan, row }) => !row || row.deviceSeconds !== plan.hours * 3600 || !row.outOfRoster
    || row.payableSeconds !== plan.hours * 3600 || row.acceptedBy !== supervisorId || !row.acceptedAt)
if (wrongAfter.length) throw new HarnessError('DATABASE', `CEMO T-2 Friday readback has mismatches: ${JSON.stringify(wrongAfter.slice(0, 8))}.`)
const acceptedHours = eligible.reduce((sum, row) => sum + row.plan.hours, 0)
if (accepted.length + alreadyAccepted.length !== 34 || acceptedHours !== 288) {
  throw new HarnessError('DATABASE', `T-2 must read back all 34 Friday contract rows / 288h: ${JSON.stringify({ accepted: accepted.length, alreadyAccepted: alreadyAccepted.length, acceptedHours })}.`)
}
const output = {
  database: config.expectedDb, actor: 'U-121/site supervisor; owning T-2 acceptance role',
  expected: { contractDayCount: plans.length, hours: 288 }, eligibleCount: eligible.length,
  acceptedCount: accepted.length, alreadyAcceptedCount: alreadyAccepted.length, acceptedHours,
  accepted, alreadyAccepted, blockedByAttribution: blocked, databaseReadback: after,
  classification: 'Each Friday contract-day row was read back with one attendance record matching its source hours and its own CEMO-P/CEMO-S work-code attribution; U-121 accepted all 34 workbook Friday contract rows through T-2.',
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/gf-integrated-rest-day-acceptances.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: output.database, expectedContractDays: plans.length, expectedHours: 288, eligibleCount: eligible.length, acceptedCount: accepted.length, alreadyAcceptedCount: alreadyAccepted.length, acceptedHours, blockedCount: blocked.length })}\n`)
