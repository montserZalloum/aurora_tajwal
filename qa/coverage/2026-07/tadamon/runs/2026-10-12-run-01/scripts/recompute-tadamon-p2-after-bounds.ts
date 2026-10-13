import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { gotoScreen } from '../../../../../../../tools/e2e/nav.js'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
const runDir = config.runDir
const preflightPath = path.join(runDir, 'data/stage1-r2-p2-preflight.json')
const previousArtifactPath = path.join(runDir, 'data/stage1-r2-p2-run.json')
const historyArtifactPath = path.join(runDir, 'data/stage1-r2-p2-run-attempt1.json')
if (config.expectedDb !== 'tajwal_qa_tadamon_202607_r2' || config.apiPort !== 3570 || config.appPort !== 4743) {
  throw new Error('Tadamon P-2 recompute requires r2 on the guarded 3570/4743 stack.')
}
const preflight = JSON.parse(readFileSync(preflightPath, 'utf8')) as {
  database: string; target: { department_id: string; site_name: string; department_name: string }
}
if (preflight.database !== config.expectedDb || !/^[A-Z0-9]{26}$/.test(preflight.target.department_id)) {
  throw new Error('Tadamon P-2 recompute has a missing or mismatched site/department preflight.')
}
const runSql = `SELECT COALESCE(json_agg(json_build_object('id',r.id,'version_kind',r.version_kind,'sequence',r.sequence,'status',r.status,'computed_at',r.computed_at) ORDER BY r.sequence,r.id),'[]'::json)::text FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${preflight.target.department_id}' AND ap.year_month='2026-07'`
const readRuns = () => JSON.parse(readonlyQuery(runSql, { name: 'tadamon-p2-bounds-recompute-run-readback', config }).result.trim() || '[]') as Array<Record<string, unknown>>
const before = readRuns()
if (before.length !== 1 || before[0]?.version_kind !== 'audit' || before[0]?.sequence !== 1 || !before[0]?.id) {
  throw new Error(`P-2 one-shot guard refused: expected only the recorded sequence-1 audit run, saw ${JSON.stringify(before)}.`)
}
const previousArtifact = JSON.parse(readFileSync(previousArtifactPath, 'utf8')) as {
  action_result?: { id?: string }
}
if (previousArtifact.action_result?.id !== before[0].id) {
  throw new Error('P-2 one-shot guard refused: the computed checkpoint run does not match its saved run evidence.')
}
if (!existsSync(historyArtifactPath)) copyFileSync(previousArtifactPath, historyArtifactPath)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: unknown = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, {
      month: '2026-07', scope: preflight.target.department_id, stage: 'audit',
    }, { config, evidence: 'none' })
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage1-r2-p2-after-ss-bounds.png'), fullPage: true })
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage1-r2-p2-after-ss-bounds-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const after = readRuns()
const newRun = after.find((run) => run.id !== before[0]?.id)
const selectedRun = newRun ? [newRun] : []
const actionDetails = actionResult && typeof actionResult === 'object' ? actionResult as Record<string, unknown> : {}
const output = {
  database: config.expectedDb,
  actor: 'U-104/payroll_accountant',
  site: preflight.target.site_name,
  department: preflight.target.department_name,
  department_id: preflight.target.department_id,
  period: '2026-07',
  stage: 'audit',
  prior_run: before[0],
  action_result: actionResult,
  action_error: actionError,
  id: actionDetails.id ?? newRun?.id ?? null,
  sequence: actionDetails.sequence ?? newRun?.sequence ?? null,
  status: actionDetails.status ?? newRun?.status ?? null,
  halts: actionDetails.halts ?? [],
  response: actionDetails.response ?? null,
  persisted_runs: selectedRun,
  history: after,
  recompute_run: newRun ?? null,
  close_or_payment_actions: 0,
}
mkdirSync(path.dirname(previousArtifactPath), { recursive: true, mode: 0o700 })
writeFileSync(previousArtifactPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
if (actionError) process.exitCode = 1
if (!actionError && (after.length !== 2 || newRun?.version_kind !== 'audit' || newRun.sequence !== 2 || !['completed', 'halted', 'failed'].includes(String(newRun.status)))) {
  process.exitCode = 1
}
