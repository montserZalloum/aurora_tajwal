import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_tadamon_202607') {
  throw new Error(`P-2 schema discovery refused for ${config.expectedDb}.`)
}
const raw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
    'table', table_name, 'column', column_name, 'type', data_type, 'udt', udt_name
  ) ORDER BY table_name, ordinal_position), '[]'::json)::text
  FROM information_schema.columns
  WHERE table_schema='public'
    AND table_name = ANY(ARRAY[
      'attendance_record','day_classification','payslip','payslip_line','payroll_run',
      'person','pattern_assignment','roster_pattern','review_queue_item','punch_classification',
      'payroll_run_halt','daily_sheet','daily_sheet_approval_instance'
    ])
`, { name: 'tadamon-p2-readback-schema-discovery', config }).result.trim()
if (!raw) throw new Error('P-2 schema discovery returned no result.')
const columns = JSON.parse(raw) as Array<{ table: string; column: string; type: string; udt: string }>
process.stdout.write(`${JSON.stringify(columns)}\n`)
