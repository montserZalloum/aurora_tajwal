import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b') throw new Error('Tax configuration readback requires guarded r2b.')
const query = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'rule_id', r.id, 'rule_set_id', rs.id, 'rule_set_name', rs.name,
    'rule_set_kind', rs.kind, 'rule_set_status', rs.status, 'rule_set_version', rs.version,
    'scope_level', r.scope_level, 'targeting', r.targeting, 'parameters', r.parameters
  ) ORDER BY rs.version, r.id), '[]'::json)::text
    FROM rule r JOIN rule_set rs ON rs.id=r.rule_set_id
   WHERE r.kind='income_tax' AND r.archived_at IS NULL AND rs.status='active'
`, { name: 'amco-r2b-active-income-tax-rules', config })
const activeRules = JSON.parse(query.result.trim()) as Array<Record<string, any>>
const record = {
  database: config.expectedDb,
  period: '2026-07',
  source: 'Read-only SQL from active rule/rule_set rows; income_tax template defaults from packages/contracts/src/rules/templates/income_tax.ts',
  active_income_tax_rules: activeRules,
  template_applies_default: true,
  effective_applies: activeRules.length ? activeRules.some((rule) => rule.parameters?.applies !== false) : true,
  result: activeRules.length
    ? 'Active income_tax rule is enabled unless parameters.applies is explicitly false.'
    : 'No active income_tax rule; the contract template defaults applies=true, so the tax calculator runs.',
}
const target = path.join(config.runDir, 'data', 'tax-configuration-r2b.json')
mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(record, null, 2)}\n`)
