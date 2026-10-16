import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO payment run requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p11-prepayment-readiness.json'), 'utf8')) as {
  database: string; sql: { periodStatus: string; runRows: Array<{ id: string; kind: string; status: string }>; settlements: number }
  ui: { paymentRun: string; proposeEnabled: boolean; approveEnabled: boolean }
}
if (preflight.database !== config.expectedDb || preflight.sql.periodStatus !== 'open' || preflight.sql.settlements !== 0
  || preflight.sql.runRows.length !== 1 || preflight.sql.runRows[0]?.kind !== 'audit'
  || preflight.sql.runRows[0]?.status !== 'completed' || preflight.ui.proposeEnabled || preflight.ui.approveEnabled) {
  throw new HarnessError('CONFIGURATION', `P-2 payment start guard refused: P-11 prepayment state differs from expected: ${JSON.stringify(preflight)}.`)
}
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'runs',COALESCE((SELECT json_agg(json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status)
      ORDER BY r.started_at,r.id) FROM payroll_run r WHERE r.accounting_period_id=ap.id),'[]'::json),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id WHERE r.accounting_period_id=ap.id))::text
    FROM accounting_period ap WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p2-payment-before-action-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; periodStatus: string; runs: Array<{ kind: string }>; payslips: number }
if (before.database !== config.expectedDb || before.periodStatus !== 'open' || before.runs.length !== 1 || before.runs[0]?.kind !== 'audit') {
  throw new HarnessError('DATABASE_GUARD', `P-2 payment start SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.startPayment(page, { month: '2026-07', scope: world.scope.department.id }, { config }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/integrated-p2-payment-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  WITH runs AS (SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
    FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
    WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07')
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-07'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'kind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'payslipCount',(SELECT count(*) FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'haltedPayslips',(SELECT count(*) FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id WHERE ps.status='halted' OR ps.halt_reason IS NOT NULL))::text
`, { name: 'integrated-cemo-p2-payment-readback', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; periodStatus: string; runs: Array<{ id: string; kind: string; sequence: number; status: string }>; payslipCount: number; haltedPayslips: number }
if (after.database !== config.expectedDb || after.periodStatus !== 'open' || after.runs.filter(run => run.kind === 'payment').length > 1) {
  throw new HarnessError('DATABASE', `P-2 payment persisted readback escaped the guarded scope or started duplicate versions: ${JSON.stringify(after)}.`)
}
const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', callsToP2PaymentAction: 1, before, actionResult, actionError, after, sqlEvidence: [beforeRaw.path, afterRaw.path] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p2-payment-run.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2PaymentAction: report.callsToP2PaymentAction, actionResult, actionError, after })}\n`)
