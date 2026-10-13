import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO rule-window readback requires the guarded working DB and 3560/4733 stack.')
}
const result = JSON.parse(readonlyQuery(`
  WITH rules AS (
    SELECT rs.*,
           (rs.effective_from <= DATE '2026-07-01' AND (rs.effective_to IS NULL OR DATE '2026-07-01' < rs.effective_to)) AS governs_july_start,
           (rs.effective_from <= DATE '2026-07-31' AND (rs.effective_to IS NULL OR DATE '2026-07-31' < rs.effective_to)) AS governs_july_end
      FROM rule_set rs
     WHERE rs.kind='system'
  ), effective AS (
    SELECT * FROM rule_set rs
     WHERE rs.kind='system' AND rs.status IN ('active','superseded')
       AND rs.effective_from <= DATE '2026-07-01'
       AND (rs.effective_to IS NULL OR DATE '2026-07-01' < rs.effective_to)
  )
  SELECT json_build_object(
    'database', current_database(),
    'windows', (SELECT COALESCE(json_agg(json_build_object(
      'id', id, 'legal_entity_id', legal_entity_id, 'name', name,
      'status', status, 'version', version, 'effective_from', effective_from,
      'effective_to', effective_to, 'forked_from_id', forked_from_id,
      'superseded_by', superseded_by, 'governs_july_start', governs_july_start,
      'governs_july_end', governs_july_end
    ) ORDER BY legal_entity_id, effective_from, version), '[]'::json) FROM rules),
    'effective_july_1', (SELECT COALESCE(json_agg(json_build_object('id', id, 'status', status, 'version', version, 'effective_from', effective_from, 'effective_to', effective_to) ORDER BY effective_from, version), '[]'::json) FROM effective),
    'effective_july_31', (SELECT COALESCE(json_agg(json_build_object('id', rs.id, 'status', rs.status, 'version', rs.version, 'effective_from', rs.effective_from, 'effective_to', rs.effective_to) ORDER BY rs.effective_from, rs.version), '[]'::json)
       FROM rule_set rs WHERE rs.kind='system' AND rs.status IN ('active','superseded')
         AND rs.effective_from <= DATE '2026-07-31' AND (rs.effective_to IS NULL OR DATE '2026-07-31' < rs.effective_to)),
    'classifier_run_rule_ids', (SELECT COALESCE(json_agg(json_build_object('run_id', x.id, 'trigger_kind', x.trigger_kind, 'rule_set_id', x.rule_set_id, 'status', x.status, 'records', x.record_count, 'changed', x.changed_count) ORDER BY x.started_at DESC), '[]'::json)
      FROM (SELECT * FROM classification_run WHERE period='2026-07' ORDER BY started_at DESC LIMIT 12) x)
  )::text
`, { name: 'amco-active-rule-windows', config }).result.trim()) as Record<string, unknown>
if (result.database !== 'tajwal_qa_amco_202607') throw new Error(`Unexpected database ${String(result.database)}`)
const outputPath = path.join(config.runDir, 'data', 'active-rule-windows-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
