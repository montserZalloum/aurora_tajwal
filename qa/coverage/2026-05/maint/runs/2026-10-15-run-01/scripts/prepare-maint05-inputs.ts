import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'

type Money = { value?: string | null; source?: { cell?: string } }
type SourcePerson = {
  alias: string
  salary_row: number
  employee_number: { value: string }
  name: { value: string }
  client_job_title: { value: string | null }
  attendance_type: { value: string }
  pattern_code: { value: string }
  salary_money_columns: Record<string, Money>
}
type PatternInput = {
  code: string
  sourcePatterns: string[]
  aliases: string[]
  cycleDays: number
  anchorDate: string
  workDays: number[]
  restDays: number[]
  holidayWorkDays: number[]
  requiredHours: number
  cycleSegments: Array<{ shift: string; days: number }>
  holidayOverrides: Array<{ day: number; expected: 'work' | 'rest'; cycle: 'work' | 'rest' }>
}

const config = loadConfig()
const database = 'tajwal_qa_maint05_202605'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) {
  throw new Error('MAINT05 input preparation requires the guarded Maint May stack configuration.')
}
const worktree = config.worktree
const runDir = config.runDir
const sourcePath = path.join(worktree, 'qa/coverage/2026-05/maint/reference/employees.json')
const tablePath = path.join(worktree, 'qa/coverage/2026-05/maint/punches/README.md')
const leavePath = path.join(worktree, 'qa/coverage/2026-05/maint/punches/ot-and-acceptances.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as { employee_count: number; employees: SourcePerson[] }
const table = readFileSync(tablePath, 'utf8')
const leaveSidecar = JSON.parse(readFileSync(leavePath, 'utf8')) as {
  leave_sick_person_dates_to_enter: Array<Record<string, unknown> & { alias: string; date: string; hours: string }>
  whole_day_p5_fallbacks: Array<Record<string, unknown> & { alias: string; dates: Array<{ date: string; hours: string }> }>
}
const list = (value: string): number[] => value.split(',').map((v) => Number(v.trim())).filter(Number.isFinite)
const patterns: PatternInput[] = []
for (const line of table.split('\n')) {
  if (!line.startsWith('| R-')) continue
  const c = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((value) => value.trim())
  const code = c[0]!
  const cycleDays = Number(c[3]!.match(/(\d+)d/)?.[1])
  const workDays = list(c[4]!)
  const restDays = list(c[5]!)
  const requiredByAlias = Object.fromEntries([...c[7]!.matchAll(/(N\d{2}):(\d+)h/g)].map((m) => [m[1]!, Number(m[2])])) as Record<string, number>
  const aliases = c[2]!.split(',').map((value) => value.trim())
  const workSet = new Set(workDays)
  const cycleFlags = Array.from({ length: cycleDays }, (_, i) => workSet.has(i + 1))
  const segments: Array<{ shift: string; days: number }> = []
  for (const isWork of cycleFlags) {
    const shift = isWork ? 'maint-day-8h' : ''
    const last = segments.at(-1)
    if (last?.shift === shift) last.days++
    else segments.push({ shift, days: 1 })
  }
  const holidayWorkDays = list(c[8]!)
  const requiredHours = aliases.length ? requiredByAlias[aliases[0]!] : undefined
  if (!Number.isInteger(cycleDays) || cycleDays < 1 || !requiredHours || requiredHours !== (workDays.length - holidayWorkDays.length) * 8) {
    throw new Error(`README pattern ${code} has inconsistent cycle or required-hour input.`)
  }
  const holidayOverrides: PatternInput['holidayOverrides'] = []
  for (const day of [...workDays, ...restDays].sort((a, b) => a - b)) {
    if (day < 25 || day > 30) continue
    const cycleWork = cycleFlags[(day - 1) % cycleDays]!
    const expectedWork = workSet.has(day)
    if (cycleWork !== expectedWork) holidayOverrides.push({ day, expected: expectedWork ? 'work' : 'rest', cycle: cycleWork ? 'work' : 'rest' })
  }
  patterns.push({
    code, sourcePatterns: c[1]!.split(',').map((value) => value.trim()), aliases, cycleDays, anchorDate: '2026-05-01',
    workDays, restDays, holidayWorkDays, requiredHours, cycleSegments: segments, holidayOverrides,
  })
}
if (source.employee_count !== 42 || source.employees.length !== 42 || patterns.length !== 18) {
  throw new Error(`Expected 42 Maint people and 18 README patterns; got ${source.employees.length} and ${patterns.length}.`)
}
const patternByAlias = new Map(patterns.flatMap((pattern) => pattern.aliases.map((alias) => [alias, pattern] as const)))
const money = (employee: SourcePerson, column: string): number => {
  const raw = employee.salary_money_columns[column]?.value
  if (raw == null || raw.trim() === '') return 0
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid SALARY!${column} amount for ${employee.alias}: ${raw}`)
  return value
}
const people = source.employees.map((employee) => {
  const alias = employee.alias
  const pattern = patternByAlias.get(alias)
  if (!pattern || !employee.employee_number.value || !employee.name.value) throw new Error(`Missing alias, pattern, or identity for ${alias}.`)
  const rawTitle = employee.client_job_title?.value?.trim() ?? ''
  const jobTitle = ['N12', 'N31', 'N41'].includes(alias) ? 'فني صيانة' : rawTitle
  if (!jobTitle) throw new Error(`MP (2) job title is missing for ${alias} and no task ruling supplies it.`)
  const ssAmountRaw = employee.salary_money_columns.BK?.value
  const ssEnrolled = !['N12', 'N39', 'N41'].includes(alias) && ssAmountRaw != null && ssAmountRaw.trim() !== ''
  const ssAmount = ssEnrolled ? Number(ssAmountRaw) : 0
  const registeredWage = ssEnrolled ? Number((ssAmount / 0.075).toFixed(4)) : 0
  const personalAllowance = alias === 'N16' ? 100 : 0
  return {
    alias, contractKey: `${alias}-P`, personName: employee.name.value.trim(), employeeNumber: employee.employee_number.value,
    jobTitle, jobTitleSource: ['N12', 'N31', 'N41'].includes(alias) ? 'CONVENTION MAINT-MISSING-MP-TITLE: فني صيانة' : 'MP (2) raw title, trimmed',
    attendanceType: employee.attendance_type.value, patternCode: pattern.code, sourcePatternCode: employee.pattern_code.value,
    payRate: String(money(employee, 'C')), payRateKind: 'monthly' as const, contractStart: '2026-05-01', contractEnd: null,
    hireDate: ['N12', 'N41'].includes(alias) ? '2026-05-01' : '2026-01-01',
    hireDateReason: ['N12', 'N41'].includes(alias) ? null : 'QA placeholder — hire date is a client input (Maint May 2026 coverage)',
    money: Object.fromEntries(['C', 'D', 'BB', 'BC', 'BK', 'BL', 'BM'].map((column) => [column, column === 'BB' ? personalAllowance : money(employee, column)])),
    moneyCells: Object.fromEntries(['C', 'D', 'BB', 'BC', 'BK', 'BL', 'BM'].map((column) => [column, column === 'BB' && alias === 'N16' ? 'CONVENTION ORCHESTRATOR RULING: N16 personal 100; reference currently places 100 on N15' : employee.salary_money_columns[column]?.source?.cell ?? `${column}${employee.salary_row}`])),
    ss: { enrolled: ssEnrolled, contributionAmount: ssAmount, registeredWage, enrolledFrom: ssEnrolled ? '2026-05-01' : null },
  }
}).sort((a, b) => a.alias.localeCompare(b.alias))
const advancesCurrent = people.filter((person) => person.money.BL > 0).map((person) => ({ alias: person.alias, amount: person.money.BL, sourceCell: person.moneyCells.BL, period: '2026-05' }))
const advancesCurrentZero = people.filter((person) => person.money.BL === 0 && person.money.BM > 0).map((person) => ({ alias: person.alias, amount: 0, sourceCell: person.moneyCells.BL, reason: 'SALARY BL is zero; attempt UI plan only if E-9 accepts zero.' }))
const advancesOld = people.filter((person) => person.money.BM > 0).map((person) => ({ alias: person.alias, amount: person.money.BM, sourceCell: person.moneyCells.BM, period: '2026-05' }))
const leaveAliases = new Set(['N01', 'N07', 'N16', 'N23'])
const leaveRequests = leaveSidecar.leave_sick_person_dates_to_enter.filter((request) => leaveAliases.has(request.alias))
const n07WholeDayFallback = leaveSidecar.whole_day_p5_fallbacks.find((request) => request.alias === 'N07')
if (leaveRequests.filter((request) => request.alias === 'N01').length !== 6
  || leaveRequests.filter((request) => request.alias === 'N07').length < 1
  || leaveRequests.filter((request) => request.alias === 'N16').length !== 6
  || leaveRequests.filter((request) => request.alias === 'N23').length !== 3
  || !n07WholeDayFallback || n07WholeDayFallback.dates.length !== 3) {
  throw new Error('Maint May sick leave inputs for N01/N07/N16/N23 or the N07 whole-day fallback are incomplete.')
}
const allowances = people.flatMap((person) => [
  { alias: person.alias, scope: 'general', amount: person.money.D, sourceCell: person.moneyCells.D, prorated: true },
  ...(person.money.BB > 0 ? [{ alias: person.alias, scope: 'personal', amount: person.money.BB, sourceCell: person.moneyCells.BB, prorated: false }] : []),
  ...(person.money.BC > 0 ? [{ alias: person.alias, scope: 'purpose', amount: person.money.BC, sourceCell: person.moneyCells.BC, prorated: true, requestedKind: 'bonus' }] : []),
])
const nonzeroGeneral = allowances.filter((item) => item.scope === 'general' && item.amount > 0)
const bonuses = allowances.filter((item) => item.requestedKind === 'bonus')
const personal = allowances.filter((item) => item.scope === 'personal')
if (people.some((person) => person.attendanceType !== 'شهري' || person.payRateKind !== 'monthly')
  || people.filter((person) => person.ss.enrolled).length !== 39
  || Number(bonuses.reduce((sum, item) => sum + item.amount, 0).toFixed(2)) !== 800
  || bonuses.length !== 13 || personal.length !== 1 || personal[0]?.alias !== 'N16' || personal[0]?.amount !== 100
  || Number(advancesCurrent.reduce((sum, item) => sum + item.amount, 0).toFixed(2)) !== 4050
  || Number(advancesOld.reduce((sum, item) => sum + item.amount, 0).toFixed(2)) !== 900) {
  throw new Error(`Maint May source control totals do not match: ${JSON.stringify({ people: people.length, ss: people.filter((person) => person.ss.enrolled).length, bonusCount: bonuses.length, bonusTotal: bonuses.reduce((sum, item) => sum + item.amount, 0), personal: personal.map((item) => [item.alias, item.amount]), BL: advancesCurrent.reduce((sum, item) => sum + item.amount, 0), BM: advancesOld.reduce((sum, item) => sum + item.amount, 0), attendanceTypes: [...new Set(people.map((person) => person.attendanceType))], payKinds: [...new Set(people.map((person) => person.payRateKind))] })}`)
}
const input = {
  database, source: { reference: 'qa/coverage/2026-05/maint/reference/employees.json', punches: 'qa/coverage/2026-05/maint/punches/README.md' },
  conventions: ['SITE-INPUT', 'EMPLOYMENT-DATES', 'MP missing titles N12/N31/N41', 'CLOCKS-DAY', 'SS-BK', 'HIRE-PLACEHOLDER', 'ADV-BL', 'ADV-OLD', 'ORCHESTRATOR-CORRECTION: personal allowance BB N16 100 overrides reference row N15'],
  organization: { legalEntityCode: 'TAJWAL', clientName: 'شركة العطارات للتشغيل والصيانة (OMCO)', siteName: 'MHD صيانة — العطارات', departmentName: 'Maintenance', payrollOnly: true },
  patterns, people, allowances,
  leave: { requestRows: leaveRequests, n07WholeDayFallback, source: 'qa/coverage/2026-05/maint/punches/ot-and-acceptances.json' },
  advanceTotals: { currentBL: Number(advancesCurrent.reduce((sum, item) => sum + item.amount, 0).toFixed(2)), oldBM: Number(advancesOld.reduce((sum, item) => sum + item.amount, 0).toFixed(2)) },
  advancesCurrent, advancesCurrentZero, advancesOld,
  controls: {
    people: people.length, contracts: people.length, monthlyContracts: people.length, ssEnrolled: people.filter((person) => person.ss.enrolled).length,
    allowanceRows: allowances.length, positiveGeneralRows: nonzeroGeneral.length, personalRows: personal.length,
    bonusRows: bonuses.length, bonusTotal: bonuses.reduce((sum, item) => sum + item.amount, 0),
    currentAdvancesNonzero: advancesCurrent.length, currentAdvancesZero: advancesCurrentZero.length, oldAdvances: advancesOld.length,
  },
}
const output = path.join(runDir, 'data/maint05-setup-map.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(input, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS MAINT05 input validation ${JSON.stringify({ ...input.controls, patterns: patterns.length, BL: input.advanceTotals.currentBL, BM: input.advanceTotals.oldBM, file: 'data/maint05-setup-map.json' })}\n`)
