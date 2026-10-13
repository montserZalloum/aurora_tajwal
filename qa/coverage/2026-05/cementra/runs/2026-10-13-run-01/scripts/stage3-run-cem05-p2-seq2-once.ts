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
const expectedDb = 'tajwal_qa_cem05_202605'
if (config.expectedDb !== expectedDb || config.apiPort !== 3600 || config.appPort !== 4773) {
  throw new HarnessError('CONFIGURATION', 'CEM05 P-2 sequence 2 requires the guarded working DB on 3600/4773.')
}
const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as {
  scope: { client: string; site: string; department: string }; siteDepartment: { siteId: string; departmentId: string }
  persons: Array<{ alias: string; jobNumber: string; personId: string }>
}
const sequence1 = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage3-cem05-p2-run.json'), 'utf8')) as {
  database: string; runs: Array<{ id: string; versionKind: string; sequence: number; status: string }>; persistedRunCount: number
}
const system1 = JSON.parse(readFileSync(path.join(config.runDir, 'system/payslips-r2.json'), 'utf8')) as {
  database: string; run_id: string; runs: Array<{ id: string }>; meta: { payroll_computation_status: string }; people: Array<Record<string, unknown>>
}
const p7 = JSON.parse(readFileSync(path.join(config.runDir, 'data/stage3-cem05-adjustments.json'), 'utf8')) as {
  database: string; entered: Array<{ alias: string; signedAmount: string; lineId: string; sign: number; amount: string }>
}
const priorRun = sequence1.runs[0]
if (sequence1.database !== expectedDb || sequence1.persistedRunCount !== 1 || sequence1.runs.length !== 1
  || priorRun?.sequence !== 1 || priorRun.status !== 'completed' || system1.database !== expectedDb
  || system1.run_id !== priorRun.id || system1.runs?.[0]?.id !== priorRun.id || system1.people.length !== 60 || p7.database !== expectedDb || p7.entered.length !== 10) {
  throw new HarnessError('DATABASE_GUARD', `P-2 sequence-2 guard refused: sequence 1 or the ten P-7 BE lines do not match the R2 evidence.`)
}
const outputPath = path.join(config.runDir, 'data/stage3-cem05-p2-sequence2.json')
const markerPath = path.join(config.runDir, 'data/stage3-cem05-p2-sequence2-marker.json')
if (existsSync(outputPath) || existsSync(markerPath)) throw new HarnessError('DATABASE_GUARD', 'P-2 sequence-2 one-shot guard refused: this attempt already has a marker or output.')
const departmentId = world.siteDepartment.departmentId.replaceAll("'", "''")
const aliasByJob = new Map(world.persons.map(person => [person.jobNumber, person.alias]))
const beforeRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),
    'site',(SELECT s.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE d.id='${departmentId}'),
    'department',(SELECT name_ar FROM department WHERE id='${departmentId}'),
    'period_status',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'version_kind',version_kind,'sequence',sequence,'status',status,'started_at',started_at,'computed_at',computed_at) ORDER BY sequence,id) FROM runs),'[]'::json),
    'slip_count',(SELECT count(*) FROM payslip ps JOIN runs r ON r.id=ps.payroll_run_id),
    'be_lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'alias',p.master_job_number,'amount',pl.amount::text,
      'exact_amount',pl.exact_amount::text,'line_type',pl.line_type,'category',sc.name_ar,'payslip_id',ps.id,
      'payroll_run_id',ps.payroll_run_id) ORDER BY p.master_job_number)
      FROM payslip_line pl JOIN payslip ps ON ps.id=pl.payslip_id JOIN person p ON p.id=ps.person_id
      LEFT JOIN settlement_category sc ON sc.id=pl.settlement_category_id
      WHERE ps.payroll_run_id='${priorRun.id.replaceAll("'", "''")}' AND pl.line_type='settlement_component'
        AND sc.name_ar LIKE 'فروقات — Cementra May 2026%'),'[]'::json))::text
`, { name: 'stage3-cem05-p2-seq2-before', config })
const before = JSON.parse(beforeRaw.result.trim()) as {
  database: string; site: string; department: string; period_status: string | null
  runs: Array<{ id: string; version_kind: string; sequence: number; status: string }>; slip_count: number
  be_lines: Array<{ id: string; alias: string; amount: string; line_type: string; category: string }>
}
const expectedBE = new Map(p7.entered.map(line => [line.alias, Number(line.signedAmount)]))
const beforeBE = new Map(before.be_lines.map(line => [aliasByJob.get(String(line.alias)) ?? String(line.alias), Number(line.amount)]))
const beMismatches = [...expectedBE].flatMap(([alias, amount]) => beforeBE.get(alias) === amount ? [] : [{ alias, expected: amount, actual: beforeBE.get(alias) }])
if (before.database !== expectedDb || before.site !== world.scope.site || before.department !== world.scope.department
  || before.period_status !== 'open' || before.runs.length !== 1 || before.runs[0]?.id !== priorRun.id
  || before.runs[0]?.sequence !== 1 || before.runs[0]?.status !== 'completed' || before.slip_count !== 60
  || before.be_lines.length !== 10 || beMismatches.length) {
  throw new HarnessError('DATABASE_GUARD', `P-2 sequence-2 exact-cell/BE guard refused: ${JSON.stringify({ before, beMismatches })}.`)
}
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify({ database: expectedDb, period: '2026-05', departmentId: world.siteDepartment.departmentId,
  priorRunId: priorRun.id, sequence: 2, callsAllowed: 1, state: 'attempting', writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104' })
let actionResult: Record<string, unknown> | null = null
let actionError: string | null = null
try {
  const page = await loginAs(context, 'U-104', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    actionResult = await p2.runPayroll(page, { month: '2026-05', scope: world.siteDepartment.departmentId, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage3-p2-cem05-sequence2',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    actionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    await page.screenshot({ path: path.join(config.runDir, 'screenshots/stage3-p2-cem05-sequence2-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const afterRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
     WHERE ap.department_id='${departmentId}' AND ap.year_month='2026-05'
  )
  SELECT json_build_object('database',current_database(),'period_status',(SELECT status FROM accounting_period WHERE department_id='${departmentId}' AND year_month='2026-05'),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'version_kind',version_kind,'sequence',sequence,'status',status,'started_at',started_at,'computed_at',computed_at) ORDER BY sequence,id) FROM runs),'[]'::json),
    'sequence2_slips',COALESCE((SELECT json_agg(json_build_object('alias',p.master_job_number,'person_id',p.id,'payslip_id',ps.id,'status',ps.status,'halt_reason',ps.halt_reason,
      'gross',ps.gross::text,'deductions',ps.deductions::text,'net',ps.net::text,'payroll_run_id',ps.payroll_run_id,
      'lines',COALESCE((SELECT json_agg(json_build_object('id',pl.id,'line_type',pl.line_type,'hour_class',pl.hour_class,'quantity_seconds',pl.quantity_seconds,
        'quantity',pl.quantity::text,'unit_rate',pl.unit_rate::text,'exact_amount',pl.exact_amount::text,'amount',pl.amount::text,
        'settlement_category_id',pl.settlement_category_id,'sequence',pl.sequence) ORDER BY pl.sequence) FROM payslip_line pl WHERE pl.payslip_id=ps.id),'[]'::json)) ORDER BY p.master_job_number)
      FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id=(SELECT id FROM runs WHERE sequence=2 ORDER BY started_at DESC LIMIT 1)),'[]'::json))::text
`, { name: 'stage3-cem05-p2-seq2-after', config })
const after = JSON.parse(afterRaw.result.trim()) as {
  database: string; period_status: string | null
  runs: Array<{ id: string; version_kind: string; sequence: number; status: string }>
  sequence2_slips: Array<{ alias: string; payslip_id: string; status: string; halt_reason: string | null; gross: string; deductions: string; net: string; payroll_run_id: string; lines: Array<Record<string, unknown>> }>
}
const run2 = after.runs.find(run => run.sequence === 2)
const beLines2 = after.sequence2_slips.flatMap(slip => slip.lines
  .filter(line => line.line_type === 'settlement_component')
  .map(line => ({ alias: aliasByJob.get(slip.alias) ?? slip.alias, payslip_id: slip.payslip_id, payroll_run_id: slip.payroll_run_id, ...line })))
const report = { database: expectedDb, actor: 'U-104 / payroll accountant; owning P-2 role', period: '2026-05',
  scope: world.scope, departmentId: world.siteDepartment.departmentId, sequence: 2, callsToP2RunAction: 1,
  priorRun, before, expectedBE: [...expectedBE].map(([alias, amount]) => ({ alias, amount })), beLinesSequence1: before.be_lines,
  actionResult, actionError, runs: after.runs, sequence2Run: run2 ?? null, sequence2Slips: after.sequence2_slips,
  sequence2SlipCount: after.sequence2_slips.length, beLinesSequence2: beLines2,
  haltedPayslips: after.sequence2_slips.filter(slip => slip.status === 'halted' || slip.halt_reason).map(slip => ({ alias: aliasByJob.get(slip.alias) ?? slip.alias, reason: slip.halt_reason })),
  closeOrPaymentActions: 0, sqlEvidence: [beforeRaw.path, afterRaw.path] }
writeFileSync(markerPath, `${JSON.stringify({ database: expectedDb, period: '2026-05', departmentId: world.siteDepartment.departmentId,
  priorRunId: priorRun.id, state: 'attempted', calls: 1, persistedRunCount: after.runs.length, sequence2RunId: run2?.id ?? null,
  writtenAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: expectedDb, callsToP2RunAction: 1, actionError, runCount: after.runs.length,
  sequence2: run2 ?? null, slips: after.sequence2_slips.length, BE: beLines2.length, halted: report.haltedPayslips, closeOrPaymentActions: 0 })}\n`)
if (after.database !== expectedDb || after.runs.length !== 2 || !run2 || run2.status !== 'completed' && run2.status !== 'halted'
  || after.sequence2_slips.length !== 60 || beLines2.length !== 10) process.exitCode = 1
