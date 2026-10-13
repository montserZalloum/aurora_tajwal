import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import * as p2 from '../../../../../../../tools/e2e/actions/p2.js'

const config = loadConfig()
if (config.expectedDb !== (process.env.TAD_RUN_DB ?? 'tajwal_qa_tadamon_202607_r2') || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('P-2 audit run requires the guarded Tadamon database and ports 3570/4743.')
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-r2-p2-preflight.json'), 'utf8')) as {
  database: string; target: { department_id: string; site_name: string; department_name: string }; july_runs: unknown[]
}
if (preflight.database !== config.expectedDb || preflight.july_runs.length !== 0) {
  throw new Error('P-2 one-run preflight is missing or already records a July run.')
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const runSql = `SELECT COALESCE(json_agg(json_build_object('id',r.id,'version_kind',r.version_kind,'sequence',r.sequence,'status',r.status,'computed_at',r.computed_at) ORDER BY r.started_at,r.id),'[]'::json)::text FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${preflight.target.department_id.replaceAll("'", "''")}' AND ap.year_month='2026-07'`
let result: unknown
let actionError: string | undefined
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    const action = await p2.runPayroll(page, {
      month: '2026-07', scope: preflight.target.department_id, stage: 'audit',
    }, { config, evidence: 'none' })
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage1-r2-p2-audit-completed.png'), fullPage: true })
    result = { actor: 'U-104/payroll_accountant', site: preflight.target.site_name, department: preflight.target.department_name, month: '2026-07', stage: 'audit', ...action }
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage1-r2-p2-audit-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const rawRuns = readonlyQuery(runSql, { name: 'tadamon-p2-post-action-run-readback', config }).result.trim()
const runs = JSON.parse(rawRuns || '[]') as Array<Record<string, unknown>>
const output = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  site: preflight.target.site_name,
  department: preflight.target.department_name,
  department_id: preflight.target.department_id,
  period: '2026-07',
  stage: 'audit',
  action_result: result ?? null,
  action_error: actionError ?? null,
  persisted_runs: runs,
  close_or_payment_actions: 0,
}
const outPath = path.join(config.runDir, 'data/stage1-r2-p2-run.json')
mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 })
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
if (actionError) process.exitCode = 1
