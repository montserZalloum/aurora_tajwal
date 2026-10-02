import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { a9, a12 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const baseConfig = loadConfig()
const config = { ...baseConfig, runDir: privateDir }
const gate = JSON.parse(await readFile(path.join(runDir, 'data', 'a9-july-gate.json'), 'utf8')) as {
  actor?: string
  ruleSet?: string
  ruleSetId?: string
  julyActivationPreview?: { allowed?: boolean }
}
if (gate.julyActivationPreview?.allowed !== true) throw new Error('A-9 July preview was not allowed; activation was not submitted.')
if (!gate.ruleSet || !gate.ruleSetId || !/^[A-Z0-9]{20,30}$/.test(gate.ruleSetId)) throw new Error('The July preview did not identify the rule set safely.')

const browser = await launchBrowser(baseConfig)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const warningAcknowledgement = await a12.acknowledgeWarning(page, {
    ruleSetId: gate.ruleSetId,
    code: 'missing_price_list_item',
  }, { config, evidence: 'full', evidenceKey: 'B-A12-ACK-MISSING-PRICE-LIST-WARNING' })
  if (warningAcknowledgement.status < 200 || warningAcknowledgement.status >= 300) {
    throw new Error(`A-12 warning acknowledgement returned HTTP ${warningAcknowledgement.status}.`)
  }
  const activated = await a9.activateRuleSet(page, {
    ruleSet: gate.ruleSet,
    ruleSetId: gate.ruleSetId,
    effectiveFrom: '2026-07-01',
    reason: 'تفعيل قواعد QA Shifts لشهر يوليو 2026 بعد فتح شهر سبتمبر التجريبي وفق PD-582.',
  }, { config, evidence: 'full', evidenceKey: 'B-A9-JULY-ACTIVATION' })
  if (activated.status < 200 || activated.status >= 300) throw new Error(`A-9 activation returned HTTP ${activated.status}.`)

  const dryRun = await a9.dryRun(page, { ruleSet: gate.ruleSet, ruleSetId: gate.ruleSetId, period: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'B-A9-JULY-RESOLUTION-DRY-RUN',
  })
  const dry = dryRun.json as Record<string, unknown>
  const summary = (dry.summary ?? {}) as Record<string, unknown>
  const verification = {
    database: baseConfig.expectedDb,
    actor: 'Project Manager U-140',
    ruleSet: gate.ruleSet,
    period: '2026-07',
    warningAcknowledgementStatus: warningAcknowledgement.status,
    acknowledgedWarningCode: 'missing_price_list_item',
    activationStatus: activated.status,
    effectiveFrom: summary.effective_from,
    periodBeforeEffective: summary.period_before_effective,
    rowCount: Number(dry.rowCount ?? 0),
    evaluatedContracts: summary.evaluated_contracts,
    activationSubmitted: true,
    resolvedForJuly: summary.effective_from === '2026-07-01' && summary.period_before_effective === false,
  }
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data', 'a9-july-activation.json'), `${JSON.stringify(verification, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`)
  if (!verification.resolvedForJuly) throw new Error('A-9 post-activation dry-run did not resolve July using the activated rule set.')
} finally {
  await closeContext(context)
  await browser.close()
}
