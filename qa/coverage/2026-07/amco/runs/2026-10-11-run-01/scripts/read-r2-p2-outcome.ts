import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO r2 P-2 outcome readback requires the guarded redo DB and 3560/4733 stack.')
}

const uiRuns = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id', pr.id, 'department_code', d.code) ORDER BY d.code), '[]'::json)::text
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
   WHERE d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV') AND trim(ap.year_month::text)='2026-07'
`, { name: 'amco-r2-p2-outcome-run-ids', config }).result.trim()) as Array<{ id: string; department_code: string }>
const runIds = uiRuns.map(run => `'${run.id.replaceAll("'", "''")}'`).join(',') || "''"
const sqlReadback = JSON.parse(readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'effective_tax_brackets_july', (
      SELECT count(*)::int FROM income_tax_bracket
       WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')
    ),
    'runs', (
      SELECT COALESCE(json_agg(json_build_object(
        'run_id', pr.id, 'department_code', d.code, 'status', pr.status,
        'version_kind', pr.version_kind, 'sequence', pr.sequence,
        'progress_done', pr.progress_done, 'progress_total', pr.progress_total,
        'computed_at', pr.computed_at::text, 'halt_reasons', pr.halt_reasons,
        'payslip_count', (SELECT count(*)::int FROM payslip p WHERE p.payroll_run_id=pr.id),
        'payslips_by_status', (SELECT COALESCE(json_object_agg(status, n), '{}'::json)
          FROM (SELECT status, count(*)::int AS n FROM payslip WHERE payroll_run_id=pr.id GROUP BY status) s),
        'lines_by_hour_class', (SELECT COALESCE(json_agg(json_build_object(
          'hour_class', hour_class, 'line_type', line_type, 'rows', n, 'quantity_seconds', quantity_seconds
        ) ORDER BY hour_class, line_type), '[]'::json)
          FROM (SELECT pl.hour_class, pl.line_type, count(*)::int AS n, sum(pl.quantity_seconds)::bigint AS quantity_seconds
                  FROM payslip_line pl JOIN payslip p ON p.id=pl.payslip_id
                 WHERE p.payroll_run_id=pr.id GROUP BY pl.hour_class, pl.line_type) lines)
      ) ORDER BY d.code), '[]'::json)
        FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
       WHERE pr.id IN (${runIds})
    )
  )::text
`, { name: 'amco-r2-p2-outcome-sql-readback', config }).result.trim()) as Record<string, unknown>

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const ui = await p2.readRuns(page, {}, { config, evidence: 'shot', evidenceKey: 'amco-p2-july-runs-readback-r2' })
  const output = { database: config.expectedDb, actor: 'U-104', ui_runs: ui, sql_readback: sqlReadback }
  const outputPath = path.join(config.runDir, 'data', 'p2-outcome-readback-r2.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
