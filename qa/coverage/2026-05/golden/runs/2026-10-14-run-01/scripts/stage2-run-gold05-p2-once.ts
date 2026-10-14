import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
if (config.expectedDb !== 'tajwal_qa_gold05_202605' || config.apiPort !== 3630 || config.appPort !== 4803) {
  throw new HarnessError('CONFIGURATION', 'GOLD05 single P-2 run requires the guarded working DB and API/app ports 3630/4803.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: { nameAr: string }; site: { nameAr: string }; department: { id: string; nameAr: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const preflight = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-gold05-p2-preflight.json'), 'utf8')) as {
  database: string; ui: { startEnabled: boolean }; sqlState: { payrollRuns: number; payslips: number; dailySheets: number; completedApprovalInstances: number }
}
const { client, site, department } = world.scope
const esc = (value: string) => value.replaceAll("'", "''")
if (preflight.database !== config.expectedDb || preflight.ui.startEnabled !== true || preflight.sqlState.payrollRuns !== 0
  || preflight.sqlState.payslips !== 0 || preflight.sqlState.dailySheets !== 31 || preflight.sqlState.completedApprovalInstances !== 31) {
  throw new HarnessError('CONFIGURATION', `One-run guard refused: P-2 readiness or approved-sheet readback differs from the checkpoint: ${JSON.stringify(preflight)}.`)
}
const dept = esc(department.id)
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${dept}' AND year_month='2026-05'),
    'attendance',(SELECT count(*) FROM attendance_record ar WHERE ar.department_id='${dept}' AND ar.entry_date>=DATE '2026-05-01' AND ar.entry_date<DATE '2026-06-01' AND NOT ar.voided_by_reattribution),
    'dailySheets',(SELECT count(*) FROM daily_sheet ds WHERE ds.department_id='${dept}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01'),
    'completedApprovalInstances',(SELECT count(*) FROM approval_instance ai JOIN daily_sheet ds ON ds.id=ai.daily_sheet_id
      WHERE ds.department_id='${dept}' AND ds.sheet_date>=DATE '2026-05-01' AND ds.sheet_date<DATE '2026-06-01' AND ai.state='completed'),
    'payrollRuns',(SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'),
    'payslips',(SELECT count(*) FROM payslip ps JOIN payroll_run r ON r.id=ps.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'))::text
`, { name: 'stage2-gold05-p2-one-run-before-guard', config })
const before = JSON.parse(beforeRaw.result.trim()) as Record<string, any>
if (before.database !== config.expectedDb || before.payrollRuns !== 0 || before.payslips !== 0 || before.dailySheets !== 31
  || before.completedApprovalInstances !== 31 || before.attendance === 0) {
  throw new HarnessError('DATABASE_GUARD', `P-2 one-run SQL guard refused: ${JSON.stringify(before)}.`)
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-GOLD05-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'QA-GOLD05-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    // The only P-2 run action in this attempt. Never retry this invocation.
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: department.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-gold05-single-audit-run',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-gold05-action-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const readbackRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.computed_at,r.started_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
      WHERE ap.department_id='${dept}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),'client','${esc(client.nameAr)}','site','${esc(site.nameAr)}','department','${esc(department.nameAr)}',
    'periodStatus',(SELECT status FROM accounting_period WHERE department_id='${dept}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'versionKind',version_kind,'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY started_at,id) FROM runs),'[]'::json),
    'payslips',COALESCE((SELECT json_agg(json_build_object('jobNumber',p.master_job_number,'personId',p.id,
      'contractId',ps.employment_contract_id,'payslipId',ps.id,'status',ps.status,'haltReason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payrollRunId',ps.payroll_run_id,
      'lineCount',(SELECT count(*)::int FROM payslip_line pl WHERE pl.payslip_id=ps.id)) ORDER BY p.master_job_number,ps.employment_contract_id)
      FROM payslip ps JOIN person p ON p.id=ps.person_id JOIN runs r ON r.id=ps.payroll_run_id),'[]'::json),
    'runCount',(SELECT count(*) FROM runs))::text
`, { name: 'stage2-gold05-p2-one-run-readback', config })
const readback = JSON.parse(readbackRaw.result.trim()) as {
  database: string; client: string; site: string; department: string; periodStatus: string | null
  runs: Array<Record<string, any>>; payslips: Array<Record<string, any>>; runCount: number
}
if (readback.database !== config.expectedDb || readback.client !== client.nameAr || readback.site !== site.nameAr
  || readback.department !== department.nameAr || readback.runCount > 1) {
  throw new HarnessError('DATABASE', `Persisted P-2 readback escaped the single GOLD05 scope: ${JSON.stringify(readback)}.`)
}
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const slips = readback.payslips.map(row => ({ ...row, alias: aliasByJob.get(String(row.jobNumber)) ?? null }))
const grouped = new Map<string, Array<Record<string, any>>>()
for (const slip of slips) grouped.set(slip.alias ?? 'UNKNOWN', [...(grouped.get(slip.alias ?? 'UNKNOWN') ?? []), slip])
const personTotals = [...grouped.entries()].map(([alias, rows]) => ({ alias, slipCount: rows.length,
  gross: rows.reduce((sum, row) => sum + Number(row.gross), 0).toFixed(4),
  deductions: rows.reduce((sum, row) => sum + Number(row.deductions), 0).toFixed(4),
  net: rows.reduce((sum, row) => sum + Number(row.net), 0).toFixed(4),
  halted: rows.some(row => row.status === 'halted' || Boolean(row.haltReason)) })).sort((a, b) => a.alias.localeCompare(b.alias))
const haltedPayslips = slips.filter(row => row.status === 'halted' || Boolean(row.haltReason))
const haltedPeople = [...new Set(haltedPayslips.map(row => row.alias))]
const report = { database: config.expectedDb, actor: 'QA-GOLD05-PAYROLL / scoped payroll accountant', period: '2026-05', client, site, department,
  stage: 'audit', callsToP2RunAction: 1, before, actionResult, actionError, persistedRunCount: readback.runCount,
  runs: readback.runs, payslipCount: slips.length, payslips: slips, personTotals, haltedPayslips, haltedPeople,
  closeOrPaymentActions: 0, sqlEvidence: [readbackRaw.path], stopRule: haltedPayslips.length ? 'HALT: recorded by alias; do not fix or recompute (G-49).' : null }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-gold05-p2-run.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2RunAction: 1, persistedRunCount: report.persistedRunCount,
  runs: report.runs, payslipCount: report.payslipCount, haltedPayslips, haltedPeople, actionError, closeOrPaymentActions: 0 })}\n`)
if (readback.runCount > 1 || (!actionError && readback.runCount !== 1)) throw new HarnessError('DATABASE', `Single P-2 attempt persisted ${readback.runCount} runs.`)
if (!actionError && slips.length !== 14) throw new HarnessError('DATABASE', `Expected 14 GOLD05 contracts/slips in sequence 1, got ${slips.length}; report saved.`)
if (haltedPayslips.length) throw new HarnessError('DATABASE', `P-2 halted ${haltedPayslips.length} slip(s); record saved; stop without a fix or recompute: ${JSON.stringify(haltedPayslips)}.`)
