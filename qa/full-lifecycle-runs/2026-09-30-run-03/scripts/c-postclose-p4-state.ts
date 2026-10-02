import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p4 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('P-4 post-close state check refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const actor = 'QA-R03-SOD'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  await p4.openPayslip(page, { person: 'QA-E01', month: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'C-POSTCLOSE-P4-frozen-read' })
  const row = page.getByTestId('p4-row').filter({ hasText: 'الأجر الأساسي' }).first()
  const control = row.getByTestId('p4-override')
  const result = {
    database: config.expectedDb, actor, alias: 'QA-E01', month: '2026-07',
    rowVisible: await row.isVisible().catch(() => false),
    overrideVisible: await control.isVisible().catch(() => false),
    overrideEnabled: await control.isEnabled().catch(() => false),
    overrideDisabled: await control.getAttribute('disabled').catch(() => null),
  }
  await page.screenshot({ path: `${runDir}/screenshots/C-POSTCLOSE-P4-control-state.png`, fullPage: true })
  writeFileSync(`${runDir}/data/c-postclose-p4-state.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
