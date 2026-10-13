import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_cem05_202605' || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CEM05 single P-2 attempt requires main DB and ports 3600/4773.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: string; site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; jobNumber: string }>
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage2-cem05-p2-preflight.json'), 'utf8')) as {
  database: string; ui: { startEnabled: boolean }; sqlState: { payrollRuns: number; payslips: number; dailySheets: number }
}
const { client, site, department } = world.scope
const departmentId = world.siteDepartment.departmentId.replaceAll("'", "''")
if (preflight.database !== config.expectedDb || preflight.sqlState.payrollRuns !== 0 || preflight.sqlState.payslips !== 0 || preflight.sqlState.dailySheets !== 31) {
  throw new HarnessError('DATABASE_GUARD', `P-2 single-attempt guard refused: ${JSON.stringify(preflight)}.`)
}
const marker = path.join(config.runDir, 'data/stage2-cem05-p2-attempt-marker.json')
if (existsSync(marker)) throw new HarnessError('DATABASE_GUARD', 'A P-2 attempt marker already exists; the single-run guard forbids another invocation.')
const beforeText = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'attendance',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id='${departmentId}' AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id='${departmentId}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id WHERE ds.department_id='${departmentId}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'))::text
`, { name: 'stage2-cem05-p2-single-attempt-pre-action-guard', config })
const before = JSON.parse(beforeText.result.trim()) as Record<string, string | number | null>
if (before.database !== config.expectedDb || before.payrollRuns !== 0 || before.payslips !== 0 || before.dailySheets !== 31 || Number(before.attendance) === 0) {
  throw new HarnessError('DATABASE_GUARD', `P-2 pre-action scope/count guard failed: ${JSON.stringify(before)}.`)
}
mkdirSync(path.dirname(marker), { recursive: true, mode: 0o700 })
writeFileSync(marker, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.siteDepartment.departmentId, state: 'attempting', callsAllowed: 1, writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: Record<string, unknown> | null = null
let actionError: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: world.siteDepartment.departmentId, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-cem05-single-audit-attempt',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = { name: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : String(error),
      kind: typeof error === 'object' && error !== null && 'kind' in error ? String((error as { kind: unknown }).kind) : null,
      status: error instanceof ProductError ? error.status ?? null : null,
      payload: error instanceof ProductError ? error.payload ?? null : null }
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage2-p2-cem05-attempt-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally { await closeContext(context); await browser.close() }

const resultText = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at FROM payroll_run r
    JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05')
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'payslips',COALESCE((SELECT json_agg(json_build_object('jobNumber',p.master_job_number,'personId',p.id,'contractId',ps.employment_contract_id,
      'payslipId',ps.id,'status',ps.status,'haltReason',ps.halt_reason,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payrollRunId',ps.payroll_run_id)
      ORDER BY p.master_job_number) FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id),'[]'::json),
    'runCount',(SELECT count(*) FROM runs))::text
`, { name: 'stage2-cem05-p2-single-attempt-readback', config })
const readback = JSON.parse(resultText.result.trim()) as { database: string; periodStatus: string | null; runs: Array<Record<string, unknown> & { id: string; status: string; sequence: number }>;
  payslips: Array<Record<string, unknown> & { jobNumber: string; status: string; haltReason?: string | null }>; runCount: number }
if (readback.database !== config.expectedDb || readback.runCount > 1) throw new HarnessError('DATABASE', `P-2 persisted more than one May run or escaped DB: ${JSON.stringify(readback)}.`)
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
readback.payslips = readback.payslips.map(slip => ({ ...slip, alias: aliasByJob.get(String(slip.jobNumber)) ?? null }))
const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-05', client, site, department,
  stage: 'audit', callsToP2RunAction: 1, readinessStartEnabled: preflight.ui.startEnabled, before, actionResult, actionError,
  persistedRunCount: readback.runCount, runs: readback.runs, payslipCount: readback.payslips.length,
  haltedPayslips: readback.payslips.filter(slip => slip.status === 'halted' || slip.haltReason), payslips: readback.payslips,
  closeOrPaymentActions: 0, sqlEvidence: [beforeText.path, resultText.path] }
writeFileSync(marker, `${JSON.stringify({ database: config.expectedDb, period: '2026-05', departmentId: world.siteDepartment.departmentId,
  state: 'attempted', calls: 1, persistedRunCount: report.persistedRunCount, writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/stage2-cem05-p2-run.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: report.callsToP2RunAction, persistedRunCount: report.persistedRunCount,
  runs: report.runs, payslipCount: report.payslipCount, haltedPayslips: report.haltedPayslips, actionError, closeOrPaymentActions: 0 })}\n`)
