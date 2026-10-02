import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/errors.js'
import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/nav.js'
import { p11 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('Rtd P-11 proposal refuses a non-open retest database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()
const period = { month: '2026-07', scope: 'QA Phosphate R03 Operations' }
const actor = 'QA-R03-SOD'
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: actor })
try {
  const page = await loginAs(context, actor, config)
  // P-11's default picker spans the current month and two prior months. The
  // screen's supported period context link opens an older eligible month.
  await gotoScreen(page, 'P-11', { department: '01M3S26RHCWPVWE3P008EWRHBP', period: period.month }, { config })
  const readiness = await p11.readReadiness(page, period, { config, evidence: 'shot', evidenceKey: 'RTD-P11-readiness-before-proposal' })
  let proposal: Record<string, unknown>
  try {
    const response = await p11.propose(page, period, { config, evidence: 'shot', evidenceKey: 'RTD-P11-propose-july' })
    proposal = { outcome: 'proposed', status: response.status, response: response.json }
  } catch (error) {
    if (!(error instanceof ProductError)) throw error
    proposal = { outcome: 'refused', status: error.status, kind: error.kind, message: error.message, payload: error.payload }
  }
  await page.waitForLoadState('networkidle')
  const overrideControls = await page.getByTestId('p11-override').evaluateAll((items) => items.map((item) => ({
    text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
    enabled: !(item as HTMLButtonElement).disabled,
    rowKey: item.closest('[data-testid="p11-row"]')?.getAttribute('data-row-key') ?? null,
  })))
  const visibleGateText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim()
  await page.screenshot({ path: `${runDir}/screenshots/RTD-P11-proposal-current-gate.png`, fullPage: true })
  const result = {
    database: config.expectedDb,
    period: period.month,
    scope: period.scope,
    actor,
    distinctApprovalActor: 'QA-R03-ONBOARD-APP',
    readiness,
    proposal,
    overrideControls,
    visibleGateText,
  }
  writeFileSync(`${runDir}/data/RTD-p11-after-ot-proposal.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
