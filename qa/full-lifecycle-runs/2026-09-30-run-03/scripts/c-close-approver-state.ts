import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('Close approver state read refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-CLOSE-APP' })
try {
  const page = await loginAs(context, 'QA-R03-CLOSE-APP', config)
  const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
  const readiness = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'C-P11-close-approver-control-state' })
  const approve = page.getByTestId('p11-approve')
  const count = await approve.count()
  const state = count ? { visible: await approve.isVisible(), enabled: await approve.isEnabled(), disabledAttr: await approve.getAttribute('disabled'), ariaDisabled: await approve.getAttribute('aria-disabled'), text: (await approve.innerText()).trim() } : { visible: false, enabled: false, count: 0 }
  const result = { database: config.expectedDb, actor: 'QA-R03-CLOSE-APP', readiness, approveControl: state }
  writeFileSync(`${runDir}/data/c-close-approver-ui-state.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
