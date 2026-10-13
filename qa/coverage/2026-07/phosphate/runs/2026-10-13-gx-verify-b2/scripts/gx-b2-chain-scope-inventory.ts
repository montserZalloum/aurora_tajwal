import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new Error('Chain scope inventory refuses a non-b2 database.')

const principals = readonlyQuery(`
  SELECT jsonb_pretty(coalesce(jsonb_agg(jsonb_build_object(
    'login', ua.login,
    'roles', coalesce((SELECT jsonb_agg(DISTINCT r.code ORDER BY r.code)
      FROM user_role ur JOIN role r ON r.id=ur.role_id
      WHERE ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL
        AND ur.valid_from<=CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)), '[]'::jsonb),
    'scopes', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'kind', ds.scope_kind,
        'name', coalesce(le.name_ar, c.name_ar, s.name_ar, d.name_ar, ds.scope_kind)
      ) ORDER BY ds.scope_kind, coalesce(le.name_ar, c.name_ar, s.name_ar, d.name_ar, ds.scope_kind))
      FROM data_scope ds
      LEFT JOIN legal_entity le ON ds.scope_kind='legal_entity' AND le.id=ds.scope_ref
      LEFT JOIN client c ON ds.scope_kind='client' AND c.id=ds.scope_ref
      LEFT JOIN site s ON ds.scope_kind='site' AND s.id=ds.scope_ref
      LEFT JOIN department d ON ds.scope_kind='department' AND d.id=ds.scope_ref
      WHERE ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
        AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>=CURRENT_DATE)), '[]'::jsonb)
  ) ORDER BY ua.login), '[]'::jsonb))::text AS report
  FROM user_account ua
  WHERE ua.login IN ('U-112','U-121','U-133','U-140','gx-a-u171a3')
`, { name: 'gx-b2-chain-principal-scope-inventory', config })

const chain = readonlyQuery(`
  SELECT jsonb_build_object(
    'id', ac.id,
    'validFrom', to_char(ac.valid_from, 'YYYY-MM-DD'),
    'validTo', to_char(ac.valid_to, 'YYYY-MM-DD'),
    'scopeKind', ac.scope_kind,
    'stations', (SELECT jsonb_agg(jsonb_build_object(
      'role', r.code, 'kind', st.station_kind, 'required', st.required, 'sequence', st.sequence
    ) ORDER BY st.sequence) FROM approval_station st JOIN role r ON r.id=st.role_id WHERE st.chain_id=ac.id)
  )::text AS report
  FROM approval_chain ac
  WHERE ac.scope_kind='client' AND ac.scope_ref=(SELECT id FROM client WHERE name_ar='شركة مناجم الفوسفات الأردنية')
  ORDER BY ac.valid_from
`, { name: 'gx-b2-chain-version-inventory', config })

const chainRows = chain.result.split('\n').filter(Boolean).map((line) => JSON.parse(line) as {
  id: string; validFrom: string; validTo: string | null; scopeKind: string; stations: unknown[]
})
const output = {
  database: config.expectedDb,
  capturedAt: new Date().toISOString(),
  principals: JSON.parse(principals.result) as unknown,
  chains: chainRows.map(({ id, ...row }) => ({
    ...row,
    chainKey: createHash('sha256').update(id).digest('hex').slice(0, 16),
  })),
}
writeFileSync(`${config.runDir}/data/gx-b2-chain-scope-inventory.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
