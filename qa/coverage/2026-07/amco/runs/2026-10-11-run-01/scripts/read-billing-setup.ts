import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const queries = [
  ['database', 'SELECT current_database()'],
  ['contract', `SELECT to_jsonb(cc)::text FROM commercial_contract cc WHERE cc.code='AMCO-2026-07'`],
  ['rule-sets', `SELECT to_jsonb(rs)::text FROM rule_set rs WHERE rs.id='bb972d7eb886d0b68320bf2da8'`],
  ['billing-rules', `SELECT json_agg(to_jsonb(r) ORDER BY r.kind, r.priority)::text FROM rule r WHERE r.rule_set_id='bb972d7eb886d0b68320bf2da8' AND r.archived_at IS NULL AND r.kind IN ('billing_ot','classification_source')`],
  ['templates', `SELECT json_agg(to_jsonb(t) ORDER BY t.kind, t.code)::text FROM rule_template t WHERE t.kind IN ('billing_ot','classification_source')`],
]
for (const [name, sql] of queries) {
  const result = readonlyQuery(sql, { name: `amco-billing-setup-${name}`, config }).result.trim()
  process.stdout.write(`${name}: ${result}\n`)
}
