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
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 P-2 sequence 1 requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; nameAr: string }>
  cycle: { id: string; period_start: string; period_end: string }
}
const preread = JSON.parse(readFileSync(path.join(runDir, 'data/stage2-shut0405-p2-preread.json'), 'utf8')) as {
  database: string; readinessValid: boolean; preRun: { payrollRuns: number; payslips: number }
  cycle: { id: string; periodStart: string; periodEnd: string }; sqlEvidence: string
}
if (preread.database !== config.expectedDb || preread.readinessValid !== true || preread.preRun.payrollRuns !== 0
  || preread.preRun.payslips !== 0 || preread.cycle.id !== world.cycle.id
  || preread.cycle.periodStart !== '2026-04-13' || preread.cycle.periodEnd !== '2026-05-17') {
  throw new HarnessError('CONFIGURATION', `SHUT0405 P-2 one-run gate refused: the once-only tax/SS/hire prerequisite snapshot is not valid: ${JSON.stringify(preread)}.`)
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const q = (value: string) => `'${value.replaceAll("'", "''")}'`
const aliasById = new Map(world.people.map(person => [person.personId, person.alias]))
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
let actionResult: Record<string, unknown> | null = null
let actionError: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  await gotoScreen(page, 'P-2', {}, { config })
  try {
    // Exactly one visible P-2 cycle attempt; never retry this action.
    actionResult = await p2.runPayCycle(page, { cycleId: world.cycle.id, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'stage2-p2-shut0405-cycle-sequence1',
    }) as unknown as Record<string, unknown>
  } catch (error) {
    const value = error as { name?: unknown; kind?: unknown; message?: unknown; payload?: unknown }
    actionError = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
      kind: typeof value.kind === 'string' ? value.kind : null,
      message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage2-p2-shut0405-cycle-sequence1-error.png'), fullPage: true }).catch(() => undefined)
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const readbackRaw = readonlyQuery(`
  WITH runs AS (
    SELECT r.id,r.pay_cycle_id,r.version_kind,r.sequence,r.status,r.started_at,r.computed_at
      FROM payroll_run r WHERE r.pay_cycle_id='${cycleId}'
  ), slips AS (
    SELECT ps.id AS payslip_id,ps.payroll_run_id,ps.person_id,ps.employment_contract_id,ps.period_ref,
      ps.is_person_primary,ps.status,ps.halt_reason,ps.gross,ps.deductions,ps.net,p.master_job_number AS job_number,
      COALESCE((SELECT json_agg(json_build_object('lineType',pl.line_type,'hourClass',pl.hour_class,'quantitySeconds',pl.quantity_seconds,
        'quantity',pl.quantity::text,'unitRate',pl.unit_rate::text,'exactAmount',pl.exact_amount::text,'amount',pl.amount::text,
        'payable',pl.payable,'sourceStatus',pl.source_status,'ruleId',pl.rule_id,'ruleSetId',pl.rule_set_id,
        'ruleSetVersion',pl.rule_set_version,'sequence',pl.sequence) ORDER BY pl.sequence)
        FROM payslip_line pl WHERE pl.payslip_id=ps.id),'[]'::json) AS lines
    FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id IN (SELECT id FROM runs)
  )
  SELECT json_build_object('database',current_database(),
    'runs',COALESCE((SELECT json_agg(json_build_object('id',id,'payCycleId',pay_cycle_id,'versionKind',version_kind,
      'sequence',sequence,'status',status,'startedAt',started_at,'computedAt',computed_at) ORDER BY sequence,id) FROM runs),'[]'::json),
    'runCount',(SELECT count(*)::int FROM runs),
    'slips',COALESCE((SELECT json_agg(json_build_object('payslipId',payslip_id,'runId',payroll_run_id,'personId',person_id,
      'jobNumber',job_number,'contractId',employment_contract_id,'period',trim(period_ref),'isPersonPrimary',is_person_primary,
      'status',status,'haltReason',halt_reason,'gross',gross::text,'deductions',deductions::text,'net',net::text,'lines',lines)
      ORDER BY job_number,period_ref,employment_contract_id) FROM slips),'[]'::json),
    'slipCount',(SELECT count(*)::int FROM slips),
    'halves',COALESCE((SELECT json_agg(json_build_object('period',h.period,'slips',h.slips,
      'people',h.people,'halted',h.halted,'gross',h.gross,'deductions',h.deductions,'net',h.net)
      ORDER BY h.period) FROM (SELECT trim(period_ref) AS period,count(*)::int AS slips,
        count(DISTINCT person_id)::int AS people,
        count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
        COALESCE(sum(gross),0)::text AS gross,COALESCE(sum(deductions),0)::text AS deductions,COALESCE(sum(net),0)::text AS net
        FROM slips GROUP BY trim(period_ref)) h),'[]'::json),
    'haltedPayslips',COALESCE((SELECT json_agg(json_build_object('personId',p.id,'jobNumber',p.master_job_number,'period',trim(ps.period_ref),
      'status',ps.status,'haltReason',ps.halt_reason) ORDER BY p.master_job_number,ps.period_ref)
      FROM payslip ps JOIN person p ON p.id=ps.person_id WHERE ps.payroll_run_id IN (SELECT id FROM runs)
        AND (ps.status='halted' OR ps.halt_reason IS NOT NULL)),'[]'::json)
  )::text
`, { name: 'stage2-shut0405-p2-cycle-sequence1-readback', config })
type Slip = { payslipId: string; runId: string; personId: string; jobNumber: string; contractId: string; period: string;
  isPersonPrimary: boolean; status: string; haltReason: string | null; gross: string; deductions: string; net: string;
  lines: Array<Record<string, unknown>> }
type Readback = { database: string; runCount: number; runs: Array<Record<string, unknown>>; slipCount: number; slips: Slip[]
  halves: Array<Record<string, unknown>>; haltedPayslips: Array<Record<string, unknown>> }
const readback = JSON.parse(readbackRaw.result.trim()) as Readback
const slips = readback.slips.map(slip => ({ ...slip, alias: aliasById.get(slip.personId) ?? 'unmapped' }))
const haltedPayslips = readback.haltedPayslips.map(slip => ({ ...slip,
  alias: aliasById.get(String(slip.personId ?? '')) ?? 'unmapped' }))
const expectedHalves = ['2026-04', '2026-05']
const actualPeriods = readback.halves.map(half => String(half.period)).sort()
const bothHalvesPriced = expectedHalves.every(period => actualPeriods.includes(period))
const run = readback.runs[0] ?? null
const stopReason = actionError ? 'P2 screen/action refusal or failed visible attempt; no retry.'
  : readback.runCount !== 1 ? `Expected one cycle run; readback found ${readback.runCount}.`
    : run?.status !== 'completed' ? `Cycle run ended with status ${String(run?.status ?? 'unknown')}.`
      : !bothHalvesPriced ? `Cycle run did not price both required halves; observed ${actualPeriods.join(',') || 'none'}.`
      : haltedPayslips.length ? 'One or more contract/half slips halted.' : null
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL / legal-entity scoped payroll accountant',
  cycleId: world.cycle.id, stage: 'audit', callsToP2CycleAction: 1, preread: { valid: preread.readinessValid,
    sqlEvidence: preread.sqlEvidence }, actionResult, actionError, runCount: readback.runCount, runs: readback.runs,
  payslipCount: slips.length, payslips: slips, halves: readback.halves, bothHalvesPriced, haltedPayslips,
  stopReason, sqlEvidence: readbackRaw.path }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
mkdirSync(path.join(runDir, 'system'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(runDir, 'data/stage2-shut0405-p2-seq1-run.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(path.join(runDir, 'system/payslips-seq1.json'), `${JSON.stringify({ database: config.expectedDb, cycleId: world.cycle.id,
  sequence: run?.sequence ?? null, run, slipCount: slips.length, slips, halves: readback.halves, haltedPayslips,
  sqlEvidence: readbackRaw.path }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, callsToP2CycleAction: 1, actionError, runCount: report.runCount,
  runs: report.runs, payslipCount: report.payslipCount, halves: report.halves, bothHalvesPriced, haltedPayslips,
  stopReason, sqlEvidence: report.sqlEvidence })}\n`)
if (readback.database !== config.expectedDb || readback.runCount > 1 || (readback.runCount === 1 && run?.payCycleId !== world.cycle.id)) {
  throw new HarnessError('DATABASE', `SHUT0405 P-2 one-run readback mismatch: ${JSON.stringify({ runCount: readback.runCount, runs: readback.runs })}.`)
}
