import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_gas05_202605'
if (config.expectedDb !== database || config.apiPort !== 3620 || config.appPort !== 4793) {
  throw new HarnessError('CONFIGURATION', 'GAS05 input preparation requires the guarded 3620/4793 stack configuration.')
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
  pay_type: 'monthly' | 'daily'
  pattern_code: { value: string }
  required_hours: { value: string }
  salary_money_columns: Record<string, { value: string | null; source?: { cell?: string } }>
}
const inputPath = path.resolve(config.runDir, '../../reference/employees.json')
const source = JSON.parse(readFileSync(inputPath, 'utf8')) as { employees: SourceEmployee[] }
const shiftGroups: Record<string, string[]> = {
  GAS1: ['G01', 'G03', 'G07', 'G10', 'G16'],
  GAS2: ['G04', 'G08', 'G09', 'G11', 'G14', 'G15', 'G17'],
}
const dailyAliases = ['G02', 'G05', 'G06', 'G12', 'G13']
const hireDateAliases = ['G01', 'G03', 'G04', 'G07', 'G08', 'G09', 'G10', 'G15', 'G16', 'G17']
const advances: Record<string, number> = { G01: 100, G04: 70, G07: 50, G08: 200, G09: 50, G15: 50, G17: 50 }

if (source.employees.length !== 17 || source.employees[0]?.alias !== 'G01' || source.employees.at(-1)?.alias !== 'G17') {
  throw new HarnessError('CONFIGURATION', 'GAS input must contain exactly G01–G17 in source order.')
}
const inputAliases = source.employees.map((person) => person.alias)
if (new Set(inputAliases).size !== 17 || new Set(source.employees.map((person) => person.employee_number.value)).size !== 17) {
  throw new HarnessError('CONFIGURATION', 'GAS source aliases and employee numbers must each be unique.')
}
const mapped = source.employees.map((person) => {
  const attendanceType = person.attendance_type.value
  const monthly = attendanceType === 'شفتات'
  const expectedPattern = monthly
    ? Object.entries(shiftGroups).find(([, aliases]) => aliases.includes(person.alias))?.[0]
    : dailyAliases.includes(person.alias) ? 'K' : undefined
  if (!expectedPattern || person.department.value !== 'GAS CYLINDER' || person.job_title.value !== null) {
    throw new HarnessError('CONFIGURATION', `Source identity, department, title, or roster mapping is incomplete for ${person.alias}.`)
  }
  if (monthly && person.pattern_code.value !== expectedPattern) {
    throw new HarnessError('CONFIGURATION', `${person.alias} source pattern ${person.pattern_code.value} differs from ruling ${expectedPattern}.`)
  }
  if (!monthly && !dailyAliases.includes(person.alias)) {
    throw new HarnessError('CONFIGURATION', `${person.alias} is a daily-wage person outside the ruling list.`)
  }
  const monthlySalary = person.salary_money_columns.C?.value
  const generalAllowance = person.salary_money_columns.D?.value
  if (!monthlySalary || !Number.isFinite(Number(monthlySalary))) throw new HarnessError('CONFIGURATION', `SALARY C is missing for ${person.alias}.`)
  if (monthly && Number(monthlySalary) !== (person.alias === 'G11' ? 300 : 290)) {
    throw new HarnessError('CONFIGURATION', `${person.alias} monthly salary differs from the GAS05 ruling.`)
  }
  if (monthly && Number(generalAllowance) !== (person.alias === 'G11' ? 50 : 40)) {
    throw new HarnessError('CONFIGURATION', `${person.alias} general allowance differs from the GAS05 ruling.`)
  }
  if (!monthly && (Number(person.required_hours.value) !== 248 || Number(generalAllowance ?? 0) !== 0)) {
    throw new HarnessError('CONFIGURATION', `${person.alias} daily-wage hours or allowance differ from the GAS05 ruling.`)
  }
  const payRate = monthly ? String(Number(monthlySalary)) : '14'
  return {
    alias: person.alias,
    personName: person.name.value,
    employeeNumber: person.employee_number.value,
    salaryRow: person.salary_row,
    attendanceRow: person.attendance_row,
    department: person.department.value,
    rawJobTitle: person.job_title.value,
    jobTitle: 'عامل',
    jobTitleConvention: 'CONVENTION JOB-TITLE — SALARY!AT is blank; use Sheet1!AK “عامل” (SI-019).',
    attendanceType,
    payType: monthly ? 'monthly' : 'daily',
    patternCode: expectedPattern,
    requiredHoursFromSource: Number(person.required_hours.value),
    contractKey: `${person.alias}-P`,
    contractRole: 'primary',
    contractStart: '2026-05-01',
    contractEnd: null,
    payRate,
    expectedPayRateKind: monthly ? 'monthly' : 'daily',
    payRateUnitRuling: monthly ? 'JOD/month' : 'JOD/day for an 8-hour day (14 JOD / 8 h = 1.75 JOD/hour)',
    payRateSource: monthly ? person.salary_money_columns.C?.source?.cell ?? `SALARY!C${person.salary_row}` : 'CONVENTION daily rate 14 JOD/8 h',
    sourceMonthlySalaryNotUsedForDailyRate: monthly ? null : Number(monthlySalary),
    allowanceGeneralJod: monthly ? String(Number(generalAllowance)) : null,
    allowanceSource: monthly ? person.salary_money_columns.D?.source?.cell ?? `SALARY!D${person.salary_row}` : null,
    advanceAmountJod: advances[person.alias] ?? null,
    hireDate: hireDateAliases.includes(person.alias) ? '2026-01-01' : null,
  }
})

if (mapped.filter((person) => person.payType === 'monthly').length !== 12
  || mapped.filter((person) => person.payType === 'daily').length !== 5
  || mapped.filter((person) => person.patternCode === 'GAS1').length !== 5
  || mapped.filter((person) => person.patternCode === 'GAS2').length !== 7
  || mapped.filter((person) => person.patternCode === 'K').length !== 5
  || mapped.filter((person) => person.hireDate !== null).length !== 10
  || mapped.reduce((sum, person) => sum + (person.advanceAmountJod ?? 0), 0) !== 570) {
  throw new HarnessError('CONFIGURATION', 'GAS source cohort does not match the 17-person, 12-shift/5-daily, 10-hire-date, 570 JOD advance ruling.')
}

const output = {
  database,
  source: path.relative(config.worktree, inputPath),
  client: 'شركة العطارات للتشغيل والصيانة (OMCO)',
  site: 'العطارات — مشروع الغاز',
  department: 'GAS CYLINDER',
  jobTitle: 'عامل',
  contractConvention: '17 one-contract-per-person primary contracts; start 2026-05-01; no end date; payroll only.',
  dailyRateConvention: 'E-3 daily amount entered as 14 JOD/day for 8 hours; hourly equivalent 1.75 JOD/hour.',
  hireDateConvention: 'CONVENTION HIRE-PLACEHOLDER; set by E-2 before SS and E-9.',
  advanceConvention: 'CONVENTION ADV-BL; current advance principal equals the single May 2026 instalment.',
  shiftGroups,
  dailyAliases,
  people: mapped,
}
const outputPath = path.join(config.runDir, 'data/gas05-setup-map.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS GAS05 input map ${JSON.stringify({ database, people: mapped.length, monthly: 12, daily: 5, hireDatePlaceholders: 10, currentAdvancesJod: 570, output: 'data/gas05-setup-map.json' })}\n`)
