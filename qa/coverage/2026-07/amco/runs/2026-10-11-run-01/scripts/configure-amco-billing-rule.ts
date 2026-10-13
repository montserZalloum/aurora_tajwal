import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { a10 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('AMCO billing rule setup requires tajwal_qa_amco_202607.')
const setup = JSON.parse(readFileSync(path.join(config.runDir, 'data/billing-rule-set.json'), 'utf8')) as { id?: string }
const ruleSetId = String(setup.id ?? '')
if (!ruleSetId) throw new Error('A-9 fork smoke output has no rule-set id.')
const notes = 'AMCO-UI stage 2 CONVENTION — billing_ot by_checkout_time'
const existing = readonlyQuery(
  `SELECT id FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='billing_ot' AND notes='${notes}' AND archived_at IS NULL`,
  { name: 'amco-billing-ot-existing', config },
).result.trim()

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  if (!existing) {
    const created = await a10.createRule(page, {
      kind: 'billing_ot',
      template: 'default · v2',
      ruleSetId,
      priority: 20,
      targeting: { attribute: 'commercial_contract', operator: 'eq', value: 'AMCO-2026-07' },
      parameters: { enabled: true, source: 'by_checkout_time' },
      notes,
    }, { config, evidence: 'shot', evidenceKey: 'amco-a10-billing-ot-configured' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-10 billing_ot returned HTTP ${created.status}`)
  }
  const readbackRaw = readonlyQuery(
    `SELECT json_build_object('id', id, 'kind', kind, 'priority', priority, 'targeting', targeting, 'parameters', parameters, 'notes', notes)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='billing_ot' AND notes='${notes}' AND archived_at IS NULL`,
    { name: 'amco-billing-ot-readback', config },
  ).result.trim()
  const rule = JSON.parse(readbackRaw) as { id: string; kind: string; targeting: { all?: Array<{ attr: string; value: string }> }; parameters: Record<string, unknown>; notes: string }
  if (!rule.id || rule.kind !== 'billing_ot' || rule.parameters.source !== 'by_checkout_time' || rule.parameters.enabled !== true
    || !rule.targeting.all?.some(condition => condition.attr === 'commercial_contract' && condition.value === 'AMCO-2026-07')) {
    throw new Error(`A-10 billing_ot read-back did not match the AMCO contract rule: ${JSON.stringify(rule)}`)
  }
  const output = path.join(config.runDir, 'data/billing-ot-rule.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify({ actor: 'U-104', decision: 'CONVENTION', ...rule }, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`AMCO billing_ot PASS rule=${rule.id} source=by_checkout_time\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
