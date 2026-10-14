import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const runDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(runDir, 'calc/expected.json')
const outputPath = path.join(runDir, 'data/stage2-cem05-hours-expected-adapter.json')
const expected = JSON.parse(readFileSync(sourcePath, 'utf8'))
const classes = ['basic', 'overtime', 'rest_day', 'public_holiday']
const sourceValue = (items, index) => {
  const item = items?.[index]
  return item ? { sheet: item.sheet, cell: item.cell, row: item.row, column: item.column } : null
}
const mapHours = (values) => Object.fromEntries(classes.map((key) => [key, values?.[key] ?? '0']))
const employees = expected.employees.map((employee) => ({
  alias: employee.alias,
  name: employee.name,
  employee_number: employee.employee_number,
  site: employee.site,
  pay_type: employee.pay_type,
  owner_ruling_needed: employee.owner_ruling_needed ?? [],
  days: employee.expected_classification_by_day.map((day) => ({
    date: day.date,
    actual_hours: day.actual_hours ?? '0',
    owner_ruling_needed: day.owner_ruling_needed ?? [],
    classification: {
      workbook: {
        ...mapHours(day.workbook),
        sources: Object.fromEntries(classes.map((key, index) => [key, sourceValue(day.workbook?.sources, index)]).filter(([, value]) => value)),
      },
      system_by_written_rule: {
        ...mapHours(day.system_by_written_rule),
        sources: { original: day.system_by_written_rule?.sources ?? [], basis: day.system_by_written_rule?.basis ?? null },
      },
    },
  })),
}))
const adapter = {
  schema_version: expected.schema_version,
  client: expected.client,
  period: expected.period,
  timezone: expected.timezone,
  currency: expected.currency,
  basis: expected.basis,
  rounding: expected.rounding,
  owner_ruling_needed: expected.owner_ruling_needed,
  source_adapter: {
    source: 'calc/expected.json',
    source_sha256: createHash('sha256').update(readFileSync(sourcePath)).digest('hex'),
    purpose: 'Project CEM05 expected person-day classes into compare_hours.py payroll-only schema; values are copied unchanged from CEM05 expected.json.',
    class_mapping: { basic: 'basic', overtime: 'overtime', rest_day: 'rest_day', public_holiday: 'public_holiday' },
  },
  employees,
}
writeFileSync(outputPath, `${JSON.stringify(adapter, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ output: outputPath, employees: employees.length, personDays: employees.reduce((sum, employee) => sum + employee.days.length, 0), source: adapter.source_adapter.source, sourceSha256: adapter.source_adapter.source_sha256 })}\n`)
