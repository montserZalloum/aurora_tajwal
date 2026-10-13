import assert from 'node:assert/strict'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { p2, p3, p4, p7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/browser.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/auth.js'
import { ProductError, HarnessError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/errors.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb1/tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b1r2') throw new Error('August correction route requires the guarded QB1 R2 clone.')
const runDir = config.runDir
const parentDir = path.resolve(runDir, '..')
const org = JSON.parse(readFileSync(path.join(parentDir, 'data/qa-org.json'), 'utf8')) as { departmentId: string }
assert.match(org.departmentId, /^[A-Za-z0-9_-]{8,64}$/)
const period = '2026-08'
const alias = 'E40'
const person = 'موظف اختبار E40'
const category = 'QA مكافأة مشتقة GX-B1 R2'
const payrollLogin = 'QA-GX-QB1-PAYROLL'
const checkerLogin = 'U-133'
const browser = await launchBrowser(config)
const payrollContext = await createContext(browser, { config, userId: payrollLogin })
const checkerContext = await createContext(browser, { config, userId: checkerLogin })
const output: Record<string, unknown> = {
  database: config.expectedDb,
  alias,
  period,
  actorRoles: { maker: 'payroll_accountant', checker: 'hr U-133' },
  correction: { label: 'DERIVED QA correction, +1.0000 JOD', targetPeriod: period },
  actionsUsed: ['p4.readPayslip', 'p7.addComponent', 'p7.approveAdjustment', 'p2.runPayroll', 'p3.readComparison'],
}
let createdId: string | null = null
let p2RecomputeId: string | null = null
try {
  const payroll = await loginAs(payrollContext, payrollLogin, config)
  const checker = await loginAs(checkerContext, checkerLogin, config)
  const baseline = await p4.readPayslip(payroll, { person, month: period }, {
    config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E40-August-before-correction',
  })
  output.baseline = { version: baseline.version || 'single available version', status: baseline.status, net: baseline.net }

  const created = await p7.addComponent(payroll, {
    personSearch: person,
    categoryLabel: category,
    sign: 1,
    amount: '1.0000',
    targetPeriod: period,
    reason: 'DERIVED QA August correction-route probe; no client input asserted',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E40-August-derived-correction-pending' })
  createdId = created.id
  output.create = { httpStatus: created.status, targetPeriod: created.targetPeriod, pending: created.approvalStatus === 'pending' }

  const pending = await p4.readPayslip(payroll, { person, month: period }, {
    config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E40-August-pending-no-effect',
  })
  output.pending = { version: pending.version || 'single available version', status: pending.status, net: pending.net }

  const approval = await p7.approveAdjustment(checker, {
    id: created.id,
    targetPeriod: period,
    reason: 'Independent HR approval of DERIVED QA August correction-route probe',
  }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P7-E40-August-derived-correction-approved' })
  output.approval = { httpStatus: approval.status }

  const approved = await p4.readPayslip(checker, { person, month: period }, {
    config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E40-August-approved-before-recompute',
  })
  output.approvedBeforeRecompute = { version: approved.version || 'single available version', status: approved.status, net: approved.net }

  let recompute: Awaited<ReturnType<typeof p2.runPayroll>> | null = null
  try {
    recompute = await p2.runPayroll(payroll, { month: period, scope: org.departmentId, stage: 'audit' }, {
      config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P2-August-audit-same-kind-recompute',
    })
    p2RecomputeId = recompute.id || null
    output.recompute = {
      outcome: 'run-created', runId: recompute.id || null, sequence: recompute.sequence ?? null,
      status: recompute.status, haltCount: recompute.halts.length,
    }
  } catch (error) {
    if (error instanceof ProductError) {
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as Record<string, unknown> : {}
      const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : {}
      output.recompute = { outcome: 'product-refusal', httpStatus: error.status ?? null, code: payload.code ?? nested.code ?? null }
    } else if (error instanceof HarnessError) output.recompute = { outcome: 'ui-action-did-not-reach-api', harnessKind: error.kind }
    else output.recompute = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
  }

  if (p2RecomputeId) {
    const latest = await p4.readPayslip(checker, { person, month: period }, {
      config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E40-August-recomputed-latest',
    })
    output.latest = { version: latest.version || 'current', status: latest.status, net: latest.net, lines: latest.lines }
    const historical = await p4.readPayslip(checker, { person, month: period, version: '01M4V7V28B13X3F2Z8EZH5RJK6' }, {
      config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P4-E40-August-historical-audit-1',
    })
    output.historical = { version: historical.version || 'audit-1', status: historical.status, net: historical.net, lines: historical.lines }
    try {
      const comparison = await p3.readComparison(checker, {
        before: { kind: 'audit', sequence: 1 },
        after: { kind: 'audit', sequence: 2 },
      }, { config, evidence: 'shot', evidenceKey: 'GX-B1-R2-P3-August-audit-1-to-2' })
      output.p3Comparison = { before: comparison.before, after: comparison.after, totalRowCount: comparison.totalRowCount, totals: comparison.totals, rows: comparison.rows }
    } catch (error) {
      if (error instanceof ProductError) output.p3Comparison = { outcome: 'product-refusal', httpStatus: error.status ?? null }
      else if (error instanceof HarnessError) output.p3Comparison = { outcome: 'comparison-unavailable', harnessKind: error.kind }
      else output.p3Comparison = { outcome: 'unexpected-error', errorName: error instanceof Error ? error.name : 'unknown' }
    }
  }

  const escapedAdjustmentId = createdId?.replaceAll("'", "''") ?? ''
  const sql = readonlyQuery(`
    SELECT json_build_object(
      'database',current_database(),
      'july', (SELECT json_build_object('status',ap.status,'snapshotRunId',ap.snapshot_run_id,'runCount',(SELECT count(*) FROM payroll_run rr WHERE rr.accounting_period_id=ap.id),'snapshotSlipCount',(SELECT count(*) FROM payslip p WHERE p.payroll_run_id=ap.snapshot_run_id),'snapshotNet',(SELECT sum(net)::text FROM payslip p WHERE p.payroll_run_id=ap.snapshot_run_id)) FROM accounting_period ap WHERE ap.year_month='2026-07'),
      'augustPeriod',(SELECT json_build_object('status',status,'reopenedCount',reopened_count) FROM accounting_period WHERE year_month='2026-08'),
      'augustRuns',(SELECT COALESCE(json_agg(json_build_object('id',r.id,'kind',r.version_kind,'sequence',r.sequence,'status',r.status,'frozen',r.frozen,'slipCount',(SELECT count(*) FROM payslip ps WHERE ps.payroll_run_id=r.id)) ORDER BY r.started_at,r.id),'[]'::json) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-08'),
      'e40August',(SELECT COALESCE(json_agg(json_build_object('runId',r.id,'kind',r.version_kind,'sequence',r.sequence,'slipStatus',ps.status,'net',ps.net::text,'adjustments',(SELECT COALESCE(json_agg(json_build_object('lineAmount',pl.amount::text,'adjustmentStatus',pl.adjustment_status,'isProbeAdjustment',pl.adjustment_id='${escapedAdjustmentId}') ORDER BY pl.id),'[]'::json) FROM payslip_line pl WHERE pl.payslip_id=ps.id AND pl.line_type='settlement_component')) ORDER BY r.started_at,r.id),'[]'::json) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN payslip ps ON ps.payroll_run_id=r.id JOIN person p ON p.id=ps.person_id WHERE ap.year_month='2026-08' AND p.name_ar LIKE '%E40%'),
      'augustHaltCounts',(SELECT COALESCE(json_object_agg(reason,rows),'{}'::json) FROM (SELECT elem->>'reason' reason,count(*) rows FROM payroll_run r CROSS JOIN LATERAL jsonb_array_elements(r.halt_reasons::jsonb) elem JOIN accounting_period ap ON ap.id=r.accounting_period_id WHERE ap.year_month='2026-08' GROUP BY elem->>'reason') reasons)
    )::text
  `, { name: 'gx-b1-r2-august-correction-and-july-preservation-readback', config })
  if (!sql.result) throw new Error('August correction route SQL readback returned no result.')
  const readback = JSON.parse(sql.result) as Record<string, unknown>
  assert.equal(readback.database, config.expectedDb)
  output.sqlReadback = readback
  output.sqlReadbackArtifact = path.relative(runDir, sql.path)
} finally {
  await closeContext(payrollContext)
  await closeContext(checkerContext)
  await browser.close()
}

output.createdAdjustmentId = createdId
output.recomputeRunId = p2RecomputeId
output.capturedAt = new Date().toISOString()
mkdirSync(path.join(runDir, 'data'), { recursive: true })
writeFileSync(path.join(runDir, 'data', 'gx-b1-r2-august-correction.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output)}\n`)
