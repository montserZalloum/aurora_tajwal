import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const expectedPath = `${runDir}/calc/expected.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' })) as Record<string, string>
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { employees: Array<{ alias: string; system_calculation: { daily_classification: Array<{ date: string; source_actual_hours: string }> } }> }
const expectedHours = new Map(expected.employees.flatMap(employee => employee.system_calculation.daily_classification.map(day => [`${employee.alias}/${day.date}`, day.source_actual_hours] as const)))
const targets = [
  ['E05', '2026-07-07'], ['E05', '2026-07-20'], ['E05', '2026-07-22'], ['E05', '2026-07-23'], ['E05', '2026-07-25'],
  ['E12', '2026-07-03'], ['E12', '2026-07-06'],
  ['E18', '2026-07-05'], ['E18', '2026-07-15'], ['E18', '2026-07-16'], ['E18', '2026-07-26'],
  ['E39', '2026-07-02'], ['E39', '2026-07-27'],
] as const
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Punch outlier review refuses a non-Phosphate QA database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const clock = (value: unknown) => typeof value === 'string' ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) : null
const results: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-140', config)
  for (const [alias, date] of targets) {
    const person = nameByAlias[alias]
    if (!person) throw new Error('Missing in-memory cohort mapping.')
    const data = await t6.readPunchesForPersonDay(page, { alias: person, date }, { config })
    const rows = data.rows as Array<Record<string, unknown>>
    const pairs = data.pairs as Array<Record<string, unknown>>
    results.push({
      alias, date, referenceHours: expectedHours.get(`${alias}/${date}`) ?? null,
      rawRows: rows.map(row => ({ sourceRowNo: row.source_row_no ?? null, localTime: clock(row.punched_at), state: row.punch_state ?? null, cleaning: row.cleaning_state ?? null, paired: row.paired ?? null })),
      pairRows: pairs.map(pair => ({ entryDate: pair.entry_date ?? null, inTime: clock(pair.in_at), outTime: clock(pair.out_at), durationSeconds: pair.duration_seconds ?? null, method: pair.pairing_method ?? null, origin: pair.origin ?? null, held: pair.held_by_item_id != null, superseded: pair.superseded_by_pair_id != null })),
      repairModes: data.repairModes,
    })
  }
  const safe = { screen: 'T-6 readPunchesForPersonDay shared action; U-140; names and event identifiers kept in memory', results }
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/attendance-pair-outlier-review.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ reviewed: results.length, noRawRows: results.filter(x => (x.rawRows as unknown[]).length === 0).length })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
