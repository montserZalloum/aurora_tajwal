import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t6 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 T-6 inspection refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
const date = '2026-07-09'
const pairKey = (id: string) => createHash('sha256').update(id).digest('hex').slice(0, 12)
const clock = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value) return null
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(value)) return value.slice(0, 5)
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hour12: false }).format(parsed)
}

try {
  const page = await loginAs(context, 'U-140', config)
  const read = await t6.readPunchesForPersonDay(page, { alias: 'E04', date }, { config })
  const pairs = read.pairs as Array<{ id?: string; entry_date?: string; in_at?: string; out_at?: string; duration_seconds?: number | string; pairing_method?: string; superseded_by_pair_id?: string | null }>
  const active = pairs.filter(pair => pair.entry_date === date && pair.superseded_by_pair_id == null)
  const safe = {
    case: 'G-13 PD-708 T-6 independent item inspection', actor: 'U-140', alias: 'E04', date,
    activePairCount: active.length,
    activeSeconds: active.reduce((sum, pair) => sum + Number(pair.duration_seconds ?? 0), 0),
    activePairs: active.map(pair => ({
      pairKey: pairKey(String(pair.id ?? 'missing')),
      entryDate: pair.entry_date,
      inClock: clock(pair.in_at),
      outClock: clock(pair.out_at),
      durationSeconds: Number(pair.duration_seconds ?? 0),
      pairingMethod: pair.pairing_method ?? null,
    })),
    totals: read.totals,
  }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-t6-jul9-before.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
