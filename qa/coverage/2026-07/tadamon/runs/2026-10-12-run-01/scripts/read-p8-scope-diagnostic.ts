import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_r2') throw new Error('P-8 scope diagnostic is restricted to r2.')
const result = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'actor_login', ua.login,
    'live_roles', COALESCE((
      SELECT json_agg(r.code ORDER BY r.code)
        FROM user_role ur JOIN role r ON r.id=ur.role_id
       WHERE ur.user_account_id=ua.id AND ur.valid_from<=current_date
         AND (ur.valid_to IS NULL OR current_date<ur.valid_to) AND ur.withdrawn_at IS NULL
    ), '[]'::json),
    'live_legal_entity_scopes', COALESCE((
      SELECT json_agg(json_build_object('ref',ds.scope_ref,'valid_from',ds.valid_from,'valid_to',ds.valid_to) ORDER BY ds.scope_ref)
        FROM data_scope ds
       WHERE ds.user_account_id=ua.id AND ds.scope_kind='legal_entity' AND ds.valid_from<=current_date
         AND (ds.valid_to IS NULL OR current_date<ds.valid_to) AND ds.withdrawn_at IS NULL
    ), '[]'::json),
    'legal_entity_id', default_legal_entity_id(),
    'effective_bounds', COALESCE((
      SELECT json_agg(json_build_object('valid_from',to_char(b.valid_from,'YYYY-MM-DD'),'valid_to',to_char(b.valid_to,'YYYY-MM-DD'),'ceiling',b.ceiling::text,'floor',b.floor::text,'employee_rate',b.employee_rate::text,'employer_rate',b.employer_rate::text,'source',b.source,'confirmed',b.confirmed) ORDER BY b.valid_from)
        FROM ss_wage_bound b
       WHERE b.legal_entity_id=default_legal_entity_id() AND b.valid_from<=current_date
         AND (b.valid_to IS NULL OR current_date<b.valid_to)
    ), '[]'::json)
  )::text
  FROM user_account ua WHERE ua.login='U-152'
`, { name: 'stage1-r2-p8-read-scope-diagnostic', config }).result.trim()
const evidence = JSON.parse(result) as Record<string, unknown>
const output = path.join(config.runDir, 'data/stage1-r2-p8-read-scope-diagnostic.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(evidence)}\n`)
