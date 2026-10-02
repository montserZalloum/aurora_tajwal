import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/nav.js'
import { p3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('P-3 repro refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-PAYROLL-PROP' })
try {
  const page = await loginAs(context, 'QA-R03-PAYROLL-PROP', config)
  await gotoScreen(page, 'P-3', {}, { config })
  const before = page.getByTestId('p3-before-version')
  const after = page.getByTestId('p3-after-version')
  await before.waitFor({ state: 'visible' })
  await after.waitFor({ state: 'visible' })
  const labels = await before.locator('option').evaluateAll((items) => items.map((item) => (item.textContent ?? '').replace(/\s+/g, ' ').trim()))
  const auditChoices = labels.filter((label) => label.includes('تدقيق') && label.includes('#1'))
  let refusal: unknown
  try {
    await p3.readComparison(page, { before: { kind: 'audit', sequence: 1 }, after: { kind: 'post_audit', sequence: 2 } }, { config })
    refusal = { result: 'unexpected success' }
  } catch (error) {
    refusal = error instanceof HarnessError ? { kind: error.kind, message: error.message } : { error: String(error) }
  }
  await page.screenshot({ path: `${runDir}/screenshots/C-P3-duplicate-version-labels.png`, fullPage: true, animations: 'disabled' })
  const result = { database: config.expectedDb, screen: 'P-3', visibleLabels: labels, duplicateAuditSequenceOne: auditChoices.length, actionRefusal: refusal }
  writeFileSync(`${runDir}/data/c-p3-ambiguous-picker.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
