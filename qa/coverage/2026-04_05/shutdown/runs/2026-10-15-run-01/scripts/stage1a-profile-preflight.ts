import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new Error('SHUT0405 profile preflight requires the guarded 3650/4823 stack configuration.')
}
const raw = readonlyQuery(`
  SELECT json_build_object(
    'database',current_database(),
    'defaultEntity',(SELECT json_build_object('id',id,'code',code,'name',name_ar) FROM legal_entity WHERE is_default IS TRUE AND status='active'),
    'profiles',COALESCE((
      SELECT json_agg(json_build_object(
        'id',sp.id,'name',sp.name_ar,'entityId',sp.legal_entity_id,'ruleSetId',rs.id,'ruleSetName',rs.name,'ruleSetStatus',rs.status,'ruleSetKind',rs.kind,
        'payModelRules',COALESCE((SELECT json_agg(json_build_object('id',r.id,'template',rt.code,'targeting',r.targeting,'priority',r.priority,'parameters',r.parameters) ORDER BY r.priority,r.id)
          FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.kind='pay_model' AND r.archived_at IS NULL),'[]'::json),
        'ssPolicyRules',COALESCE((SELECT json_agg(json_build_object('id',r.id,'template',rt.code,'targeting',r.targeting,'priority',r.priority,'parameters',r.parameters) ORDER BY r.priority,r.id)
          FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.kind='ss_policy' AND r.archived_at IS NULL),'[]'::json),
        'rules',COALESCE((SELECT json_agg(json_build_object('id',r.id,'kind',r.kind,'template',rt.code,'targeting',r.targeting,'priority',r.priority,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id)
          FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL),'[]'::json)
      ) ORDER BY sp.name_ar,sp.id)
      FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
      WHERE sp.legal_entity_id=(SELECT id FROM legal_entity WHERE is_default IS TRUE AND status='active')
    ),'[]'::json),
    'activeRuleSets',COALESCE((SELECT json_agg(json_build_object('id',id,'name',name,'kind',kind,'status',status,'effectiveFrom',effective_from::text) ORDER BY created_at,name)
      FROM rule_set WHERE legal_entity_id=(SELECT id FROM legal_entity WHERE is_default IS TRUE AND status='active') AND status='active'),'[]'::json)
  )::text
`, { name: 'stage1a-shut0405-profile-preflight', config }).result.trim()
const output = JSON.parse(raw) as { database: string; profiles: unknown[] }
if (output.database !== database) throw new Error(`SHUT0405 profile preflight DB mismatch: ${JSON.stringify(output)}`)
const target = path.join(config.runDir, 'data/stage1a-profile-preflight.json')
mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
writeFileSync(target, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
