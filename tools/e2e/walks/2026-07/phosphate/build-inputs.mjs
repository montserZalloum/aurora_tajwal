// Preserve the original BioTime ten-column strings; @oai/artifact-tool is not
// installed in this runtime. XLSX is the existing import-format dependency.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '../../../../..')
const XLSX = createRequire(path.join(root, 'api/package.json'))('xlsx')
const source = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
const reference = source('docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
const run = 'qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = source(`${run}/calc/ui-cohort.json`)
const book = XLSX.readFile(path.join(root, 'docs/files-sent-from-them/Transaction_July_2026.xlsx'))
const grid = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '', blankrows: true })
const salary = XLSX.readFile(path.join(root, 'docs/files-sent-from-them/Phosphate_Salary_7_2026.xlsx'))
const plans = [
  ['c02-night-crew', 'E39', 'شفتات ليلية تعبر منتصف الليل'],
  ['c09-shortfall', 'E20', 'نقص ساعات لا تغطيه الإجازة'],
  ['c13-personal-allowance', 'E25', 'إدخال البدل الشخصي يدوياً'],
  ['c14-advance-recovery', 'E25', 'سلفة تموز وقسط استردادها'],
]
for (const [folder, alias, situation] of plans) {
  const person = reference.employees.find(row => row.alias.value === alias)
  const member = cohort.employees.find(row => row.alias === alias)
  if (!person || !member) throw new Error(`Not in verified UI cohort: ${alias}`)
  const row = member.salary_row
  let heading = ''
  for (let index = 0; index < member.july_transaction_rows[0]; index++) if (String(grid[index]?.[0]).startsWith('Employee:')) heading = String(grid[index][0])
  const badge = heading.match(/\[(\d+)\]/)?.[1]
  if (!badge) throw new Error(`Source heading has no badge for ${alias}`)
  const punches = member.july_transaction_rows.map(number => ({ row: number, values: grid[number - 1] }))
  const serials = [...new Set(punches.map(punch => String(punch.values[7])))]
  const directory = path.join(import.meta.dirname, folder)
  for (const file of readdirSync(path.join(directory, 'files'))) unlinkSync(path.join(directory, 'files', file))
  const imports = serials.map((serial, index) => {
    const file = `july-2026-${index + 1}.xlsx`
    const rows = punches.filter(punch => String(punch.values[7]) === serial).map(punch => punch.values)
    const sheet = XLSX.utils.aoa_to_sheet([grid[0], grid[1], [heading], grid[3], ...rows])
    const output = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(output, sheet, book.SheetNames[0])
    XLSX.writeFile(output, path.join(directory, 'files', file))
    return { serial, file, rows: rows.length }
  })
  const repairs = alias === 'E39' ? [
    { kind: 'replace', date: '2026-07-02', inTime: '17:55', outTime: '05:55', source: `${run}/scripts/phos-d6-correct-reversed-pairs.ts#targets[0]` },
    { kind: 'replace', date: '2026-07-27', inTime: '18:00', outTime: '06:00', source: `${run}/scripts/phos-d6-correct-reversed-pairs.ts#targets[1]` },
    { kind: 'complete-out', date: '2026-07-31', existingTime: '18:06', missingTime: '06:13', source: `${run}/data/t6-source-backed-completions.json#results[alias=E39]` },
  ] : alias === 'E25' ? [
    { kind: 'complete-in', date: '2026-07-15', existingTime: '18:11', missingTime: '06:00', source: `${run}/data/t6-completion-readback.json#pairs[0]` },
    { kind: 'complete-out', date: '2026-07-27', existingTime: '17:48', missingTime: '06:00', source: `${run}/data/t6-source-backed-completions.json#results[alias=E25,date=2026-07-27]` },
    { kind: 'complete-out', date: '2026-07-31', existingTime: '17:44', missingTime: '06:06', source: `${run}/data/t6-source-backed-completions.json#results[alias=E25,date=2026-07-31]` },
  ] : []
  const discards = alias === 'E39' ? [{ date: '2026-07-01', time: '06:09', kind: 'orphan_out' }] : alias === 'E20' ? [
    { date: '2026-07-10', time: '06:02', kind: 'unpaired_punch' },
    { date: '2026-07-12', time: '05:40', kind: 'unpaired_punch' },
    { date: '2026-07-23', time: '05:57', kind: 'unpaired_punch' },
  ] : []
  const leaves = alias === 'E20' ? [{ type: 'إجازة سنوية', from: '2026-07-05', to: '2026-07-06' }] : alias === 'E25' ? [{ type: 'إجازة سنوية', from: '2026-07-01', to: '2026-07-04' }] : [
    { type: 'إجازة مرضية', from: '2026-07-12', to: '2026-07-13' },
    { type: 'إجازة سنوية', from: '2026-07-13', to: '2026-07-13' },
  ]
  const input = { folder, alias, salaryRow: row, name: person.name.value, badge, sourceEmployeeId: badge, salarySequence: row - 26,
    situation, salary: person.monthly_salary.value, pattern: person.pattern_code.value,
    days: reference.patterns[person.pattern_code.value].daily_required_hours.map(day => Number(day.value ?? 0)),
    jobTitle: salary.Sheets.SALARY[`AT${row}`]?.v ?? '', allowance: alias === 'E25' ? '50.0000' : '0.0000',
    advance: alias === 'E25' ? { amount: '1000.0000', count: 3 } : null,
    otherDeduction: alias === 'E20' ? '102.0000' : '0.0000', leaves, repairs, discards, imports,
    sourcePunches: punches.map(punch => ({ row: punch.row, date: String(punch.values[0]), time: String(punch.values[1]), state: String(punch.values[2]) })),
    expected: {} }
  writeFileSync(path.join(directory, 'input.json'), JSON.stringify(input, null, 2) + '\n')
  console.log(`${folder}: ${alias}, SALARY row ${row}, badge ${badge}, ${punches.length} original punches`)
}
