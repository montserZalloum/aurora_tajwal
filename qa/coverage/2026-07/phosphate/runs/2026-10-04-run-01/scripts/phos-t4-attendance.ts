import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import * as t4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/t4.js'
import { readFile } from 'node:fs/promises'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json'; require 'yaml'
cohort=JSON.parse(File.read(ARGV[0])); employees=YAML.load_file(ARGV[1])['employees']
puts JSON.generate(cohort['employees'].map do |c|
  source=employees.find { |x| x['row']==c['salary_row'] || x['dowam_sheet_row']==c['salary_row'] }
  raise 'missing cohort source row' unless source && source['name']
  { alias:c['alias'], search:source['name'] }
end)`
type CohortEmployee = { alias: string; search: string }
const employees = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as CohortEmployee[]
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('T-4 readback refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const rows: Array<{ alias: string; date: string; dayClass: string; payableSeconds: number | null; hours: string | null }> = []
const issues: Array<{ alias: string; status: string; errorKind?: string; httpStatus?: number }> = []
function safeFailure(error: unknown) {
  let value: unknown = error
  for (let depth = 0; depth < 5 && value instanceof Error; depth += 1) {
    const kind = 'kind' in value && typeof (value as { kind?: unknown }).kind === 'string' ? String((value as { kind: string }).kind) : value.name
    const status = 'status' in value && typeof (value as { status?: unknown }).status === 'number' ? Number((value as { status: number }).status) : undefined
    if (kind !== 'Error') return { errorKind: kind, ...(status ? { httpStatus: status } : {}) }
    value = value.cause
  }
  return { errorKind: error instanceof Error ? error.name : 'UnknownError' }
}
try {
  const page = await loginAs(context, 'U-140', config)
  for (const employee of employees) {
    try {
      const result = await t4.readEmployeeMonth(page, { alias: employee.search, month: '2026-07' }, { config })
      const raw = result.raw as { rows?: Array<{ cells?: Array<{ date?: unknown; day_kind?: unknown; hours?: unknown; payable_seconds?: unknown }> }> }
      for (const row of raw.rows ?? []) for (const cell of row.cells ?? []) {
        const payable = cell.payable_seconds as { seconds?: unknown } | number | null
        const seconds = typeof payable === 'number' ? payable : payable && typeof payable.seconds === 'number' ? payable.seconds : null
        rows.push({
          alias: employee.alias,
          date: String(cell.date ?? ''),
          dayClass: String(cell.day_kind ?? 'unknown'),
          payableSeconds: seconds,
          hours: cell.hours === null || cell.hours === undefined ? null : String(cell.hours),
        })
      }
      issues.push({ alias: employee.alias, status: 'read' })
    } catch (error) {
      issues.push({ alias: employee.alias, status: 'blocked', ...safeFailure(error) })
    }
  }
  const grouped = new Map<string, { payableSeconds: number; dayCount: number; nullHours: number }>()
  for (const row of rows) {
    const key = `${row.alias}|${row.dayClass}`
    const value = grouped.get(key) ?? { payableSeconds: 0, dayCount: 0, nullHours: 0 }
    value.dayCount += 1
    if (row.payableSeconds !== null) value.payableSeconds += row.payableSeconds
    if (row.hours === null) value.nullHours += 1
    grouped.set(key, value)
  }
  mkdirSync(`${runDir}/system`, { recursive: true })
  writeFileSync(`${runDir}/system/attendance.json`, `${JSON.stringify({
    period: '2026-07',
    source: 'T-4 readEmployeeMonth UI action; payable seconds from returned contract cells; identity fields removed',
    aliasesRead: issues.filter(x => x.status === 'read').map(x => x.alias),
    issues,
    totalsByAliasAndDayClass: [...grouped.entries()].map(([key, value]) => {
      const [alias, dayClass] = key.split('|')
      return { alias, dayClass, payableSeconds: value.payableSeconds, hours: (value.payableSeconds / 3600).toFixed(4), dayCount: value.dayCount, nullHours: value.nullHours }
    }).sort((a, b) => a.alias.localeCompare(b.alias) || a.dayClass.localeCompare(b.dayClass)),
    days: rows.sort((a, b) => a.alias.localeCompare(b.alias) || a.date.localeCompare(b.date)),
  }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(JSON.stringify({ aliasesRead: issues.filter(x => x.status === 'read').length, blocked: issues.filter(x => x.status !== 'read'), dayRows: rows.length, summaryGroups: grouped.size }) + '\n')
} finally {
  await closeContext(context)
  await browser.close()
}
