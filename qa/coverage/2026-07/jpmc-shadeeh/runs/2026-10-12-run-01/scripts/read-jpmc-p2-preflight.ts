import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? 'tajwal_qa_jpmc_202607') || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'P-2 readiness requires the guarded JPMC database and 3580/4753 stack.')
}
const raw = readonlyQuery(`
  WITH target AS (
    SELECT d.id AS department_id, d.name_ar AS department_name, s.id AS site_id, s.name_ar AS site_name,
           ap.id AS accounting_period_id, ap.status AS period_status
      FROM department d JOIN site s ON s.id=d.site_id
      LEFT JOIN accounting_period ap ON ap.department_id=d.id AND ap.year_month='2026-07'
     WHERE s.client_id=(SELECT id FROM client WHERE name_ar='شركة مناجم الفوسفات الأردنية')
       AND s.name_ar IN ('الأبيض','الشيدية') AND d.name_ar='Belt JPMC'
  )
  SELECT json_build_object(
    'database', current_database(),
    'scopes', COALESCE((SELECT json_agg(json_build_object(
      'site_id',site_id,'site_name',site_name,'department_id',department_id,'department_name',department_name,
      'accounting_period_id',accounting_period_id,'period_status',period_status,
      'attendance_records',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id=t.department_id AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'),
      'daily_sheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=t.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
      'approved_sheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=t.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='supervisor_signed'),
      'approval_instances_completed',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id=t.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state='completed'),
      'payroll_runs',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=t.department_id AND ap.year_month='2026-07'),
      'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id=t.department_id AND ap.year_month='2026-07')
    ) ORDER BY t.site_name) FROM target t), '[]'::json),
    'july_tax_brackets',(SELECT count(*) FROM income_tax_bracket itb WHERE itb.valid_from<=DATE '2026-07-31' AND (itb.valid_to IS NULL OR itb.valid_to>DATE '2026-07-01')),
    'ss_wage_bounds',(SELECT count(*) FROM ss_wage_bound b WHERE b.valid_from<=DATE '2026-07-31' AND (b.valid_to IS NULL OR b.valid_to>DATE '2026-07-01')),
    'posted_advance_plans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.status='posted' AND p.kind='advance_plan' AND p.status='posted'),
    'posted_hire_date_plans',(SELECT count(*) FROM opening_balance_plan p JOIN opening_balance_batch b ON b.id=p.batch_id WHERE b.status='posted' AND p.kind='hire_date' AND p.status='posted')
  )::text
`, { name: 'stage1-jpmc-p2-readiness-preflight', config }).result.trim()
if (!raw) throw new HarnessError('DATABASE', 'P-2 readiness preflight returned no row.')
const preflight = JSON.parse(raw) as {
  database: string
  scopes: Array<{
    site_id: string; site_name: string; department_id: string; department_name: string
    accounting_period_id: string | null; period_status: string | null; attendance_records: number
    daily_sheets: number; approved_sheets: number; approval_instances_completed: number; payroll_runs: number; payslips: number
  }>
  july_tax_brackets: number; ss_wage_bounds: number; posted_advance_plans: number; posted_hire_date_plans: number
}
if (preflight.database !== config.expectedDb || preflight.scopes.length !== 2) {
  throw new HarnessError('CONFIGURATION', `P-2 preflight expected both JPMC departments in ${config.expectedDb}; got ${JSON.stringify({ database: preflight.database, scopes: preflight.scopes.length })}.`)
}
if (preflight.scopes.some((scope) => (scope.period_status !== null && scope.period_status !== 'open') || scope.daily_sheets !== 31 || scope.approved_sheets !== 31 || scope.approval_instances_completed !== 31 || scope.payroll_runs !== 0 || scope.payslips !== 0)) {
  throw new HarnessError('CONFIGURATION', `P-2 input gate mismatch: ${JSON.stringify(preflight.scopes)}.`)
}
if (preflight.july_tax_brackets !== 6 || preflight.ss_wage_bounds !== 1 || preflight.posted_advance_plans !== 10 || preflight.posted_hire_date_plans !== 10) {
  throw new HarnessError('CONFIGURATION', `P-2 tax, SS bounds, advance, or hire-date readiness mismatch: ${JSON.stringify(preflight)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const ui: Array<Record<string, unknown>> = []
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  for (const scope of preflight.scopes) {
    const name = scope.site_name === 'الأبيض' ? 'albayda' : 'shadeeh'
    const selected = await p2.selectPeriod(page, { month: '2026-07', scope: scope.department_id }, {
      config, evidence: 'shot', evidenceKey: `stage1-p2-jpmc-readiness-${name}`,
    })
    const blockers = await p2.readBlockers(page, {}, { config })
    ui.push({ site: scope.site_name, department: scope.department_name, departmentId: scope.department_id, selected, startEnabled: await page.getByTestId('p2-start-run').isEnabled(), preexistingRunBlockers: blockers })
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const output = { database: config.expectedDb, period: '2026-07', readOnly: true, preflight, ui }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage1-jpmc-p2-preflight.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
