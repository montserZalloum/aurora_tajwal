import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new Error('AMCO billing readback requires the guarded working DB.')
const runId = '01M4NJBY37B5VVT5JCPG6SZA94'
const result = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'run', (SELECT to_jsonb(br) FROM billing_run br WHERE br.id='${runId}'),
    'line_count', (SELECT count(*)::int FROM billing_line bl WHERE bl.run_id='${runId}'),
    'lines_by_class', (
      SELECT COALESCE(json_agg(json_build_object('hour_class', hour_class, 'status', status, 'records', records, 'quantity_seconds', quantity_seconds, 'amount', amount) ORDER BY hour_class, status), '[]'::json)
        FROM (
          SELECT hour_class, status, count(*)::int AS records, sum(quantity_seconds)::bigint AS quantity_seconds, sum(amount)::numeric AS amount
            FROM billing_line WHERE run_id='${runId}' GROUP BY hour_class, status
        ) q
    ),
    'amco_attendance_records', (
      SELECT count(*)::int FROM attendance_record ar
       WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
         AND ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'
         AND ar.voided_by_reattribution=false
    ),
    'current_billing_classifications', (
      SELECT count(*)::int FROM billing_classification bc
       JOIN attendance_record ar ON ar.id=bc.attendance_record_id
       WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
         AND bc.entry_date >= DATE '2026-07-01' AND bc.entry_date < DATE '2026-08-01'
         AND bc.superseded_at IS NULL
    ),
    'classification_totals', (
      SELECT COALESCE(json_agg(json_build_object('source_code', source_code, 'records', records, 'actual_seconds', actual_seconds, 'regular_seconds', regular_seconds, 'overtime_seconds', overtime_seconds, 'overtime_holiday_seconds', overtime_holiday_seconds) ORDER BY source_code), '[]'::json)
        FROM (
          SELECT bc.source_code, count(*)::int AS records, sum(bc.actual_seconds)::bigint AS actual_seconds,
                 sum(bc.regular_seconds)::bigint AS regular_seconds, sum(bc.overtime_seconds)::bigint AS overtime_seconds,
                 sum(bc.overtime_holiday_seconds)::bigint AS overtime_holiday_seconds
            FROM billing_classification bc JOIN attendance_record ar ON ar.id=bc.attendance_record_id
           WHERE ar.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
             AND bc.entry_date >= DATE '2026-07-01' AND bc.entry_date < DATE '2026-08-01'
             AND bc.superseded_at IS NULL GROUP BY bc.source_code
        ) q
    )
  )::text
`, { name: 'amco-billing-run-sql-readback', config }).result.trim()) as Record<string, unknown>
const outputPath = path.join(config.runDir, 'data', 'billing-run-sql-readback.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
