import { mkdir, writeFile } from 'node:fs/promises'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/auth.js'
import { t2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qa/tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_a') throw new Error('G-13 readiness read refuses a non-gx-qa-a database.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-121' })
const aliasOf = (value: unknown) => typeof value === 'string' ? value.match(/E\d{2}/)?.[0] ?? null : null
try {
  const page = await loginAs(context, 'U-121', config)
  const readiness = await t2.readDailySheetReadiness(page, { date: '2026-07-09', site: 'الفوسفات — الشيدية', department: 'الفوسفات' }, { config })
  const blockers = Object.fromEntries([...new Set(readiness.blockers.map(row => row.kind))].sort().map(kind => [kind, readiness.blockers.filter(row => row.kind === kind).length]))
  const safe = { case: 'G-13 PD-708 post-replacement readiness', actor: 'U-121', date: '2026-07-09', ready: readiness.ready, blockers, aliases: [...new Set(readiness.blockers.map(row => aliasOf(row.employee.display_name)).filter(Boolean))] }
  await mkdir(`${config.runDir}/data`, { recursive: true, mode: 0o700 })
  await writeFile(`${config.runDir}/data/g13-readiness-after-final-ot.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
