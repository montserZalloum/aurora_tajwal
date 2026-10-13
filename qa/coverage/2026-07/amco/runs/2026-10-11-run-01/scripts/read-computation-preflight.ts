import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_amco_202607' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO computation preflight requires the guarded working DB and 3560/4733 stack.')
}

const summarySql = `
  SELECT json_build_object(
    'database', current_database(),
    'api_sessions', (
      SELECT count(*)::int FROM pg_stat_activity
       WHERE datname=current_database() AND application_name='qa-amco-api' AND pid<>pg_backend_pid()
    ),
    'contracts_by_department', (
      SELECT COALESCE(json_object_agg(code, n), '{}'::json) FROM (
        SELECT d.code, count(*)::int AS n FROM employment_contract ec JOIN department d ON d.id=ec.department_id
         WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') GROUP BY d.code
      ) q
    ),
    'july_holidays', (
      SELECT COALESCE(json_agg(json_build_object('date', h.date, 'name_ar', h.name_ar, 'calendar_id', h.calendar_id, 'confirmed_at', h.confirmed_at) ORDER BY h.date), '[]'::json)
        FROM holiday h
       WHERE h.date >= DATE '2026-07-01' AND h.date < DATE '2026-08-01' AND h.archived_at IS NULL
    ),
    'open_amco_queues', (
      SELECT count(*)::int FROM review_queue_item q
       WHERE q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE') AND q.status <> 'resolved'
    ),
    'july_payroll_runs', (
      SELECT count(*)::int FROM payroll_run pr
       JOIN accounting_period ap ON ap.id=pr.accounting_period_id
      WHERE trim(ap.year_month::text)='2026-07'
    ),
    'july_billing_runs', (
      SELECT count(*)::int FROM billing_run br WHERE trim(br.period::text)='2026-07'
    )
  )::text
`
const columnsSql = `
  SELECT COALESCE(json_object_agg(table_name, cols), '{}'::json)::text
    FROM (
      SELECT table_name, json_agg(json_build_object('name', column_name, 'type', data_type) ORDER BY ordinal_position) AS cols
        FROM information_schema.columns
       WHERE table_schema='public' AND table_name = ANY(ARRAY[
         'attendance_record','punch_pair','day_classification','classification_decision','accounting_period',
         'payroll_run','payslip','payslip_line','billing_run','billing_line','billing_statement','billing_classification',
         'holiday','public_holiday','rest_day_acceptance'
       ])
       GROUP BY table_name
    ) c
`
const result = JSON.parse(readonlyQuery(summarySql, { name: 'amco-computation-preflight-summary', config }).result.trim()) as Record<string, unknown>
const tableColumns = JSON.parse(readonlyQuery(columnsSql, { name: 'amco-computation-preflight-columns', config }).result.trim()) as Record<string, unknown>
if (result.database !== 'tajwal_qa_amco_202607'
  || JSON.stringify(result.contracts_by_department) !== JSON.stringify({ 'AMCO-D-EXP': 35, 'AMCO-D-HK': 15, 'AMCO-D-SV': 1 })
  || Number(result.july_payroll_runs) !== 0 || Number(result.july_billing_runs) !== 0 || Number(result.open_amco_queues) !== 0) {
  throw new Error(`AMCO pre-compute gate failed: ${JSON.stringify(result)}`)
}
process.stdout.write(`${JSON.stringify({ ...result, schema_tables: Object.keys(tableColumns) }, null, 2)}\n`)
