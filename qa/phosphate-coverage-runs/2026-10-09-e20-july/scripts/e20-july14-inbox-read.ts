// Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
// Read the July 14 approval state after the U-133 selector failure.
import { writeFileSync } from 'node:fs'
import { t16, t2 } from '@tajwal/e2e/actions'
import { closeContext, createContext, launchBrowser } from '@tajwal/e2e/browser'
import { loginAs } from '@tajwal/e2e/auth'
import { loadConfig } from '@tajwal/e2e/config'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e20jul') throw new Error('July 14 inbox read refuses a non-E20 clone.')
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july'
const date = '2026-07-14'
const client = 'شركة مناجم الفوسفات الأردنية'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const actors = [
  { alias: 'U-112', role: 'department_head' },
  { alias: 'U-133', role: 'hr' },
  { alias: 'U-121', role: 'department_preparer' },
] as const
const browser = await launchBrowser(config)
const contexts = await Promise.all(actors.map(({ alias }) => createContext(browser, { config, userId: alias })))
try {
  const pages = await Promise.all(contexts.map((context, index) => loginAs(context, actors[index]!.alias, config)))
  const inboxes = await Promise.all(pages.map(async (page, index) => {
    const result = await t16.readInbox(page, { client, site, department, from: date, to: date }, { config, evidence: 'none' })
    const dateLabel = '14/07/2026'
    const rows = [
      ...result.returned.map((row) => ({ state: 'returned', row })),
      ...result.pending.map((row) => ({ state: 'pending', row })),
    ].filter(({ row }) => row.date === dateLabel && (row.department ?? '').includes(department))
    return {
      actor: actors[index]!.alias,
      role: actors[index]!.role,
      returned_count: result.returnedCount,
      pending_count: result.pendingCount,
      matching_rows: rows.map(({ state, row }) => ({ state, station: row.station ?? '', status: row.status ?? '' })),
    }
  }))
  const strip = await t2.readApprovalStrip(pages[2]!, { date, site, department }, { config, evidence: 'none' })
  const safe = {
    build_commit: '5faacc3e6f0d9153f991ae3331cb99560105f2ea',
    database: config.expectedDb,
    date,
    screen: 'T-16/T-2 read-only follow-up after U-133 selector failure',
    inboxes,
    t2_approval_strip: { status: strip.status, completed: strip.completed },
  }
  writeFileSync(`${runDir}/system/e20-july14-inbox-read.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  for (const context of contexts) await closeContext(context)
  await browser.close()
}
