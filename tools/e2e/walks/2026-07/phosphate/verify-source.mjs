// Verify presentation identities, oracle values and every exported clock against
// the coverage sources. Reads only; no application implementation is imported.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
const root = path.resolve(import.meta.dirname, '../../../../..')
const XLSX = createRequire(path.join(root, 'api/package.json'))('xlsx')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const reference = read(path.join(root, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json'))
const oracle = read(path.join(root, 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/expected.json'))
const workbook = XLSX.readFile(path.join(root, 'docs/files-sent-from-them/Transaction_July_2026.xlsx'))
const grid = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], {header:1,raw:false,defval:'',blankrows:true})
const key = row => JSON.stringify(Array.from({length:10}, (_, index) => String(row[index] ?? '')))
const requireEqual = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}: expected ${expected}; actual ${actual}`)
}
for (const folder of readdirSync(import.meta.dirname).filter(name => /^c\d\d-/.test(name)).sort()) {
  const directory = path.join(import.meta.dirname, folder)
  const input = read(path.join(directory, 'input.json'))
  const row = input.salaryRow
  const source = reference.employees.find(employee => Number(employee.salary_row.value) === row)
  const expected = oracle.employees.find(employee => employee.salary_row === row)
  if (!source || !expected) throw new Error(`${folder}: no coverage source row ${row}`)
  requireEqual(input.name, source.name.value, `${folder} real name`)
  requireEqual(input.salary, source.monthly_salary.value, `${folder} salary`)
  requireEqual(input.pattern, source.pattern_code.value, `${folder} pattern`)
  requireEqual(input.days.join(','), reference.patterns[input.pattern].daily_required_hours.map(day => Number(day.value ?? 0)).join(','), `${folder} roster`)
  const cohort = read(path.join(root, 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'))
  const requiredAlias = {'c02-night-crew':'E39','c09-shortfall':'E20','c13-personal-allowance':'E25','c14-advance-recovery':'E25'}[folder]
  requireEqual(input.alias, requiredAlias, `${folder} reviewed UI cohort`)
  requireEqual(cohort.employees.some(employee=>employee.alias===input.alias&&employee.salary_row===row), true, `${folder} cohort row`)
  const prepared = read(path.join(directory, 'expected.json'))
  requireEqual(JSON.stringify(input.expected), JSON.stringify(prepared.expected), `${folder} written-rule oracle`)
  requireEqual(input.expected.required_hours, expected.system_calculation.required_hours, `${folder} required-hours written rule`)
  requireEqual(input.expected.personal_allowance, expected.lines.find(line=>line.line_id==='personal_allowance').system_by_written_rule.value, `${folder} allowance written rule`)
  requireEqual(input.expected.income_tax, prepared.tax_workaround.monthly_tax, `${folder} TAX-JO2026 independent tax`)
  requireEqual(Number(input.expected.net).toFixed(4), (Number(prepared.tax_workaround.written_rule_net_before_tax)-Number(prepared.tax_workaround.monthly_tax)).toFixed(4), `${folder} net less tax`)
  const taxInputs = read(path.join(import.meta.dirname, 'tax-workaround.json'))
  const taxSource = read(path.join(root, taxInputs.source))
  requireEqual(JSON.stringify(taxInputs.brackets), JSON.stringify(taxSource.seed_source.brackets), `${folder} sourced Jordan-2026 bands`)
  requireEqual(taxInputs.annual_exemption, taxSource.seed_source.annual_exemption, `${folder} exemption`)
  requireEqual(Number(input.expected.basic_seconds), prepared.daily.reduce((sum,day)=>sum+day.basic_seconds,0), `${folder} independent exact seconds`)
  const headings = grid.filter(row => String(row[0]).startsWith('Employee:') && String(row[0]).includes(`[${input.badge}]`))
  requireEqual(headings.length, 1, `${folder} source employee ID/badge`)
  requireEqual(input.sourceEmployeeId, input.badge, `${folder} source employee ID`)
  let selected = false
  const sourceRows = []
  for (const row of grid) {
    if (String(row[0]).startsWith('Employee:')) selected = String(row[0]) === String(headings[0][0])
    if (selected && /^2026-\d\d-\d\d$/.test(String(row[0]))) sourceRows.push(row)
  }
  const available = new Map()
  for (const row of sourceRows) available.set(key(row), (available.get(key(row)) ?? 0) + 1)
  const imported = []
  for (const file of input.imports) {
    const book = XLSX.readFile(path.join(directory, 'files', file.file))
    const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], {header:1,raw:false,defval:'',blankrows:true})
    requireEqual(String(rows[2]?.[0]), String(headings[0][0]), `${folder} original employee heading`)
    requireEqual(key(rows[3]), key(grid[3]), `${folder} BioTime header`)
    const punches = rows.slice(4)
    requireEqual(punches.length, file.rows, `${folder} file row count`)
    for (const row of punches) {
      requireEqual(String(row[7]), file.serial, `${folder} source reader`)
      const count = available.get(key(row)) ?? 0
      if (count < 1) throw new Error(`${folder}: changed or invented source punch ${key(row)}`)
      available.set(key(row), count - 1)
      imported.push(row)
    }
  }
  requireEqual(imported.filter(row => String(row[0]).startsWith('2026-07-')).length, sourceRows.filter(row => String(row[0]).startsWith('2026-07-')).length, `${folder} all July punches retained`)
  console.log(`PASS ${folder}: UI cohort, written-rule oracle, ${imported.length} unchanged source punches`)
}
