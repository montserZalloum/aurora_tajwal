import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { executePsql } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/db.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const expectedPath = `${runDir}/calc/expected.json`
const attendancePath = `${runDir}/system/attendance.json`
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Attendance source audit refuses a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string | null>
const aliasNames = Object.entries(nameByAlias).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const caseSql = aliasNames.map(([alias, name]) => `WHEN ${quote(name)} THEN ${quote(alias)}`).join(' ')
const peopleSql = aliasNames.map(([, name]) => quote(name)).join(',')
const sql = `SELECT COALESCE(json_agg(json_build_object('alias',CASE grouped.name_ar ${caseSql} ELSE NULL END,'date',grouped.entry_date::text,'activePairCount',grouped.active_pair_count,'activeSeconds',grouped.active_seconds) ORDER BY grouped.name_ar,grouped.entry_date),'[]'::json)::text FROM (SELECT p.name_ar,pp.entry_date,count(*) AS active_pair_count,sum(pp.duration_seconds) AS active_seconds FROM punch_pair pp JOIN person p ON p.id=pp.person_id WHERE pp.superseded_by_pair_id IS NULL AND pp.entry_date BETWEEN '2026-07-01' AND '2026-07-31' AND p.name_ar IN (${peopleSql}) GROUP BY p.name_ar,pp.entry_date) grouped`
const output = executePsql(config, `BEGIN READ ONLY; SELECT current_database(); ${sql}; ROLLBACK;`, { applicationName: 'tajwal-phosphate-d6-attendance-audit' }).split(/\r?\n/).filter(Boolean)
if (output[0] !== config.expectedDb) throw new Error('Attendance source audit connected to an unexpected database.')
const pairs = JSON.parse(output[1] ?? '[]') as Array<{ alias: string; date: string; activePairCount: number; activeSeconds: number }>
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { employees: Array<{ alias: string; system_calculation?: { daily_classification?: Array<{ date: string; source_actual_hours: string }> } }> }
const cohort = JSON.parse(readFileSync(cohortPath, 'utf8')) as { employees: Array<{ alias: string }> }
const cohortAliases = new Set(cohort.employees.map(employee => employee.alias))
const attendance = JSON.parse(readFileSync(attendancePath, 'utf8')) as { days: Array<{ alias: string; date: string; dayClass: string; payableSeconds: number | null }> }
const pairByDay = new Map(pairs.map(row => [`${row.alias}|${row.date}`, row]))
const t4ByDay = new Map<string, { seconds: number; nonNullRows: number; dayClasses: Set<string> }>()
for (const row of attendance.days) {
  const key = `${row.alias}|${row.date}`
  const value = t4ByDay.get(key) ?? { seconds: 0, nonNullRows: 0, dayClasses: new Set<string>() }
  value.dayClasses.add(row.dayClass)
  if (row.payableSeconds !== null) { value.seconds += row.payableSeconds; value.nonNullRows += 1 }
  t4ByDay.set(key, value)
}
const mismatches: Array<Record<string, unknown>> = []
for (const employee of expected.employees.filter(employee => cohortAliases.has(employee.alias))) {
  for (const day of employee.system_calculation?.daily_classification ?? []) {
    const expectedSeconds = Math.round(Number(day.source_actual_hours) * 3600)
    const pair = pairByDay.get(`${employee.alias}|${day.date}`)
    const actualSeconds = pair?.activeSeconds ?? 0
    if (actualSeconds === expectedSeconds) continue
    const t4 = t4ByDay.get(`${employee.alias}|${day.date}`)
    mismatches.push({
      alias: employee.alias,
      date: day.date,
      expectedHours: Number(day.source_actual_hours).toFixed(4),
      activePairHours: (actualSeconds / 3600).toFixed(4),
      activePairCount: pair?.activePairCount ?? 0,
      t4PayableHours: t4 && t4.nonNullRows ? (t4.seconds / 3600).toFixed(4) : null,
      t4DayClasses: t4 ? [...t4.dayClasses].sort() : [],
      diagnosis: !pair ? 'no_active_pair' : 'active_pair_duration_differs_from_workbook',
    })
  }
}
const safe = {
  database: config.expectedDb,
  source: 'guarded read-only active punch_pair durations compared with calc expected daily source_actual_hours; T-4 UI payable hours shown as context',
  comparedAliasCount: cohortAliases.size,
  mismatchCount: mismatches.length,
  mismatches,
}
mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
writeFileSync(`${runDir}/data/attendance-source-audit.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
const byAlias = mismatches.reduce<Record<string, number>>((counts, row) => {
  const alias = String(row.alias)
  counts[alias] = (counts[alias] ?? 0) + 1
  return counts
}, {})
process.stdout.write(`${JSON.stringify({ comparedAliasCount: safe.comparedAliasCount, mismatchCount: safe.mismatchCount, mismatchesByAlias: byAlias, examples: mismatches.filter(row => ['E04', 'E18'].includes(String(row.alias))) })}\n`)
