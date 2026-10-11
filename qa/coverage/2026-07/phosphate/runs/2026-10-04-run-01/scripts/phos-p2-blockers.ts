import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-2 blocker probe refuses non-Phosphate QA DB.')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const period = await p2.selectPeriod(page, { month: '2026-07', scope: 'الفوسفات' }, { config })
  const rows = await p2.readBlockers(page, {}, { config })
  const result = { period: '2026-07', scopeCode: 'PHOSPHATE', selected: Boolean(period.value), blockerCount: rows.length, columnLabels: [...new Set(rows.flatMap((row) => Object.keys(row)))].sort() }
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/p2-blocker-inventory.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
