import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p11, p2 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
assert.equal(config.expectedDb, 'tajwal_qa_gx_b1r2')
const runDir = config.runDir
const parentRunDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(parentRunDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
assert.match(org.departmentId, /^[A-Za-z0-9_-]{8,64}$/)
const month = '2026-07'
const payrollActor = 'QA-GX-QB1-PAYROLL'
const projectManagerActor = 'U-140'
const aliases = ['E04', 'E05', 'E12', 'E16', 'E18', 'E20', 'E25', 'E27', 'E37', 'E39', 'E40']
const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE id='${org.departmentId}'`, { name: 'gx-b1-r2-reopen-department-label', config }).result.trim()
assert.ok(departmentName, 'The R2 Phosphate department must resolve before the reopen attempt.')
const preflight = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'periodStatus', ap.status,
    'snapshotRunId', ap.snapshot_run_id,
    'snapshotMatchesFrozen', r.status='frozen' AND r.frozen,
    'frozenSlipCount', (SELECT count(*)::int FROM payslip ps WHERE ps.payroll_run_id=r.id AND ps.period_ref='${month}'),
    'instructionCount', (SELECT count(*)::int FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='${month}'),
    'cashFileCount', (SELECT count(*)::int FROM payment_file pf WHERE pf.scope_ref='${month}' AND pf.channel='cash' AND pf.status='generated')
  )::text
  FROM accounting_period ap LEFT JOIN payroll_run r ON r.id=ap.snapshot_run_id
  WHERE ap.department_id='${org.departmentId}' AND ap.year_month='${month}'
`, { name: 'gx-b1-r2-u140-reopen-preflight', config })
assert.ok(preflight.result, 'Reopen must have a guarded July state preflight.')
const preflightState = JSON.parse(preflight.result) as { database: string; periodStatus: string; snapshotRunId: string; snapshotMatchesFrozen: boolean; frozenSlipCount: number; instructionCount: number; cashFileCount: number }
assert.deepEqual(preflightState, {
  database: config.expectedDb,
  periodStatus: 'closed',
  snapshotRunId: preflightState.snapshotRunId,
  snapshotMatchesFrozen: true,
  frozenSlipCount: 11,
  instructionCount: 9,
  cashFileCount: 1,
}, 'Stop if July closed/frozen cash state differs from the reviewed pre-reopen fingerprint.')

const browser = await launchBrowser(config)
const pmContext = await createContext(browser, { config, userId: projectManagerActor })
let payrollContext: Awaited<ReturnType<typeof createContext>> | undefined
let reopen: Awaited<ReturnType<typeof p11.reopen>> | undefined
let reopenBody: Record<string, unknown> = {}
let reopenedReadiness: Awaited<ReturnType<typeof p11.readReadiness>> | undefined
let selected: Awaited<ReturnType<typeof p2.selectPeriod>> | undefined
let julyRun: Awaited<ReturnType<typeof p2.runPayroll>> | undefined
const screenshot = path.join(runDir, 'screenshots/gx-b1-r2-p2-reopen-july-run.png')
let sqlArtifact: string | null = null
let sqlReadback: Record<string, unknown> | null = null
try {
  const pmPage = await loginAs(pmContext, projectManagerActor, config)
  const reopenResult = await p11.reopen(pmPage, {
    month,
    scope: departmentName,
    reason: 'إعادة فتح شهر مقفل',
    note: 'DERIVED-QA verification of the authorized July correction route after close; no client source inputs or payment instructions changed.',
  }, { config, evidence: 'shot', evidenceKey: 'gx-b1-r2-p11-u140-authorized-reopen' })
  reopen = reopenResult
  reopenBody = reopenResult.json && typeof reopenResult.json === 'object' ? reopenResult.json as Record<string, unknown> : {}
  assert.ok(reopenResult.status >= 200 && reopenResult.status < 300, `Authorized U-140 reopen returned HTTP ${reopenResult.status}.`)
  reopenedReadiness = await p11.readReadiness(pmPage, { month, scope: departmentName }, { config, evidence: 'none' })
  assert.ok(['مفتوح', 'معاد فتحه'].includes(reopenedReadiness.status), `P-11 showed unexpected post-reopen status: ${reopenedReadiness.status}`)

  payrollContext = await createContext(browser, { config, userId: payrollActor })
  const payrollPage = await loginAs(payrollContext, payrollActor, config)
  selected = await p2.selectPeriod(payrollPage, { month, scope: org.departmentId }, { config, evidence: 'none' })
  julyRun = await p2.runPayroll(payrollPage, { month, scope: org.departmentId, stage: 'audit' }, {
    config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P2-reopen-July-audit',
  })
  assert.ok(julyRun.id, 'The reopened July audit response must include its run id.')

  const sql = readonlyQuery(`
    WITH period_row AS (
      SELECT ap.* FROM accounting_period ap WHERE ap.department_id='${org.departmentId}' AND ap.year_month='${month}'
    ), current_run AS (
      SELECT r.* FROM payroll_run r JOIN period_row ap ON ap.id=r.accounting_period_id
       WHERE r.id='${julyRun.id}'
    ), frozen_run AS (
      SELECT r.* FROM payroll_run r JOIN period_row ap ON ap.id=r.accounting_period_id
       WHERE r.id=ap.snapshot_run_id
    ), cohort(alias, pattern) AS (VALUES
      ('E04','%E04%'),('E05','%E05%'),('E12','%E12%'),('E16','%E16%'),('E18','%E18%'),('E20','%E20%'),
      ('E25','%E25%'),('E27','%E27%'),('E37','%E37%'),('E39','%E39%'),('E40','%E40%')
    ), new_slips AS (
      SELECT c.alias, ps.id, ps.status, ps.halt_reason, ps.gross::text gross, ps.deductions::text deductions, ps.net::text net,
             (SELECT count(*)::int FROM payslip_line pl WHERE pl.payslip_id=ps.id) line_count
        FROM cohort c JOIN person p ON p.name_ar LIKE 'موظف اختبار '||c.pattern
        JOIN current_run r ON true JOIN payslip ps ON ps.person_id=p.id AND ps.payroll_run_id=r.id AND ps.period_ref='${month}'
    ), frozen_slips AS (
      SELECT ps.id, ps.net::text net FROM frozen_run r JOIN payslip ps ON ps.payroll_run_id=r.id AND ps.period_ref='${month}'
    ), instruction_rows AS (
      SELECT pi.id, pi.status, pi.amount::text amount, pi.payment_file_id
        FROM payment_instruction pi JOIN settlement s ON s.id=pi.settlement_id WHERE s.period_ref='${month}'
    ), file_rows AS (
      SELECT id, status, channel, instruction_count, total::text total FROM payment_file WHERE scope_ref='${month}' AND channel='cash'
    )
    SELECT json_build_object(
      'database', current_database(),
      'period', (SELECT json_build_object('id',id,'status',status,'snapshotRunId',snapshot_run_id,'reopenedCount',reopened_count,'closedAt',closed_at::text) FROM period_row),
      'newRun', (SELECT json_build_object('id',id,'kind',version_kind,'sequence',sequence,'status',status,'frozen',frozen,'startedAt',started_at::text) FROM current_run),
      'frozenRun', (SELECT json_build_object('id',id,'sequence',sequence,'status',status,'frozen',frozen,'slipCount',(SELECT count(*)::int FROM frozen_slips)) FROM frozen_run),
      'latestRuns', COALESCE((SELECT json_agg(json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,'frozen',r.frozen) ORDER BY r.started_at,r.id)
        FROM payroll_run r JOIN period_row ap ON ap.id=r.accounting_period_id), '[]'::json),
      'newSlips', COALESCE((SELECT json_agg(json_build_object('alias',alias,'status',status,'haltReason',halt_reason,'gross',gross,'deductions',deductions,'net',net,'lineCount',line_count) ORDER BY alias) FROM new_slips), '[]'::json),
      'frozenSlipCount', (SELECT count(*)::int FROM frozen_slips),
      'frozenSlipNetTotal', (SELECT sum(net::numeric)::text FROM frozen_slips),
      'instructionRows', (SELECT count(*)::int FROM instruction_rows),
      'instructionIds', COALESCE((SELECT json_agg(json_build_object('id',id,'status',status,'amount',amount,'filed',payment_file_id IS NOT NULL) ORDER BY id) FROM instruction_rows), '[]'::json),
      'cashFiles', COALESCE((SELECT json_agg(json_build_object('id',id,'status',status,'channel',channel,'instructionCount',instruction_count,'total',total) ORDER BY id) FROM file_rows), '[]'::json)
    )::text
  `, { name: 'gx-b1-r2-u140-reopen-july-new-run-readback', config })
  if (!sql.result) throw new Error('U-140 reopen and July run read-back returned no row.')
  sqlArtifact = path.relative(runDir, sql.path)
  sqlReadback = JSON.parse(sql.result) as Record<string, unknown>
  assert.equal(sqlReadback.database, config.expectedDb)
  const period = sqlReadback.period as { status?: string; snapshotRunId?: string }
  assert.ok(['open', 'reopened'].includes(period.status ?? ''), `SQL July status after reopen is ${period.status}.`)
  const frozenRun = sqlReadback.frozenRun as { status?: string; frozen?: boolean; slipCount?: number }
  assert.equal(frozenRun.status, 'frozen')
  assert.equal(frozenRun.frozen, true)
  assert.equal(frozenRun.slipCount, 11)
  const newSlips = sqlReadback.newSlips as Array<{ alias: string }>
  assert.deepEqual([...new Set(newSlips.map((row) => row.alias))].sort(), [...aliases].sort())
  assert.equal(sqlReadback.instructionRows, 9, 'Reopening/computing must not create or remove existing July instructions.')
  const files = sqlReadback.cashFiles as Array<{ status: string; instructionCount: number; total: string }>
  assert.deepEqual(files.map(({ status, instructionCount, total }) => ({ status, instructionCount, total })), [{ status: 'generated', instructionCount: 9, total: '6894.26' }])
} finally {
  if (payrollContext) await closeContext(payrollContext)
  await closeContext(pmContext)
  await browser.close()
}

const output = {
  database: config.expectedDb,
  period: month,
  actors: { reopen: 'U-140/project_manager', compute: 'QA-GX-QB1-PAYROLL/payroll_accountant' },
  preflight: preflightState,
  reopen: reopen ? { httpStatus: reopen.status, returned: reopenBody } : null,
  reopenedReadiness: reopenedReadiness ? { status: reopenedReadiness.status, blockerCount: reopenedReadiness.blockers.length } : null,
  julyRecompute: julyRun ? { id: julyRun.id, sequence: julyRun.sequence, status: julyRun.status, haltCount: julyRun.halts.length } : null,
  selectedPeriod: selected?.value ?? null,
  p2SummaryScreenshot: path.relative(runDir, screenshot),
  sqlReadback,
  sqlReadbackArtifact: sqlArtifact,
  actionsUsed: ['p11.reopen', 'p11.readReadiness', 'p2.selectPeriod', 'p2.runPayroll'],
  capturedAt: new Date().toISOString(),
}
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
const outputPath = path.join(runDir, 'data/gx-b1-r2-u140-reopen-july-recompute.json')
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ output: path.relative(runDir, outputPath), reopenStatus: reopen?.status, reopenedState: reopenedReadiness?.status, newRun: julyRun?.id, newRunStatus: julyRun?.status, slips: (sqlReadback?.newSlips as unknown[] | undefined)?.length ?? 0, p2SummaryScreenshot: path.relative(runDir, screenshot) })}\n`)
