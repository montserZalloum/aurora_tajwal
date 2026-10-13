import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607')) throw new Error('Profile rule readback requires the guarded Tadamon working database.')
const raw = readonlyQuery(`
  SELECT coalesce(json_agg(json_build_object(
    'profile', sp.name_ar,
    'profileId', sp.id,
    'ruleSetId', rs.id,
    'rules', (SELECT coalesce(json_agg(json_build_object(
      'id', r.id, 'kind', r.kind, 'priority', r.priority, 'scopeLevel', r.scope_level,
      'targeting', r.targeting, 'templateCode', rt.code, 'templateVersion', rt.template_version,
      'parameters', r.parameters, 'notes', r.notes
    ) ORDER BY r.sort_order), '[]'::json) FROM rule r JOIN rule_template rt ON rt.id=r.template_id
      WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL)
  ) ORDER BY sp.name_ar), '[]'::json)::text
  FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id
`, { name: 'tadamon-profile-rule-template-readback', config }).result.trim()
const profiles = JSON.parse(raw) as Array<{ profile: string; rules: Array<Record<string, unknown>> }>
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/profile-rule-templates.json'), `${JSON.stringify(profiles, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(profiles.map(profile => ({ profile: profile.profile, rules: profile.rules.map(rule => ({ kind: rule.kind, templateCode: rule.templateCode, scopeLevel: rule.scopeLevel, targeting: rule.targeting, parameters: rule.parameters })) }))) }\n`)
