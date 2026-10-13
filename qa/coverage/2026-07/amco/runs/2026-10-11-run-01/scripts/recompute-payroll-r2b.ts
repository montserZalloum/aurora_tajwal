import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO P-2 recompute requires the guarded r2b database and 3560/4733 stack.')
}
const outputPath = path.join(config.runDir, 'data', 'payroll-recompute-r2b.json')
if (existsSync(outputPath)) throw new Error('Refusing a second r2b July P-2 recompute attempt; an outcome file already exists.')
const brackets = Number(readonlyQuery("SELECT count(*) FROM income_tax_bracket WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')", { name: 'amco-r2b-p2-bracket-preflight', config }).result.trim())
const beforeRuns = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',pr.id,'department_code',d.code,'status',pr.status) ORDER BY d.code,pr.sequence),'[]'::json)::text
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
   WHERE trim(ap.year_month::text)='2026-07' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-r2b-p2-existing-run-preflight', config }).result.trim()) as Array<Record<string, string>>
if (brackets !== 6 || beforeRuns.length !== 3 || beforeRuns.some(run => run.status !== 'halted')) {
  throw new Error(`P-2 recompute preflight mismatch: brackets=${brackets}; existing_runs=${JSON.stringify(beforeRuns)}.`)
}
const departments = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',id,'code',code) ORDER BY code),'[]'::json)::text FROM department
   WHERE code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`, { name: 'amco-r2b-p2-departments', config }).result.trim()) as Array<{ id: string; code: string }>
if (departments.length !== 3) throw new Error(`Expected three AMCO payroll scopes, got ${departments.length}.`)

const output: { database: string; actor: string; period: string; label: string; brackets: number; preexisting_halted_run_count: number; runs: Array<Record<string, unknown>>; ui_readback?: unknown; sql_readback?: unknown; error?: Record<string, unknown> } = {
  database: config.expectedDb,
  actor: 'U-104 / Payroll',
  period: '2026-07',
  label: 'single normal P-2 recompute after labelled r2b tax bracket workaround; no rerun on failure',
  brackets,
  preexisting_halted_run_count: beforeRuns.length,
  runs: [],
}
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
const save = () => writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  for (const department of departments) {
    const run = await p2.runPayroll(page, { month: '2026-07', scope: department.id, stage: 'audit' }, { config, evidence: 'none' })
    const runId = String(run.id ?? '')
    if (!runId) throw new Error(`P-2 UI response for ${department.code} contained no run ID.`)
    const sql = JSON.parse(readonlyQuery(`SELECT json_build_object('id',pr.id,'status',pr.status,'version_kind',pr.version_kind,'sequence',pr.sequence,'halt_reasons',pr.halt_reasons,'payslips',(SELECT count(*)::int FROM payslip ps WHERE ps.payroll_run_id=pr.id),'lines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.payroll_run_id=pr.id))::text FROM payroll_run pr WHERE pr.id='${runId.replaceAll("'", "''")}'`, { name: `amco-r2b-p2-run-${department.code.toLowerCase()}`, config }).result.trim()) as Record<string, unknown>
    output.runs.push({ department_code: department.code, ui: run, sql_readback: sql })
    save()
    if (sql.status !== 'completed' && sql.status !== 'complete') throw new Error(`P-2 run for ${department.code} did not complete; captured outcome and stopping without another department.`)
  }
  output.ui_readback = await p2.readRuns(page, {}, { config, evidence: 'shot', evidenceKey: 'r2b-p2-recompute-final-readback' })
  const newIds = output.runs.map(run => String((run.sql_readback as Record<string, unknown>).id))
  const idList = newIds.map(id => `'${id.replaceAll("'", "''")}'`).join(',') || "''"
  output.sql_readback = JSON.parse(readonlyQuery(`
    SELECT json_build_object(
      'database',current_database(),
      'runs',(SELECT COALESCE(json_agg(json_build_object('id',pr.id,'department_code',d.code,'status',pr.status,'sequence',pr.sequence,'halt_reasons',pr.halt_reasons) ORDER BY d.code),'[]'::json) FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE pr.id IN (${idList})),
      'payslips',(SELECT count(*)::int FROM payslip WHERE payroll_run_id IN (${idList})),
      'payslip_lines',(SELECT count(*)::int FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.payroll_run_id IN (${idList})),
      'hour_lines_by_type',(SELECT COALESCE(json_agg(json_build_object('line_type',line_type,'hour_class',hour_class,'rows',n,'quantity_seconds',seconds) ORDER BY line_type,hour_class),'[]'::json) FROM (SELECT pl.line_type,pl.hour_class,count(*)::int n,sum(pl.quantity_seconds)::bigint seconds FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id WHERE ps.payroll_run_id IN (${idList}) AND pl.quantity_seconds IS NOT NULL GROUP BY pl.line_type,pl.hour_class) q)
    )::text
  `, { name: 'amco-r2b-p2-recompute-final-sql', config }).result.trim())
  save()
  process.stdout.write(`${JSON.stringify({ database: output.database, period: output.period, new_runs: output.runs.map(run => (run.sql_readback as Record<string, unknown>)), sql_readback: output.sql_readback, screenshot: 'r2b-p2-recompute-final-readback', file: 'data/payroll-recompute-r2b.json' }, null, 2)}\n`)
} catch (error) {
  output.error = { kind: error instanceof Error ? error.name : 'UnknownError', message: error instanceof Error ? error.message : String(error), completed_department_count: output.runs.length }
  save()
  throw error
} finally {
  await closeContext(context)
  await browser.close()
}
