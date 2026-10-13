import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a10 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1') throw new Error('Masked A-10 read-back requires the guarded QB1 clone.')
const runDir = config.runDir
const screenshotsDir = path.join(runDir, 'screenshots')
mkdirSync(screenshotsDir, { recursive: true, mode: 0o700 })
const convention = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-convention-preactivation.json'), 'utf8')) as {
  comparison: { newRules: Array<{ id: string; kind: string; parameters: Record<string, unknown>; targeting: unknown }> }
}
const activation = JSON.parse(readFileSync(path.join(runDir, 'data/gx-b1-convention-activation.json'), 'utf8')) as {
  readback: { activeSet: { id: string; status: string; ruleCount: number } }
}
const set = activation.readback.activeSet
if (set.status !== 'active' || set.ruleCount !== 33) throw new Error('A-10 masked read-back requires the verified active convention version.')

const targets = [
  { alias: 'monthly', rule: convention.comparison.newRules.find((item) => item.kind === 'rest_day_multiplier' && item.parameters.multiplier === '1.5000') },
  { alias: 'shifts', rule: convention.comparison.newRules.find((item) => item.kind === 'rest_day_multiplier' && item.parameters.multiplier === '1.2500') },
  { alias: 'daily', rule: convention.comparison.newRules.find((item) => item.kind === 'rest_day_multiplier' && item.parameters.multiplier === '1.0000') },
  { alias: 'tax', rule: convention.comparison.newRules.find((item) => item.kind === 'income_tax') },
]
if (targets.some((item) => !item.rule)) throw new Error('One or more convention rules are missing from the A-10 read-back fixture.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const readbacks: Array<{ rule: string; kind: string; screenshot: string }> = []
try {
  const page = await loginAs(context, 'U-104', config)
  for (const item of targets) {
    const rule = item.rule!
    const readback = await a10.readRuleEditor(page, { ruleSetId: set.id, ruleId: rule.id }, { config, evidence: 'none' })
    const screenshot = `screenshots/qb1-a10-${item.alias}-masked.png`
    await page.screenshot({
      path: path.join(runDir, screenshot),
      clip: { x: 0, y: 64, width: 1190, height: 800 },
      animations: 'disabled',
    })
    readbacks.push({
      rule: item.alias,
      kind: readback.kind,
      screenshot,
    })
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  actionUsed: 'a10.readRuleEditor',
  screenshots: readbacks,
  masking: 'Recaptured browser viewport clips omit the global user header and sidebar; original screenshots were not altered.',
  capturedAt: new Date().toISOString(),
}
writeFileSync(path.join(runDir, 'data/gx-b1-a10-masked-screenshots.json'), `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
