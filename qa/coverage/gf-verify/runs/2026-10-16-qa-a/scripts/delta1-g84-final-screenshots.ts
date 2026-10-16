import path from 'node:path'
import { readFileSync } from 'node:fs'
import { p5 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g84_retry3') throw new HarnessError('CONFIGURATION', 'G-84 screenshots require the final migrated Maint clone.')
const people = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-05/maint/runs/2026-10-15-run-01/data/registered-people.json'), 'utf8')) as Array<{ alias: string; jobNumber: string }>
const n21 = people.find(row => row.alias === 'N21')
const n22 = people.find(row => row.alias === 'N22')
if (!n21?.jobNumber || !n22?.jobNumber) throw new HarnessError('CONFIGURATION', 'G-84 screenshot aliases are missing.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-MAINT05-HR' })
try {
  const page = await loginAs(context, 'QA-MAINT05-HR', config)
  const css = '[data-testid="person-picker"]{filter:blur(10px)!important}main table td[data-col-key="emp"]{visibility:hidden!important}aside>div:last-child{visibility:hidden!important}'
  await p5.readSummary(page, { person: n21.jobNumber, asOf: '2026-11-30', leaveType: 'إجازة سنوية' }, { config, evidence: 'none' })
  await page.addStyleTag({ content: css })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g84-n21-after-refusal.png'), animations: 'disabled', fullPage: true })

  await p5.readSummary(page, { person: n22.jobNumber, asOf: '2026-10-16', leaveType: 'إجازة سنوية' }, { config, evidence: 'none' })
  await page.addStyleTag({ content: css })
  await page.screenshot({ path: path.join(config.runDir, 'screenshots/delta1-g84-n22-control.png'), animations: 'disabled', fullPage: true })
  process.stdout.write(`${JSON.stringify({ gap: 'G-84 annual part', database: config.expectedDb, screenshots: [
    'screenshots/delta1-g84-n21-after-refusal.png', 'screenshots/delta1-g84-n22-control.png',
  ] })}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
