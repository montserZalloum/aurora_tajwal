import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { a9 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('AMCO rule activation requires tajwal_qa_amco_202607.')
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/billing-rule-set.json'), 'utf8')) as { id?: string }
const ruleSetId = String(setup.id ?? '')
if (!ruleSetId) throw new Error('A-9 fork readback has no rule-set id.')

const browser = await launchBrowser(config)
const authorContext = await createContext(browser, { config, userId: 'U-104' })
let completeness: { json: unknown }
let dryRun: { json: unknown }
try {
  const page = await loginAs(authorContext, 'U-104', config)
  completeness = await a9.runCompleteness(page, { ruleSetId }, { config, evidence: 'shot', evidenceKey: 'amco-a12-rule-completeness' })
  dryRun = await a9.dryRun(page, { ruleSetId, period: '2026-07' }, { config, evidence: 'shot', evidenceKey: 'amco-a9-july-dry-run' })
} finally {
  await closeContext(authorContext)
}

const ownerContext = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(ownerContext, 'U-140', config)
  const reason = 'AMCO stage 2 CONVENTION: checkout-threshold billing configuration'
  const preview = await a9.previewActivation(page, { ruleSetId, ruleSet: ruleSetId, effectiveFrom: '2026-07-01', reason }, { config, evidence: 'shot', evidenceKey: 'amco-a9-activation-preview' })
  if (!preview.allowed || preview.confirmDisabled) {
    const result = { author: 'U-104', activationActor: 'U-140', ruleSetId, completeness: completeness.json, dryRun: dryRun.json, preview, activated: false }
    const output = path.join(config.runDir, 'data/amco-rule-set-activation-refusal.json')
    mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`AMCO A-9 activation refused allowed=${preview.allowed} message=${preview.message}\n`)
    process.exitCode = 2
  } else {
    const activation = await a9.activateRuleSet(page, {
      ruleSetId, ruleSet: ruleSetId, reason, effectiveFrom: '2026-07-01',
    }, { config, evidence: 'shot', evidenceKey: 'amco-a9-rule-set-activated' })
    const readback = JSON.parse(readonlyQuery(
      `SELECT json_build_object('id', id, 'status', status, 'effective_from', effective_from, 'version', version, 'version_hash', version_hash)::text FROM rule_set WHERE id='${ruleSetId}'`,
      { name: 'amco-rule-set-activation-readback', config },
    ).result.trim()) as { id: string; status: string; effective_from: string; version: number; version_hash: string }
    if (readback.status !== 'active' || readback.effective_from !== '2026-07-01') throw new Error(`A-9 activation read-back failed: ${JSON.stringify(readback)}`)
    const result = { author: 'U-104', activationActor: 'U-140', ruleSetId, completeness: completeness.json, dryRun: dryRun.json, preview, activation: activation.json, readback }
    const output = path.join(config.runDir, 'data/amco-rule-set-activated.json')
    mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`AMCO A-9 PASS active rule_set=${ruleSetId} effective_from=2026-07-01\n`)
  }
} finally {
  await closeContext(ownerContext)
  await browser.close()
}
