import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd readiness inspection refuses a non-open retest database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const actor = 'QA-R03-SOD'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const readiness = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'RTD-P11-readiness-after-other-ot' })
  const overrides = await page.getByTestId('p11-override').evaluateAll((items) => items.map((item) => ({
    text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
    enabled: !(item as HTMLButtonElement).disabled,
    rowKey: item.closest('[data-testid="p11-row"]')?.getAttribute('data-row-key') ?? null,
  })))
  const result = { database: config.expectedDb, actor, period: period.month, readiness, overrideControls: overrides }
  writeFileSync(`${runDir}/data/RTD-p11-readiness-after-ot.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
