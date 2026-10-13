import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607_r2') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('P-2 preflight requires the guarded Tadamon database and ports 3570/4743.')
}
const raw = readonlyQuery(`
  WITH target AS (
    SELECT d.id AS department_id, d.name_ar AS department_name, s.id AS site_id, s.name_ar AS site_name
      FROM department d JOIN site s ON s.id=d.site_id
     WHERE d.name_ar='تضامن' AND s.name_ar='تضامن'
     ORDER BY d.created_at DESC, d.id
     LIMIT 1
  )
  SELECT json_build_object(
    'database', current_database(),
    'target', (SELECT json_build_object('department_id',department_id,'department_name',department_name,'site_id',site_id,'site_name',site_name) FROM target),
    'period', (SELECT json_build_object('id',ap.id,'year_month',ap.year_month,'status',ap.status)
                 FROM accounting_period ap JOIN target t ON t.department_id=ap.department_id
                WHERE ap.year_month='2026-07'),
    'july_runs', COALESCE((SELECT json_agg(json_build_object('id',r.id,'version_kind',r.version_kind,'sequence',r.sequence,'status',r.status,'computed_at',r.computed_at)
                             ORDER BY r.started_at,r.id)
                            FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
                            JOIN target t ON t.department_id=ap.department_id WHERE ap.year_month='2026-07'), '[]'::json),
    'july_payslips', COALESCE((SELECT count(*) FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id
                               JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN target t ON t.department_id=ap.department_id
                              WHERE ap.year_month='2026-07'),0),
    'attendance_records', (SELECT count(*) FROM attendance_record ar JOIN target t ON t.department_id=ar.department_id WHERE ar.entry_date >= DATE '2026-07-01' AND ar.entry_date < DATE '2026-08-01'),
    'daily_sheets_approved', (SELECT count(*) FROM daily_sheet ds JOIN target t ON t.department_id=ds.department_id WHERE ds.sheet_date >= DATE '2026-07-01' AND ds.sheet_date < DATE '2026-08-01' AND ds.status='supervisor_signed'),
    'tax_brackets', (SELECT count(*) FROM income_tax_bracket itb WHERE itb.valid_from <= DATE '2026-07-31' AND (itb.valid_to IS NULL OR itb.valid_to > DATE '2026-07-01'))
    , 'opening_balance_batch', (SELECT json_build_object(
       'status', b.status,
       'advance_plans_posted', (SELECT count(*) FROM opening_balance_plan p WHERE p.batch_id=b.id AND p.kind='advance_plan' AND p.status='posted'),
       'hire_date_plans_posted', (SELECT count(*) FROM opening_balance_plan p WHERE p.batch_id=b.id AND p.kind='hire_date' AND p.status='posted')
      ) FROM opening_balance_batch b WHERE b.label_ar='TAD-JUL26-OPENING-R2')
  )::text
`, { name: 'tadamon-p2-one-run-preflight', config }).result.trim()
if (!raw) throw new Error('P-2 preflight returned no row.')
const value = JSON.parse(raw) as { database: string; target: { department_id?: string } | null; period: unknown; july_runs: unknown[]; july_payslips: number; attendance_records: number; daily_sheets_approved: number; tax_brackets: number; opening_balance_batch: { status: string; advance_plans_posted: number; hire_date_plans_posted: number } | null }
if (value.database !== config.expectedDb) throw new Error(`P-2 preflight database mismatch: ${value.database}`)
if (!value.target?.department_id) throw new Error('P-2 department scope was not found.')
if (value.july_runs.length !== 0 || value.july_payslips !== 0) throw new Error(`P-2 one-run gate refused: July already has ${value.july_runs.length} run(s) and ${value.july_payslips} payslip(s).`)
if (value.attendance_records !== 1005 || value.daily_sheets_approved !== 31 || value.tax_brackets !== 6) {
  throw new Error(`P-2 input gate mismatch: ${JSON.stringify({ attendance: value.attendance_records, sheets: value.daily_sheets_approved, taxBrackets: value.tax_brackets })}`)
}
if (value.opening_balance_batch?.status !== 'posted' || value.opening_balance_batch.advance_plans_posted !== 4 || value.opening_balance_batch.hire_date_plans_posted !== 4) {
  throw new Error(`P-2 input gate refused: the four advances and four verified hire-date plans must be posted through E-9 first. ${JSON.stringify(value.opening_balance_batch)}`)
}
const outPath = path.join(config.runDir, 'data/stage1-r2-p2-preflight.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(value)}\n`)
