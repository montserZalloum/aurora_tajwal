import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p4 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { gotoScreen } from '../../../../../../tools/e2e/nav.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-4 read requires the guarded gfvc July world on ports 3743/4943.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const p2 = JSON.parse(readFileSync(path.join(runDir, 'data/gf-integrated-p2-audit.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; status: string }>; persistedRunCount: number
}
const oraclePath = path.join(config.worktree, 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/stage3-cemo-payslip-expected-with-c12-ruling.json')
const oracle = JSON.parse(readFileSync(oraclePath, 'utf8')) as {
  employees: Array<{ alias: string; system_totals: { net: string; bank_net: string } }>
}
if (p2.database !== config.expectedDb || p2.persistedRunCount !== 1 || p2.runs.length !== 1 || p2.runs[0]?.status !== 'completed') {
  throw new HarnessError('CONFIGURATION', 'P-4 oracle read requires the single completed integrated audit run.')
}
const runId = p2.runs[0]!.id
const aliases = new Map(world.persons.map(person => [person.alias, person]))
if (world.persons.length !== 14 || oracle.employees.length !== 14 || world.persons.some(person => !oracle.employees.some(item => item.alias === person.alias))) {
  throw new HarnessError('DATABASE_GUARD', 'P-4 alias map does not match the 14-person Cementra oracle.')
}
const departmentId = world.scope.department.id.replaceAll("'", "''")
const escapedRunId = runId.replaceAll("'", "''")
const sqlReadback = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('jobNumber',p.master_job_number,'alias',p.master_job_number,
    'contractId',ps.employment_contract_id,'status',ps.status,'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text)
    ORDER BY p.master_job_number,ps.employment_contract_id),'[]'::json)::text
    FROM payslip ps JOIN person p ON p.id=ps.person_id
    JOIN payroll_run r ON r.id=ps.payroll_run_id
    JOIN accounting_period ap ON ap.id=r.accounting_period_id
   WHERE ps.payroll_run_id='${escapedRunId}' AND ap.department_id='${departmentId}' AND ap.year_month='2026-07'
`, { name: 'integrated-cemo-p4-payslip-oracle-readback', config })
const sqlSlips = JSON.parse(sqlReadback.result.trim()) as Array<{ jobNumber: string; net: string; status: string }>
if (!sqlSlips.length || sqlSlips.some(slip => slip.status !== 'computed')) {
  throw new HarnessError('DATABASE', `Integrated P-2 payslip SQL readback is empty or non-computed: ${JSON.stringify({ count: sqlSlips.length, statuses: [...new Set(sqlSlips.map(x => x.status))] })}.`)
}
const sqlNetByAlias = new Map<string, number>()
for (const slip of sqlSlips) {
  const alias = world.persons.find(person => person.jobNumber === slip.jobNumber)?.alias
  if (!alias) throw new HarnessError('DATABASE', `P-2 payslip job number ${slip.jobNumber} is outside the oracle alias map.`)
  sqlNetByAlias.set(alias, (sqlNetByAlias.get(alias) ?? 0) + Number(slip.net))
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
const uiReads: Array<{ alias: string; jobNumber: string; result: Record<string, unknown>; error: string | null }> = []
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-4', {}, { config })
  for (const employee of oracle.employees) {
    const person = aliases.get(employee.alias)!
    try {
      const result = await p4.readPayslip(page, { person: person.jobNumber, month: '2026-07' }, {
        config,
        evidence: employee.alias === 'C07' ? 'shot' : 'none',
        evidenceKey: employee.alias === 'C07' ? 'integrated-p4-c07-completed-audit-slip' : undefined,
      }) as Record<string, unknown>
      uiReads.push({ alias: employee.alias, jobNumber: person.jobNumber, result, error: null })
    } catch (error) {
      uiReads.push({ alias: employee.alias, jobNumber: person.jobNumber, result: {}, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) })
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

function roundCents(value: number): number { return Math.round((value + Number.EPSILON) * 100) / 100 }
function parseDisplayedNet(value: unknown): number | null {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replaceAll('٬', ',').replaceAll('٫', '.')
  const amounts = normalized.match(/-?\d[\d,]*(?:\.\d+)?/g)
  const raw = amounts?.at(-1)?.replaceAll(',', '')
  return raw && Number.isFinite(Number(raw)) ? Number(raw) : null
}
const comparisons = oracle.employees.map(employee => {
  const ui = uiReads.find(item => item.alias === employee.alias)
  const sqlNet = sqlNetByAlias.get(employee.alias) ?? null
  const uiNet = parseDisplayedNet(ui?.result.net)
  const expectedNet = Number(employee.system_totals.net)
  const expectedBankNet = Number(employee.system_totals.bank_net)
  return {
    alias: employee.alias,
    jobNumber: aliases.get(employee.alias)?.jobNumber ?? null,
    contractSlips: sqlSlips.filter(slip => aliases.get(employee.alias)?.jobNumber === slip.jobNumber).length,
    expectedNet: employee.system_totals.net,
    expectedBankNet: employee.system_totals.bank_net,
    sqlNet: sqlNet === null ? null : sqlNet.toFixed(4),
    uiNetText: ui?.result.net ?? null,
    uiNet: uiNet === null ? null : uiNet.toFixed(2),
    p4Status: ui?.result.status ?? null,
    error: ui?.error ?? null,
    sqlMatchesRoundedOracle: sqlNet !== null && roundCents(sqlNet) === roundCents(expectedNet),
    uiMatchesRoundedOracle: uiNet !== null && roundCents(uiNet) === roundCents(expectedNet),
    uiMatchesBankNet: uiNet !== null && roundCents(uiNet) === roundCents(expectedBankNet),
  }
})
const report = {
  database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', runId,
  runStatus: p2.runs[0]!.status, oraclePath, sqlEvidence: sqlReadback.path,
  actionUsed: 'p4.readPayslip', sqlSlipCount: sqlSlips.length,
  uiReadCount: uiReads.length, uiErrors: uiReads.filter(item => item.error), comparisons,
  pass: comparisons.every(row => row.error === null && row.sqlMatchesRoundedOracle && row.uiMatchesRoundedOracle),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/gf-integrated-p4-oracle.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, runId, runStatus: report.runStatus, sqlSlipCount: report.sqlSlipCount,
  uiReadCount: report.uiReadCount, uiErrors: report.uiErrors, pass: report.pass, comparisons: report.comparisons })}\n`)
