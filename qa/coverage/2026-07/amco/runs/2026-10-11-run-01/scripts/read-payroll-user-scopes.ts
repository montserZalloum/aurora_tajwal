import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const rows = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'login', u.login,
    'scope_kind', ds.scope_kind,
    'scope_ref', ds.scope_ref,
    'department_code', d.code,
    'site_code', s.code,
    'valid_from', ds.valid_from,
    'withdrawn_at', ds.withdrawn_at
  ) ORDER BY ds.scope_kind, ds.scope_ref), '[]'::json)::text
    FROM user_account u
    LEFT JOIN data_scope ds ON ds.user_account_id=u.id AND ds.withdrawn_at IS NULL
    LEFT JOIN department d ON ds.scope_kind='department' AND d.id=ds.scope_ref
    LEFT JOIN site s ON ds.scope_kind='site' AND s.id=ds.scope_ref
   WHERE u.login='U-104'
`, { name: 'amco-p2-payroll-user-scopes', config }).result.trim()
process.stdout.write(`${rows}\n`)
