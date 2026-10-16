import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-11 close readback requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
}
const frozen = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p2-frozen-payment.json'), 'utf8')) as {
  database: string; after: { run: { id: string; kind: string; status: string; frozen: boolean } }
}
if (frozen.database !== config.expectedDb || frozen.after.run.kind !== 'payment' || frozen.after.run.status !== 'frozen' || !frozen.after.run.frozen) {
  throw new HarnessError('CONFIGURATION', 'Closed-period readback requires the recorded frozen payment run.')
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const runId = frozen.after.run.id.replaceAll("'", "''")
const sql = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'status',ap.status,'snapshotRunId',ap.snapshot_run_id,
    'proposer',json_build_object('id',prop.id,'login',prop.login),'approver',json_build_object('id',appr.id,'login',appr.login),
    'reopenedCount',ap.reopened_count,'run',json_build_object('id',r.id,'kind',r.version_kind,'status',r.status,'frozen',r.frozen),
    'sheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id=ap.department_id AND ds.sheet_date>=DATE '2026-07-01' AND ds.sheet_date<DATE '2026-08-01' AND ds.status='supervisor_signed'),
    'settlements',(SELECT count(*) FROM settlement s WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id)),
    'paymentFiles',(SELECT count(*) FROM payment_file f WHERE f.id IN (SELECT DISTINCT pi.payment_file_id FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id
      WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id))))::text
    FROM accounting_period ap
    JOIN user_account prop ON prop.id=ap.proposed_by
    JOIN user_account appr ON appr.id=ap.approved_by
    JOIN payroll_run r ON r.id=ap.snapshot_run_id
   WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p11-closed-period-sql-readback', config })
const sqlState = JSON.parse(sql.result.trim()) as { database: string; status: string; snapshotRunId: string; proposer: { id: string; login: string };
  approver: { id: string; login: string }; reopenedCount: number; run: { id: string; kind: string; status: string; frozen: boolean };
  sheets: number; settlements: number; paymentFiles: number }
if (sqlState.database !== config.expectedDb || sqlState.status !== 'closed' || sqlState.snapshotRunId !== frozen.after.run.id
  || sqlState.proposer.login !== 'U-104' || sqlState.approver.login !== 'U-140' || sqlState.proposer.id === sqlState.approver.id
  || sqlState.run.kind !== 'payment' || sqlState.run.status !== 'frozen' || sqlState.run.frozen !== true
  || sqlState.sheets !== 31 || sqlState.settlements !== 14 || sqlState.paymentFiles !== 1) {
  throw new HarnessError('DATABASE', `P-11 closed-period readback differs from the expected independent closure: ${JSON.stringify(sqlState)}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-140', config)
  ui = await p11.readReadiness(page, { month: '2026-07', scope: world.scope.department.name }, {
    config, evidence: 'shot', evidenceKey: 'integrated-p11-cemo-closed-readback',
  }) as Record<string, unknown>
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, period: '2026-07', scope: world.scope.department, sql: sqlState, sqlEvidence: sql.path, ui,
  proposalScreenshot: 'integrated-p11-cemo-close-proposed.png', approvalScreenshot: 'integrated-p11-cemo-close-approved.png',
  initialCloseActionHarnessError: 'The UI proposal and approval succeeded; the first script stopped at its post-close SQL read because status was unqualified against two joined tables. Independent SQL and UI readback now confirms closure.',
  pass: ui.status === 'مقفل' && sqlState.status === 'closed' && sqlState.proposer.id !== sqlState.approver.id }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p11-close-readback.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
