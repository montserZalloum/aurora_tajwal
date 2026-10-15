import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_maint05_202605'
if (config.expectedDb !== database || config.apiPort !== 3640 || config.appPort !== 4813) throw new Error('MAINT05 profile preflight requires the guarded Maint stack.')
const result = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'defaultEntity',(SELECT json_build_object('id',id,'code',code,'name',name_ar) FROM legal_entity WHERE is_default IS TRUE AND status='active'),
    'siteProfiles',COALESCE((SELECT json_agg(json_build_object('id',sp.id,'name',sp.name_ar,'entityId',sp.legal_entity_id,'ruleSetId',sp.rule_set_id,'ruleSetName',rs.name,'ruleSetStatus',rs.status,'ruleSetKind',rs.kind) ORDER BY sp.created_at,sp.name_ar)
      FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
      WHERE sp.legal_entity_id=(SELECT id FROM legal_entity WHERE is_default IS TRUE AND status='active')),'[]'::json),
    'activeRuleSets',COALESCE((SELECT json_agg(json_build_object('id',id,'name',name,'kind',kind,'status',status,'effectiveFrom',effective_from::text) ORDER BY created_at,name)
      FROM rule_set WHERE legal_entity_id=(SELECT id FROM legal_entity WHERE is_default IS TRUE AND status='active') AND status='active'),'[]'::json)
  )::text
`, { name: 'stage1-maint05-profile-preflight', config }).result.trim()
const output = JSON.parse(result) as Record<string, unknown>
if (output.database !== database) throw new Error(`Profile preflight DB mismatch: ${JSON.stringify(output)}`)
const target = path.join(config.runDir, 'data/stage1-profile-preflight.json')
mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
