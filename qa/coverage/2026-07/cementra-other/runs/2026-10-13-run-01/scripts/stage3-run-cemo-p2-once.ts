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
if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
  throw new HarnessError('CONFIGURATION', 'CEMO single P-2 run requires the guarded working DB and 3590/4763 stack.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world-wc.json'), 'utf8')) as {
  scope: { client: { name: string }; site: { id: string; name: string }; department: { id: string; name: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage3-cemo-p2-preflight.json'), 'utf8')) as {
  database: string
  ui: { startEnabled: boolean }
  sqlState: { payrollRuns: number; payslips: number; dailySheets: number }
}
const { client, site, department } = world.scope
const departmentId = department.id.replaceAll("'", "''")
if (preflight.database !== config.expectedDb || preflight.ui.startEnabled !== true
  || preflight.sqlState.payrollRuns !== 0 || preflight.sqlState.payslips !== 0 || preflight.sqlState.dailySheets !== 31) {
  throw new HarnessError('CONFIGURATION', `P-2 single-run guard refused: readiness/readback differs from approved preflight: ${JSON.stringify(preflight)}.`)
}
const before = JSON.parse(readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-07'),
    'attendance',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id='${departmentId}' AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id='${departmentId}' AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id='${departmentId}' AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ai.state='completed'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'))::text
`, { name: 'stage3-cemo-p2-single-run-pre-action-guard', config }).result.trim()) as Record<string, string | number | null>
if (before.database !== config.expectedDb || before.payrollRuns !== 0 || before.payslips !== 0 || before.dailySheets !== 31 || before.attendance === 0) {
  throw new HarnessError('DATABASE_GUARD', `P-2 single-run SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    // Exactly one UI invocation. The run endpoint itself is never retried here.
    actionResult = await p2.runPayroll(page, { month: '2026-07', scope: department.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage3-p2-cemo-single-audit-run',
    })
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage3-p2-cemo-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const resultReadback = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
  )
  SELECT json_build_object(
    'database',current_database(),'client','${client.name.replaceAll("'", "''")}','site','${site.name.replaceAll("'", "''")}','department','${department.name.replaceAll("'", "''")}',
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-07'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'payslips',COALESCE((SELECT json_agg(json_build_object('jobNumber',p.master_job_number,'personId',p.id,
      'contractId',ps.employment_contract_id,'payslipId',ps.id,'status',ps.status,'haltReason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payrollRunId',ps.payroll_run_id) ORDER BY p.master_job_number,ps.employment_contract_id)
      FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id),'[]'::json),
    'runCount',(SELECT count(*) FROM runs))::text
`, { name: 'stage3-cemo-p2-single-run-readback', config })
const result = JSON.parse(resultReadback.result.trim()) as {
  database: string; client: string; site: string; department: string; periodStatus: string | null
  runs: Array<Record<string, unknown> & { status?: string }>
  payslips: Array<Record<string, unknown> & { status?: string; haltReason?: string | null }>
  runCount: number
}
if (result.database !== config.expectedDb || result.client !== client.name || result.site !== site.name || result.department !== department.name || result.runCount > 1) {
  throw new HarnessError('DATABASE', `P-2 one-run persisted readback escaped the single CEMO scope: ${JSON.stringify(result)}.`)
}
const aliasByJobNumber = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
result.payslips = result.payslips.map(slip => ({ ...slip, alias: aliasByJobNumber.get(String(slip.jobNumber)) ?? null }))
const report = {
  database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', client, site, department,
  stage: 'audit', callsToP2RunAction: 1, before, actionResult, actionError, persistedRunCount: result.runCount,
  runs: result.runs, payslipCount: result.payslips.length,
  haltedPayslips: result.payslips.filter(slip => slip.status === 'halted' || slip.haltReason),
  payslips: result.payslips, closeOrPaymentActions: 0,
  sqlEvidence: [resultReadback.path],
}
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage3-cemo-p2-run.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: report.callsToP2RunAction, persistedRunCount: report.persistedRunCount,
  runs: report.runs, payslipCount: report.payslipCount, haltedPayslips: report.haltedPayslips, actionError, closeOrPaymentActions: 0 })}\n`)
if (report.persistedRunCount > 1 || (!actionError && report.persistedRunCount !== 1)) {
  throw new HarnessError('DATABASE', `P-2 one-run action was called exactly once but persisted ${report.persistedRunCount} July CEMO run(s).`)
}
