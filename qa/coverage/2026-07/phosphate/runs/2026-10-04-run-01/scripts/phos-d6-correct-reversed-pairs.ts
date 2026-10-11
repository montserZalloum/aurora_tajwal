import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohortPath = `${runDir}/calc/ui-cohort.json`
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const referencePath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json'
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E39'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y&&y['name']`
const person = execFileSync('ruby', ['-e', ruby, cohortPath, inventoryPath], { encoding: 'utf8' }).trim()
const reference = JSON.parse(readFileSync(referencePath, 'utf8')) as { employees: Array<{ alias: { value: string }; daily_actual_hours: Array<{ date: string; hours: { value: number | string } }> }> }
const source = reference.employees.find(row => row.alias?.value === 'E39')
if (!person || !source) throw new Error('E39 source evidence is unavailable.')
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Pair correction refuses a non-Phosphate QA database.')
const targets = [
  { date: '2026-07-02', currentInTime: '17:55', currentOutTime: '12:24', inTime: '17:55', outTime: '05:55' },
  { date: '2026-07-27', currentInTime: '18:00', currentOutTime: '08:43', inTime: '18:00', outTime: '06:00' },
]
const outcomes: Array<Record<string, unknown>> = []
const persist = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/reversed-pair-corrections.json`, `${JSON.stringify({ screen: 'T-6 replaceAutomaticPair shared action', actorRole: 'project_manager', reason: 'reversed state order in source; preserve raw punches and set duration to the source-typed daily actual hours', results: outcomes }, null, 2)}\n`, { mode: 0o600 })
}
const activeSeconds = (pairs: Array<Record<string, unknown>>, date: string) => pairs.filter(pair => pair.entry_date === date && pair.superseded_by_pair_id == null).reduce((sum, pair) => sum + Number(pair.duration_seconds ?? 0), 0)
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  for (const target of targets) {
    const typed = source.daily_actual_hours.find(day => day.date === target.date)
    if (!typed) throw new Error(`E39 typed source hours missing for ${target.date}.`)
    const targetSeconds = Math.round(Number(typed.hours.value) * 3600)
    if (targetSeconds !== 43_200) throw new Error(`E39 ${target.date} no longer carries the expected 12h typed reference.`)
    const before = await t6.readPunchesForPersonDay(page, { alias: person, date: target.date }, { config })
    const beforePairs = before.pairs as Array<Record<string, unknown>>
    const beforeSeconds = activeSeconds(beforePairs, target.date)
    const matching = beforePairs.filter(pair => pair.entry_date === target.date && pair.superseded_by_pair_id == null && pair.pairing_method === 'state_machine')
    if (matching.length !== 1 || beforeSeconds <= targetSeconds) throw new Error(`E39 ${target.date} no longer has one source-reversed overlong state-machine pair.`)
    const result = await t6.replaceAutomaticPair(page, {
      alias: person, date: target.date,
      currentInTime: target.currentInTime, currentOutTime: target.currentOutTime,
      inTime: target.inTime, outTime: target.outTime,
      reasonText: 'خطأ إدخال — تصحيح',
      note: `E39 ${target.date}: replacing reversed-state automatic span with 12.0000 hours from the typed July daily actual-hours reference; preserve original punch events for audit.`,
    }, { config })
    const after = await t6.readPunchesForPersonDay(page, { alias: person, date: target.date }, { config })
    const afterSeconds = activeSeconds(after.pairs as Array<Record<string, unknown>>, target.date)
    const status = result.status >= 200 && result.status < 300 && afterSeconds === targetSeconds ? 'corrected_verified' : 'saved_not_verified'
    outcomes.push({ alias: 'E39', date: target.date, status, sourceHours: (targetSeconds / 3600).toFixed(4), beforeHours: (beforeSeconds / 3600).toFixed(4), afterHours: (afterSeconds / 3600).toFixed(4), httpStatus: result.status })
    persist()
  }
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
