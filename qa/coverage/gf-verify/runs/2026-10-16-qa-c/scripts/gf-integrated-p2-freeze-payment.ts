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
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO payment freeze requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
}
const payment = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p2-payment-run.json'), 'utf8')) as {
  database: string; after: { runs: Array<{ id: string; kind: string; sequence: number; status: string }> }
}
const latest = [...payment.after.runs].reverse().find(run => run.kind === 'payment')
if (payment.database !== config.expectedDb || !latest || latest.status !== 'completed') {
  throw new HarnessError('CONFIGURATION', 'P-2 freeze guard requires one completed final payment run.')
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'run',json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,'frozen',r.frozen))::text
    FROM accounting_period ap JOIN payroll_run r ON r.accounting_period_id=ap.id
   WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07' AND r.id='${latest.id}'
`, { name: 'integrated-cemo-p2-payment-freeze-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as { database: string; periodStatus: string; run: { id: string; kind: string; sequence: number; status: string; frozen: boolean } }
if (before.database !== config.expectedDb || before.periodStatus !== 'open' || before.run.id !== latest.id || before.run.kind !== 'payment' || before.run.status !== 'completed') {
  throw new HarnessError('DATABASE_GUARD', `P-2 freeze SQL guard refused: ${JSON.stringify(before)}.`)
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let action: Record<string, unknown> | null = null
let error: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  await p2.selectPeriod(page, { month: '2026-07', scope: world.scope.department.id }, { config })
  try {
    action = await p2.freezeRun(page, { runId: latest.id, sequence: latest.sequence, reason: 'GF lane C integrated regression: final payment run approved for close verification' }, {
      config, evidence: 'shot', evidenceKey: 'integrated-p2-payment-run-frozen',
    }) as Record<string, unknown>
  } catch (caught) {
    error = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const afterRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,
    'run',json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,'frozen',r.frozen))::text
    FROM accounting_period ap JOIN payroll_run r ON r.accounting_period_id=ap.id
   WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-07' AND r.id='${latest.id}'
`, { name: 'integrated-cemo-p2-payment-freeze-after', config })
const after = JSON.parse(afterRaw.result.trim()) as { database: string; periodStatus: string; run: { id: string; kind: string; sequence: number; status: string; frozen: boolean } }
if (after.database !== config.expectedDb || after.run.id !== latest.id || after.run.kind !== 'payment') {
  throw new HarnessError('DATABASE', `P-2 freeze readback escaped the guarded run: ${JSON.stringify(after)}.`)
}
const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', before, action, error, after, sqlEvidence: [beforeRaw.path, afterRaw.path] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p2-frozen-payment.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(report)}\n`)
