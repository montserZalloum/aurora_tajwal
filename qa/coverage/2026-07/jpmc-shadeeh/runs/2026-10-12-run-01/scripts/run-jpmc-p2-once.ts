import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
const expectedDb = 'tajwal_qa_jpmc_202607'
const targetKey = process.argv[2]
if (config.expectedDb !== (process.env.JPMC_RUN_DB ?? expectedDb) || config.expectedDb !== expectedDb || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'P-2 audit requires the guarded JPMC database and 3580/4753 stack.')
}
if (targetKey !== 'albayda' && targetKey !== 'shadeeh') {
  throw new HarnessError('CONFIGURATION', 'Choose exactly one P-2 scope: albayda or shadeeh.')
}
const siteName = targetKey === 'albayda' ? 'الأبيض' : 'الشيدية'
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-jpmc-p2-preflight.json'), 'utf8')) as {
  database: string
  preflight: { scopes: Array<{ site_name: string; department_name: string; department_id: string }> }
}
const target = preflight.preflight.scopes.find((scope) => scope.site_name === siteName && scope.department_name === 'Belt JPMC')
if (preflight.database !== expectedDb || !target) throw new HarnessError('CONFIGURATION', `No approved-sheets P-2 scope was found for ${siteName}.`)
const scopeId = target.department_id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'site', (SELECT s.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.id='${scopeId}'),
    'department', (SELECT name_ar FROM department WHERE id='${scopeId}'),
    'period_status', (SELECT status FROM accounting_period WHERE department_id='${scopeId}' AND year_month='2026-07'),
    'runs', (SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07'),
    'slips', (SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07'),
    'attendance', (SELECT count(*) FROM attendance_record ar WHERE ar.department_id='${scopeId}' AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'),
    'approved_sheets', (SELECT count(*) FROM daily_sheet ds WHERE ds.department_id='${scopeId}' AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='supervisor_signed')
  )::text
`, { name: `stage1-p2-${targetKey}-pre-action-guard`, config }).result.trim()
const before = JSON.parse(beforeRaw) as { database: string; site: string; department: string; period_status: string | null; runs: number; slips: number; attendance: number; approved_sheets: number }
if (before.database !== expectedDb || before.site !== siteName || before.department !== 'Belt JPMC' || (before.period_status !== null && before.period_status !== 'open') || before.runs !== 0 || before.slips !== 0 || before.attendance === 0 || before.approved_sheets !== 31) {
  throw new HarnessError('CONFIGURATION', `P-2 one-run gate refused for ${siteName}: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, { month: '2026-07', scope: target.department_id, stage: 'audit' }, { config, evidence: 'none' })
    await page.screenshot({ path: path.join(config.runDir, `screenshots/stage1-p2-${targetKey}-audit.png`), fullPage: true })
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, `screenshots/stage1-p2-${targetKey}-action-error.png`), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07'
  )
  SELECT json_build_object(
    'database', current_database(),
    'site', '${siteName}', 'department', 'Belt JPMC', 'department_id', '${scopeId}',
    'runs', COALESCE((SELECT json_agg(json_build_object('id',id,'version_kind',version_kind,'sequence',sequence,'status',status,'computed_at',computed_at,'started_at',started_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'slips', COALESCE((SELECT json_agg(json_build_object(
      'alias','J' || lpad((p.master_job_number::int - 89999)::text,2,'0'),
      'job_no',p.master_job_number,'person_name',p.name_ar,'person_id',p.id,
      'contract_id',ps.employment_contract_id,'payslip_id',ps.id,
      'status',ps.status,'halt_reason',ps.halt_reason,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,
      'payroll_run_id',ps.payroll_run_id
    ) ORDER BY p.master_job_number) FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id),'[]'::json)
  )::text
`, { name: `stage1-p2-${targetKey}-run-readback`, config }).result.trim()
const persisted = JSON.parse(readbackRaw) as { database: string; site: string; department: string; department_id: string; runs: Array<Record<string, unknown>>; slips: Array<Record<string, unknown>> }
if (persisted.database !== expectedDb || persisted.runs.length > 1) throw new HarnessError('DATABASE', `P-2 readback is not scoped to exactly one possible run: ${JSON.stringify(persisted)}`)
if (!actionError && persisted.runs.length !== 1) throw new HarnessError('DATABASE', `P-2 action returned without a persisted run for ${siteName}.`)
const output = {
  database: expectedDb,
  actor: 'U-104/payroll_accountant',
  site: siteName,
  department: 'Belt JPMC',
  department_id: target.department_id,
  period: '2026-07',
  stage: 'audit',
  before,
  action_result: actionResult,
  action_error: actionError,
  persisted_runs: persisted.runs,
  slips: persisted.slips,
  close_or_payment_actions: 0,
}
const outPath = path.join(config.runDir, 'data', `stage1-p2-${targetKey}-run.json`)
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: expectedDb, site: siteName, run: persisted.runs[0] ?? null, payslips: persisted.slips.length, halted: persisted.slips.filter((slip) => slip.status === 'halted').map((slip) => ({ alias: slip.alias, reason: slip.halt_reason })), actionError })}\n`)
if (actionError) process.exitCode = 1
