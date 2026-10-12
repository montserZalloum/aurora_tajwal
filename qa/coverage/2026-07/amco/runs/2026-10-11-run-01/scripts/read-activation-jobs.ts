import { writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
const ruleSetId = '01M4NGMJ4P3KRZN2XVHY77G838'
const result = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'rule_activation_runs', (SELECT COALESCE(json_agg(to_jsonb(r) ORDER BY r.started_at DESC), '[]'::json)
      FROM (SELECT id, scope_kind, scope_ref, period, trigger_kind, status, record_count, changed_count, unchanged_count, halted_count, queue_items_opened, queue_items_closed, started_at, finished_at
            FROM classification_run WHERE rule_set_id='${ruleSetId}' AND trigger_kind='rule_activation' ORDER BY started_at DESC LIMIT 12) r),
    'classification_requests', (SELECT COALESCE(json_agg(to_jsonb(q) ORDER BY q.requested_at DESC), '[]'::json)
      FROM (SELECT id, scope_kind, scope_ref, period, status, source_kind, run_id, last_error_code, last_error, requested_at, finished_at
            FROM classification_request WHERE requested_at > now() - INTERVAL '15 minutes' ORDER BY requested_at DESC LIMIT 12) q),
    'july_payroll_runs', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-07'),
    'july_billing_runs', (SELECT count(*) FROM billing_run br WHERE br.period='2026-07')
  )::text
`, { name: 'amco-activation-jobs-preflight', config }).result.trim()) as Record<string, unknown>
const output = path.join(config.runDir, 'data/activation-jobs-preflight.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
