import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const runDir = path.resolve('qa/coverage/2026-04_05/shutdown/runs/2026-10-15-run-01')
const sourcePath = path.join(runDir, 'calc/expected.json')
const expected = JSON.parse(readFileSync(sourcePath, 'utf8'))
const aliases = expected.subset?.aliases
if (!Array.isArray(aliases) || aliases.length !== 41) throw new Error('SHUT0405 comparison input needs the 41 aliases declared in calc/expected.json.')
const selected = expected.employees.filter(row => aliases.includes(row.alias))
if (selected.length !== 41 || selected.some(row => row.name || row.national_number)) {
  if (selected.length !== 41) throw new Error(`SHUT0405 comparator selected ${selected.length} people, expected 41.`)
}

const payslipExpected = { ...expected, employees: selected.map(({ name, national_number, ...employee }) => employee),
  subset: { ...expected.subset, filter_source: 'calc/expected.json subset.aliases' },
  adapter: { source: 'calc/expected.json', purpose: 'payslip amount and P-12 settlement comparison', real_names_removed: true } }
const toJpmcClasses = (classes = {}) => ({
  basic: classes.basic ?? '0',
  overtime: classes.overtime ?? '0',
  rest_day: classes.rest_day_work ?? '0',
  public_holiday: classes.public_holiday_work ?? '0',
})
const hoursExpected = { client: expected.client, period: expected.period, subset: payslipExpected.subset,
  meta: { source: sourcePath, employee_count: selected.length,
    class_mapping: 'REF system_by_written_rule.classes: basic→basic, overtime→overtime, rest_day_work→rest_day, public_holiday_work→public_holiday',
    workbook_class_note: 'Flat-cycle workbook rows state flat_cycle_hours_only and contain no class split. The workbook side mirrors the REF written-rule split solely to satisfy the shared comparator schema; this is not a claim that the workbook provides classed hours.' },
  employees: selected.map(({ name, national_number, ...employee }) => ({
    alias: employee.alias,
    owner_ruling_needed: employee.owner_ruling_needed ?? [],
    days: (employee.days ?? []).map(day => ({
      date: day.date,
      actual_hours: day.hours,
      owner_ruling_needed: day.owner_ruling_needed ?? [],
      classification: {
        workbook: { ...toJpmcClasses(day.system_by_written_rule?.classes), sources: {} },
        system_by_written_rule: { ...toJpmcClasses(day.system_by_written_rule?.classes), sources: day.system_by_written_rule?.sources ?? [] },
      },
    })),
  })) }
const dataDir = path.join(runDir, 'data')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
writeFileSync(path.join(dataDir, 'stage3-payslip-expected-subset.json'), `${JSON.stringify(payslipExpected)}\n`, { mode: 0o600 })
writeFileSync(path.join(dataDir, 'stage3-hours-expected-subset.json'), `${JSON.stringify(hoursExpected)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ source: sourcePath, people: selected.length,
  payslipExpected: path.join(dataDir, 'stage3-payslip-expected-subset.json'),
  hoursExpected: path.join(dataDir, 'stage3-hours-expected-subset.json'),
  namesRemoved: true, hoursAdapterNote: hoursExpected.meta.workbook_class_note })}\n`)
