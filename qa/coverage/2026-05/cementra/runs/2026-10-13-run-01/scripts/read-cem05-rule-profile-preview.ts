import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
const config = loadConfig(); assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) throw new Error('CEM05 main database guard failed.')
const sql = `SELECT COALESCE(json_agg(json_build_object('profile',sp.name_ar,'ruleSet',rs.name,'status',rs.status,'kind',r.kind,'priority',r.priority,'scope',r.scope_level,'targeting',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind),'[]'::json)::text FROM site_profile sp JOIN rule_set rs ON rs.id=sp.rule_set_id JOIN rule r ON r.rule_set_id=rs.id WHERE sp.name_ar='Cementra payroll — May 2026' AND r.archived_at IS NULL`
const rows = JSON.parse(readonlyQuery(sql, { name: 'cem05-rule-profile-preview', config }).result.trim()) as Array<Record<string, unknown>>
process.stdout.write(`${JSON.stringify(rows.filter((row) => row.kind === 'ss_policy' || row.kind === 'ss_allocation' || row.kind === 'qualifying_day'), null, 2)}\n`)
