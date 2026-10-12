import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2') throw new Error('Profile rule read requires guarded r2 DB.')
const result = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'profile',sp.code,'set_id',sp.rule_set_id,'rule_id',r.id,'kind',r.kind,
    'priority',r.priority,'targeting',r.targeting,'scope_level',r.scope_level,
    'template_id',r.template_id,'template_code',rt.code,'template_version',rt.template_version,
    'template_schema',rt.parameter_schema,'parameters',r.parameters,'notes',r.notes
  ) ORDER BY sp.code,r.kind,r.priority),'[]'::json)::text
  FROM site_profile sp
  JOIN rule r ON r.rule_set_id=sp.rule_set_id AND r.archived_at IS NULL
  JOIN rule_template rt ON rt.id=r.template_id
  WHERE r.kind IN ('classification_source','billing_ot')
`, { name: 'amco-r2-profile-rules-read', config }).result.trim()
const rows = JSON.parse(result) as Array<Record<string, unknown>>
const file = path.join(config.runDir, 'data', 'rule-profile-billing-rules-r2.json')
mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
writeFileSync(file, `${JSON.stringify({ database: config.expectedDb, rows }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(rows.filter(row => row.profile === 'PHOSPHATE'), null, 2)}\n`)
