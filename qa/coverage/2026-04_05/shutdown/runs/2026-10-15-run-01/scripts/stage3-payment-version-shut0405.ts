import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_shut0405_202605' || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 payment version requires the guarded working DB and API/app ports 3650/4823.')
}
const runDir = config.runDir
const markerPath = path.join(runDir, 'data/stage3-p2-payment-version-marker.json')
const outputPath = path.join(runDir, 'data/stage3-p2-payment-version.json')
if (existsSync(markerPath) || existsSync(outputPath)) throw new HarnessError('CONFIGURATION', 'SHUT0405 payment-version one-shot guard refused: marker or output already exists.')
const world = JSON.parse(readFileSync(path.join(runDir, 'system/world.json'), 'utf8')) as {
  people: Array<{ alias: string; personId: string; masterJobNumber: string }>; cycle: { id: string }
}
const seq3 = JSON.parse(readFileSync(path.join(runDir, 'system/payslips-seq3.json'), 'utf8')) as {
  database: string; cycleId: string; sequence: number; run: { id: string; sequence: number; status: string } | null
  slipCount: number; haltedPayslips: unknown[]; halves: Array<{ period: string; slips: number }>
}
const readiness = JSON.parse(readFileSync(path.join(runDir, 'data/stage3-p12-cycle-readiness.json'), 'utf8')) as {
  database: string; cycleId: string; readiness: { readinessText?: string; assembleEnabled?: boolean; settleEnabled?: boolean }
}
if (world.people.length !== 41 || seq3.database !== config.expectedDb || seq3.cycleId !== world.cycle.id
  || seq3.sequence !== 3 || seq3.run?.sequence !== 3 || seq3.run.status !== 'completed' || seq3.slipCount !== 85
  || seq3.haltedPayslips.length || readiness.database !== config.expectedDb || readiness.cycleId !== world.cycle.id
  || readiness.readiness.assembleEnabled !== false || readiness.readiness.settleEnabled !== false
  || !readiness.readiness.readinessText?.includes('تجميد نسخة الدفع')) {
  throw new HarnessError('CONFIGURATION', `SHUT0405 payment version requires sequence 3 and the captured disabled P-12 freeze gate: ${JSON.stringify({
    people: world.people.length, sequence3: { database: seq3.database, cycleId: seq3.cycleId, sequence: seq3.sequence,
      status: seq3.run?.status, slips: seq3.slipCount, halted: seq3.haltedPayslips.length }, readiness: readiness.readiness,
  })}.`)
}
const cycleId = world.cycle.id.replaceAll("'", "''")
const beforeRaw = readonlyQuery(`
  SELECT json_build_object('database',current_database(),
    'runs',coalesce((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status,'frozen',frozen)
      ORDER BY started_at,sequence) FROM payroll_run WHERE pay_cycle_id='${cycleId}'),'[]'::json),
    'settlements',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'))::text
`, { name: 'stage3-shut0405-before-payment-version', config })
const before = JSON.parse(beforeRaw.result.trim()) as {
  database: string; runs: Array<{ id: string; sequence: number; versionKind: string; status: string; frozen: boolean }>; settlements: number
}
if (before.database !== config.expectedDb || before.runs.length !== 3 || before.runs.some(row => row.status !== 'completed' || row.versionKind !== 'audit')
  || before.settlements !== 0 || before.runs[2]?.sequence !== 3 || before.runs[2]?.id !== seq3.run.id) {
  throw new HarnessError('DATABASE', `SHUT0405 P-2 payment path refused: expected the three completed audit sequences and no settlement: ${JSON.stringify(before)}.`)
}
const marker = { database: config.expectedDb, cycleId: world.cycle.id, priorAuditRunId: seq3.run.id,
  actor: 'QA-SHUT0405-PAYROLL', stage: 'payment', callsToPaymentRunAllowed: 1, callsToFreezeAllowed: 1,
  state: 'attempting_payment_run', startedAt: new Date().toISOString() }
mkdirSync(path.dirname(markerPath), { recursive: true, mode: 0o700 })
writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 })

let actionResult: Record<string, unknown> | null = null
let actionError: Record<string, unknown> | null = null
let freezeResult: Record<string, unknown> | null = null
let freezeError: Record<string, unknown> | null = null
let afterRun: Record<string, unknown> | null = null
let afterRunSqlEvidence: string | null = null
let afterFreeze: Record<string, unknown> | null = null
let afterFreezeSqlEvidence: string | null = null
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-SHUT0405-PAYROLL' })
try {
  const page = await loginAs(context, 'QA-SHUT0405-PAYROLL', config)
  try {
    actionResult = await p2.runPayCycle(page, { cycleId: world.cycle.id, stage: 'payment' }, {
      config, evidence: 'shot', evidenceKey: 'stage3-p2-shut0405-payment-version',
    }) as unknown as Record<string, unknown>
    writeFileSync(markerPath, `${JSON.stringify({ ...marker, state: 'payment_run_action_returned', actionResult, at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
  } catch (error) {
    const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
    actionError = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
      kind: typeof value.kind === 'string' ? value.kind : null,
      status: typeof value.status === 'number' ? value.status : null,
      message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
    await page.screenshot({ path: path.join(runDir, 'screenshots/stage3-p2-shut0405-payment-version-error.png'), fullPage: true }).catch(() => undefined)
  }

  const runReadback = () => readonlyQuery(`
    WITH runs AS (SELECT id,pay_cycle_id,sequence,version_kind,status,frozen,started_at,computed_at FROM payroll_run WHERE pay_cycle_id='${cycleId}'),
      payment AS (SELECT * FROM runs WHERE version_kind='payment' ORDER BY started_at DESC,sequence DESC LIMIT 1),
      slips AS (SELECT ps.id,ps.person_id,ps.employment_contract_id,trim(ps.period_ref) AS period,ps.status,ps.halt_reason,ps.gross,ps.deductions,ps.net
        FROM payslip ps JOIN payment r ON r.id=ps.payroll_run_id)
    SELECT json_build_object('database',current_database(),
      'runs',coalesce((SELECT json_agg(json_build_object('id',id,'sequence',sequence,'versionKind',version_kind,'status',status,'frozen',frozen)
        ORDER BY started_at,sequence) FROM runs),'[]'::json),
      'paymentRun',(SELECT json_build_object('id',id,'sequence',sequence,'status',status,'frozen',frozen,'startedAt',started_at,'computedAt',computed_at) FROM payment),
      'paymentSlipCount',(SELECT count(*)::int FROM slips),
      'halves',coalesce((SELECT json_agg(json_build_object('period',period,'slips',slips,'people',people,'halted',halted,'gross',gross,'deductions',deductions,'net',net) ORDER BY period)
        FROM (SELECT period,count(*)::int AS slips,count(DISTINCT person_id)::int AS people,
          count(*) FILTER (WHERE status='halted' OR halt_reason IS NOT NULL)::int AS halted,
          coalesce(sum(gross),0)::text AS gross,coalesce(sum(deductions),0)::text AS deductions,coalesce(sum(net),0)::text AS net FROM slips GROUP BY period) h),'[]'::json),
      'haltedPayslips',coalesce((SELECT json_agg(json_build_object('personId',person_id,'contractId',employment_contract_id,'period',period,'status',status,'haltReason',halt_reason)
        ORDER BY person_id,period) FROM slips WHERE status='halted' OR halt_reason IS NOT NULL),'[]'::json),
      'settlementCount',(SELECT count(*)::int FROM settlement WHERE pay_cycle_id='${cycleId}'))::text
  `, { name: 'stage3-shut0405-payment-version-readback', config })
  try {
    const value = runReadback()
    afterRun = JSON.parse(value.result.trim()) as Record<string, unknown>
    afterRunSqlEvidence = value.path
  } catch (error) {
    actionError ??= { name: 'ReadbackError', kind: 'DATABASE', message: error instanceof Error ? error.message : String(error) }
  }
  const payment = afterRun?.paymentRun as { id?: string; sequence?: number; status?: string; frozen?: boolean } | null | undefined
  const cycleHalves = afterRun?.halves as Array<{ period: string; slips: number; halted: number }> | undefined
  if (!actionError && actionResult && payment?.id && payment.status === 'completed' && payment.frozen === false
    && Number(afterRun?.paymentSlipCount) === 85 && cycleHalves?.some(row => row.period === '2026-04') && cycleHalves.some(row => row.period === '2026-05')
    && (afterRun?.haltedPayslips as unknown[]).length === 0) {
    writeFileSync(markerPath, `${JSON.stringify({ ...marker, state: 'payment_completed_freeze_attempting', paymentRunId: payment.id,
      paymentSequence: payment.sequence, paymentReadback: afterRun, at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
    try {
      freezeResult = await p2.freezeRun(page, { runId: payment.id, sequence: Number(payment.sequence),
        reason: 'تجميد نسخة صرف دورة العطارات من 2026-04-13 إلى 2026-05-17' }, {
        config, evidence: 'shot', evidenceKey: 'stage3-p2-shut0405-freeze-payment-version',
      }) as unknown as Record<string, unknown>
    } catch (error) {
      const value = error as { name?: unknown; kind?: unknown; status?: unknown; payload?: unknown }
      freezeError = { name: typeof value.name === 'string' ? value.name : 'UnknownError',
        kind: typeof value.kind === 'string' ? value.kind : null,
        status: typeof value.status === 'number' ? value.status : null,
        message: error instanceof Error ? error.message : String(error), payload: value.payload ?? null }
      await page.screenshot({ path: path.join(runDir, 'screenshots/stage3-p2-shut0405-freeze-payment-version-error.png'), fullPage: true }).catch(() => undefined)
    }
    try {
      const value = runReadback()
      afterFreeze = JSON.parse(value.result.trim()) as Record<string, unknown>
      afterFreezeSqlEvidence = value.path
    } catch (error) {
      freezeError ??= { name: 'ReadbackError', kind: 'DATABASE', message: error instanceof Error ? error.message : String(error) }
    }
  }
} finally {
  await closeContext(context)
  await browser.close()
}

const finalReadback = afterFreeze ?? afterRun
const paymentRun = finalReadback?.paymentRun as { id?: string; sequence?: number; status?: string; frozen?: boolean } | null | undefined
const paymentHalves = finalReadback?.halves as Array<{ period: string; slips: number; halted: number }> | undefined
const ready = !!paymentRun && paymentRun.status === 'completed' && paymentRun.frozen === true
  && Number(finalReadback?.paymentSlipCount) === 85 && paymentHalves?.some(row => row.period === '2026-04')
  && paymentHalves.some(row => row.period === '2026-05') && (finalReadback?.haltedPayslips as unknown[]).length === 0
const stopReason = actionError ? 'P-2 payment version failed or its readback failed; do not retry the payment run.'
  : !paymentRun ? 'P-2 did not produce a readable payment version; stop before P-12.'
    : paymentRun.status !== 'completed' ? `Payment run status was ${paymentRun.status}; stop before P-12.`
      : paymentRun.frozen !== true ? 'Payment version was not confirmed frozen; stop before P-12.'
        : Number(finalReadback?.paymentSlipCount) !== 85 ? `Payment version contains ${String(finalReadback?.paymentSlipCount)} slips; expected 85.`
          : paymentHalves?.some(row => row.period === '2026-04') && paymentHalves.some(row => row.period === '2026-05')
            ? (finalReadback?.haltedPayslips as unknown[]).length ? 'Payment version contains halted payslips; stop before P-12.' : null
            : 'Payment version did not price both halves; stop before P-12.'
const report = { database: config.expectedDb, actor: 'QA-SHUT0405-PAYROLL', cycleId: world.cycle.id,
  readinessBeforePayment: readiness.readiness, readinessBeforePaymentSqlEvidence: readiness.beforeSqlEvidence,
  p12DisabledReason: readiness.readiness.readinessText, priorAuditRun: seq3.run,
  callsToPaymentRun: 1, callsToFreeze: freezeResult ? 1 : 0, before, beforeSqlEvidence: beforeRaw.path,
  actionResult, actionError, afterPaymentRun: afterRun, afterPaymentRunSqlEvidence: afterRunSqlEvidence,
  freezeResult, freezeError, finalReadback, finalSqlEvidence: afterFreezeSqlEvidence ?? afterRunSqlEvidence, ready, stopReason }
mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
writeFileSync(markerPath, `${JSON.stringify({ ...marker, state: ready ? 'frozen' : 'stopped', paymentRunId: paymentRun?.id ?? null,
  paymentSequence: paymentRun?.sequence ?? null, actionError, freezeError, stopReason, finishedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ database: report.database, readinessBeforePayment: readiness.readiness, actionError,
  paymentRun, paymentSlipCount: finalReadback?.paymentSlipCount, halves: paymentHalves, halted: (finalReadback?.haltedPayslips as unknown[] | undefined)?.length,
  freezeResult, freezeError, ready, stopReason })}\n`)
