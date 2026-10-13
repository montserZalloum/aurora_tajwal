import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
if (config.expectedDb !== expectedDb || config.apiPort !== 3580 || config.appPort !== 4753) {
  throw new HarnessError('CONFIGURATION', 'P-2 sequence 2 requires the guarded JPMC DB and 3580/4753 stack.')
}
if (targetKey !== 'albayda' && targetKey !== 'shadeeh') {
  throw new HarnessError('CONFIGURATION', 'Choose exactly one P-2 sequence-2 scope: albayda or shadeeh.')
}

const siteName = targetKey === 'albayda' ? 'الأبيض' : 'الشيدية'
const expectedAliases = targetKey === 'albayda'
  ? ['J01','J03','J04','J06','J10','J11','J12','J14','J15','J16','J17','J18','J19','J21','J25','J27']
  : ['J02','J05','J07','J08','J09','J13','J20','J22','J23','J24','J26']
const stage1Path = path.join(config.runDir, 'data', `stage1-p2-${targetKey}-run.json`)
const attempt1Path = path.join(config.runDir, 'system/payslips-attempt1.json')
const outputPath = path.join(config.runDir, 'data', `stage3-p2-${targetKey}-sequence2.json`)
if (existsSync(outputPath)) throw new HarnessError('DATABASE', `Sequence-2 one-shot guard refused: ${path.basename(outputPath)} already exists.`)
if (!existsSync(attempt1Path)) throw new HarnessError('DATABASE', 'Sequence-2 guard refused: sequence-1 payslips-attempt1.json is missing.')

const stage1 = JSON.parse(readFileSync(stage1Path, 'utf8')) as {
  database: string; site: string; department: string; department_id: string; period: string; stage: string
  action_result?: { id?: string }; persisted_runs: Array<{ id: string; version_kind: string; sequence: number; status: string }>
}
const attempt1 = JSON.parse(readFileSync(attempt1Path, 'utf8')) as { meta?: { payroll_run_ids?: string[] }; people?: Array<{ alias: string }> }
const priorRun = stage1.persisted_runs[0]
if (stage1.database !== expectedDb || stage1.site !== siteName || stage1.period !== '2026-07' || stage1.stage !== 'audit'
  || stage1.persisted_runs.length !== 1 || !priorRun || priorRun.sequence !== 1 || priorRun.status !== 'completed'
  || priorRun.version_kind !== 'audit' || stage1.action_result?.id !== priorRun.id
  || !attempt1.meta?.payroll_run_ids?.includes(priorRun.id) || attempt1.people?.length !== 27) {
  throw new HarnessError('DATABASE', `Sequence-2 guard refused: saved attempt-1 evidence is not the expected completed sequence-1 run for ${siteName}.`)
}
const preflight = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage1-jpmc-p2-preflight.json'), 'utf8')) as {
  database: string; preflight: { scopes: Array<{ site_name: string; department_name: string; department_id: string }> }
}
const target = preflight.preflight.scopes.find((scope) => scope.site_name === siteName && scope.department_name === 'Belt JPMC')
if (preflight.database !== expectedDb || !target || target.department_id !== stage1.department_id) {
  throw new HarnessError('CONFIGURATION', `Sequence-2 guard refused: preflight target does not match the sequence-1 run for ${siteName}.`)
}
const scopeId = target.department_id.replaceAll("'", "''")

const readState = (label: string) => {
  const raw = readonlyQuery(`
    WITH runs AS (
      SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
        FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
       WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07'
    )
    SELECT json_build_object(
      'database',current_database(),
      'site',(SELECT s.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.id='${scopeId}'),
      'department',(SELECT name_ar FROM department WHERE id='${scopeId}'),
      'period_status',(SELECT ap.status FROM accounting_period ap WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07'),
      'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'version_kind',version_kind,'sequence',sequence,'status',status,'computed_at',computed_at,'started_at',started_at) ORDER BY sequence,id) FROM runs),'[]'::json),
      'slip_count',(SELECT count(*) FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
      'allowance_count',(SELECT count(*) FROM contract_allowance ca JOIN employment_contract ec ON ec.id=ca.employment_contract_id JOIN person p ON p.id=ec.person_id WHERE p.master_job_number BETWEEN '90001' AND '90027' AND ca.valid_from<=DATE '2026-07-31' AND (ca.valid_to IS NULL OR ca.valid_to>DATE '2026-07-01'))
    )::text
  `, { name: `stage3-p2-${targetKey}-${label}-run-guard`, config }).result.trim()
  return JSON.parse(raw) as {
    database: string; site: string; department: string; period_status: string | null
    runs: Array<{ id: string; version_kind: string; sequence: number; status: string; computed_at: string | null; started_at: string }>
    slip_count: number; allowance_count: number
  }
}

const before = readState('before')
if (before.database !== expectedDb || before.site !== siteName || before.department !== 'Belt JPMC'
  || before.period_status !== 'open' || before.runs.length !== 1 || before.runs[0]?.id !== priorRun.id
  || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed'
  || before.runs[0]?.version_kind !== 'audit' || before.slip_count !== expectedAliases.length || before.allowance_count !== 10) {
  throw new HarnessError('DATABASE', `P-2 sequence-2 one-shot guard refused for ${siteName}: ${JSON.stringify(before)}.`)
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
    await page.screenshot({ path: path.join(config.runDir, `screenshots/stage3-p2-${targetKey}-sequence2.png`), fullPage: true })
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, `screenshots/stage3-p2-${targetKey}-sequence2-error.png`), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

// Read back even when the browser action reports an error: the request may have persisted a run.
const after = readState('after')
const newRuns = after.runs.filter((run) => run.id !== priorRun.id)
const sequence2 = newRuns.find((run) => run.sequence === 2) ?? null
const slips = sequence2 ? JSON.parse(readonlyQuery(`
  WITH aliases(alias,job_number) AS (SELECT 'J'||lpad(n::text,2,'0'),(89999+n)::text FROM generate_series(1,27) n)
  SELECT COALESCE(json_agg(json_build_object('alias',a.alias,'job_no',p.master_job_number,'payslip_id',ps.id,'status',ps.status,'halt_reason',ps.halt_reason,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payroll_run_id',ps.payroll_run_id) ORDER BY p.master_job_number),'[]'::json)::text
    FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN aliases a ON a.job_number=p.master_job_number
   WHERE ps.payroll_run_id='${sequence2.id.replaceAll("'", "''")}'
`, { name: `stage3-p2-${targetKey}-sequence2-slip-guard`, config }).result.trim()) as Array<Record<string, unknown>> : []
const output = {
  database: expectedDb,
  actor: 'U-104/payroll_accountant',
  site: siteName,
  department: 'Belt JPMC',
  department_id: target.department_id,
  period: '2026-07',
  stage: 'audit',
  before,
  prior_run: priorRun,
  action_result: actionResult,
  action_error: actionError,
  run_history_after: after.runs,
  sequence2_run: sequence2,
  slips,
  close_or_payment_actions: 0,
}
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: expectedDb, site: siteName, before_runs: before.runs.length, after_runs: after.runs.length, prior_run: priorRun.id, sequence2_run: sequence2, slips: slips.length, halted: slips.filter((slip) => slip.status === 'halted').map((slip) => ({ alias: slip.alias, reason: slip.halt_reason })), actionError, output: outputPath })}\n`)
if (actionError || after.database !== expectedDb || after.runs.length !== 2 || newRuns.length !== 1 || !sequence2
  || sequence2.version_kind !== 'audit' || sequence2.status !== 'completed' && sequence2.status !== 'halted' && sequence2.status !== 'failed'
  || slips.length !== expectedAliases.length) process.exitCode = 1
