import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig, assertGuardedDatabase } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO client-final classification readback requires the guarded working DB and 3560/4733 stack.')
}
const result = JSON.parse(readonlyQuery(`
  WITH amco_records AS (
    SELECT d.code AS department_code, ar.id AS attendance_record_id,
           EXISTS (
             SELECT 1
               FROM daily_sheet ds
               JOIN approval_instance ai
                 ON ai.daily_sheet_id=ds.id
                AND ai.legal_entity_id=ds.legal_entity_id
                AND ai.state='completed'
               JOIN approval_chain ac
                 ON ac.id=ai.chain_id
                AND ac.legal_entity_id=ai.legal_entity_id
              WHERE ds.legal_entity_id=ar.legal_entity_id
                AND ds.department_id=ar.department_id
                AND ds.sheet_date=ar.entry_date
                AND EXISTS (
                  SELECT 1 FROM approval_station station
                   WHERE station.chain_id=ac.id
                     AND station.station_kind='client_rep'
                     AND station.sequence=(SELECT max(last_station.sequence)
                                              FROM approval_station last_station
                                             WHERE last_station.chain_id=ac.id)
                )
                AND NOT EXISTS (
                  SELECT 1 FROM approval_instance newer
                   WHERE newer.daily_sheet_id=ds.id
                     AND newer.legal_entity_id=ds.legal_entity_id
                     AND newer.cycle>ai.cycle
                     AND newer.state<>'superseded'
                )
           ) AS client_final
      FROM attendance_record ar
      JOIN employment_contract ec ON ec.id=ar.employment_contract_id
      JOIN department d ON d.id=ec.department_id
     WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
       AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
       AND NOT ar.voided_by_reattribution
  )
  SELECT json_build_object(
    'database', current_database(),
    'by_department', (
      SELECT COALESCE(json_agg(to_jsonb(counts) ORDER BY department_code), '[]'::json)
        FROM (
          SELECT department_code, count(*)::int AS attendance_records,
                 count(*) FILTER (WHERE client_final)::int AS client_final_records,
                 count(*) FILTER (WHERE NOT client_final)::int AS mutable_records
            FROM amco_records GROUP BY department_code
        ) counts
    ),
    'total', (SELECT json_build_object(
      'attendance_records', count(*)::int,
      'client_final_records', count(*) FILTER (WHERE client_final)::int,
      'mutable_records', count(*) FILTER (WHERE NOT client_final)::int
    ) FROM amco_records)
  )::text
`, { name: 'amco-client-final-classification-readback', config }).result.trim()) as Record<string, unknown>
if (result.database !== 'tajwal_qa_amco_202607') throw new Error(`Unexpected database ${String(result.database)}`)
const outputPath = path.join(config.runDir, 'data', 'client-final-classification-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
