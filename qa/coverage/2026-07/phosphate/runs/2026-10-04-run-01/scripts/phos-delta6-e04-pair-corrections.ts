import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const referencePath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json'
const inventoryPath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('E04 T-6 pair corrections refuse a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|r|r['alias']=='E04'};y=x&&e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};puts y&&y['name']`
const person = execFileSync('ruby', ['-e', ruby, `${runDir}/calc/ui-cohort.json`, inventoryPath], { encoding: 'utf8' }).trim()
if (!person) throw new Error('E04 T-6 search key is unavailable from the source inventory.')
type SourceDay = { date: string; hours: { value: number | string } }
const reference = JSON.parse(readFileSync(referencePath, 'utf8')) as { employees: Array<{ alias: { value: string }; daily_actual_hours: SourceDay[] }> }
const source = reference.employees.find(row => row.alias?.value === 'E04')
if (!source?.daily_actual_hours.length) throw new Error('E04 typed daily hours are absent from the source reference.')
type Pair = { id?: string; entry_date?: string; in_at?: string; out_at?: string; duration_seconds?: number | string; pairing_method?: string; superseded_by_pair_id?: string | null }
const clock = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value.slice(0, 5)
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(date)
}
const addHours = (value: string, hours: number) => {
  const [h, m] = value.split(':').map(Number)
  const minutes = (h! * 60 + m! + Math.round(hours * 60)) % (24 * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}
const activePairs = (pairs: Pair[], date: string) => pairs.filter(pair => pair.entry_date === date && pair.superseded_by_pair_id == null)
const outcomes: Array<Record<string, unknown>> = []
const persist = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/e04-pair-corrections.json`, `${JSON.stringify({ screen: 'T-6 replaceAutomaticPair shared action', actorRole: 'project_manager', reasonCode: 'RC-01', rule: 'E04 daily actual hours from reference/employees.json', results: outcomes }, null, 2)}\n`, { mode: 0o600 })
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  for (const day of source.daily_actual_hours) {
    const targetSeconds = Math.round(Number(day.hours.value) * 3600)
    try {
      const before = await t6.readPunchesForPersonDay(page, { alias: person, date: day.date }, { config })
      const pairs = before.pairs as Pair[]
      const active = activePairs(pairs, day.date)
      const beforeSeconds = active.reduce((sum, pair) => sum + Number(pair.duration_seconds ?? 0), 0)
      if (beforeSeconds === targetSeconds) {
        outcomes.push({ alias: 'E04', date: day.date, status: 'already_matches', sourceHours: (targetSeconds / 3600).toFixed(4), beforeSeconds })
        persist()
        process.stdout.write(`E04 ${day.date} already_matches ${(targetSeconds / 3600).toFixed(4)}\n`)
        continue
      }
      if (beforeSeconds < targetSeconds) {
        outcomes.push({ alias: 'E04', date: day.date, status: 'below_reference_not_lengthened', sourceHours: (targetSeconds / 3600).toFixed(4), beforeSeconds })
        persist()
        process.stdout.write(`E04 ${day.date} below_reference\n`)
        continue
      }
      const candidates = active.filter(pair => pair.id && ['state_machine', 'roster_window'].includes(String(pair.pairing_method)) && Number(pair.duration_seconds ?? 0) > 0)
        .map(pair => ({ pair, desiredSeconds: targetSeconds - (beforeSeconds - Number(pair.duration_seconds ?? 0)) }))
        .filter(value => value.desiredSeconds > 0 && value.desiredSeconds < Number(value.pair.duration_seconds ?? 0))
      if (candidates.length !== 1) {
        outcomes.push({ alias: 'E04', date: day.date, status: candidates.length ? 'ambiguous_multiple_replaceable_pairs' : 'no_replaceable_automatic_pair', sourceHours: (targetSeconds / 3600).toFixed(4), beforeSeconds, activePairCount: active.length })
        persist()
        process.stdout.write(`E04 ${day.date} blocked active_pairs=${active.length}\n`)
        continue
      }
      const { pair, desiredSeconds } = candidates[0]!
      const inTime = clock(pair.in_at), outTime = clock(pair.out_at)
      if (!inTime || !outTime) throw new Error('T-6 active pair did not show both clocks.')
      const replacementHours = desiredSeconds / 3600
      const result = await t6.replaceAutomaticPair(page, {
        alias: person, date: day.date, currentInTime: inTime, currentOutTime: outTime,
        inTime, outTime: addHours(inTime, replacementHours), reasonText: 'خطأ إدخال — تصحيح',
        note: `E04 ${day.date}: استبدال امتداد الاقتران الآلي إلى ${(desiredSeconds / 3600).toFixed(4)} ساعة وفق الساعات الفعلية المدوّنة في مرجع تموز؛ إبقاء البصمات الأصلية دليلاً.`,
      }, { config })
      const after = await t6.readPunchesForPersonDay(page, { alias: person, date: day.date }, { config })
      const afterActive = activePairs(after.pairs as Pair[], day.date)
      const afterSeconds = afterActive.reduce((sum, value) => sum + Number(value.duration_seconds ?? 0), 0)
      const verified = afterSeconds === targetSeconds
      outcomes.push({ alias: 'E04', date: day.date, status: verified ? 'corrected_verified' : 'saved_not_verified', httpStatus: result.status, sourceHours: (targetSeconds / 3600).toFixed(4), beforeSeconds, afterSeconds, replacementHours: (desiredSeconds / 3600).toFixed(4) })
      persist()
      process.stdout.write(`E04 ${day.date} ${verified ? 'corrected_verified' : 'saved_not_verified'} ${(targetSeconds / 3600).toFixed(4)}\n`)
    } catch (error) {
      outcomes.push({ alias: 'E04', date: day.date, status: 'blocked', reason: error instanceof Error ? (error as { kind?: string }).kind ?? error.name : 'UnknownError' })
      persist()
      process.stdout.write(`E04 ${day.date} blocked\n`)
    }
  }
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
