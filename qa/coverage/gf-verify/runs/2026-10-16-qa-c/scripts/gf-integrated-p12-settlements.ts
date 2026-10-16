import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p12 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
  throw new HarnessError('CONFIGURATION', 'Integrated CEMO P-12 settlement requires the guarded gfvc July world on ports 3743/4943.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { department: { id: string; name: string } }
  persons: Array<{ alias: string; jobNumber: string }>
}
const frozen = JSON.parse(readFileSync(path.join(config.runDir, 'data/gf-integrated-p2-frozen-payment.json'), 'utf8')) as {
  database: string; after: { run: { id: string; kind: string; status: string; frozen: boolean } }
}
const expected = JSON.parse(readFileSync(path.join(config.worktree, 'qa/coverage/2026-07/cementra-other/runs/2026-10-13-run-01/data/stage3-cemo-payslip-expected-with-c12-ruling.json'), 'utf8')) as {
  employees: Array<{ alias: string; system_totals: { net: string } }>
}
if (frozen.database !== config.expectedDb || frozen.after.run.kind !== 'payment' || frozen.after.run.status !== 'frozen' || frozen.after.run.frozen !== true
  || expected.employees.length !== 14 || world.persons.length !== 14) {
  throw new HarnessError('CONFIGURATION', 'P-12 close setup requires the single frozen payment run and the 14-person oracle map.')
}
const runId = frozen.after.run.id.replaceAll("'", "''")
const scopeId = world.scope.department.id.replaceAll("'", "''")
const readinessGuard = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'periodStatus',ap.status,'runStatus',r.status,'runKind',r.version_kind,'frozen',r.frozen,
    'payslips',(SELECT count(*) FROM payslip ps WHERE ps.payroll_run_id=r.id),'existingSettlements',
      (SELECT count(*) FROM settlement s WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id=r.id)))::text
    FROM accounting_period ap JOIN payroll_run r ON r.accounting_period_id=ap.id
   WHERE ap.department_id='${scopeId}' AND ap.year_month='2026-07' AND r.id='${runId}'
`, { name: 'integrated-cemo-p12-before-settlement-guard', config })
const guard = JSON.parse(readinessGuard.result.trim()) as { database: string; periodStatus: string; runStatus: string; runKind: string; frozen: boolean; payslips: number; existingSettlements: number }
if (guard.database !== config.expectedDb || guard.periodStatus !== 'open' || guard.runStatus !== 'frozen' || guard.runKind !== 'payment'
  || guard.frozen !== true || guard.payslips !== 19 || guard.existingSettlements !== 0) {
  throw new HarnessError('DATABASE_GUARD', `P-12 settlement guard refused: ${JSON.stringify(guard)}.`)
}

const rows: Array<Record<string, unknown>> = []
const save = () => {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/gf-integrated-p12-settlements.json'), `${JSON.stringify({
    database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', runId: frozen.after.run.id,
    guard, readiness: reportReadiness, rows,
  }, null, 2)}\n`, { mode: 0o600 })
}
let reportReadiness: Record<string, unknown> | null = null
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let sqlReadbackPath: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  const first = world.persons.find(person => person.alias === 'C01')!
  reportReadiness = await p12.readRunReadiness(page, { person: first.jobNumber, month: '2026-07' }, {
    config, evidence: 'shot', evidenceKey: 'integrated-p12-cemo-first-frozen-run-readiness',
  }) as Record<string, unknown>
  save()
  if (reportReadiness.assembleEnabled !== true || reportReadiness.settleEnabled !== false) {
    throw new HarnessError('CONFIGURATION', `P-12 first-person freeze readiness is not in the expected pre-settlement state: ${JSON.stringify(reportReadiness)}.`)
  }
  for (const employee of expected.employees) {
    const person = world.persons.find(row => row.alias === employee.alias)
    if (!person) throw new HarnessError('DATABASE_GUARD', `No guarded person mapping for ${employee.alias}.`)
    try {
      const result = await p12.settlePerson(page, { person: person.jobNumber, month: '2026-07' }, {
        config, evidence: employee.alias === 'C07' ? 'shot' : 'none',
        evidenceKey: employee.alias === 'C07' ? 'integrated-p12-c07-settlement' : undefined,
      })
      rows.push({ alias: employee.alias, jobNumber: person.jobNumber, expectedNet: employee.system_totals.net, ...result, error: null })
    } catch (error) {
      rows.push({ alias: employee.alias, jobNumber: person.jobNumber, expectedNet: employee.system_totals.net,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) })
    }
    save()
    process.stdout.write(`${employee.alias} P-12=${rows[rows.length - 1]?.error === null ? 'settled' : 'error'}\n`)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const readback = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('alias',p.master_job_number,'settlementId',s.id,'status',s.status,'net',s.net::text,'netPayable',s.net_payable::text,
    'paymentInstructionId',pi.id,'channel',pi.channel,'instructionStatus',pi.status,'amount',pi.amount::text)
    ORDER BY p.master_job_number),'[]'::json)::text
  FROM settlement s JOIN person p ON p.id=s.person_id
  LEFT JOIN payment_instruction pi ON pi.settlement_id=s.id
  WHERE s.period_ref='2026-07' AND s.payslip_ids && (SELECT array_agg(ps.id) FROM payslip ps WHERE ps.payroll_run_id='${runId}')
`, { name: 'integrated-cemo-p12-settlement-readback', config })
sqlReadbackPath = readback.path
const settlementRows = JSON.parse(readback.result.trim()) as Array<Record<string, unknown> & { alias: string }>
const report = { database: config.expectedDb, actor: 'U-104 / payroll accountant', period: '2026-07', runId: frozen.after.run.id, guard,
  readiness: reportReadiness, actionRows: rows, settlements: settlementRows,
  actionErrors: rows.filter(row => row.error), settlementCount: settlementRows.length,
  sqlEvidence: [readinessGuard.path, sqlReadbackPath] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/gf-integrated-p12-settlements.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, runId, readiness: reportReadiness, settledPeople: report.settlementCount,
  actionErrors: report.actionErrors, settlements: settlementRows })}\n`)
