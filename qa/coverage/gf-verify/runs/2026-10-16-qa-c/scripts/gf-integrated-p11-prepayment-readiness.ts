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
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-11 readiness requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const sql = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,'snapshotRunId',ap.snapshot_run_id,
    'runRows',COALESCE((SELECT json_agg(json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status)
      ORDER BY r.started_at,r.id) FROM payroll_run r WHERE r.accounting_period_id=ap.id),'[]'::json),
    'settlements',COALESCE((SELECT count(*) FROM settlement s WHERE s.period_ref='2026-07' AND s.status<>'superseded'),0))::text
    FROM accounting_period ap WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p11-before-payment-readiness-sql', config })
const sqlReadback = JSON.parse(sql.result.trim()) as Record<string, unknown>
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let ui: Record<string, unknown>
try {
  const page = await loginAs(context, 'U-104', config)
  ui = await p11.readReadiness(page, { month: '2026-07', scope: world.scope.department.name }, {
    config, evidence: 'shot', evidenceKey: 'integrated-p11-cemo-readiness-before-payment',
  }) as Record<string, unknown>
} finally {
  await closeContext(context)
  await browser.close()
}
const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', scope: world.scope.department, sql: sqlReadback, sqlEvidence: sql.path, ui }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p11-prepayment-readiness.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
