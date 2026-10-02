import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('P-11 reopen state check refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-CLOSE-APP'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  const readiness = await p11.readReadiness(page, { month: '2026-07', scope: 'QA Phosphate R03 Operations' }, { config })
  await page.getByTestId('p11-reopen').click()
  const dialog = page.getByTestId('dialog-reopen-close')
  await dialog.waitFor({ state: 'visible' })
  const reasons = await dialog.getByTestId('p11-reopen-reason').locator('option').evaluateAll((options: HTMLOptionElement[]) => options.map((option) => ({ label: (option.textContent ?? '').trim(), value: option.value })))
  const result = { database: config.expectedDb, actor, readiness, reopenVisible: await dialog.isVisible(), reasons: reasons.map((item) => item.label) }
  await page.screenshot({ path: `${runDir}/screenshots/C-P11-July-reopen-dialog.png`, fullPage: true })
  await dialog.getByRole('button', { name: 'إلغاء', exact: true }).click().catch(() => undefined)
  writeFileSync(`${runDir}/data/c-p11-reopen-reason-state.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
