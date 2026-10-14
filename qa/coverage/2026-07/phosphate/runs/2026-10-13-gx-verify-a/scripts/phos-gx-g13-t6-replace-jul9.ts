import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 T-6 replacement refuses a non-gx-qa-a database.')
const referencePath = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json'
type Pair = { id?: string; entry_date?: string; in_at?: string; out_at?: string; duration_seconds?: number | string; pairing_method?: string; superseded_by_pair_id?: string | null }
type SourceDay = { date: string; hours: { value: number | string } }
const date = '2026-07-09'
const pairKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const clock = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value.slice(0, 5)
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed)
}
const plusSeconds = (value: string, seconds: number) => {
  const [hours, minutes] = value.split(':').map(Number)
  const start = hours! * 60 + minutes!
  const total = start + Math.round(seconds / 60)
  return { clock: `${String(Math.floor(total % 1440 / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`, endsNextDay: total >= 1440 }
}

const reference = JSON.parse(await readFile(referencePath, 'utf8')) as { employees: Array<{ alias: { value: string }; daily_actual_hours: SourceDay[] }> }
const source = reference.employees.find(row => row.alias?.value === 'E04')
const sourceDay = source?.daily_actual_hours.find(row => row.date === date)
if (!sourceDay) throw new Error('E04 typed source hours for July 9 are absent.')
const targetSeconds = Math.round(Number(sourceDay.hours.value) * 3600)
if (!Number.isFinite(targetSeconds) || targetSeconds !== 39_600) throw new Error('Source-backed E04 July 9 target is not the expected 11 hours.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const before = await t6.readPunchesForPersonDay(page, { alias: 'E04', date }, { config })
  const pairs = before.pairs as Pair[]
  const active = pairs.filter(pair => pair.entry_date === date && pair.superseded_by_pair_id == null)
  const beforeSeconds = active.reduce((sum, pair) => sum + Number(pair.duration_seconds ?? 0), 0)
  const candidates = active.filter(pair => pair.id && ['state_machine', 'roster_window'].includes(String(pair.pairing_method)) && Number(pair.duration_seconds ?? 0) > 0)
    .map(pair => ({ pair, desiredSeconds: targetSeconds - (beforeSeconds - Number(pair.duration_seconds ?? 0)) }))
    .filter(item => item.desiredSeconds > 0 && item.desiredSeconds < Number(item.pair.duration_seconds ?? 0))
  if (active.length !== 1 || candidates.length !== 1 || beforeSeconds <= targetSeconds) throw new Error('T-6 source-backed replacement is not uniquely justified by the inspected active pair.')
  const { pair, desiredSeconds } = candidates[0]!
  const inClock = clock(pair.in_at)
  if (!pair.id || !inClock) throw new Error('T-6 active pair lacks a visible key or start clock.')
  const replacement = plusSeconds(inClock, desiredSeconds)
  const result = await t6.replaceExistingPair(page, {
    alias: 'E04', date, pairId: pair.id, inClock, outClock: replacement.clock, endsNextDay: replacement.endsNextDay,
    reasonName: 'خطأ إدخال — تصحيح',
    note: `G-13 PD-708: E04 ${date} replacement to ${Number(sourceDay.hours.value).toFixed(4)}h from typed July source hours; original punches retained as evidence.`,
  }, { config })
  if (result.status < 200 || result.status >= 300) throw new Error(`T-6 replacement returned HTTP ${result.status}.`)
  const after = await t6.readPunchesForPersonDay(page, { alias: 'E04', date }, { config })
  const afterPairs = after.pairs as Pair[]
  const afterActive = afterPairs.filter(item => item.entry_date === date && item.superseded_by_pair_id == null)
  const afterSeconds = afterActive.reduce((sum, item) => sum + Number(item.duration_seconds ?? 0), 0)
  const safe = {
    case: 'G-13 PD-708 T-6 replacement and readiness input', actor: 'U-140', alias: 'E04', date,
    sourceHours: Number(sourceDay.hours.value).toFixed(4), pairKey: pairKey(pair.id),
    beforeSeconds, afterSeconds, replacementSeconds: desiredSeconds, httpStatus: result.status,
    activePairCountAfter: afterActive.length,
    originalPairReturnedByT6ActiveList: afterPairs.some(item => item.id === pair.id),
    verified: afterSeconds === targetSeconds && afterActive.length === 1,
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-t6-jul9-replacement.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
