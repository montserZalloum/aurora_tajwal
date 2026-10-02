import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const baseConfig = loadConfig()
const config = { ...baseConfig, runDir: privateDir }
const gate = JSON.parse(await readFile(path.join(runDir, 'data', 'a9-july-gate.json'), 'utf8')) as {
  ruleSet?: string; ruleSetId?: string
}
const ruleSetId = gate.ruleSetId ?? ''
if (!gate.ruleSet || !/^[A-Z0-9]{20,30}$/.test(ruleSetId)) throw new Error('The activated QA rule-set identity is missing.')
const active = readonlyQuery(
  `SELECT json_build_object('status',status,'effective_from',effective_from)::text FROM rule_set WHERE id='${ruleSetId}'`,
  { name: 'b-a9-active-rule-readback', config: baseConfig },
).result.trim()
if (!active) throw new Error('The A-9 activated rule-set is missing from the guarded database.')
const state = JSON.parse(active) as { status: string; effective_from: string }
if (state.status !== 'active' || state.effective_from !== '2026-07-01') throw new Error('A-9 read-back does not show the requested July activation.')

const browser = await launchBrowser(baseConfig)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const dryRun = await a9.dryRun(page, { ruleSet: gate.ruleSet, ruleSetId, period: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'B-A9-JULY-RESOLUTION-DRY-RUN',
  })
  const dry = dryRun.json as Record<string, unknown>
  const summary = (dry.summary ?? {}) as Record<string, unknown>
  const verification = {
    database: baseConfig.expectedDb,
    activatedStatus: state.status,
    activatedEffectiveFrom: state.effective_from,
    verifierRole: 'Payroll U-104',
    period: '2026-07',
    dryRunStatus: dryRun.status,
    effectiveFrom: summary.effective_from,
    periodBeforeEffective: summary.period_before_effective,
    rowCount: Number(dry.rowCount ?? 0),
    evaluatedContracts: summary.evaluated_contracts,
    resolvedForJuly: summary.effective_from === '2026-07-01' && summary.period_before_effective === false,
  }
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data', 'a9-july-activation.json'), `${JSON.stringify(verification, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`)
  if (!verification.resolvedForJuly) throw new Error('The post-activation July dry run did not resolve the activated rule set.')
} finally {
  await closeContext(context)
  await browser.close()
}
