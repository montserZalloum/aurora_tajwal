import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const config = loadConfig()
const authConfig = { ...config, runDir: privateDir }
const evidenceConfig = { ...config, runDir }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config: authConfig, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', authConfig)
  const setup = JSON.parse(await readFile(path.join(runDir, 'data', 'B-ui-gate-setup.json'), 'utf8')) as { appliedRuleSetId?: unknown }
  const ruleSetId = typeof setup.appliedRuleSetId === 'string' ? setup.appliedRuleSetId : ''
  if (!/^[A-Z0-9]{20,30}$/.test(ruleSetId)) throw new Error('The A-11 applied-profile rule-set id is missing from the setup read-back.')
  const ruleSet = readonlyQuery(`SELECT name FROM rule_set WHERE id='${ruleSetId}' AND status='draft' AND kind='system'`, { name: 'b-a9-reopen-draft-name', config: evidenceConfig }).result.trim()
  if (!ruleSet) throw new Error('The A-11 applied-profile system draft is not available for the retry.')
  const dryRun = await a9.dryRun(page, { ruleSet, ruleSetId, period: '2026-07' }, { config: evidenceConfig })
  const dryRunJson = dryRun.json as Record<string, unknown>
  const completeness = await a9.runCompleteness(page, { ruleSetId }, { config: evidenceConfig })
  const preview = await a9.previewActivation(page, { ruleSet, ruleSetId, effectiveFrom: '2026-07-01' }, { config: authConfig, evidence: 'shot', evidenceKey: 'B-A9-JULY-ACTIVATION-PREVIEW' })
  const summary = {
    actor: 'U-140',
    ruleSet,
    ruleSetId,
    period: '2026-07',
    dryRunStatus: dryRun.status,
    dryRunRowCount: Number(dryRunJson.rowCount ?? 0),
    periodBeforeEffective: Boolean((dryRunJson.summary as Record<string, unknown> | undefined)?.period_before_effective),
    effectiveFrom: (dryRunJson.summary as Record<string, unknown> | undefined)?.effective_from,
    completenessStatus: completeness.status,
    julyActivationPreview: preview,
    activationSubmitted: false,
  }
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data', 'a9-july-gate.json'), `${JSON.stringify(summary, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
