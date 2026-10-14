import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gold05_202605'
if (config.expectedDb !== database || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 input preparation requires the guarded 3630/4803 stack configuration.')
}

type SourceEmployee = {
  alias: string
  salary_row: number
  attendance_row: number
  employee_number: { value: string }
  name: { value: string }
  department: { value: string }
  job_title: { value: string | null }
  attendance_type: { value: string }
  pattern_code: { value: string }
  salary_money_columns: Record<string, { value: string | null; source?: { cell?: string } }>
  annual_leave: { summary_columns: { AI: { value: string | null } } }
  sick_leave: { summary_columns: { AI: { value: string | null } } }
}

const inputPath = path.resolve(config.runDir, '../../reference/employees.json')
const source = JSON.parse(readFileSync(inputPath, 'utf8')) as { employees: SourceEmployee[] }
const dailyPatterns = {
  M: {
    shift: 'M', start: '08:00', end: '16:00', crossesMidnight: false, hours: 8,
    cycleDays: 7, cycleAnchor: '2026-05-02', onDays: 6, offDays: 1,
    workDates: [2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 16, 17, 18, 19, 20, 21, 23, 24, 25, 26, 27, 28, 30, 31],
    restDates: [1, 8, 15, 22, 29], requiredHours: 168, rosterHours: 208,
  },
  S1: {
    shift: 'S1', start: '06:00', end: '22:00', crossesMidnight: false, hours: 16,
    cycleDays: 14, cycleAnchor: '2026-04-26', onDays: 7, offDays: 7,
    workDates: [1, 2, 10, 11, 12, 13, 14, 15, 16, 24, 25, 26, 27, 28, 29, 30],
    restDates: [3, 4, 5, 6, 7, 8, 9, 17, 18, 19, 20, 21, 22, 23, 31], requiredHours: 160, rosterHours: 256,
  },
  S2: {
    shift: 'S2', start: '14:00', end: '06:00', crossesMidnight: true, hours: 16,
    cycleDays: 14, cycleAnchor: '2026-05-03', onDays: 7, offDays: 7,
    workDates: [3, 4, 5, 6, 7, 8, 9, 17, 18, 19, 20, 21, 22, 23, 31],
    restDates: [1, 2, 10, 11, 12, 13, 14, 15, 16, 24, 25, 26, 27, 28, 29, 30], requiredHours: 240, rosterHours: 240,
  },
  K: {
    shift: 'K', start: '08:00', end: '20:00', crossesMidnight: false, hours: 12,
    cycleDays: 31, cycleAnchor: '2026-05-01', workDates: Array.from({ length: 31 }, (_, index) => index + 1).filter((day) => ![1, 8, 27, 29].includes(day)),
    restDates: [1, 8, 27, 29], requiredHours: 324, rosterHours: 324,
  },
} as const

const nominalDayHours: Record<string, number> = { M: 8, S1: 16, S2: 16, K: 12 }
const socialSecurityThresholdDays: Record<string, number> = {
  D01: 16, D02: 16, D03: 12, D04: 8, D05: 8, D06: 16, D07: 16, D08: 16, D09: 16, D10: 8,
}
const enrolledAliases = Object.keys(socialSecurityThresholdDays)
const hirePlaceholderAliases = new Set(['D01','D02','D03','D04','D05','D06','D07','D08','D09','D10','D11','D12'])
const leaveRequests = [
  { alias: 'D01', type: 'annual', from: '2026-05-02', to: '2026-05-02', hours: 8 },
  { alias: 'D02', type: 'annual', from: '2026-05-31', to: '2026-05-31', hours: 8 },
  { alias: 'D07', type: 'annual', from: '2026-05-12', to: '2026-05-12', hours: 8 },
  { alias: 'D07', type: 'annual', from: '2026-05-13', to: '2026-05-13', hours: 8 },
  { alias: 'D07', type: 'annual', from: '2026-05-14', to: '2026-05-14', hours: 8 },
  { alias: 'D09', type: 'annual', from: '2026-05-06', to: '2026-05-06', hours: 8 },
  { alias: 'D10', type: 'annual', from: '2026-05-06', to: '2026-05-06', hours: 8 },
  { alias: 'D03', type: 'sick', from: '2026-05-23', to: '2026-05-23', hours: 8 },
  { alias: 'D03', type: 'sick', from: '2026-05-24', to: '2026-05-24', hours: 8 },
  { alias: 'D10', type: 'sick', from: '2026-05-16', to: '2026-05-16', hours: 8 },
  { alias: 'D10', type: 'sick', from: '2026-05-23', to: '2026-05-23', hours: 8 },
  { alias: 'D10', type: 'sick', from: '2026-05-24', to: '2026-05-24', hours: 8 },
]

if (source.employees.length !== 14 || source.employees[0]?.alias !== 'D01' || source.employees.at(-1)?.alias !== 'D14') {
  throw new HarnessError('CONFIGURATION', 'Golden source must contain exactly D01–D14 in source order.')
}
const aliases = source.employees.map((person) => person.alias)
if (new Set(aliases).size !== 14 || new Set(source.employees.map((person) => person.employee_number.value)).size !== 14) {
  throw new HarnessError('CONFIGURATION', 'Golden aliases and employee numbers must each be unique.')
}

const people = source.employees.map((person) => {
  const attendanceType = person.attendance_type.value
  const patternCode = person.pattern_code.value as keyof typeof dailyPatterns
  const rawDepartment = person.department.value || (person.alias === 'D14' ? 'شركة المثلث الذهبي' : '')
  if (!['M', 'S1', 'S2', 'K'].includes(patternCode) || rawDepartment !== 'شركة المثلث الذهبي') {
    throw new HarnessError('CONFIGURATION', `Golden source department or pattern mapping is incomplete for ${person.alias}.`)
  }
  const expectedAttendance = patternCode === 'K' ? 'يوميات' : patternCode === 'M' ? 'شهري' : 'شفتات'
  if (attendanceType !== expectedAttendance) throw new HarnessError('CONFIGURATION', `${person.alias} attendance type conflicts with ${patternCode}.`)
  const basic = person.salary_money_columns.C?.value
  if (!basic || !Number.isFinite(Number(basic))) throw new HarnessError('CONFIGURATION', `SALARY C is missing for ${person.alias}.`)
  const generalAllowance = person.salary_money_columns.D?.value
  const personalAllowance = person.salary_money_columns.BB?.value
  if (generalAllowance != null || personalAllowance != null) throw new HarnessError('CONFIGURATION', `${person.alias} has a non-empty D/BB allowance contrary to the GOLD05 ruling.`)
  const sourceTitle = person.job_title.value?.trim() ?? ''
  const jobTitle = person.alias === 'D14' ? 'عامل' : ['D04', 'D05'].includes(person.alias) ? 'أمن بوابة' : sourceTitle
  if (!jobTitle) throw new HarnessError('CONFIGURATION', `Job title is blank outside the D14 convention for ${person.alias}.`)
  const hireDate = hirePlaceholderAliases.has(person.alias) ? '2026-01-01' : '2026-05-01'
  const openingAnnualHours = person.annual_leave.summary_columns.AI.value == null ? null : Number(person.annual_leave.summary_columns.AI.value)
  const openingSickHours = person.sick_leave.summary_columns.AI.value == null ? null : Number(person.sick_leave.summary_columns.AI.value)
  return {
    alias: person.alias,
    personName: person.name.value.trim(),
    employeeNumber: person.employee_number.value,
    salaryRow: person.salary_row,
    attendanceRow: person.attendance_row,
    departmentRaw: rawDepartment,
    department: 'عام',
    departmentConvention: 'CONVENTION DEPT-INPUT: workbook AS repeats the company name; create «عام».',
    rawJobTitle: person.job_title.value,
    jobTitle,
    jobTitleConvention: person.alias === 'D14' ? 'CONVENTION JOB-TITLE: blank source title → «عامل».' : null,
    attendanceType,
    patternCode,
    pattern: dailyPatterns[patternCode],
    requiredHoursFromSource: dailyPatterns[patternCode].requiredHours,
    contractKey: `${person.alias}-P`,
    contractRole: 'primary',
    contractStart: '2026-05-01',
    contractEnd: null,
    payRate: String(Number(basic)),
    payRateKind: patternCode === 'K' ? 'daily' : 'monthly',
    payRateUnit: patternCode === 'K' ? 'JOD/day source base C; daily_wage salary_div_days ÷27 ÷12' : 'JOD/month',
    payRateSource: person.salary_money_columns.C?.source?.cell ?? `SALARY!C${person.salary_row}`,
    sourceGeneralAllowance: null,
    sourcePersonalAllowance: null,
    advanceAmountJod: 0,
    personalAllowance: null,
    hireDate,
    hireDateReason: ['D01','D02','D03','D04','D05','D06','D07','D08','D09','D10','D11','D12'].includes(person.alias)
      ? 'QA placeholder — hire date is a client input (Golden May 2026 coverage)' : null,
    openingLeaveBalances: {
      annual: openingAnnualHours == null ? null : { sourceHours: openingAnnualHours, nominalDayHours: nominalDayHours[patternCode]!, days: openingAnnualHours / nominalDayHours[patternCode]! },
      sick: openingSickHours == null ? null : { sourceHours: openingSickHours, nominalDayHours: nominalDayHours[patternCode]!, days: openingSickHours / nominalDayHours[patternCode]! },
    },
    ss: {
      enrolled: enrolledAliases.includes(person.alias),
      registeredWage: enrolledAliases.includes(person.alias) ? String(Number(basic)) : null,
      thresholdDays: socialSecurityThresholdDays[person.alias] ?? null,
    },
  }
})

const counts = {
  monthly: people.filter((person) => person.patternCode === 'M').length,
  shiftsS1: people.filter((person) => person.patternCode === 'S1').length,
  shiftsS2: people.filter((person) => person.patternCode === 'S2').length,
  daily: people.filter((person) => person.patternCode === 'K').length,
  enrolled: people.filter((person) => person.ss.enrolled).length,
  leaveRequests: leaveRequests.length,
}
if (people.length !== 14 || counts.monthly !== 9 || counts.shiftsS1 !== 1 || counts.shiftsS2 !== 1
  || counts.daily !== 3 || counts.enrolled !== 10 || counts.leaveRequests !== 12) {
  throw new HarnessError('CONFIGURATION', `Golden mapping count mismatch: ${JSON.stringify(counts)}.`)
}

const output = {
  database,
  source: path.relative(config.worktree, inputPath),
  client: 'شركة المثلث الذهبي',
  legalEntity: { nameAr: 'تجوال', code: 'TAJWAL', isDefault: true, status: 'active', ruling: 'Use p0 default employing entity; Golden Triangle is the client.' },
  site: 'موقع المثلث الذهبي — غير مسمى',
  department: 'عام',
  departmentRaw: 'شركة المثلث الذهبي',
  billing: { payrollOnly: true, workPackages: 0, priceLists: 0, billedContracts: 0, note: 'Billability is unknown; no billing configuration is created.' },
  contractConvention: '14 one-contract-per-person primary contracts; start 2026-05-01; no end date.',
  dailyRateConvention: 'E-3 C=450 JOD/day, then salary_div_days 450÷27÷12 = 1.388888… JOD/basic h.',
  conventions: ['CONVENTION SITE-INPUT', 'CONVENTION DEPT-INPUT', 'CONVENTION EMPLOYMENT-DATES', 'CONVENTION JOB-TITLE D14', 'CONVENTION HIRE-PLACEHOLDER', 'CONVENTION SS-BK', 'CONVENTION LEAVE-BALANCE-UNIT'],
  holidayDates: [
    { date: '2026-05-25', name: 'عيد الاستقلال', reason: 'Independence Day' },
    ...[26, 27, 28, 29, 30].map((day) => ({ date: `2026-05-${day}`, name: 'عيد الأضحى', reason: 'Eid al-Adha' })),
  ],
  leaveTypes: [
    { code: 'GOLD05-ANNUAL', nameAr: 'إجازة سنوية', kind: 'annual', paid: true, countsTowardRest: true, requiresDocument: false, carriesOver: true },
    { code: 'GOLD05-SICK', nameAr: 'إجازة مرضية', kind: 'sick', paid: true, countsTowardRest: true, requiresDocument: false, carriesOver: true, convention: 'E-9 opening-balance workflow requires leave_type.carries_over=true; p0 leave_policy.sick_carries_over remains false.' },
  ],
  leaveRequests,
  patterns: dailyPatterns,
  people,
}
const outputPath = path.join(config.runDir, 'data/gold05-setup-map.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GOLD05 input map ${JSON.stringify({ database, people: people.length, ...counts, output: 'data/gold05-setup-map.json' })}\n`)
