import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 readiness read refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const dates = ['2026-07-01', '2026-07-03', '2026-07-09', '2026-07-10', '2026-07-20', '2026-07-22', '2026-07-23', '2026-07-25', '2026-07-28', '2026-07-30']
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null

try {
  const page = await loginAs(context, 'U-121', config)
  const results = [] as Array<Record<string, unknown>>
  for (const date of dates) {
    const readiness = await t2.readDailySheetReadiness(page, { date, site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
    const over20 = readiness.blockers.filter(blocker => blocker.kind === 'over_20h_span')
    const blockerKinds = Object.fromEntries([...new Set(readiness.blockers.map(blocker => blocker.kind))].sort().map(kind => [kind, readiness.blockers.filter(blocker => blocker.kind === kind).length]))
    results.push({ date, ready: readiness.ready, blockerKinds, over20BlockerCount: over20.length, over20Aliases: [...new Set(over20.map(blocker => aliasOf(blocker.employee.display_name)).filter(Boolean))] })
  }
  const safe = { case: 'G-13 / PD-708 pre-replacement readiness', actor: 'U-121', results }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-readiness-after-ot-triage.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
