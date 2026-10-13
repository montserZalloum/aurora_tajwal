import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const sql = `
  SELECT json_build_object(
    'profiles', (
      SELECT coalesce(json_agg(json_build_object('id',sp.id,'name',sp.name_ar,'ruleSetId',sp.rule_set_id)), '[]'::json)
      FROM site_profile sp WHERE sp.name_ar='Cementra Other — July 2026'
    ),
    'rules', (
      SELECT coalesce(json_agg(json_build_object('id',r.id,'kind',r.kind,'code',rt.code,'priority',r.priority,
        'scope',r.targeting,'parameters',r.parameters,'notes',r.notes) ORDER BY r.kind,r.priority,r.id), '[]'::json)
      FROM rule r JOIN rule_template rt ON rt.id=r.template_id
      WHERE r.rule_set_id=(SELECT sp.rule_set_id FROM site_profile sp WHERE sp.name_ar='Cementra Other — July 2026' LIMIT 1)
        AND r.archived_at IS NULL
    ),
    'siteSystemSets', (
      SELECT coalesce(json_agg(json_build_object('id',rs.id,'name',rs.name,'status',rs.status,
        'effectiveFrom',rs.effective_from::text,'createdAt',rs.created_at::text) ORDER BY rs.created_at DESC), '[]'::json)
      FROM rule_set rs WHERE rs.kind='system' AND EXISTS (
        SELECT 1 FROM rule r WHERE r.rule_set_id=rs.id AND r.archived_at IS NULL
          AND r.targeting @> jsonb_build_object('all',jsonb_build_array(jsonb_build_object('op','eq','attr','site','value',
            (SELECT s.id FROM site s JOIN client c ON c.id=s.client_id WHERE c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الأقسام الأخرى' LIMIT 1))))
      )
    )
  )::text AS report
`
const result = readonlyQuery(sql, { name: 'cemo-profile-inspection', config })
process.stdout.write(`${result.result.trim()}\n`)
