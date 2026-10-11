import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type Person = { alias: string; personId: string; jobNumber: string }
const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2b' || config.apiPort !== 3560 || config.appPort !== 4733) {
  throw new Error('AMCO halted payslip readback requires the guarded r2b database and 3560/4733 stack.')
}
const people = JSON.parse(readFileSync(path.join(config.runDir, 'data', 'registered-people.json'), 'utf8')) as Person[]
const aliasValues = people.map(person => `('${person.alias}','${person.personId}')`).join(',')
const query = (name: string, sql: string) => JSON.parse(readonlyQuery(sql, { name, config }).result.trim()) as any

const runs = query('amco-r2b-halted-run-readback', `
  SELECT COALESCE(json_agg(json_build_object(
    'id',pr.id,'department_code',d.code,'status',pr.status,'version_kind',pr.version_kind,
    'halt_reasons',pr.halt_reasons,'sequence',pr.sequence
  ) ORDER BY d.code,pr.sequence),'[]'::json)::text
    FROM payroll_run pr JOIN accounting_period ap ON ap.id=pr.accounting_period_id JOIN department d ON d.id=ap.department_id
   WHERE trim(ap.year_month::text)='2026-07' AND d.code IN ('AMCO-D-EXP','AMCO-D-HK','AMCO-D-SV')
`)
const runIds = runs.map((run: any) => `'${String(run.id).replaceAll("'", "''")}'`).join(',') || "''"
const slips = query('amco-r2b-halted-slip-readback', `
  WITH alias_people(alias,person_id) AS (VALUES ${aliasValues})
  SELECT COALESCE(json_agg(json_build_object(
    'alias',ap.alias,'payslip_id',ps.id,'payroll_run_id',ps.payroll_run_id,
    'employment_contract_id',ps.employment_contract_id,'is_person_primary',ps.is_person_primary,
    'status',ps.status,'halt_reason',ps.halt_reason,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,
    'lines',(SELECT COALESCE(json_agg(json_build_object(
      'line_id',pl.id,'line_type',pl.line_type,'hour_class',pl.hour_class,
      'quantity_seconds',pl.quantity_seconds,'quantity',pl.quantity::text,'unit_rate',pl.unit_rate::text,
      'amount',pl.amount::text,'trace_id',pl.trace_id,'payable',pl.payable
    ) ORDER BY pl.sequence,pl.id),'[]'::json) FROM payslip_line pl WHERE pl.payslip_id=ps.id)
  ) ORDER BY ap.alias,ps.payroll_run_id,ps.id) FILTER (WHERE ps.id IS NOT NULL),'[]'::json)::text
    FROM alias_people ap JOIN payslip ps ON ps.person_id=ap.person_id AND ps.payroll_run_id=ANY(ARRAY[${runIds}]::text[])
`)
const byAlias = new Map(people.map(person => [person.alias, { alias: person.alias, job_number: person.jobNumber, payslips: [] as any[] }]))
for (const slip of slips) byAlias.get(String(slip.alias))?.payslips.push(slip)

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
try {
  const page = await loginAs(context, 'U-104', config)
  const ui = await p2.readRuns(page, {}, { config, evidence: 'shot', evidenceKey: 'r2b-p2-halted-readback' })
  const bracketCount = Number(readonlyQuery("SELECT count(*) FROM income_tax_bracket WHERE valid_from <= DATE '2026-07-31' AND (valid_to IS NULL OR valid_to > DATE '2026-07-01')", { name: 'amco-r2b-halted-bracket-count', config }).result.trim())
  const output = {
    meta: { database: config.expectedDb, period: '2026-07', state: 'before_labelled_tax_bracket_workaround', effective_tax_brackets: bracketCount, source: 'P-2 read-runs UI + read-only SQL from payroll_run, payslip, payslip_line', ui_run_count: ui.length, run_count: runs.length, payslip_count: slips.length, run_statuses: runs.map((run: any) => ({ id: run.id, department_code: run.department_code, status: run.status, halt_reasons: run.halt_reasons })) },
    ui_runs: ui,
    people: [...byAlias.values()],
  }
  const outputPath = path.join(config.runDir, 'system', 'payslips-halted.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify({ ...output.meta, file: 'system/payslips-halted.json' }, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
