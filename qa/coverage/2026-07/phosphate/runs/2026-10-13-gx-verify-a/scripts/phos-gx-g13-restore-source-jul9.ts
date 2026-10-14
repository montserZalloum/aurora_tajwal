import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('Source-fidelity restoration refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const date = '2026-07-09'
type Pair = { id?: string; entry_date?: string; in_at?: string; out_at?: string; duration_seconds?: number | string; pairing_method?: string; superseded_by_pair_id?: string | null }
const pairKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const clock = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value.slice(0, 5)
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed)
}

try {
  const page = await loginAs(context, 'U-140', config)
  const before = await t6.readPunchesForPersonDay(page, { alias: 'E04', date }, { config })
  const pairs = before.pairs as Pair[]
  const active = pairs.filter(pair => pair.entry_date === date && pair.superseded_by_pair_id == null)
  if (active.length !== 1 || !active[0]?.id || Number(active[0].duration_seconds) !== 39_600) {
    throw new Error('Expected the documented derived 11-hour T-6 pair before source-fidelity restoration.')
  }
  const pair = active[0]
  const result = await t6.replaceExistingPair(page, {
    alias: 'E04', date, pairId: pair.id, inClock: '12:18', outClock: '11:53', endsNextDay: false,
    reasonName: 'خطأ إدخال — تصحيح',
    note: `G-13 source-fidelity restore: E04 ${date} clocks restored to observed source-punch interval 12:18–11:53 next day (84900s); not a typed-hours correction.`,
  }, { config })
  if (result.status < 200 || result.status >= 300) throw new Error(`T-6 source-fidelity restoration returned HTTP ${result.status}.`)
  const after = await t6.readPunchesForPersonDay(page, { alias: 'E04', date }, { config })
  const afterPairs = after.pairs as Pair[]
  const afterActive = afterPairs.filter(value => value.entry_date === date && value.superseded_by_pair_id == null)
  const afterSeconds = afterActive.reduce((sum, value) => sum + Number(value.duration_seconds ?? 0), 0)
  const safe = {
    case: 'G-13 one-variable derived workflow source-fidelity restoration', actor: 'U-140', alias: 'E04', date,
    sourceInterval: { inClock: '12:18', outClock: '11:53', outNextDay: true, durationSeconds: 84_900 },
    beforeSeconds: Number(pair.duration_seconds), afterSeconds, httpStatus: result.status,
    activePairCountAfter: afterActive.length, activeMethodAfter: afterActive[0]?.pairing_method ?? null,
    verified: afterSeconds === 84_900 && afterActive.length === 1,
    pairKeyBefore: pairKey(pair.id),
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-t6-jul9-source-fidelity-restore.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
